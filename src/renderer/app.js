'use strict';

const api = window.memAPI;

const $ = (id) => document.getElementById(id);

const els = {
  body: document.body,
  pill: $('pill'),
  pillRing: $('pillRing'),
  pillPct: $('pillPct'),
  pillTrend: $('pillTrend'),
  pillPressureLabel: $('pillPressureLabel'),
  pillPsi: $('pillPsi'),
  pillCpu: $('pillCpu'),
  headSub: $('headSub'),
  panelHead: document.querySelector('.panel .head'),
  tabs: $('tabs'),
  tabInk: $('tabInk'),
  reclaimValue: $('reclaimValue'),
  reclaimUnit: $('reclaimUnit'),
  reclaimNote: $('reclaimNote'),
  reclaimRingArc: $('reclaimRingArc'),
  reclaimRingLocked: $('reclaimRingLocked'),
  reclaimShare: $('reclaimShare'),
  procMeta: $('procMeta'),
  btnServices: $('btnServices'),
  procList: $('procList'),
  statTemp: $('statTemp'),
  statUsed: $('statUsed'),
  statPct: $('statPct'),
  pressureLabel: $('pressureLabel'),
  pressureFill: $('pressureFill'),
  pressureDetail: $('pressureDetail'),
  chart: $('chart'),
  chartFoot: $('chartFoot'),
  netIface: $('netIface'),
  netDown: $('netDown'),
  netDownUnit: $('netDownUnit'),
  netUp: $('netUp'),
  netUpUnit: $('netUpUnit'),
  netFoot: $('netFoot'),
  netChart: $('netChart'),
  detailAvail: $('detailAvail'),
  detailSwap: $('detailSwap'),
  detailCache: $('detailCache'),
  optAlert: $('optAlert'),
  optAutoCollapse: $('optAutoCollapse'),
  optAutostart: $('optAutostart'),
  btnClean: $('btnClean'),
  btnSafeClean: $('btnSafeClean'),
  confirmBar: $('confirmBar'),
  confirmTitle: $('confirmTitle'),
  confirmDetail: $('confirmDetail'),
  confirmCancel: $('confirmCancel'),
  confirmOk: $('confirmOk'),
};

let stats = null;
let config = {
  autoCollapse: true,
  alertEnabled: true,
  showSystemServices: false,
  pillScale: 1.2,
  protectedApps: [],
};
let i18n = { locale: 'en-US', dict: {} };
let activeTab = 'clean';
let lastChartData = { usage: [], cache: [] };
let lastNetData = { down: [], up: [] };
const iconUrls = new Map();
let pendingAction = null;
let confirmTimer = 0;
let actionBusy = false;

function protectedKeys() {
  return new Set(Array.isArray(config.protectedApps) ? config.protectedApps : []);
}

const DRAG_THRESHOLD = 4;
const DEBUG = new URLSearchParams(window.location.search).has('debug');
const debug = (...args) => {
  if (DEBUG) console.log('[drag]', ...args);
};
let dragState = null;
let dragFrame = 0;

function createNumberFormat(locale) {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

let nf1 = createNumberFormat(i18n.locale);

function t(key, vars) {
  let template = i18n.dict[key];
  if (template == null) return key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match
  );
}

function applyStaticI18n() {
  document.documentElement.lang = i18n.locale;
  document.title = t('app.name');
  for (const node of document.querySelectorAll('[data-i18n]')) {
    node.textContent = t(node.dataset.i18n);
  }
  for (const node of document.querySelectorAll('[data-i18n-title]')) {
    node.title = t(node.dataset.i18nTitle);
  }
  for (const node of document.querySelectorAll('[data-i18n-aria]')) {
    node.setAttribute('aria-label', t(node.dataset.i18nAria));
  }
}

function applyI18n(payload) {
  if (!payload || !payload.locale) return;
  i18n = { locale: payload.locale, dict: payload.dict || {} };
  nf1 = createNumberFormat(i18n.locale);
  applyStaticI18n();
  syncServicesToggle();
  if (stats) render(stats);
}

function bytesToGb(bytes) {
  return bytes / 1024 ** 3;
}

function fmtBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '--';
  const gb = bytesToGb(bytes);
  if (gb >= 1) return `${nf1.format(gb)} GB`;
  return `${Math.round(bytes / 1024 ** 2)} MB`;
}

function fmtDisk(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const gb = bytesToGb(bytes);
  if (gb >= 1) return gb >= 10 ? `${Math.round(gb)} GB` : `${nf1.format(gb)} GB`;
  return `${Math.round(bytes / 1024 ** 2)} MB`;
}

function speedParts(bytesPerSecond) {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond < 0) return null;
  if (bytesPerSecond >= 1024 ** 3) {
    return { value: nf1.format(bytesPerSecond / 1024 ** 3), unit: 'GB/s' };
  }
  if (bytesPerSecond >= 1024 ** 2) {
    return { value: nf1.format(bytesPerSecond / 1024 ** 2), unit: 'MB/s' };
  }
  if (bytesPerSecond >= 1024) {
    return { value: String(Math.round(bytesPerSecond / 1024)), unit: 'KB/s' };
  }
  return { value: String(Math.round(bytesPerSecond)), unit: 'B/s' };
}

function fmtSpeed(bytesPerSecond) {
  const parts = speedParts(bytesPerSecond);
  return parts ? `${parts.value} ${parts.unit}` : '--';
}

function setSpeed(valueEl, unitEl, bytesPerSecond) {
  const parts = speedParts(bytesPerSecond);
  valueEl.textContent = parts ? parts.value : '--';
  unitEl.textContent = parts ? parts.unit : '';
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function applyMode(mode) {
  const expanded = mode === 'expanded';
  els.body.classList.toggle('mode-expanded', expanded);
  els.body.classList.toggle('mode-collapsed', !expanded);
  if (expanded) {
    requestAnimationFrame(() => {
      syncTabInk();
      drawChart(lastChartData);
      drawNetChart(lastNetData);
    });
  } else {
    closeConfirm(true);
  }
}

let animLoop = 0;
let contentTimer = 0;

function cancelAnimLoop() {
  if (animLoop) {
    cancelAnimationFrame(animLoop);
    animLoop = 0;
  }
}

// 外壳先跟着窗口长大，内容晚一步再出现：中途就不会有被压扁的文字
function hideContent() {
  clearTimeout(contentTimer);
  els.body.classList.add('content-hidden');
}

function revealContent(delayMs = 0) {
  clearTimeout(contentTimer);
  if (delayMs > 0) {
    contentTimer = setTimeout(() => els.body.classList.remove('content-hidden'), delayMs);
    return;
  }
  els.body.classList.remove('content-hidden');
}

// 每一帧把进度交给主进程改窗口尺寸，步长与屏幕刷新一致
function trackBounds(seq, duration) {
  cancelAnimLoop();
  if (!Number.isFinite(seq) || !(duration > 0)) return;
  const startedAt = performance.now();
  const step = (now) => {
    const progress = Math.min(1, (now - startedAt) / duration);
    api.animProgress(seq, progress);
    animLoop = progress < 1 ? requestAnimationFrame(step) : 0;
  };
  animLoop = requestAnimationFrame(step);
}

function applyAnim(payload) {
  const type = payload && payload.type;
  if (type === 'expand' || type === 'collapse') {
    const duration = Number(payload.duration) || 0;
    const collapse = type === 'collapse';
    els.body.classList.toggle('anim-collapse', collapse);
    if (duration > 0) els.body.style.setProperty('--anim-ms', `${duration}ms`);
    hideContent();
    if (!collapse) revealContent(duration * 0.62);
    trackBounds(Number(payload.seq), duration);
    return;
  }
  if (type !== 'idle') return;
  cancelAnimLoop();
  els.body.classList.remove('anim-collapse');
  revealContent();
  // 动画期间窗口尺寸一直在变，画布按当时的小尺寸画过；落定后按最终尺寸重画一次
  if (els.body.classList.contains('mode-expanded')) {
    requestAnimationFrame(() => {
      drawChart(lastChartData);
      drawNetChart(lastNetData);
    });
  }
}

function setTab(name) {
  activeTab = name;
  for (const tab of document.querySelectorAll('.tab')) {
    tab.classList.toggle('is-active', tab.dataset.tab === name);
  }
  for (const pane of document.querySelectorAll('.pane')) {
    pane.classList.toggle('is-active', pane.id === `pane-${name}`);
  }
  syncTabInk();
  if (name === 'system') requestAnimationFrame(() => drawChart(lastChartData));
  if (name === 'clean') requestAnimationFrame(() => drawNetChart(lastNetData));
}

function syncTabInk() {
  const active = document.querySelector('.tab.is-active');
  if (!active || !active.offsetWidth) return;
  const wrap = els.tabs.getBoundingClientRect();
  const rect = active.getBoundingClientRect();
  els.tabInk.style.left = `${rect.left - wrap.left}px`;
  els.tabInk.style.width = `${rect.width}px`;
}

function renderProcesses(processes) {
  if (!i18n.dict || !Object.keys(i18n.dict).length) return;
  const all = Array.isArray(processes) ? processes : [];
  if (all.length === 0) {
    els.procList.innerHTML = `<li class="proc-empty">${escapeHtml(t('proc.loading'))}</li>`;
    return;
  }
  const visible = config.showSystemServices ? all : all.filter((proc) => proc.kind !== 'service');
  if (visible.length === 0) {
    els.procList.innerHTML = `<li class="proc-empty">${escapeHtml(t('proc.servicesHidden'))}</li>`;
    return;
  }
  const lockedKeys = protectedKeys();
  const lockIcon = `<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="3.3" y="7.1" width="9.4" height="6.1" rx="1.5" fill="currentColor"/><path d="M5.7 7V5.4a2.3 2.3 0 0 1 4.6 0V7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;
  const unlockIcon = `<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="3.2" y="7" width="9.6" height="6.4" rx="1.6" stroke="currentColor" stroke-width="1.3"/><path d="M5.6 7V5.3a2.4 2.4 0 0 1 4.2-1.7" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>`;
  const killIcon = `<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M5 5l6 6M11 5l-6 6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;
  els.procList.innerHTML = visible
    .map((proc) => {
      const key = escapeHtml(proc.key || '');
      const name = escapeHtml(proc.name || t('proc.unknown'));
      const initial = escapeHtml((proc.name || '?').trim().charAt(0).toUpperCase() || '?');
      const count =
        proc.count > 1 ? t('proc.unitMany', { count: proc.count }) : t('proc.unitOne');
      const bar = Math.max(2, Math.min(100, proc.bar || 0));
      const iconUrl = iconUrls.get(proc.key);
      const locked = lockedKeys.has(proc.key);
      const killable = proc.killable === undefined || proc.killable > 0;
      const lockTitle = locked ? t('proc.unlockTitle') : t('proc.lockTitle');
      const killTitle = locked
        ? t('proc.kill.locked')
        : proc.kind === 'self'
          ? t('proc.kill.self')
        : killable
          ? t('proc.killTitle')
          : t('proc.kill.unavailable');
      const avatar = iconUrl
        ? `<div class="avatar has-icon"><img src="${escapeHtml(iconUrl)}" alt="" draggable="false"></div>`
        : `<div class="avatar">${initial}</div>`;
      return `<li class="proc${locked ? ' is-locked' : ''}">
        ${avatar}
        <div class="proc-body">
          <div class="proc-top">
            <span class="proc-name" title="${name}">${name}</span>
            <span class="proc-sub">${count}</span>
          </div>
          <div class="proc-bar"><i style="width:${bar}%"></i></div>
        </div>
        <span class="proc-size">${fmtBytes(proc.rss)}</span>
        <span class="proc-actions">
          <button class="row-btn lock${locked ? ' is-on' : ''}" type="button" data-action="lock" data-key="${key}" title="${escapeHtml(lockTitle)}" aria-label="${escapeHtml(lockTitle)}" aria-pressed="${locked}">${locked ? lockIcon : unlockIcon}</button>
          <button class="row-btn kill" type="button" data-action="kill" data-key="${key}" title="${escapeHtml(killTitle)}" aria-label="${escapeHtml(killTitle)}"${locked || !killable ? ' disabled' : ''}>${killIcon}</button>
        </span>
      </li>`;
    })
    .join('');
}

function syncCleanSummary() {
  if (!els.btnClean) return;
  const list = stats && Array.isArray(stats.processes) ? stats.processes : [];
  const lockedKeys = protectedKeys();
  const isKillable = (proc) => proc.killable === undefined || proc.killable > 0;
  const unlocked = list.filter((proc) => !lockedKeys.has(proc.key) && isKillable(proc));
  const locked = list.filter((proc) => lockedKeys.has(proc.key));
  const cleanable = unlocked.reduce((sum, proc) => sum + (proc.rss || 0), 0);
  const lockedBytes = locked.reduce((sum, proc) => sum + (proc.rss || 0), 0);
  const totalMem = stats && stats.mem ? stats.mem.total : 0;
  const ratio = totalMem > 0 ? Math.min(1, cleanable / totalMem) : 0;
  const lockedRatio = totalMem > 0 ? Math.min(1, lockedBytes / totalMem) : 0;
  const circumference = 2 * Math.PI * 44;

  if (els.reclaimRingArc) {
    els.reclaimRingArc.style.strokeDasharray = `${(circumference * ratio).toFixed(2)} ${circumference.toFixed(2)}`;
  }
  if (els.reclaimRingLocked) {
    // 锁定的应用同样计入环：薰衣草弧为可清理，后续中性弧为锁定保留。
    const cleanLength = circumference * ratio;
    const gap = lockedRatio > 0 && cleanLength > 0 ? 8 : 0;
    // 共享页会让各应用 RSS 之和略大于物理内存，弧长按剩余空间截断，避免首尾重叠。
    const lockedDrawRatio = Math.min(lockedRatio, Math.max(0, 1 - ratio));
    const lockedLength = Math.max(0, circumference * lockedDrawRatio - gap);
    els.reclaimRingLocked.style.strokeDasharray = `${lockedLength.toFixed(2)} ${circumference.toFixed(2)}`;
    els.reclaimRingLocked.style.strokeDashoffset = `${-(cleanLength + gap).toFixed(2)}`;
  }
  if (els.reclaimShare) {
    if (!(totalMem > 0 && list.length)) els.reclaimShare.textContent = '';
    else if (lockedBytes > 0) {
      els.reclaimShare.textContent = t('reclaim.shareSplit', {
        clean: Math.round(ratio * 100),
        locked: Math.round(lockedRatio * 100),
      });
    } else {
      els.reclaimShare.textContent = t('reclaim.share', { percent: Math.round(ratio * 100) });
    }
  }
  // 不再挂原生 title：系统提示框会盖住面板里的说明文字，动作说明由下方的 reclaimNote 承担
  els.btnClean.disabled = actionBusy || unlocked.length === 0;
  if (els.btnSafeClean) els.btnSafeClean.disabled = actionBusy;
  if (els.reclaimValue) {
    const text = list.length ? fmtBytes(cleanable) : '--';
    const cut = text.lastIndexOf(' ');
    els.reclaimValue.textContent = cut > 0 ? text.slice(0, cut) : text;
    if (els.reclaimUnit) els.reclaimUnit.textContent = cut > 0 ? text.slice(cut + 1) : '';
  }
  if (els.reclaimNote) {
    els.reclaimNote.textContent = locked.length
      ? t('reclaim.noteLocked', { count: locked.length, size: fmtBytes(lockedBytes) })
      : t('reclaim.note');
  }
}

function openConfirm(action, { title, detail, okLabel }) {
  clearTimeout(confirmTimer);
  pendingAction = action;
  els.confirmBar.hidden = false;
  els.confirmBar.classList.remove('is-toast', 'is-busy');
  els.confirmTitle.textContent = title;
  els.confirmDetail.textContent = detail || '';
  els.confirmDetail.hidden = !detail;
  els.confirmCancel.hidden = false;
  els.confirmOk.hidden = false;
  els.confirmOk.disabled = false;
  els.confirmCancel.textContent = t('confirm.cancel');
  els.confirmOk.textContent = okLabel;
  els.confirmCancel.focus({ preventScroll: true });
}

function closeConfirm(force = false) {
  if (actionBusy && !force) return;
  clearTimeout(confirmTimer);
  pendingAction = null;
  actionBusy = false;
  if (els.confirmBar) {
    els.confirmBar.hidden = true;
    els.confirmBar.classList.remove('is-toast', 'is-busy');
  }
  syncCleanSummary();
}

function showToast(title, detail, ttl = 3200) {
  clearTimeout(confirmTimer);
  pendingAction = null;
  els.confirmBar.hidden = false;
  els.confirmBar.classList.add('is-toast');
  els.confirmBar.classList.remove('is-busy');
  els.confirmTitle.textContent = title;
  els.confirmDetail.textContent = detail || '';
  els.confirmDetail.hidden = !detail;
  els.confirmCancel.hidden = true;
  els.confirmOk.hidden = true;
  confirmTimer = setTimeout(() => {
    els.confirmBar.hidden = true;
    els.confirmBar.classList.remove('is-toast');
    syncCleanSummary();
  }, ttl);
}

function requestKill(key) {
  if (actionBusy) return;
  if (!stats || !Array.isArray(stats.processes)) return;
  if (protectedKeys().has(key)) {
    showToast(t('confirm.locked'), '', 2400);
    return;
  }
  const proc = stats.processes.find((item) => item.key === key);
  if (!proc) {
    showToast(t('confirm.none'), '', 2400);
    return;
  }
  openConfirm(
    { type: 'kill', key },
    {
      title: t('confirm.kill.title', { name: proc.name }),
      detail: t('confirm.kill.detail', { count: proc.count, size: fmtBytes(proc.rss) }),
      okLabel: t('confirm.kill'),
    }
  );
}

function requestClean() {
  if (actionBusy) return;
  if (!stats || !Array.isArray(stats.processes)) return;
  const lockedKeys = protectedKeys();
  const isKillable = (proc) => proc.killable === undefined || proc.killable > 0;
  const candidates = stats.processes.filter((proc) => !lockedKeys.has(proc.key) && isKillable(proc));
  if (!candidates.length) {
    showToast(t('confirm.none'), '', 2400);
    return;
  }
  const bytes = candidates.reduce((sum, proc) => sum + (proc.rss || 0), 0);
  openConfirm(
    { type: 'clean' },
    {
      title: t('confirm.clean.title', { count: candidates.length }),
      detail: t('confirm.clean.detail', {
        size: fmtBytes(bytes),
        locked: stats.processes.filter((proc) => lockedKeys.has(proc.key)).length,
      }),
      okLabel: t('confirm.clean'),
    }
  );
}

// 安全清理：只删 tmpfs（/tmp、/dev/shm）上没人占用、且超过 2 小时的悬挂文件，
// 不结束任何应用。先扫描拿到真实数量，再走确认条。
async function requestSafeClean() {
  if (actionBusy || !els.btnSafeClean) return;
  actionBusy = true;
  els.btnSafeClean.disabled = true;
  els.btnSafeClean.textContent = t('tmp.scanning');
  let scan = null;
  try {
    scan = await api.scanTmpfs();
  } catch {
    scan = null;
  }
  actionBusy = false;
  els.btnSafeClean.textContent = t('tmp.action');
  els.btnSafeClean.disabled = false;
  if (!scan || !scan.ok) {
    showToast(t('tmp.failed'), '', 2600);
    return;
  }
  if (!scan.count) {
    showToast(t('tmp.none'), '', 2400);
    return;
  }
  openConfirm(
    { type: 'tmp' },
    {
      title: t('tmp.confirm.title'),
      detail: t('tmp.confirm.detail', { count: scan.count, size: fmtBytes(scan.bytes) }),
      okLabel: t('tmp.confirm.action'),
    }
  );
}

async function toggleLock(key) {
  if (actionBusy) return;
  const next = protectedKeys();
  if (next.has(key)) next.delete(key);
  else next.add(key);
  try {
    const saved = await api.setConfig('protectedApps', [...next]);
    if (saved) config = { ...config, ...saved };
  } catch {
    return;
  }
  if (stats) renderProcesses(stats.processes);
  syncCleanSummary();
}

async function runPendingAction() {
  if (!pendingAction || actionBusy) return;
  const action = pendingAction;
  actionBusy = true;
  els.confirmOk.disabled = true;
  els.confirmOk.textContent = action.type === 'tmp' ? t('tmp.busy') : t('confirm.busy');
  els.confirmCancel.hidden = true;
  els.confirmBar.classList.add('is-busy');
  let result;
  try {
    if (action.type === 'kill') result = await api.killProcess(action.key);
    else if (action.type === 'tmp') result = await api.cleanTmpfs();
    else result = await api.cleanProcesses();
  } catch {
    result = { ok: false, reason: 'error' };
  }
  actionBusy = false;
  if (!result || !result.ok) {
    const message =
      result && result.reason === 'locked'
        ? t('confirm.locked')
        : result && result.reason === 'denied'
          ? t('confirm.denied')
        : result && result.reason === 'none'
          ? t('confirm.none')
          : t('confirm.failed');
    showToast(message, '', 2600);
    return;
  }
  if (action.type === 'tmp') {
    if (!result.removed) {
      showToast(t('tmp.none'), '', 2400);
      syncCleanSummary();
      return;
    }
    showToast(t('tmp.done', { count: result.removed, size: fmtBytes(result.bytes || 0) }), '');
    syncCleanSummary();
    return;
  }
  if (result.groups > 0) {
    showToast(
      t('confirm.done', { count: result.groups, size: fmtBytes(result.bytes || 0) }),
      result.pending > 0 ? t('confirm.sent') : ''
    );
  } else {
    showToast(t('confirm.sent'), '');
  }
  syncCleanSummary();
}

function render(next) {
  if (els.body.classList.contains('anim-collapse')) return;
  stats = next;
  if (!i18n.dict || !Object.keys(i18n.dict).length) return;
  const mem = next.mem;
  const percent = Math.round(mem.percent);

  els.body.dataset.pressure = next.pressure.level;
  els.body.classList.toggle('alert-on', Boolean(config.alertEnabled) && percent >= 85);

  const ringPercent = Math.max(2, Math.min(100, mem.percent));
  els.pillRing.style.setProperty('--pct', ringPercent.toFixed(0));
  els.pillPct.innerHTML = `${percent}<span class="pill-pct-sign">%</span>`;
  const stateLabel = t(`pressure.${next.pressure.level}`);
  const stateShort = { low: 'LOW', medium: 'MID', high: 'HIGH' }[next.pressure.level] || '--';
  const usageHistory = Array.isArray(next.history?.usage) ? next.history.usage : [];
  const priorUsage = usageHistory.length > 16 ? usageHistory[usageHistory.length - 17] : usageHistory[0];
  const usageDelta = priorUsage == null ? 0 : mem.percent - priorUsage;
  const trend = usageDelta > 0.5 ? '↗' : usageDelta < -0.5 ? '↘' : '→';
  const trendClass = usageDelta > 0.5 ? 'is-up' : usageDelta < -0.5 ? 'is-down' : 'is-flat';
  const psiText = Number.isFinite(next.psi?.some10) ? next.psi.some10.toFixed(2) : '--';
  const cpuText = next.tempC == null ? '--' : `${Math.round(next.tempC)}°`;
  els.pillTrend.textContent = trend;
  els.pillTrend.className = `pill-trend ${trendClass}`;
  els.pillPressureLabel.textContent = stateShort;
  els.pillPsi.textContent = psiText;
  els.pillCpu.textContent = cpuText;
  els.pill.setAttribute(
    'aria-label',
    `${t('app.name')} ${percent}% · ${stateLabel} · PSI ${psiText} · CPU ${cpuText}`
  );

  if (els.headSub) {
    els.headSub.textContent = '';
    els.headSub.append(
      t('head.subtitle', { size: Math.round(bytesToGb(mem.total)), state: '' }),
      Object.assign(document.createElement('span'), {
        className: 'head-state',
        textContent: stateLabel,
      })
    );
  }
  els.procMeta.textContent = t('proc.count', { count: next.processCount || 0 });
  renderProcesses(next.processes);
  if (
    !actionBusy &&
    pendingAction &&
    pendingAction.type === 'kill' &&
    !(next.processes || []).some((proc) => proc.key === pendingAction.key)
  ) {
    closeConfirm(true);
  }
  syncCleanSummary();

  els.statTemp.innerHTML = `${next.tempC == null ? '--' : next.tempC}<em>°C</em>`;
  els.statUsed.innerHTML = `${nf1.format(bytesToGb(mem.used))}<em>GB</em>`;
  els.statPct.innerHTML = `${percent}<em>%</em>`;

  // 4px 竖向微型轨道：温度 / 已用占比 / 总占用率
  const setTrack = (el, value) => {
    const stat = el.closest('.stat');
    if (!stat) return;
    const fill = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
    stat.style.setProperty('--fill', `${fill.toFixed(0)}%`);
  };
  setTrack(els.statTemp, next.tempC == null ? 0 : (next.tempC / 100) * 100);
  setTrack(els.statUsed, mem.total > 0 ? (mem.used / mem.total) * 100 : 0);
  setTrack(els.statPct, percent);

  els.pressureLabel.textContent = stateLabel;
  const score = Math.max(mem.percent, Math.min(100, next.psi.some10 * 2));
  els.pressureFill.style.width = `${Math.max(3, Math.min(100, score))}%`;
  const psiParts = [
    t('pressure.detail', {
      some10: next.psi.some10.toFixed(2),
      some60: next.psi.some60.toFixed(2),
    }),
  ];
  if (next.psi.full10 > 0.01) {
    psiParts.push(t('pressure.full', { full10: next.psi.full10.toFixed(2) }));
  }
  els.pressureDetail.textContent = psiParts.join('');

  els.detailAvail.textContent = fmtDisk(mem.available);
  els.detailSwap.textContent = mem.swapTotal
    ? `${fmtDisk(mem.swapUsed)} / ${fmtDisk(mem.swapTotal)}`
    : t('common.disabled');
  els.detailCache.textContent = fmtDisk(mem.cached);
  els.chartFoot.textContent = t('chart.foot', {
    usage: mem.percent.toFixed(0),
    cache: mem.cachePercent.toFixed(0),
  });
  lastChartData = next.history || lastChartData;
  drawChart(lastChartData);

  const net = next.net || {};
  const netDownHistory = Array.isArray(next.history?.netDown) ? next.history.netDown : [];
  const netUpHistory = Array.isArray(next.history?.netUp) ? next.history.netUp : [];
  const netReady = Boolean(net.ready);
  els.netIface.textContent = net.iface || t('net.noInterface');
  els.netIface.title = net.iface || t('net.noInterface');
  setSpeed(els.netDown, els.netDownUnit, netReady ? net.down : null);
  setSpeed(els.netUp, els.netUpUnit, netReady ? net.up : null);
  const peakDown = netDownHistory.reduce((peak, value) => Math.max(peak, value), 0);
  const peakUp = netUpHistory.reduce((peak, value) => Math.max(peak, value), 0);
  els.netFoot.textContent = !net.iface
    ? ''
    : netReady
      ? t('net.peak', { down: fmtSpeed(peakDown), up: fmtSpeed(peakUp) })
      : t('net.measuring');
  lastNetData = { down: netDownHistory, up: netUpHistory };
  drawNetChart(lastNetData);
  if (!panelWarmed) {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(prewarmPanel, { timeout: 3000 });
    else setTimeout(prewarmPanel, 300);
  }
}

let panelWarmed = false;

// 面板第一次 display 时要现建整棵布局树（实测 ~70ms，会卡住展开动画的头几帧）。
// 启动后借一个空档把它排好版再藏回去，之后第一次展开就是热布局。
function prewarmPanel() {
  if (panelWarmed) return;
  panelWarmed = true;
  if (els.body.classList.contains('mode-expanded')) return;
  els.body.classList.add('prewarm-panel');
  void els.body.offsetHeight;
  els.body.classList.remove('prewarm-panel');
}

function traceSmooth(ctx, points) {
  if (points.length === 0) return;
  ctx.moveTo(points[0].x, points[0].y);
  if (points.length === 1) return;
  for (let i = 1; i < points.length - 1; i++) {
    const midX = (points[i].x + points[i + 1].x) / 2;
    const midY = (points[i].y + points[i + 1].y) / 2;
    ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last.x, last.y);
}

function drawChart(data) {
  if (!els.body.classList.contains('mode-expanded')) return;
  const canvas = els.chart;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 20) return;

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);

  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = rect.width;
  const h = rect.height;
  ctx.clearRect(0, 0, w, h);

  const padTop = 7;
  const padBottom = 5;
  const plotH = h - padTop - padBottom;
  const yFor = (value) => padTop + plotH * (1 - Math.max(0, Math.min(100, value)) / 100);
  const points = 60;
  const xFor = (index) => (index / (points - 1)) * w;

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.055)';
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 4]);
  for (const value of [25, 50, 75]) {
    const y = yFor(value);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  ctx.strokeStyle = 'rgba(229, 42, 1, 0.32)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(0, yFor(85));
  ctx.lineTo(w, yFor(85));
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(229, 42, 1, 0.8)';
  ctx.font = '600 8px "Noto Sans CJK SC", Ubuntu, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('85%', w - 1, yFor(85) - 3);

  const mapPoints = (values) => {
    if (!Array.isArray(values) || values.length === 0) return [];
    const offset = Math.max(0, points - values.length);
    return values.map((value, index) => ({
      x: xFor(offset + index),
      y: yFor(value),
    }));
  };

  const usage = mapPoints(data.usage);
  const cache = mapPoints(data.cache);

  if (cache.length > 1) {
    ctx.beginPath();
    traceSmooth(ctx, cache);
    ctx.strokeStyle = 'rgba(201, 203, 211, 0.38)';
    ctx.lineWidth = 1.4;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.setLineDash([3, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (usage.length > 1) {
    ctx.beginPath();
    traceSmooth(ctx, usage);
    ctx.lineTo(usage[usage.length - 1].x, h);
    ctx.lineTo(usage[0].x, h);
    ctx.closePath();
    ctx.fillStyle = 'rgba(134, 109, 238, 0.14)';
    ctx.fill();

    ctx.beginPath();
    traceSmooth(ctx, usage);
    ctx.strokeStyle = '#866dee';
    ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  const lastUsage = usage[usage.length - 1];
  if (lastUsage) {
    ctx.beginPath();
    ctx.arc(lastUsage.x, lastUsage.y, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
  }

  const lastCache = cache[cache.length - 1];
  if (lastCache) {
    ctx.beginPath();
    ctx.arc(lastCache.x, lastCache.y, 2.4, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(201, 203, 211, 0.7)';
    ctx.fill();
  }
}

function drawNetChart(data) {
  if (!els.body.classList.contains('mode-expanded')) return;
  const canvas = els.netChart;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 12) return;

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);

  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = rect.width;
  const h = rect.height;
  ctx.clearRect(0, 0, w, h);

  const padTop = 2;
  const padBottom = 3;
  const plotH = h - padTop - padBottom;
  const points = 60;
  const down = Array.isArray(data.down) ? data.down : [];
  const up = Array.isArray(data.up) ? data.up : [];
  // 空闲时用 100 KB/s 作为量程底，避免把背景噪声放大成满屏波形
  const peak = Math.max(100 * 1024, ...down, ...up);
  const scaleMax = peak * 1.08;
  const yFor = (value) =>
    padTop + plotH * (1 - Math.max(0, Math.min(scaleMax, value)) / scaleMax);
  const xFor = (index) => (index / (points - 1)) * w;
  const mapPoints = (values) => {
    if (!values.length) return [];
    const offset = Math.max(0, points - values.length);
    return values.map((value, index) => ({ x: xFor(offset + index), y: yFor(value) }));
  };

  const downPoints = mapPoints(down);
  const upPoints = mapPoints(up);

  // 底部基准线
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.055)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, h - 0.5);
  ctx.lineTo(w, h - 0.5);
  ctx.stroke();

  if (downPoints.length > 1) {
    ctx.beginPath();
    traceSmooth(ctx, downPoints);
    ctx.lineTo(downPoints[downPoints.length - 1].x, h);
    ctx.lineTo(downPoints[0].x, h);
    ctx.closePath();
    ctx.fillStyle = 'rgba(134, 109, 238, 0.12)';
    ctx.fill();

    ctx.beginPath();
    traceSmooth(ctx, downPoints);
    ctx.strokeStyle = '#866dee';
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  if (upPoints.length > 1) {
    ctx.beginPath();
    traceSmooth(ctx, upPoints);
    ctx.strokeStyle = 'rgba(201, 203, 211, 0.38)';
    ctx.lineWidth = 1.3;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.setLineDash([3, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

function applyPillScale(scale) {
  const value = Number(scale);
  const safe = Number.isFinite(value) ? Math.min(1.6, Math.max(1, value)) : 1.2;
  document.documentElement.style.setProperty('--ps', String(safe));
}

function syncServicesToggle() {
  if (!els.btnServices) return;
  const shown = Boolean(config.showSystemServices);
  const label = t(shown ? 'proc.hideServices' : 'proc.showServices');
  els.btnServices.classList.toggle('is-on', shown);
  els.btnServices.setAttribute('aria-pressed', String(shown));
  els.btnServices.setAttribute('aria-label', label);
  els.btnServices.title = label;
  const open = els.btnServices.querySelector('.eye-open');
  const closed = els.btnServices.querySelector('.eye-closed');
  if (open) open.hidden = !shown;
  if (closed) closed.hidden = shown;
}

function syncSwitches() {
  els.optAlert.checked = Boolean(config.alertEnabled);
  els.optAutoCollapse.checked = Boolean(config.autoCollapse);
  applyPillScale(config.pillScale);
  syncServicesToggle();
  if (stats) {
    const percent = Math.round(stats.mem.percent);
    els.body.classList.toggle('alert-on', Boolean(config.alertEnabled) && percent >= 85);
  }
}

function beginDrag(event, clickable) {
  if (event.button !== 0 || dragState) return;
  debug('begin', clickable ? 'pill' : 'head', event.screenX, event.screenY);
  dragState = {
    pointerId: event.pointerId,
    startX: event.screenX,
    startY: event.screenY,
    moved: 0,
    dx: 0,
    dy: 0,
    clickable,
    target: event.currentTarget,
  };
  try {
    event.currentTarget.setPointerCapture(event.pointerId);
  } catch {
    // 兼容不支持指针捕获的环境
  }
  els.body.classList.add('dragging');
  api.dragStart();
  event.preventDefault();
}

function moveDrag(event) {
  if (!dragState || event.pointerId !== dragState.pointerId) return;
  const dx = event.screenX - dragState.startX;
  const dy = event.screenY - dragState.startY;
  dragState.moved = Math.max(dragState.moved, Math.hypot(dx, dy));
  dragState.dx = dx;
  dragState.dy = dy;
  if (!dragFrame) {
    dragFrame = requestAnimationFrame(() => {
      dragFrame = 0;
      if (dragState) {
        debug('move', dragState.dx, dragState.dy);
        api.dragMove(dragState.dx, dragState.dy);
      }
    });
  }
}

function endDrag(event, cancelled = false) {
  if (!dragState) return;
  if (event && event.pointerId !== dragState.pointerId) return;
  const state = dragState;
  debug('end', 'moved=', Math.round(state.moved), 'dx=', Math.round(state.dx), 'dy=', Math.round(state.dy), 'cancelled=', cancelled);
  dragState = null;
  if (dragFrame) {
    cancelAnimationFrame(dragFrame);
    dragFrame = 0;
  }
  els.body.classList.remove('dragging');
  try {
    state.target.releasePointerCapture(state.pointerId);
  } catch {
    // 已经释放
  }
  api.dragMove(state.dx, state.dy);
  const dragged = !cancelled && state.moved >= DRAG_THRESHOLD;
  api.dragEnd(dragged);
  if (!cancelled && state.clickable && !dragged) api.setMode('expanded');
}

function bindDrag() {
  for (const target of [els.pill, els.panelHead]) {
    if (!target) continue;
    const clickable = target === els.pill;
    target.addEventListener('pointerdown', (event) => {
      if (!clickable && event.target.closest('button')) return;
      beginDrag(event, clickable);
    });
    target.addEventListener('lostpointercapture', () => {
      if (dragState) endDrag(null, true);
    });
  }
  // 指针捕获之外再兜一层，窗口移动过程中即使事件目标变化也能持续跟随
  window.addEventListener('pointermove', moveDrag);
  window.addEventListener('pointerup', (event) => endDrag(event, false));
  window.addEventListener('pointercancel', (event) => endDrag(event, true));
  window.addEventListener('blur', () => {
    if (dragState) endDrag(null, true);
  });
}

function bindEvents() {
  bindDrag();
  els.pill.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      api.setMode('expanded');
    }
  });
  $('btnCollapse').addEventListener('click', () => api.setMode('collapsed', false));

  els.tabs.addEventListener('click', (event) => {
    const tab = event.target.closest('.tab');
    if (tab) setTab(tab.dataset.tab);
  });

  els.procList.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const key = button.dataset.key;
    if (!key) return;
    if (button.dataset.action === 'lock') toggleLock(key);
    else if (button.dataset.action === 'kill') requestKill(key);
  });

  els.btnClean.addEventListener('click', requestClean);
  if (els.btnSafeClean) els.btnSafeClean.addEventListener('click', requestSafeClean);
  els.confirmCancel.addEventListener('click', () => closeConfirm());
  els.confirmOk.addEventListener('click', () => runPendingAction());

  els.optAlert.addEventListener('change', async () => {
    config = await api.setConfig('alertEnabled', els.optAlert.checked);
    syncSwitches();
  });

  els.optAutoCollapse.addEventListener('change', async () => {
    config = await api.setConfig('autoCollapse', els.optAutoCollapse.checked);
    syncSwitches();
  });

  els.btnServices.addEventListener('click', async () => {
    config = await api.setConfig('showSystemServices', !config.showSystemServices);
    syncSwitches();
    if (stats) renderProcesses(stats.processes);
  });

  els.optAutostart.addEventListener('change', async () => {
    els.optAutostart.checked = await api.setAutostart(els.optAutostart.checked);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (els.confirmBar && !els.confirmBar.hidden) {
      closeConfirm();
      return;
    }
    if (els.body.classList.contains('mode-expanded')) {
      if (dragState) endDrag(null, true);
      api.setMode('collapsed', false);
    }
  });

  window.addEventListener('resize', () => {
    syncTabInk();
    drawChart(lastChartData);
    drawNetChart(lastNetData);
  });

  api.onStats((next) => render(next));
  api.onMode((mode) => applyMode(mode));
  api.onAnim((payload) => applyAnim(payload));
  api.onI18n((payload) => applyI18n(payload));
  api.onIcons((icons) => {
    if (!icons || typeof icons !== 'object') return;
    let changed = false;
    for (const [key, url] of Object.entries(icons)) {
      if (typeof url === 'string' && iconUrls.get(key) !== url) {
        iconUrls.set(key, url);
        changed = true;
      }
    }
    if (changed && stats) renderProcesses(stats.processes);
  });
  api.onConfig((next) => {
    config = { ...config, ...next };
    syncSwitches();
    if (stats) renderProcesses(stats.processes);
    syncCleanSummary();
  });
}

async function init() {
  if (!api) {
    els.headSub.textContent = 'Must run inside Electron';
    return;
  }
  bindEvents();
  requestAnimationFrame(syncTabInk);

  const tabParam = new URLSearchParams(window.location.search).get('tab');
  if (tabParam === 'clean' || tabParam === 'system') setTab(tabParam);

  try {
    const [i18nData, remoteConfig, initial, autostart] = await Promise.all([
      api.getI18n ? api.getI18n() : null,
      api.getConfig(),
      api.getStats(),
      api.getAutostart(),
    ]);
    if (i18nData) applyI18n(i18nData);
    if (remoteConfig) config = { ...config, ...remoteConfig };
    els.optAutostart.checked = Boolean(autostart);
    syncSwitches();
    if (initial) render(initial);
  } catch (error) {
    console.error('Initialization failed:', error);
  }
}

init();
