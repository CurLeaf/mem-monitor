'use strict';

const fs = require('fs');
const path = require('path');
const { resolveApp } = require('./apps');
const { DEFAULT_LOCALE } = require('./locales');

const PROC = '/proc';
const TOP_N = 12;

// 主进程自己的 Electron 可执行文件；所有同 exe 的进程都算“内存监控自己”
// （在纯 Node 下运行时为空，避免把所有 node 进程误判成自己）
const SELF_EXE = process.versions.electron ? process.execPath : '';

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

// ---- 网络吞吐 ----
// 只统计默认路由所在网卡：docker0 / veth / 网桥上的流量是同一份数据的副本，
// 全部相加会让网速虚高数倍。没有默认路由时才退回“流量最大的非 lo 网卡”。
let netIfaceCache = null;
let netPrev = null;
let netRate = { down: 0, up: 0, ready: false };

function readNetDev() {
  const devices = new Map();
  const text = readText(path.join(PROC, 'net', 'dev'));
  for (const line of text.split('\n')) {
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const name = line.slice(0, idx).trim();
    const fields = line
      .slice(idx + 1)
      .trim()
      .split(/\s+/)
      .map(Number);
    if (!name || fields.length < 9 || fields.some(Number.isNaN)) continue;
    devices.set(name, { rx: fields[0], tx: fields[8] });
  }
  return devices;
}

function readDefaultRouteIface() {
  const text = readText(path.join(PROC, 'net', 'route'));
  let best = null;
  for (const line of text.split('\n').slice(1)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 8) continue;
    const [iface, destination, , flags, , , metric, mask] = cols;
    // 默认路由：目的地址与掩码都是 0，且置了 RTF_GATEWAY 位
    if (destination !== '00000000' || mask !== '00000000') continue;
    if (!(parseInt(flags, 16) & 0x2)) continue;
    const value = parseInt(metric, 10);
    const weight = Number.isNaN(value) ? 0 : value;
    if (!best || weight < best.weight) best = { iface, weight };
  }
  return best ? best.iface : null;
}

function pickNetIface(devices) {
  const route = readDefaultRouteIface();
  if (route && devices.has(route)) {
    netIfaceCache = route;
    return route;
  }
  if (netIfaceCache && devices.has(netIfaceCache)) return netIfaceCache;

  let busiest = null;
  for (const [name, counters] of devices) {
    if (name === 'lo') continue;
    const total = counters.rx + counters.tx;
    if (!busiest || total > busiest.total) busiest = { name, total };
  }
  netIfaceCache = busiest ? busiest.name : null;
  return netIfaceCache;
}

function sampleNetwork(now) {
  const devices = readNetDev();
  const iface = pickNetIface(devices);
  if (!iface) {
    netPrev = null;
    netRate = { down: 0, up: 0, ready: false };
    return { iface: null, down: 0, up: 0, ready: false, rxTotal: 0, txTotal: 0 };
  }

  const current = devices.get(iface);
  if (!netPrev || netPrev.iface !== iface) {
    // 首次采样或刚切换网卡：没有基线，先记下计数器，下一次才有速率
    netPrev = { iface, rx: current.rx, tx: current.tx, at: now };
    netRate = { down: 0, up: 0, ready: false };
  } else {
    const seconds = (now - netPrev.at) / 1000;
    const deltaRx = current.rx - netPrev.rx;
    const deltaTx = current.tx - netPrev.tx;
    // 两次采样间隔过短（展开面板会立即补一帧）时沿用上一次速率，避免图表掉到 0
    if (seconds > 0.05 && deltaRx >= 0 && deltaTx >= 0) {
      netRate = { down: deltaRx / seconds, up: deltaTx / seconds, ready: true };
    }
    netPrev = { iface, rx: current.rx, tx: current.tx, at: now };
  }

  return {
    iface,
    down: netRate.down,
    up: netRate.up,
    ready: netRate.ready,
    rxTotal: current.rx,
    txTotal: current.tx,
  };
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

function hashColor(key) {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  return Math.abs(hash) % 8;
}

/**
 * 按“应用”聚合进程：同一个应用的主进程、渲染进程、辅助进程、容器内进程
 * 会合并成一行，RSS 相加。返回 top N。
 */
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
    const exe = readExe(pid);
    const argv = parseCmdline(pid);
    const cgroup = readText(path.join(PROC, pid, 'cgroup'));
    const app = resolveApp(pid, { comm, exe, argv, cgroup }, { locale, selfExe: SELF_EXE });

    let group = groups.get(app.key);
    if (!group) {
      group = {
        key: app.key,
        name: app.name,
        kind: app.kind,
        iconRef: app.iconRef,
        iconRefs: app.iconRefs,
        iconBundled: app.iconBundled,
        root: app.root,
        rss: 0,
        count: 0,
        color: hashColor(app.key),
        pids: [],
      };
      groups.set(app.key, group);
    }
    group.rss += rss;
    group.count += 1;
    group.pids.push({ pid: Number(pid), rss });
    totalRss += rss;
    processCount += 1;
  }

  const sorted = [...groups.values()].sort((a, b) => b.rss - a.rss);
  const maxRss = sorted.length ? sorted[0].rss : 1;
  const processes = sorted.slice(0, limit).map((group) => ({
    key: group.key,
    name: group.name,
    kind: group.kind,
    rss: group.rss,
    count: group.count,
    color: group.color,
    bar: Math.max(2, Math.round((group.rss / maxRss) * 100)),
    iconRef: group.iconRef,
    iconRefs: group.iconRefs,
    iconBundled: group.iconBundled,
    root: group.root,
    pids: group.pids,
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
  const at = Date.now();
  const mem = sampleMeminfo();
  const psi = readPsi();
  const pressure = pickPressure(mem.percent, psi);
  const result = {
    at,
    mem,
    psi,
    pressure,
    tempC: readCpuTemp(),
    net: sampleNetwork(at),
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
