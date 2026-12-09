'use strict';

const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, screen, globalShortcut } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { sample } = require('./metrics');
const { resolveLocale, translate, LOCALES } = require('./locales');
const { resolveProcessIcon } = require('./icons');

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
  collapsed: { top: 12, right: 16, bottom: 40, left: 28 },
  expanded: { top: 12, right: 16, bottom: 56, left: 34 },
};
const HISTORY_LEN = 60;
const ANIM_MS = { expand: 220, collapse: 180 };

const CARD_SIZE = {
  expanded: { w: 378, h: 748 },
};

const PILL_BASE = { w: 104, h: 38 };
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
let locale = 'en-US';

const history = { usage: [], cache: [] };
const processIcons = new Map();

const config = {
  autoCollapse: true,
  alertEnabled: true,
  refreshSeconds: 1,
  // 悬浮球缩放比例（1 ~ 1.6），默认比原始尺寸略大
  pillScale: PILL_SCALE_DEFAULT,
  // 悬浮球卡片右上角的屏幕坐标；-1 表示使用默认右上角
  anchorRight: -1,
  anchorTop: -1,
  // 'auto' 跟随系统语言，或使用 LOCALES 中的语言代码
  language: 'auto',
};

function T(key, vars) {
  return translate(locale, key, vars);
}

function i18nPayload() {
  const systemLocale = app.getLocale();
  return {
    locale,
    systemLocale,
    preference: config.language,
    supported: Object.keys(LOCALES),
    dict: LOCALES[locale],
  };
}

function applyLanguage() {
  locale = resolveLocale(config.language, app.getLocale());
  if (win && !win.isDestroyed()) win.setTitle(T('app.name'));
  if (tray) tray.setToolTip(formatTrayTip(lastStats));
  refreshTrayMenu();
  send('i18n', i18nPayload());
  if (lastStats) tick();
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
    clearInterval(boundsAnim.timer);
    boundsAnim = null;
  }
}

function finishBoundsAnim() {
  if (!boundsAnim) return;
  const { target, done } = boundsAnim;
  cancelBoundsAnim();
  if (win && !win.isDestroyed()) win.setBounds(target, false);
  if (done) done();
}

const easeOutCubic = (t) => 1 - (1 - t) ** 3;
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

function animateBounds(target, duration, easing, done) {
  cancelBoundsAnim();
  if (!win || win.isDestroyed()) return;
  if (duration <= 0) {
    win.setBounds(target, false);
    if (done) done();
    return;
  }
  const start = win.getBounds();
  const startedAt = Date.now();
  boundsAnim = {
    target,
    done,
    timer: setInterval(() => {
      if (!win || win.isDestroyed()) {
        cancelBoundsAnim();
        return;
      }
      const progress = Math.min(1, (Date.now() - startedAt) / duration);
      const eased = easing(progress);
      win.setBounds(
        {
          x: Math.round(start.x + (target.x - start.x) * eased),
          y: Math.round(start.y + (target.y - start.y) * eased),
          width: Math.round(start.width + (target.width - start.width) * eased),
          height: Math.round(start.height + (target.height - start.height) * eased),
        },
        false
      );
      if (progress >= 1) finishBoundsAnim();
    }, 12),
  };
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
    send('mode', 'expanded');
    send('anim', { type: 'expand' });
    if (focus) {
      win.show();
      win.focus();
    } else {
      win.showInactive();
    }
    animateBounds(target, ANIM_MS.expand, easeOutCubic, () => send('anim', { type: 'idle' }));
    tick();
  } else {
    // 收起时先保留面板内容，等窗口缩到悬浮球大小再切换布局
    send('anim', { type: 'collapse' });
    animateBounds(target, ANIM_MS.collapse, easeInOutCubic, () => {
      send('mode', 'collapsed');
      send('anim', { type: 'idle' });
    });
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
    const dataUrl = resolveProcessIcon(proc);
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
  stats.mode = mode;
  stats.config = { ...config };

  const usageValue = Number(stats.mem.percent.toFixed(1));
  const cacheValue = Number(stats.mem.cachePercent.toFixed(1));
  if (history.usage.length === 0) {
    // 首次采样时铺满 60 个点，打开面板即可看到完整的趋势基线
    history.usage = Array(HISTORY_LEN).fill(usageValue);
    history.cache = Array(HISTORY_LEN).fill(cacheValue);
  } else {
    history.usage.push(usageValue);
    history.cache.push(cacheValue);
    while (history.usage.length > HISTORY_LEN) {
      history.usage.shift();
      history.cache.shift();
    }
  }
  stats.history = {
    usage: history.usage.slice(),
    cache: history.cache.slice(),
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
}

function autostartFile() {
  return path.join(os.homedir(), '.config', 'autostart', 'mem-monitor.desktop');
}

function autostartEnabled() {
  return fs.existsSync(autostartFile());
}

function setAutostart(enabled) {
  const file = autostartFile();
  if (!enabled) {
    try {
      fs.unlinkSync(file);
    } catch {
      // 文件本来就不存在
    }
    refreshTrayMenu();
    return;
  }
  const entry = [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${T('app.name')}`,
    `Comment=${T('autostart.comment')}`,
    `Exec=env ELECTRON_OZONE_PLATFORM_HINT=x11 "${process.execPath}" "${app.getAppPath()}" --ozone-platform=x11`,
    'Terminal=false',
    'StartupNotify=false',
    'X-GNOME-Autostart-enabled=true',
    'X-GNOME-Autostart-Delay=3',
    '',
  ].join('\n');
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, entry);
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
      { type: 'separator' },
      { label: T('tray.quit'), click: () => app.quit() },
    ])
  );
}

function updateConfig(key, value) {
  if (!(key in config) || typeof config[key] !== typeof value) return config;
  config[key] = value;
  if (key === 'pillScale') config.pillScale = pillScale();
  saveConfig();
  send('config', { ...config });
  if (key === 'pillScale' && win && !win.isDestroyed()) {
    // 尺寸变化后立刻按新尺寸重排窗口，保持右上角锚点不动
    finishBoundsAnim();
    win.setBounds(boundsFor(mode), false);
  }
  refreshTrayMenu();
  if (key === 'language') applyLanguage();
  return config;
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

ipcMain.on('reset-position', () => resetAnchor());

ipcMain.on('refresh', () => tick());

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

app.on('second-instance', () => {
  setMode('expanded');
});

app.whenReady().then(() => {
  loadConfig();
  locale = resolveLocale(config.language, app.getLocale());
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
