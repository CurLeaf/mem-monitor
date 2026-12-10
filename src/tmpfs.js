'use strict';

// tmpfs 上的「悬挂」残留：检测与删除。
//
// 面板的「安全清理」按钮（主进程 IPC）和 CLI（scripts/tmp-clean.js）共用这一份逻辑，
// 保证两边判定完全一致。
//
//   1. 陈旧临时文件/目录：目录里看得见、没人打开、很久没改动 → 可安全删除；
//   2. 已删除但仍被打开（deleted-but-open）：只报告，目录里已经消失，被 inode 钉在
//      内存中，只能重启持有进程才能释放。

const fs = require('fs');
const path = require('path');

const PROC = '/proc';
const DELETED_MARK = ' (deleted)';
const ENTRY_LIMIT = 400000;

const DEFAULT_MOUNTS = ['/tmp', '/dev/shm'];
const DEFAULT_AGE_MS = 2 * 3600 * 1000;
const DEFAULT_MIN_SIZE = 1024 * 1024;

const PROTECTED_NAMES = new Set([
  '.X11-unix',
  '.ICE-unix',
  '.XIM-unix',
  '.Test-unix',
  '.font-unix',
  '.X0-lock',
  '.X1-lock',
  '.Xauthority',
  '.Xauth',
  '.gdmF',
  '.pulse',
  '.pulse-cookie',
  '.esd-auth',
  '.dbus-keyrings',
  '.cache',
]);

const PROTECTED_PREFIXES = [
  '.X11-',
  'systemd-private-',
  'snap-private-',
  '.org.chromium.',
  '.com.google.',
  'pulse-',
  '.esd-',
  'ssh-',
  'dbus-',
];

// ---------- 挂载点 ----------

function unescapeMount(text) {
  return text.replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));
}

function readMounts() {
  let text = '';
  try {
    text = fs.readFileSync(path.join(PROC, 'mounts'), 'utf8');
  } catch {
    return [];
  }
  const mounts = [];
  for (const line of text.split('\n')) {
    const cols = line.split(' ');
    if (cols.length < 4) continue;
    mounts.push({ target: unescapeMount(cols[1]), type: cols[2] });
  }
  return mounts;
}

function resolveMounts(requested = DEFAULT_MOUNTS) {
  const tmpfs = readMounts().filter((mount) => mount.type === 'tmpfs');
  const resolved = [];
  for (const target of requested) {
    if (!tmpfs.some((mount) => mount.target === target)) {
      throw new Error(`${target} is not a tmpfs mount`);
    }
    resolved.push(target);
  }
  return resolved;
}

function mountUsage(target) {
  try {
    const stats = fs.statfsSync(target);
    const total = stats.blocks * stats.bsize;
    const free = stats.bfree * stats.bsize;
    return { total, used: Math.max(0, total - free) };
  } catch {
    return null;
  }
}

function readShmem() {
  try {
    const text = fs.readFileSync(path.join(PROC, 'meminfo'), 'utf8');
    const match = /^Shmem:\s*(\d+)\s*kB/m.exec(text);
    return match ? parseInt(match[1], 10) * 1024 : null;
  } catch {
    return null;
  }
}

// ---------- 进程打开的东西 ----------

/**
 * 扫描 /proc，建立「正在被引用」的路径集合，同时列出 deleted-but-open 文件。
 * 读不到的进程（通常是 root 的）记进 blocked，避免把它们的文件误判成空闲。
 */
function buildInUse() {
  const paths = new Set();
  const deleted = [];
  const blocked = [];

  let pids = [];
  try {
    pids = fs.readdirSync(PROC).filter((name) => /^\d+$/.test(name));
  } catch {
    return { paths, deleted, blocked };
  }

  for (const pid of pids) {
    let comm = '';
    try {
      comm = fs.readFileSync(path.join(PROC, pid, 'comm'), 'utf8').trim();
    } catch {
      comm = '';
    }

    const record = (link, statSource) => {
      if (!link.startsWith('/')) return;
      if (link.endsWith(DELETED_MARK)) {
        const file = link.slice(0, -DELETED_MARK.length);
        paths.add(file);
        let size = 0;
        try {
          size = fs.statSync(statSource).size;
        } catch {
          size = 0;
        }
        deleted.push({ pid: Number(pid), comm, file, size });
        return;
      }
      paths.add(link);
    };

    let fds = null;
    try {
      fds = fs.readdirSync(path.join(PROC, pid, 'fd'));
    } catch {
      blocked.push({ pid: Number(pid), comm });
    }

    if (fds) {
      for (const fd of fds) {
        const fdPath = path.join(PROC, pid, 'fd', fd);
        let link = '';
        try {
          link = fs.readlinkSync(fdPath);
        } catch {
          continue;
        }
        record(link, fdPath);
      }
    }

    for (const sub of ['cwd', 'exe']) {
      let link = '';
      try {
        link = fs.readlinkSync(path.join(PROC, pid, sub));
      } catch {
        continue;
      }
      record(link, path.join(PROC, pid, sub));
    }
  }

  return { paths, deleted, blocked };
}

// ---------- 扫描与分类 ----------

function isProtected(name) {
  if (PROTECTED_NAMES.has(name)) return true;
  return PROTECTED_PREFIXES.some((prefix) => name.startsWith(prefix));
}

/** 递归统计一个条目的字节数与最近修改时间，顺便判断它（或子项）是否被进程打开。 */
function scanEntry(root, inUse = new Set()) {
  let bytes = 0;
  let latest = 0;
  let seen = 0;
  let busy = false;
  let truncated = false;

  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch {
      continue;
    }
    seen += 1;
    if (seen > ENTRY_LIMIT) {
      truncated = true;
      break;
    }
    if (stat.mtimeMs > latest) latest = stat.mtimeMs;
    if (!busy && inUse.has(current)) busy = true;

    if (stat.isDirectory()) {
      let children = [];
      try {
        children = fs.readdirSync(current);
      } catch {
        continue;
      }
      for (const child of children) stack.push(path.join(current, child));
    } else if (!stat.isSymbolicLink()) {
      bytes += stat.size;
    }
  }

  return { bytes, latest, seen, busy, truncated };
}

function classify(target, opts = {}, inUse = buildInUse()) {
  const minAgeMs = opts.minAgeMs === undefined ? DEFAULT_AGE_MS : opts.minAgeMs;
  const minSize = opts.minSize === undefined ? DEFAULT_MIN_SIZE : opts.minSize;
  const mountPoints = new Set(readMounts().map((mount) => mount.target));
  const uid = typeof process.getuid === 'function' ? process.getuid() : -1;
  const now = Date.now();

  // deleted-but-open 是全局信息：只保留本挂载点下的文件，并按路径去重
  // （同一个文件可能被多个进程同时持有）。
  const scopedDeleted = new Map();
  for (const item of inUse.deleted) {
    if (!item.file.startsWith(target + path.sep)) continue;
    const existing = scopedDeleted.get(item.file);
    if (!existing || item.size > existing.size) scopedDeleted.set(item.file, item);
  }
  const deleted = [...scopedDeleted.values()].sort((a, b) => b.size - a.size);

  let names = [];
  try {
    names = fs.readdirSync(target);
  } catch (error) {
    throw new Error(`cannot list ${target}: ${error.message}`);
  }

  const candidates = [];
  const skipped = [];

  for (const name of names) {
    const full = path.join(target, name);
    let stat;
    try {
      stat = fs.lstatSync(full);
    } catch {
      continue;
    }

    const skip = (reason, size = 0) => {
      skipped.push({ path: full, size, latest: stat.mtimeMs, reason });
    };

    if (mountPoints.has(full)) {
      skip('mount');
      continue;
    }
    if (stat.isSocket()) {
      skip('socket');
      continue;
    }
    if (isProtected(name)) {
      skip('system');
      continue;
    }
    if (uid >= 0 && stat.uid !== uid) {
      skip('owner');
      continue;
    }

    const scanned = scanEntry(full, inUse.paths);
    const ageMs = now - scanned.latest;
    const row = { path: full, size: scanned.bytes, latest: scanned.latest, ageMs, truncated: scanned.truncated };

    if (scanned.busy) {
      skipped.push({ ...row, reason: 'in-use' });
      continue;
    }
    if (row.size < minSize) {
      skipped.push({ ...row, reason: 'small' });
      continue;
    }
    if (ageMs < minAgeMs) {
      skipped.push({ ...row, reason: 'fresh' });
      continue;
    }
    candidates.push(row);
  }

  candidates.sort((a, b) => b.size - a.size);
  skipped.sort((a, b) => b.size - a.size);

  return { mount: target, candidates, skipped, deleted };
}

// ---------- 删除 ----------

function applyCandidates(candidates, target) {
  const { paths } = buildInUse();
  const mountPoints = new Set(readMounts().map((mount) => mount.target));
  const removed = [];
  const refused = [];

  for (const item of candidates) {
    if (!item.path.startsWith(target + path.sep)) {
      refused.push({ ...item, reason: 'escaped' });
      continue;
    }

    let stat;
    try {
      stat = fs.lstatSync(item.path);
    } catch {
      continue;
    }
    if (mountPoints.has(item.path)) {
      refused.push({ ...item, reason: 'mount' });
      continue;
    }

    let touched = false;
    for (const used of paths) {
      if (used === item.path || used.startsWith(item.path + path.sep)) {
        touched = true;
        break;
      }
    }
    if (touched) {
      refused.push({ ...item, reason: 'in-use' });
      continue;
    }

    try {
      if (stat.isDirectory() && !stat.isSymbolicLink()) {
        fs.rmSync(item.path, { recursive: true, force: true });
      } else {
        fs.unlinkSync(item.path);
      }
      removed.push(item);
    } catch (error) {
      refused.push({ ...item, reason: error.code || error.message });
    }
  }

  return { removed, refused };
}

// ---------- 组合入口 ----------

function scanTmpfs(options = {}) {
  const mounts = resolveMounts(options.mounts || DEFAULT_MOUNTS);
  const opts = {
    minAgeMs: options.minAgeMs === undefined ? DEFAULT_AGE_MS : options.minAgeMs,
    minSize: options.minSize === undefined ? DEFAULT_MIN_SIZE : options.minSize,
  };
  const inUse = buildInUse();
  const results = mounts.map((mount) => classify(mount, opts, inUse));
  const count = results.reduce((sum, result) => sum + result.candidates.length, 0);
  const bytes = results.reduce(
    (sum, result) => sum + result.candidates.reduce((acc, item) => acc + item.size, 0),
    0
  );
  return { results, count, bytes, inUse, options: opts };
}

function cleanTmpfs(options = {}) {
  const scan = scanTmpfs(options);
  const before = readShmem();
  const removed = [];
  const refused = [];
  for (const result of scan.results) {
    const outcome = applyCandidates(result.candidates, result.mount);
    removed.push(...outcome.removed);
    refused.push(...outcome.refused);
  }
  const bytes = removed.reduce((sum, item) => sum + item.size, 0);
  return {
    removed: removed.length,
    bytes,
    refused: refused.length,
    mounts: scan.results.map((result) => result.mount),
    shmemBefore: before,
    shmemAfter: readShmem(),
  };
}

module.exports = {
  DEFAULT_AGE_MS,
  DEFAULT_MIN_SIZE,
  DEFAULT_MOUNTS,
  applyCandidates,
  buildInUse,
  classify,
  cleanTmpfs,
  isProtected,
  mountUsage,
  readMounts,
  readShmem,
  resolveMounts,
  scanEntry,
  scanTmpfs,
};
