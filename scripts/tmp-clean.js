#!/usr/bin/env node
'use strict';

// 清理 tmpfs 上的「悬挂」残留，把 RAM 拿回来。
// 这里只是 CLI 外壳：判定与删除都在 src/tmpfs.js，与面板「安全清理」按钮共用同一份逻辑。
//
// 两类残留分开处理：
//   1. 陈旧临时文件/目录 —— 没有任何进程打开，且很久没被改动，删掉只释放内存；
//   2. 已删除但仍被进程打开的文件（deleted-but-open）—— 目录里已经看不到，却还被 inode
//      钉在内存里，只能重启持有它的进程才能释放，这里只报告、绝不碰。
//
//   npm run clean:tmp                       # 试运行，只列表，不改动
//   npm run clean:tmp -- --apply            # 真正删除第 1 类
//   npm run clean:tmp -- --age 30m --min-size 4M --mount /tmp --apply
//
// 安全边界：只删当前用户拥有、且确认未被任何进程 open/cwd/exe 引用的条目；
// socket / X11 与 ICE 锁 / systemd-private / snap-private / pulse 等 IPC 文件永远跳过。

const {
  DEFAULT_AGE_MS,
  DEFAULT_MIN_SIZE,
  DEFAULT_MOUNTS,
  applyCandidates,
  mountUsage,
  readShmem,
  scanTmpfs,
} = require('../src/tmpfs');

const MAX_SKIP_ROWS = 8;

const REASON_LABEL = {
  'in-use': 'in use',
  fresh: 'fresh',
  small: 'tiny',
  system: 'system',
  socket: 'socket',
  mount: 'mount',
  owner: 'not yours',
  escaped: 'outside mount',
};

// ---------- 格式化 ----------

function humanBytes(bytes) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = Number(bytes) || 0;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  if (unit === 0) return `${Math.round(value)} B`;
  const digits = value >= 100 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

function humanAge(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '-';
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return '<1m';
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function pad(text, width, alignRight = false) {
  const value = String(text);
  if (value.length >= width) return value;
  const fill = ' '.repeat(width - value.length);
  return alignRight ? fill + value : value + fill;
}

// ---------- 参数 ----------

function parseDuration(text) {
  const match = /^(\d+(?:\.\d+)?)\s*([smhdw]?)$/i.exec(String(text).trim());
  if (!match) throw new Error(`bad duration: ${text}`);
  const factor = { s: 1e3, m: 60e3, h: 3600e3, d: 86400e3, w: 604800e3 }[(match[2] || 'm').toLowerCase()];
  return parseFloat(match[1]) * factor;
}

function parseSize(text) {
  const match = /^(\d+(?:\.\d+)?)\s*([kmgt]?)i?b?$/i.exec(String(text).trim());
  if (!match) throw new Error(`bad size: ${text}`);
  const factor = { '': 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3, t: 1024 ** 4 }[(match[2] || '').toLowerCase()];
  return Math.round(parseFloat(match[1]) * factor);
}

function formatDuration(ms) {
  if (ms % 86400000 === 0) return `${ms / 86400000}d`;
  if (ms % 3600000 === 0) return `${ms / 3600000}h`;
  if (ms % 60000 === 0) return `${ms / 60000}m`;
  return `${Math.round(ms / 1000)}s`;
}

function parseArgs(argv) {
  const opts = {
    apply: false,
    help: false,
    minAgeMs: DEFAULT_AGE_MS,
    minSize: DEFAULT_MIN_SIZE,
    mounts: [],
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      index += 1;
      if (argv[index] === undefined) throw new Error(`${arg} needs a value`);
      return argv[index];
    };

    if (arg === '--apply' || arg === '-a') opts.apply = true;
    else if (arg === '--age') opts.minAgeMs = parseDuration(value());
    else if (arg === '--min-size') opts.minSize = parseSize(value());
    else if (arg === '--mount') opts.mounts.push(value());
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`unknown option: ${arg}`);
  }
  return opts;
}

function usage() {
  console.log(`Usage: npm run clean:tmp -- [options]

Options:
  -a, --apply          delete what the dry run lists (default: list only)
      --age <dur>      only touch entries untouched for longer than this (default: ${formatDuration(DEFAULT_AGE_MS)})
      --min-size <sz>  skip entries smaller than this (default: ${humanBytes(DEFAULT_MIN_SIZE)})
      --mount <path>   tmpfs mount to scan, repeatable (default: ${DEFAULT_MOUNTS.join(', ')})
  -h, --help           show this help

Exit code 0 always; --apply reports what was removed and what was refused.`);
}

// ---------- 输出 ----------

function printResult(result, opts) {
  const usageRow = mountUsage(result.mount);
  const header = usageRow
    ? `${result.mount}  ${humanBytes(usageRow.used)} used of ${humanBytes(usageRow.total)}`
    : result.mount;
  console.log(`\n${header}`);

  const total = result.candidates.reduce((sum, item) => sum + item.size, 0);
  const ageLabel = humanAge(opts.minAgeMs);
  if (result.candidates.length) {
    console.log(
      `  deletable  ${result.candidates.length} item(s), ${humanBytes(total)}  (untouched > ${ageLabel}, nothing holds them open)`
    );
    for (const item of result.candidates.slice(0, 15)) {
      console.log(
        `    ${pad(humanBytes(item.size), 10, true)}  ${pad(humanAge(item.ageMs), 8, true)}  ${item.path}${item.truncated ? '  (partial scan)' : ''}`
      );
    }
    if (result.candidates.length > 15) console.log(`    … ${result.candidates.length - 15} more`);
  } else {
    console.log('  deletable  nothing');
  }

  const interesting = result.skipped.filter((item) => item.size > 0).slice(0, MAX_SKIP_ROWS);
  if (interesting.length) {
    console.log('  kept:');
    for (const item of interesting) {
      console.log(
        `    ${pad(humanBytes(item.size), 10, true)}  ${pad(humanAge(Date.now() - item.latest), 8, true)}  ${item.path}  → ${REASON_LABEL[item.reason] || item.reason}`
      );
    }
  }

  if (result.deleted.length) {
    const bytes = result.deleted.reduce((sum, item) => sum + item.size, 0);
    console.log(
      `  deleted-but-open  ${result.deleted.length} file(s), ${humanBytes(bytes)}  (freed only after the holder restarts)`
    );
    for (const item of result.deleted.slice(0, 8)) {
      console.log(`    ${pad(humanBytes(item.size), 10, true)}  ${item.comm || '?'} (${item.pid})  ${item.file}`);
    }
    if (result.deleted.length > 8) console.log(`    … ${result.deleted.length - 8} more`);
  }
}

// ---------- 入口 ----------

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`error: ${error.message}`);
    console.error('run `npm run clean:tmp -- --help` for usage');
    process.exit(64);
  }

  if (opts.help) {
    usage();
    return;
  }

  let scan;
  try {
    scan = scanTmpfs({ mounts: opts.mounts.length ? opts.mounts : undefined, minAgeMs: opts.minAgeMs, minSize: opts.minSize });
  } catch (error) {
    console.error(`error: ${error.message}`);
    process.exit(64);
  }

  for (const result of scan.results) printResult(result, opts);

  if (scan.inUse.blocked.length) {
    console.log(
      `\nnote: ${scan.inUse.blocked.length} process(es) could not be inspected (usually root) — files they hold may look idle`
    );
  }

  if (!opts.apply) {
    if (scan.count) {
      console.log(
        `\nDry run — nothing deleted. Re-run with --apply to free ${humanBytes(scan.bytes)} from ${scan.count} item(s).`
      );
    } else {
      console.log('\nDry run — nothing to delete.');
    }
    return;
  }

  const before = readShmem();
  const removed = [];
  const refused = [];
  for (const result of scan.results) {
    const outcome = applyCandidates(result.candidates, result.mount);
    removed.push(...outcome.removed);
    refused.push(...outcome.refused);
  }

  const freed = removed.reduce((sum, item) => sum + item.size, 0);
  console.log(`\nDeleted ${removed.length} item(s), ${humanBytes(freed)}.`);

  if (refused.length) {
    console.log(`Skipped ${refused.length} item(s) because they changed while cleaning:`);
    for (const item of refused.slice(0, 8)) {
      console.log(`  ${item.path}  → ${REASON_LABEL[item.reason] || item.reason}`);
    }
  }

  const after = readShmem();
  if (before !== null && after !== null) {
    console.log(
      `Shmem ${humanBytes(before)} → ${humanBytes(after)} (${humanBytes(Math.max(0, before - after))} returned)`
    );
  }
}

main();
