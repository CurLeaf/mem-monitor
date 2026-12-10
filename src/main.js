'use strict';

const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, screen, globalShortcut } = require('electron');
const fs = require('fs');
const path = require('path');
const { sample } = require('./metrics');
const { normalizeLocale, translate, LOCALES } = require('./locales');
const { resolveAppIcon } = require('./icons');
const { scanTmpfs, cleanTmpfs } = require('./tmpfs');
const autostart = require('./autostart');

const ROOT = path.join(__dirname, '..');

// Older builds used the Chinese product name for the userData folder. Carry
// settings over to the English folder on first launch so existing users keep
// their position, size and preferences.
(function migrateUserData() {
  try {
    const legacy = path.join(app.getPath('appData'), '内存监控');
    const current = app.getPath('userData');
    const legacyConfig = path.join(legacy, 'config.json');
    const currentConfig = path.join(current, 'config.json');
    if (legacy !== current && fs.existsSync(legacyConfig) && !fs.existsSync(currentConfig)) {
      fs.mkdirSync(current, { recursive: true });
      fs.copyFileSync(legacyConfig, currentConfig);
    }
  } catch {
    // A failed migration must never block startup.
  }
})();

const ANCHOR = { right: 16, top: 12 };
// 窗体内留给阴影的非对称留白：大模糊 + 负扩散，需要更宽的扩散空间
const INSETS = {
  // 收起态是横向胶囊：四边等宽留白，阴影才有地方画
  collapsed: { top: 16, right: 16, bottom: 16, left: 16 },
  expanded: { top: 12, right: 16, bottom: 56, left: 34 },
};
const HISTORY_LEN = 60;
// 窗口不是「弹开」，而是带着卡片一起长大：曲线两端都收得住，时长给足，
// 具体每一帧由渲染层的 rAF 推动（见 startBoundsAnim）。
const ANIM_MS = { expand: 300, collapse: 230 };

const CARD_SIZE = {
  expanded: { w: 378, h: 748 },
};

const PILL_BASE = { w: 132, h: 58 };
const PILL_SCALE_DEFAULT = 1.2;
const PILL_SCALE_MIN = 1;
const PILL_SCALE_MAX = 1.6;

function pillScale() {
  const value = Number(config.pillScale);
  if (!Number.isFinite(value)) return PILL_SCALE_DEFAULT;
  return Math.min(PILL_SCALE_MAX, Math.max(PILL_SCALE_MIN, value));
}

function collapsedCard() {
  const scale = pillScale();
  return { w: Math.round(PILL_BASE.w * scale), h: Math.round(PILL_BASE.h * scale) };
}

function cardFor(nextMode) {
  return nextMode === 'expanded' ? CARD_SIZE.expanded : collapsedCard();
}

// Wayland 下必须走 XWayland（由 bin/mem-monitor 设置 ELECTRON_OZONE_PLATFORM_HINT），
// 否则合成器会忽略 setBounds，窗口无法固定在右上角。
if (
  process.env.XDG_SESSION_TYPE === 'wayland' &&
  process.env.ELECTRON_OZONE_PLATFORM_HINT !== 'x11' &&
  !process.argv.includes('--ozone-platform=x11')
) {
  console.warn('Tip: start via `npm start` or `bin/mem-monitor` to enable XWayland window positioning.');
}

// 这台机器的 GPU 进程会因 nvidia/mesa 驱动崩溃，2D 小组件用软件渲染更稳。
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('enable-transparent-visuals');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

const DEBUG = process.env.MEM_MONITOR_DEBUG === '1';
function debugLog(...args) {
  if (DEBUG) console.log('[mem-monitor]', ...args);
}
if (DEBUG) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.MEM_MONITOR_DEBUG_PORT || '9222');
}

let win = null;
let tray = null;
let mode = 'collapsed';
let tickTimer = null;
let lastStats = null;
let quitting = false;
let drag = null;
let boundsAnim = null;
let boundsSeq = 0;
let locale = 'en-US';

const history = { usage: [], cache: [], netDown: [], netUp: [] };
const processIcons = new Map();

const config = {
  autoCollapse: true,
  alertEnabled: true,
  showSystemServices: false,
  refreshSeconds: 1,
  // 悬浮球缩放比例（1 ~ 1.6），默认比原始尺寸略大
  pillScale: PILL_SCALE_DEFAULT,
  // 悬浮球卡片右上角的屏幕坐标；-1 表示使用默认右上角
  anchorRight: -1,
  anchorTop: -1,
  // 一键清理时需要保留的应用 key
  protectedApps: [],
};

const MAX_PROTECTED_APPS = 200;

function sanitizeProtectedApps(value) {
  const out = [];
  for (const item of Array.isArray(value) ? value : []) {
    if (typeof item !== 'string') continue;
    const key = item.trim().slice(0, 120);
    if (!key || out.includes(key)) continue;
    out.push(key);
    if (out.length >= MAX_PROTECTED_APPS) break;
  }
  return out;
}

function T(key, vars) {
  return translate(locale, key, vars);
}

function i18nPayload() {
  return {
    locale,
    dict: LOCALES[locale],
  };
}

function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function loadConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
    for (const key of Object.keys(config)) {
      if (typeof raw[key] === typeof config[key]) config[key] = raw[key];
    }
  } catch {
    // 首次运行没有配置文件
  }
  config.protectedApps = sanitizeProtectedApps(config.protectedApps);
  config.pillScale = pillScale();
}

function saveConfig() {
  try {
    fs.mkdirSync(path.dirname(configPath()), { recursive: true });
    fs.writeFileSync(configPath(), `${JSON.stringify(config, null, 2)}\n`);
  } catch (error) {
    console.error('Failed to save config:', error);
  }
}

function normalizeAnchor(anchor) {
  const area = screen.getPrimaryDisplay().workArea;
  const card = collapsedCard();
  const inset = INSETS.collapsed;
  const minRight = area.x + inset.left + card.w;
  const maxRight = area.x + area.width - inset.right;
  const minTop = area.y + inset.top;
  const maxTop = area.y + area.height - inset.bottom - card.h;
  return {
    right: Math.min(maxRight, Math.max(minRight, Math.round(anchor.right))),
    top: Math.min(maxTop, Math.max(minTop, Math.round(anchor.top))),
  };
}

function getAnchor() {
  const area = screen.getPrimaryDisplay().workArea;
  const fallback = {
    right: area.x + area.width - ANCHOR.right,
    top: area.y + ANCHOR.top,
  };
  if (
    Number.isFinite(config.anchorRight) &&
    Number.isFinite(config.anchorTop) &&
    config.anchorRight > 0 &&
    config.anchorTop > 0
  ) {
    return normalizeAnchor({ right: config.anchorRight, top: config.anchorTop });
  }
  return normalizeAnchor(fallback);
}

function collapsedBounds(anchor) {
  const card = collapsedCard();
  const inset = INSETS.collapsed;
  return {
    x: anchor.right - card.w - inset.left,
    y: anchor.top - inset.top,
    width: card.w + inset.left + inset.right,
    height: card.h + inset.top + inset.bottom,
  };
}

function expandedBounds(anchor) {
  const area = screen.getPrimaryDisplay().workArea;
  const card = CARD_SIZE.expanded;
  const inset = INSETS.expanded;
  const pill = collapsedCard();

  // 优先让面板右上角与悬浮球右上角对齐；左侧放不下时改为向右展开
  let left = anchor.right - card.w;
  if (left - inset.left < area.x) left = anchor.right - pill.w;
  left = Math.min(Math.max(left, area.x + inset.left), area.x + area.width - inset.right - card.w);

  // 下方放不下时以上方展开（面板底部对齐悬浮球底部）
  let top = anchor.top;
  if (top + card.h > area.y + area.height - inset.bottom) top = anchor.top + pill.h - card.h;
  top = Math.min(Math.max(top, area.y + inset.top), area.y + area.height - inset.bottom - card.h);

  return {
    x: Math.round(left - inset.left),
    y: Math.round(top - inset.top),
    width: card.w + inset.left + inset.right,
    height: card.h + inset.top + inset.bottom,
  };
}

function boundsFor(nextMode) {
  const anchor = getAnchor();
  return nextMode === 'expanded' ? expandedBounds(anchor) : collapsedBounds(anchor);
}

function cancelBoundsAnim() {
  if (boundsAnim) {
    clearTimeout(boundsAnim.guard);
    boundsAnim = null;
  }
}

function finishBoundsAnim(reason = 'external') {
  if (!boundsAnim) return;
  const { target, done } = boundsAnim;
  debugLog('bounds anim done', boundsAnim.seq, reason);
  cancelBoundsAnim();
  if (win && !win.isDestroyed()) win.setBounds(target, false);
  if (done) done();
}

// 两侧都收得住的缓动：起步不窜、收尾不硬，观感更像「长大」而不是「弹开」
const easeInOutSine = (t) => (1 - Math.cos(Math.PI * t)) / 2;

// 窗口尺寸交给渲染层按 rAF 逐帧推进：一次合成只改一次 bounds，
// 步长跟着屏幕刷新走，不会因为主进程定时器和 vsync 错拍而忽快忽慢。
// 主进程只记下起点/终点，并留一个保险超时，防止渲染层没有帧时卡在半路。
function startBoundsAnim(target, duration, done) {
  cancelBoundsAnim();
  if (!win || win.isDestroyed()) return 0;
  if (duration <= 0) {
    win.setBounds(target, false);
    // 让调用方先把 anim 事件发出去，再把 idle 补上，顺序才对
    if (done) setImmediate(done);
    return 0;
  }
  const seq = ++boundsSeq;
  debugLog('bounds anim start', seq, duration);
  boundsAnim = {
    seq,
    start: win.getBounds(),
    target,
    done,
    guard: setTimeout(() => {
      if (boundsAnim && boundsAnim.seq === seq) finishBoundsAnim('guard');
    }, duration + 800),
  };
  return seq;
}

function applyBoundsProgress(seq, progress) {
  if (!boundsAnim || boundsAnim.seq !== seq) return;
  if (!win || win.isDestroyed()) {
    cancelBoundsAnim();
    return;
  }
  const value = Number(progress);
  const p = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
  const eased = easeInOutSine(p);
  const { start, target } = boundsAnim;
  win.setBounds(
    {
      x: Math.round(start.x + (target.x - start.x) * eased),
      y: Math.round(start.y + (target.y - start.y) * eased),
      width: Math.round(start.width + (target.width - start.width) * eased),
      height: Math.round(start.height + (target.height - start.height) * eased),
    },
    false
  );
  if (p >= 1) finishBoundsAnim('progress');
}

function persistAnchor() {
  if (!win || win.isDestroyed()) return;
  const [x, y] = win.getPosition();
  const card = cardFor(mode);
  const inset = INSETS[mode];
  const anchor = normalizeAnchor({ right: x + inset.left + card.w, top: y + inset.top });
  config.anchorRight = anchor.right;
  config.anchorTop = anchor.top;
  saveConfig();
}

function resetAnchor() {
  finishBoundsAnim();
  config.anchorRight = -1;
  config.anchorTop = -1;
  saveConfig();
  if (win && !win.isDestroyed()) win.setBounds(boundsFor(mode), false);
  refreshTrayMenu();
}

function startDrag() {
  if (!win || win.isDestroyed()) return;
  finishBoundsAnim();
  const [winX, winY] = win.getPosition();
  drag = { winX, winY, active: false };
  debugLog('drag-start at', winX, winY);
}

function moveDragTo(dx, dy) {
  if (!drag || !win || win.isDestroyed()) return;
  if (!drag.active && Math.hypot(dx, dy) < 4) return;
  if (!drag.active) debugLog('drag activated');
  drag.active = true;
  const area = screen.getPrimaryDisplay().workArea;
  const [w, h] = win.getSize();
  const nextX = Math.min(Math.max(drag.winX + dx, area.x), area.x + area.width - w);
  const nextY = Math.min(Math.max(drag.winY + dy, area.y), area.y + area.height - h);
  win.setPosition(Math.round(nextX), Math.round(nextY), false);
}

function stopDrag(persist) {
  if (!drag) return false;
  const wasActive = drag.active;
  drag = null;
  debugLog('drag-end persist=', persist, 'active=', wasActive);
  if (persist && wasActive) persistAnchor();
  return wasActive;
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function pinToAllWorkspaces() {
  if (!win || win.isDestroyed()) return;
  try {
    // 必须在窗口 map 之后调用，否则 Mutter 会忽略工作区设置
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch {
    // 某些窗口管理器不支持
  }
  try {
    win.setAlwaysOnTop(true, 'screen-saver');
  } catch {
    // 忽略
  }
}

function setMode(nextMode, { focus = true } = {}) {
  if (!win || win.isDestroyed()) return;
  if (nextMode !== 'collapsed' && nextMode !== 'expanded') return;
  if (drag) stopDrag(false);
  debugLog('setMode', nextMode, 'focused=', win.isFocused());
  const changed = nextMode !== mode;
  if (!changed) {
    if (nextMode === 'expanded' && focus) {
      win.show();
      win.focus();
    }
    return;
  }
  cancelBoundsAnim();
  const target = boundsFor(nextMode);
  mode = nextMode;
  refreshTrayMenu();

  if (nextMode === 'expanded') {
    // 先让渲染层藏好内容并开始逐帧回报，再切布局，避免中间帧露出被压扁的内容
    const seq = startBoundsAnim(target, ANIM_MS.expand, () => send('anim', { type: 'idle' }));
    send('anim', { type: 'expand', seq, duration: ANIM_MS.expand });
    send('mode', 'expanded');
    if (focus) {
      win.show();
      win.focus();
    } else {
      win.showInactive();
    }
    tick();
  } else {
    // 收起时先保留面板内容，等窗口缩到悬浮球大小再切换布局
    const seq = startBoundsAnim(target, ANIM_MS.collapse, () => {
      send('mode', 'collapsed');
      send('anim', { type: 'idle' });
    });
    send('anim', { type: 'collapse', seq, duration: ANIM_MS.collapse });
  }
}

function toggleMode() {
  setMode(mode === 'expanded' ? 'collapsed' : 'expanded');
}

function formatTrayTip(stats) {
  if (!stats) return T('app.name');
  const percent = stats.mem.percent.toFixed(0);
  const used = (stats.mem.used / 1024 ** 3).toFixed(1);
  const total = (stats.mem.total / 1024 ** 3).toFixed(0);
  return T('tray.tip', {
    percent,
    used,
    total,
    state: T(`pressure.${stats.pressure.level}`),
  });
}

function cachedIcons() {
  const map = {};
  for (const [key, dataUrl] of processIcons) {
    if (dataUrl) map[key] = dataUrl;
  }
  return map;
}

function publishIcons(processes) {
  const fresh = {};
  let hasNew = false;
  for (const proc of processes || []) {
    if (!proc || !proc.key || processIcons.has(proc.key)) continue;
    const dataUrl = resolveAppIcon(proc);
    processIcons.set(proc.key, dataUrl);
    if (dataUrl) {
      fresh[proc.key] = dataUrl;
      hasNew = true;
    }
  }
  if (hasNew) send('icons', fresh);
}

function tick() {
  if (!win || win.isDestroyed()) return;
  const stats = sample({ withProcesses: mode === 'expanded', locale });
  // 标注每个应用实际可结束的进程数，界面据此禁用“结束”按钮
  if (stats.processes.length) {
    const own = ownProcessTree();
    for (const group of stats.processes) {
      group.killable = killablePids(group, own).length;
    }
  }
  stats.mode = mode;
  stats.config = { ...config };

  const usageValue = Number(stats.mem.percent.toFixed(1));
  const cacheValue = Number(stats.mem.cachePercent.toFixed(1));
  const netDownValue = stats.net && stats.net.ready ? Math.round(stats.net.down) : 0;
  const netUpValue = stats.net && stats.net.ready ? Math.round(stats.net.up) : 0;
  if (history.usage.length === 0) {
    // 首次采样时铺满 60 个点，打开面板即可看到完整的趋势基线
    history.usage = Array(HISTORY_LEN).fill(usageValue);
    history.cache = Array(HISTORY_LEN).fill(cacheValue);
    history.netDown = Array(HISTORY_LEN).fill(netDownValue);
    history.netUp = Array(HISTORY_LEN).fill(netUpValue);
  } else {
    history.usage.push(usageValue);
    history.cache.push(cacheValue);
    history.netDown.push(netDownValue);
    history.netUp.push(netUpValue);
    while (history.usage.length > HISTORY_LEN) {
      history.usage.shift();
      history.cache.shift();
      history.netDown.shift();
      history.netUp.shift();
    }
  }
  stats.history = {
    usage: history.usage.slice(),
    cache: history.cache.slice(),
    netDown: history.netDown.slice(),
    netUp: history.netUp.slice(),
  };

  lastStats = stats;
  send('stats', stats);
  if (mode === 'expanded' && stats.processes.length) {
    setImmediate(() => publishIcons(stats.processes));
  }
  if (tray) tray.setToolTip(formatTrayTip(stats));
}

function startTicker() {
  if (tickTimer) clearInterval(tickTimer);
  const period = Math.max(1, Number(config.refreshSeconds) || 1) * 1000;
  tickTimer = setInterval(tick, period);
  tick();
  // 第一次扫进程要 100ms 左右（/proc 与图标都是冷的）。启动后先在后台付掉这笔钱，
  // 之后再展开就不用让窗口动画等它。
  setTimeout(warmProcessScan, 1500);
}

let processWarmed = false;

// 只是把 /proc 和进程图标读热，结果不参与界面
function warmProcessScan() {
  if (processWarmed) return;
  processWarmed = true;
  try {
    const startedAt = performance.now();
    sample({ withProcesses: true, locale });
    debugLog('process warm ms', (performance.now() - startedAt).toFixed(1));
  } catch {
    // 预热失败不影响功能
  }
}

function autostartEnabled() {
  return autostart.isEnabled();
}

function setAutostart(enabled) {
  if (!enabled) {
    autostart.disable();
    refreshTrayMenu();
    return;
  }
  try {
    autostart.enable({
      name: T('app.name'),
      comment: T('autostart.comment'),
      execPath: process.execPath,
      appPath: app.getAppPath(),
    });
  } catch (error) {
    console.error('Failed to write autostart entry:', error);
  }
  refreshTrayMenu();
}

function refreshTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: mode === 'expanded' ? T('tray.collapse') : T('tray.open'),
        click: () => toggleMode(),
      },
      { label: T('tray.reset'), click: () => resetAnchor() },
      { type: 'separator' },
      { label: T('tray.quit'), click: () => app.quit() },
    ])
  );
}

function updateConfig(key, value) {
  if (!(key in config)) return config;
  if (key === 'protectedApps') {
    if (!Array.isArray(value)) return config;
    config.protectedApps = sanitizeProtectedApps(value);
  } else {
    if (typeof config[key] !== typeof value) return config;
    config[key] = value;
  }
  if (key === 'pillScale') config.pillScale = pillScale();
  saveConfig();
  send('config', { ...config });
  if (key === 'pillScale' && win && !win.isDestroyed()) {
    // 尺寸变化后立刻按新尺寸重排窗口，保持右上角锚点不动
    finishBoundsAnim();
    win.setBounds(boundsFor(mode), false);
  }
  refreshTrayMenu();
  return config;
}

// ---- 进程结束 / 一键清理 ----

const USER_UID = typeof process.getuid === 'function' ? process.getuid() : null;
let terminating = false;

// 这些进程属于桌面会话本身，任何情况下都不允许由清理功能结束
const CRITICAL_COMMS = new Set([
  'systemd',
  'systemd-journald',
  'systemd-logind',
  'systemd-oomd',
  'gnome-shell',
  'mutter-x11-fram',
  'gnome-session',
  'gnome-session-binary',
  'dbus-daemon',
  'dbus-broker',
  'dbus-broker-launch',
  'xwayland',
  'xorg',
  'kwin_wayland',
  'kwin_x11',
  'plasmashell',
  'pipewire',
  'pipewire-pulse',
  'wireplumber',
  'xdg-desktop-portal',
  'dconf-service',
  'gvfsd',
  'at-spi-bus-launcher',
  'at-spi2-registryd',
  'ibus-daemon',
  'fcitx5',
  'pulseaudio',
]);

const CRITICAL_PREFIXES = [
  'systemd',
  'gnome-shell',
  'mutter',
  'gnome-remote-de',
  'xdg-desktop-portal',
  'xdg-desktop-por',
  'gvfsd',
  'at-spi',
  'dbus-',
  'pipewire',
  'wireplumber',
  'kwin',
  'plasma',
  'ibus',
  'fcitx',
  'dconf',
];

function readComm(pid) {
  try {
    return fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim().toLowerCase();
  } catch {
    return '';
  }
}

function pidUid(pid) {
  try {
    return fs.statSync(`/proc/${pid}`).uid;
  } catch {
    return -1;
  }
}

function procPpid(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const end = stat.lastIndexOf(')');
    const fields = stat.slice(end + 2).split(' ');
    return Number(fields[1]) || 0;
  } catch {
    return 0;
  }
}

// 自己的主进程、祖先进程（如 bin/mem-monitor 的启动器）以及同一 Electron 可执行文件的
// 所有子进程都不能被杀，否则窗口会跟着退出。
function ownProcessTree() {
  const own = new Set([process.pid]);
  let pid = process.pid;
  for (let depth = 0; depth < 16; depth++) {
    const parent = procPpid(pid);
    if (!parent || parent <= 1 || own.has(parent)) break;
    own.add(parent);
    pid = parent;
  }
  return own;
}

function isOwnPid(pid, own) {
  if (own.has(pid)) return true;
  try {
    const exe = fs.readlinkSync(`/proc/${pid}/exe`);
    return exe === process.execPath || exe === `${process.execPath} (deleted)`;
  } catch {
    return false;
  }
}

function isCriticalComm(comm) {
  if (!comm) return true;
  if (CRITICAL_COMMS.has(comm)) return true;
  return CRITICAL_PREFIXES.some((prefix) => comm.startsWith(prefix));
}

// 桌面会话单元下的进程（gnome-shell 的 gjs / bwrap / 图片加载器等）即使 comm
// 不在关键进程名单里也不能结束，否则会连桌面一起拆掉
const SESSION_UNIT_RE = /(?:org\.gnome\.Shell@|gnome-session@|gnome-shell\.service)/;

function inDesktopSessionUnit(pid) {
  try {
    return SESSION_UNIT_RE.test(fs.readFileSync(`/proc/${pid}/cgroup`, 'utf8'));
  } catch {
    return false;
  }
}

function killablePids(group, own) {
  const targets = [];
  if (!Array.isArray(group.pids)) return targets;
  for (const entry of group.pids) {
    const pid = Number(entry && typeof entry === 'object' ? entry.pid : entry);
    const rss = Number(entry && typeof entry === 'object' ? entry.rss : 0) || 0;
    if (!Number.isInteger(pid) || pid <= 1) continue;
    if (USER_UID !== null && pidUid(pid) !== USER_UID) continue;
    if (isOwnPid(pid, own)) continue;
    if (isCriticalComm(readComm(pid))) continue;
    if (inDesktopSessionUnit(pid)) continue;
    targets.push({ pid, rss });
  }
  return targets;
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error && error.code === 'EPERM';
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function terminateGroups(groups) {
  if (terminating) return { ok: false, reason: 'busy' };
  terminating = true;
  try {
    const own = ownProcessTree();
    const signaled = [];
    for (const group of groups) {
      if (!group || typeof group.key !== 'string') continue;
      for (const target of killablePids(group, own)) {
        try {
          process.kill(target.pid, 'SIGTERM');
          signaled.push({ ...target, group: group.key });
        } catch {
          // 进程可能在采样后已经退出
        }
      }
    }
    if (!signaled.length) return { ok: false, reason: 'none' };

    // 给应用一点时间优雅退出，再统计实际结束的进程和释放的内存
    await wait(1200);
    const ended = signaled.filter((target) => !pidAlive(target.pid));
    const groupsEnded = new Set(ended.map((target) => target.group));
    return {
      ok: true,
      signaled: signaled.length,
      ended: ended.length,
      pending: signaled.length - ended.length,
      groups: groupsEnded.size,
      bytes: ended.reduce((sum, target) => sum + target.rss, 0),
    };
  } finally {
    terminating = false;
  }
}

function refreshAfterTerminate() {
  setTimeout(tick, 250);
  setTimeout(tick, 1600);
}

async function killProcessGroup(key) {
  if (typeof key !== 'string' || !key) return { ok: false, reason: 'invalid' };
  if (config.protectedApps.includes(key)) return { ok: false, reason: 'locked' };
  if (!lastStats || !Array.isArray(lastStats.processes)) return { ok: false, reason: 'none' };
  const group = lastStats.processes.find((proc) => proc.key === key);
  if (!group) return { ok: false, reason: 'none' };
  if (group.killable === 0) return { ok: false, reason: 'denied' };
  const result = await terminateGroups([group]);
  if (result.ok) refreshAfterTerminate();
  return result;
}

async function cleanProcesses() {
  const groups = (lastStats && Array.isArray(lastStats.processes) ? lastStats.processes : []).filter(
    (group) => group && !config.protectedApps.includes(group.key)
  );
  if (!groups.length) return { ok: false, reason: 'none' };
  const result = await terminateGroups(groups);
  if (result.ok) refreshAfterTerminate();
  return result;
}

function createTray() {
  try {
    const image = nativeImage.createFromPath(path.join(ROOT, 'assets', 'tray.png'));
    tray = new Tray(image);
    tray.setToolTip(T('app.name'));
    refreshTrayMenu();
    tray.on('click', () => toggleMode());
  } catch (error) {
    console.error('Failed to create tray icon (GNOME may need the AppIndicator extension):', error);
  }
}

function createWindow() {
  win = new BrowserWindow({
    ...boundsFor('collapsed'),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    // skipTaskbar 在 Linux 上是空操作，用 toolbar 窗口类型让 Mutter 不把窗口算进 Dock / 任务栏
    type: 'toolbar',
    alwaysOnTop: true,
    show: false,
    hasShadow: false,
    acceptFirstMouse: true,
    icon: path.join(ROOT, 'assets', 'icon.png'),
    title: T('app.name'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  win.on('show', () => setTimeout(pinToAllWorkspaces, 60));

  const tab = process.env.MEM_MONITOR_TAB;
  const params = new URLSearchParams();
  if (tab) params.set('tab', tab);
  if (DEBUG) params.set('debug', '1');
  const search = params.toString();
  win.loadFile(
    path.join(__dirname, 'renderer', 'index.html'),
    search ? { search: `?${search}` } : undefined
  );

  if (DEBUG) {
    win.webContents.on('console-message', (event) => {
      console.log('[renderer]', event.message);
    });
    win.on('focus', () => debugLog('window focus'));
    win.on('blur', () => debugLog('window blur'));
    win.webContents.on('did-finish-load', () => debugLog('did-finish-load'));
  }

  win.once('ready-to-show', () => {
    win.showInactive();
    setTimeout(pinToAllWorkspaces, 60);
    startTicker();
  });

  win.on('blur', () => {
    if (mode !== 'expanded' || !config.autoCollapse) return;
    setTimeout(() => {
      if (mode !== 'expanded' || !win || win.isDestroyed()) return;
      if (win.isFocused() || win.webContents.isDevToolsOpened()) return;
      setMode('collapsed', { focus: false });
    }, 140);
  });

  win.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    setMode('collapsed', { focus: false });
  });

  win.webContents.on('did-finish-load', () => {
    send('i18n', i18nPayload());
    if (lastStats) send('stats', lastStats);
    send('mode', mode);
    send('config', { ...config });
    const icons = cachedIcons();
    if (Object.keys(icons).length) send('icons', icons);
  });

  const reapplyBounds = () => {
    finishBoundsAnim();
    if (win && !win.isDestroyed()) win.setBounds(boundsFor(mode), false);
  };
  screen.on('display-metrics-changed', reapplyBounds);
  screen.on('display-added', reapplyBounds);
  screen.on('display-removed', reapplyBounds);

  if (process.env.MEM_MONITOR_SNAPSHOT) runSnapshot();
}

function runSnapshot() {
  win.webContents.once('did-finish-load', () => {
    setTimeout(() => {
      if (process.env.MEM_MONITOR_MODE === 'collapsed') {
        setMode('collapsed', { focus: false });
      } else {
        setMode('expanded', { focus: false });
      }
      setTimeout(async () => {
        try {
          const image = await win.webContents.capturePage();
          fs.writeFileSync(process.env.MEM_MONITOR_SNAPSHOT, image.toPNG());
          console.log('snapshot written:', process.env.MEM_MONITOR_SNAPSHOT);
        } catch (error) {
          console.error('snapshot failed:', error);
        }
        if (process.env.MEM_MONITOR_SNAPSHOT_EXIT === '1') app.quit();
      }, 1800);
    }, 1200);
  });
}

ipcMain.on('set-mode', (_event, nextMode, focus) => {
  setMode(nextMode, { focus: focus !== false });
});

// 渲染层每帧回报一次展开/收起进度，主进程据此改窗口尺寸
ipcMain.on('anim-progress', (_event, payload) => {
  if (!payload || typeof payload !== 'object') return;
  applyBoundsProgress(payload.seq, payload.progress);
});

ipcMain.on('drag-start', () => startDrag());
ipcMain.on('drag-move', (_event, dx, dy) => moveDragTo(Number(dx) || 0, Number(dy) || 0));
ipcMain.on('drag-end', (_event, dragged) => stopDrag(Boolean(dragged)));

ipcMain.handle('get-stats', () => lastStats);
ipcMain.handle('get-config', () => ({ ...config }));
ipcMain.handle('get-i18n', () => i18nPayload());
ipcMain.handle('set-config', (_event, key, value) => updateConfig(key, value));
ipcMain.handle('get-autostart', () => autostartEnabled());
ipcMain.handle('set-autostart', (_event, enabled) => {
  setAutostart(Boolean(enabled));
  return autostartEnabled();
});
ipcMain.handle('kill-process', (_event, key) => killProcessGroup(key));
ipcMain.handle('clean-processes', () => cleanProcesses());

// 面板「安全清理」：先扫描再确认，删除的是 tmpfs 上无人占用的悬挂文件，不结束任何应用。
ipcMain.handle('scan-tmpfs', () => {
  try {
    const scan = scanTmpfs();
    return { ok: true, count: scan.count, bytes: scan.bytes };
  } catch (error) {
    console.error('tmpfs scan failed:', error.message);
    return { ok: false, reason: 'error' };
  }
});

ipcMain.handle('clean-tmpfs', () => {
  try {
    const result = cleanTmpfs();
    refreshAfterTerminate();
    return { ok: true, removed: result.removed, bytes: result.bytes, refused: result.refused };
  } catch (error) {
    console.error('tmpfs clean failed:', error.message);
    return { ok: false, reason: 'error' };
  }
});

app.on('second-instance', () => {
  setMode('expanded');
});

app.whenReady().then(() => {
  loadConfig();
  locale = normalizeLocale(app.getLocale());
  createWindow();
  createTray();
  globalShortcut.register('CommandOrControl+Shift+M', toggleMode);
});

app.on('before-quit', () => {
  quitting = true;
  if (tickTimer) clearInterval(tickTimer);
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  // 常驻应用：窗口隐藏/销毁后也不退出，退出由托盘菜单控制
});
