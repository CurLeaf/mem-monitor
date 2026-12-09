'use strict';

const fs = require('fs');
const path = require('path');
const { DEFAULT_LOCALE, translate } = require('./locales');

const PROC = '/proc';
const TOP_N = 8;

// Brand names are language-neutral; a few generic process names are translated.
const LABELS = {
  cursor: 'Cursor',
  'cursor-byok-desktop': 'Cursor BYOK',
  'cursor-byok-des': 'Cursor BYOK',
  chrome: 'Google Chrome',
  msedge: 'Microsoft Edge',
  chromium: 'Chromium',
  firefox: 'Firefox',
  electron: 'Electron',
  'gnome-shell': 'GNOME Shell',
  xwayland: 'Xwayland',
  xorg: 'Xorg',
  dockerd: 'Docker Engine',
  containerd: 'containerd',
  postgres: 'PostgreSQL',
  mysqld: 'MySQL',
  'redis-server': 'Redis',
  tsserver: 'TypeScript Server',
  node: 'Node.js',
  deno: 'Deno',
  bun: 'Bun',
  python: 'Python',
  python3: 'Python',
  java: 'Java',
  rustdesk: 'RustDesk',
  'mihomo-party': 'Mihomo',
  next: 'Next.js',
  'next-server': 'Next.js',
  vite: 'Vite',
  browserclaw: 'BrowserClaw',
  'ego-browser': 'Ego Browser',
  hyprland: 'Hyprland',
  plasmashell: 'Plasma',
  kwin_wayland: 'KWin',
  pipewire: 'PipeWire',
  'wireplumber': 'WirePlumber',
  systemd: 'systemd',
};

const LABEL_KEYS = {
  wechat: 'procName.wechat',
  'docker-proxy': 'procName.dockerProxy',
  'gnome-terminal-': 'procName.terminal',
  'gnome-terminal': 'procName.terminal',
  'ibus-daemon': 'procName.ime',
  fcitx5: 'procName.ime',
  'mem-monitor': 'app.name',
};

const INTERPRETERS = new Set([
  'node', 'nodejs', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'deno', 'tsx', 'ts-node',
  'python', 'python2', 'python3', 'python3.10', 'python3.11', 'python3.12', 'python3.13', 'python3.14',
]);

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function readMeminfo() {
  const out = {};
  const text = readText(path.join(PROC, 'meminfo'));
  for (const line of text.split('\n')) {
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim();
    const value = parseInt(line.slice(idx + 1).trim(), 10);
    if (!Number.isNaN(value)) out[key] = value * 1024;
  }
  return out;
}

function readPsi() {
  const result = { some10: 0, some60: 0, full10: 0, full60: 0 };
  const text = readText(path.join(PROC, 'pressure', 'memory'));
  if (!text) return result;
  for (const line of text.split('\n')) {
    const kind = line.startsWith('some') ? 'some' : line.startsWith('full') ? 'full' : '';
    if (!kind) continue;
    const a10 = /avg10=([\d.]+)/.exec(line);
    const a60 = /avg60=([\d.]+)/.exec(line);
    if (a10) result[`${kind}10`] = parseFloat(a10[1]);
    if (a60) result[`${kind}60`] = parseFloat(a60[1]);
  }
  return result;
}

function pickPressure(usagePercent, psi) {
  const congestion = Math.max(psi.some10, psi.some60 * 1.15);
  if (usagePercent >= 92 || psi.full10 >= 5 || congestion >= 40) {
    return { level: 'high' };
  }
  if (usagePercent >= 80 || psi.full10 >= 0.5 || congestion >= 10) {
    return { level: 'medium' };
  }
  return { level: 'low' };
}

let cachedTempFile = null;
let tempFileResolved = false;

function resolveTempFile() {
  if (tempFileResolved) return cachedTempFile;
  tempFileResolved = true;
  try {
    const hwmons = fs.readdirSync('/sys/class/hwmon');
    const preferred = ['coretemp', 'k10temp', 'zenpower', 'cpu_thermal', 'soc_thermal'];
    for (const name of preferred) {
      for (const dir of hwmons) {
        const base = path.join('/sys/class/hwmon', dir);
        if (readText(path.join(base, 'name')).trim() !== name) continue;
        for (const input of ['temp1_input', 'temp2_input']) {
          const file = path.join(base, input);
          if (fs.existsSync(file)) {
            cachedTempFile = file;
            return cachedTempFile;
          }
        }
      }
    }
  } catch {
    // fall through to thermal zones
  }

  try {
    const zones = fs.readdirSync('/sys/class/thermal').filter((z) => z.startsWith('thermal_zone'));
    const preferred = ['x86_pkg_temp', 'TCPU', 'cpu-thermal', 'soc-thermal', 'acpitz'];
    for (const type of preferred) {
      for (const zone of zones) {
        const base = path.join('/sys/class/thermal', zone);
        if (readText(path.join(base, 'type')).trim() !== type) continue;
        const file = path.join(base, 'temp');
        if (fs.existsSync(file)) {
          cachedTempFile = file;
          return cachedTempFile;
        }
      }
    }
  } catch {
    // no temperature source
  }
  return null;
}

function readCpuTemp() {
  const file = resolveTempFile();
  if (!file) return null;
  const raw = parseFloat(readText(file).trim());
  if (!Number.isFinite(raw) || raw <= 0) return null;
  const celsius = raw > 1000 ? raw / 1000 : raw;
  if (celsius < 5 || celsius > 150) return null;
  return Math.round(celsius);
}

function normalizeComm(comm) {
  return comm
    .replace(/\[[^\]]*\]/g, '')
    .replace(/:.*$/, '')
    .trim()
    .toLowerCase();
}

function aliasOf(norm) {
  if (norm.startsWith('wechatappex')) return 'wechat';
  if (norm.startsWith('chrome_crashpad')) return 'chrome';
  if (norm.startsWith('msedge_crashpad')) return 'msedge';
  if (norm.startsWith('chromium_crashpad')) return 'chromium';
  if (norm.startsWith('gnome-terminal')) return 'gnome-terminal';
  return norm;
}

function prettify(raw, locale = DEFAULT_LOCALE) {
  const cleaned = raw.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return translate(locale, 'proc.unknown');
  if (/[^\x00-\x7f]/.test(cleaned)) return cleaned.slice(0, 18);
  return cleaned
    .split(' ')
    .map((word) => (/^[a-z]/.test(word) ? word[0].toUpperCase() + word.slice(1) : word))
    .join(' ')
    .slice(0, 22);
}

function labelFor(key, locale) {
  if (LABEL_KEYS[key]) return translate(locale, LABEL_KEYS[key]);
  return LABELS[key];
}

function parseCmdline(pid) {
  const raw = readText(path.join(PROC, pid, 'cmdline'));
  if (!raw) return [];
  return raw.split('\0').filter(Boolean);
}

function readExe(pid) {
  try {
    return fs.readlinkSync(path.join(PROC, pid, 'exe'));
  } catch {
    return '';
  }
}

function scriptFromCmdline(args) {
  if (!args.length) return '';
  const exe = path.basename(args[0]).toLowerCase();
  if (!INTERPRETERS.has(exe)) return '';
  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if (!arg || arg.startsWith('-')) continue;
    const base = path.basename(arg);
    if (!base) continue;
    return base.replace(/\.(js|mjs|cjs|ts|mts|cts|py)$/i, '');
  }
  return '';
}

function hashColor(key) {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  return Math.abs(hash) % 8;
}

function sampleProcesses(limit = TOP_N, locale = DEFAULT_LOCALE) {
  let pids;
  try {
    pids = fs.readdirSync(PROC).filter((name) => /^\d+$/.test(name));
  } catch {
    return { processes: [], totalRss: 0, processCount: 0 };
  }

  const groups = new Map();
  let totalRss = 0;
  let processCount = 0;

  for (const pid of pids) {
    const status = readText(path.join(PROC, pid, 'status'));
    if (!status) continue;
    const nameMatch = /^Name:\s*(.+)$/m.exec(status);
    const rssMatch = /^VmRSS:\s*(\d+)\s*kB/m.exec(status);
    if (!nameMatch || !rssMatch) continue;
    const rss = parseInt(rssMatch[1], 10) * 1024;
    if (!rss) continue;

    const comm = nameMatch[1].trim();
    const norm = normalizeComm(comm);
    const args = parseCmdline(pid);
    const script = scriptFromCmdline(args);

    let key;
    let label;
    if (script && script.toLowerCase() !== 'index') {
      key = `script:${script.toLowerCase()}`;
      label = labelFor(script.toLowerCase(), locale) || prettify(script, locale);
    } else {
      key = aliasOf(norm) || 'unknown';
      label = labelFor(key, locale) || prettify(comm, locale);
    }

    let group = groups.get(key);
    if (!group) {
      group = { key, name: label, rss: 0, count: 0, color: hashColor(key), exe: '', comm: '', bestRss: 0 };
      groups.set(key, group);
    }
    if (rss > group.bestRss) {
      group.bestRss = rss;
      group.comm = comm;
      group.exe = readExe(pid);
    }
    group.rss += rss;
    group.count += 1;
    totalRss += rss;
    processCount += 1;
  }

  const groups_ = [...groups.values()].sort((a, b) => b.rss - a.rss);
  const maxRss = groups_.length ? groups_[0].rss : 1;
  const processes = groups_.slice(0, limit).map((group) => ({
    key: group.key,
    name: group.name,
    rss: group.rss,
    count: group.count,
    color: group.color,
    bar: Math.max(2, Math.round((group.rss / maxRss) * 100)),
    exe: group.exe,
    comm: group.comm,
  }));

  return { processes, totalRss, processCount };
}

function sampleMeminfo() {
  const info = readMeminfo();
  const total = info.MemTotal || 0;
  const free = info.MemFree || 0;
  const buffers = info.Buffers || 0;
  const cachedRaw = info.Cached || 0;
  const sReclaimable = info.SReclaimable || 0;
  const available = Math.min(total, info.MemAvailable || free + buffers + cachedRaw);
  const cached = buffers + cachedRaw + sReclaimable;
  const used = Math.max(0, total - available);
  const swapTotal = info.SwapTotal || 0;
  const swapFree = info.SwapFree || 0;

  return {
    total,
    used,
    free,
    available,
    cached,
    reclaimable: cached,
    percent: total ? (used / total) * 100 : 0,
    cachePercent: total ? (cached / total) * 100 : 0,
    swapTotal,
    swapUsed: Math.max(0, swapTotal - swapFree),
    swapPercent: swapTotal ? ((swapTotal - swapFree) / swapTotal) * 100 : 0,
  };
}

function sample({ withProcesses = false, locale = DEFAULT_LOCALE } = {}) {
  const mem = sampleMeminfo();
  const psi = readPsi();
  const pressure = pickPressure(mem.percent, psi);
  const result = {
    at: Date.now(),
    mem,
    psi,
    pressure,
    tempC: readCpuTemp(),
    processes: [],
    processTotal: 0,
    processCount: 0,
  };

  if (withProcesses) {
    const proc = sampleProcesses(TOP_N, locale);
    result.processes = proc.processes;
    result.processTotal = proc.totalRss;
    result.processCount = proc.processCount;
  }
  return result;
}

module.exports = { sample, TOP_N };
