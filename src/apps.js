'use strict';

// 应用身份解析：把进程归到“应用”而不是 comm 名上。
//
// 身份来源按优先级从强到弱：
//   1. 自己（内存监控的 Electron 进程树）
//   2. Docker 容器（cgroup docker-<id>.scope）
//   3. systemd 应用 scope（app-<desktop-id>-<pid>.scope，GNOME 启动的应用）
//   4. 桌面文件安装目录（可执行文件落在某个 .desktop 的 Exec 目录下）
//   5. 桌面文件名（安装根目录 / 可执行文件名 / comm）
//   6. systemd 用户服务（dsh-web.service、org.gnome.Shell@ubuntu.service 等）
//   7. 解释器脚本 + 项目根（node / python / php 开发服务器）
//   8. 安装根目录、comm 兜底
//
// 解析结果同时给出官方图标的候选引用，交给 icons.js 转成 data URL。

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { DEFAULT_LOCALE, translate } = require('./locales');

const HOME = os.homedir();

const DESKTOP_DIRS = [
  '/usr/share/applications',
  '/usr/local/share/applications',
  '/var/lib/snapd/desktop/applications',
  '/var/lib/flatpak/exports/share/applications',
  path.join(HOME, '.local/share/applications'),
  path.join(HOME, '.local/share/flatpak/exports/applications'),
];

// 系统级 bin/lib 目录本身不能当应用根，否则所有进程会被并成一个应用
const GENERIC_DIRS = new Set([
  '/usr/bin', '/bin', '/usr/sbin', '/sbin', '/usr/local/bin', '/usr/local/sbin',
  '/usr/libexec', '/usr/lib', '/usr/lib64', '/usr/share', '/usr', '/opt', '/snap/bin',
  '/app/bin', '/run', '/var/tmp', '/tmp',
]);

const GENERIC_SEGMENTS = new Set([
  'bin', 'sbin', 'lib', 'lib64', 'libexec', 'share', 'resources', 'dist', 'runtime',
  'node_modules', 'helpers', 'helper', 'crashpad', 'locales', 'current', 'data',
  'core', 'release', 'product', 'files', 'usr', 'opt', 'srv', 'snap', 'app',
]);

const INTERPRETERS = new Set([
  'node', 'nodejs', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'deno', 'tsx', 'ts-node',
  'python', 'python2', 'python3', 'python3.10', 'python3.11', 'python3.12', 'python3.13', 'python3.14',
  'php', 'ruby', 'perl',
]);

const PROJECT_MARKERS = [
  'package.json', 'composer.json', 'pyproject.toml', 'requirements.txt', 'go.mod',
  'Cargo.toml', 'pom.xml', 'Gemfile', 'vite.config.js', 'vite.config.mjs',
  'vite.config.ts', 'webpack.config.js', 'vue.config.js',
];

// 这些脚本名没有辨识度，改用项目名
const JUNK_SCRIPTS = new Set([
  'index', 'main', 'bin', 'cli', 'server', 'start', 'app', 'dist', 'entry', 'launch',
]);

const NAME_ALIASES = {
  chrome: 'google-chrome',
  'chrome.real': 'google-chrome',
  'google-chrome-stable': 'google-chrome',
  'google-chrome-beta': 'google-chrome',
  'google-chrome-unstable': 'google-chrome',
  chromium: 'chromium-browser',
  msedge: 'microsoft-edge',
};

const RUNTIME_LABELS = [
  [/^node(js)?$/, 'Node.js'],
  [/^python[\d.]*$/, 'Python'],
  [/^php[\d.]*$/, 'PHP'],
  [/^ruby[\d.]*$/, 'Ruby'],
  [/^perl[\d.]*$/, 'Perl'],
  [/^bun$/, 'Bun'],
  [/^deno$/, 'Deno'],
];

const UNIT_LABELS = {
  'org.gnome.Shell': 'GNOME Shell',
  'dsh-web': 'DSH',
  'gnome-remote-desktop': 'Remote Desktop',
  containerd: 'containerd',
};

// 这些是系统服务/运行时，没有独立的桌面文件；用内置官方图标补位
const SERVICE_BUNDLED_ICONS = {
  'dsh-web': 'dsh',
  'org.gnome.Shell': 'gnome',
  'gnome-remote-desktop': 'gnome',
  containerd: 'docker',
};

// 兜底命名：系统里没有桌面文件但常见的进程
const PROC_LABELS = {
  'gnome-shell': 'GNOME Shell',
  'mutter-x11-frames': 'GNOME Shell',
  'gnome-remote-desktop-daemon': 'GNOME Remote Desktop',
  dockerd: 'Docker Engine',
  containerd: 'containerd',
  xwayland: 'Xwayland',
  xorg: 'Xorg',
};

// systemd 的会话/用户/基础设施单元不是应用
const GENERIC_UNIT_RE = /^(user@|session-|init\.|app\.slice|background\.slice|systemd-|dbus|pipewire|wireplumber|at-spi|gvfs|xdg-desktop-portal|dconf|run-|gnome-session)/;

// ---- 基础工具 ----

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function safeRealpath(target) {
  try {
    return fs.realpathSync(target);
  } catch {
    return '';
  }
}

function readLink(target) {
  try {
    return fs.readlinkSync(target);
  } catch {
    return '';
  }
}

function normalizeComm(comm) {
  return String(comm || '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/:.*$/, '')
    .trim()
    .toLowerCase();
}

function prettify(raw) {
  const cleaned = String(raw || '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  if (/[^\x00-\x7f]/.test(cleaned)) return cleaned.slice(0, 18);
  return cleaned
    .split(' ')
    .map((word) => (/^[a-z]/.test(word) ? word[0].toUpperCase() + word.slice(1) : word))
    .join(' ')
    .slice(0, 22);
}

function slug(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function tokenize(line) {
  const tokens = [];
  let current = '';
  let quote = '';
  for (const char of line) {
    if (quote) {
      if (char === quote) quote = '';
      else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (/\s/.test(char)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += char;
    }
  }
  if (current) tokens.push(current);
  return tokens;
}

function unescapeUnit(value) {
  return String(value).replace(/\\x([0-9a-fA-F]{2})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

// ---- 桌面文件索引 ----

let indexBuilt = false;
const entryByKey = new Map();
const entryByDir = new Map();

function parseDesktopFile(file, stem) {
  const text = readText(file);
  if (!text) return null;

  let section = '';
  let name = '';
  let nameZh = '';
  let nameTw = '';
  let execLine = '';
  let icon = '';
  let wmClass = '';

  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[')) {
      section = line;
      continue;
    }
    if (section !== '[Desktop Entry]') continue;
    if (!name && line.startsWith('Name=')) name = line.slice(5).trim();
    else if (!nameZh && line.startsWith('Name[zh_CN]=')) nameZh = line.slice(12).trim();
    else if (!nameTw && (line.startsWith('Name[zh_TW]=') || line.startsWith('Name[zh_HK]='))) {
      nameTw = line.slice(12).trim();
    } else if (!execLine && line.startsWith('Exec=')) execLine = line.slice(5).trim();
    else if (!icon && line.startsWith('Icon=')) icon = line.slice(5).trim();
    else if (!wmClass && line.startsWith('StartupWMClass=')) wmClass = line.slice(15).trim();
  }

  if (!name && !icon) return null;

  const execPaths = [];
  const launchDirs = [];
  const tokens = tokenize(execLine.replace(/%[fFuUdDnNickvm]/g, ' '));
  for (const token of tokens) {
    if (!token || token.startsWith('-')) continue;
    if (/^\w+=/.test(token) && !token.includes('/')) continue;
    if (!token.startsWith('/')) continue;
    const resolved = safeRealpath(token) || token;
    if (!execPaths.includes(resolved)) execPaths.push(resolved);
  }
  for (const resolved of execPaths) {
    const dir = path.dirname(resolved);
    if (!dir || dir === '/' || GENERIC_DIRS.has(dir) || dir.split('/').length < 3) continue;
    if (!launchDirs.includes(dir)) launchDirs.push(dir);
  }

  return {
    stem,
    name: name || stem,
    nameZh,
    nameTw,
    icon,
    wmClass,
    execPaths,
    launchDirs,
  };
}

function canonicalGroupKey(entry) {
  const execBase = entry.execPaths.map((item) => path.basename(item)).join(',');
  return `${entry.icon}|${execBase || entry.stem}`;
}

function idScore(id) {
  let score = id.includes('.') ? 100 : 0;
  score += id.length;
  return score;
}

function buildIndex() {
  if (indexBuilt) return;
  indexBuilt = true;

  const raw = [];
  for (const dir of DESKTOP_DIRS) {
    let files;
    try {
      files = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.endsWith('.desktop')) continue;
      const entry = parseDesktopFile(path.join(dir, file), path.basename(file, '.desktop'));
      if (entry) raw.push(entry);
    }
  }

  // 同一个应用的多个 desktop 文件（如 Google Chrome 的 google-chrome /
  // com.google.Chrome）合并成一个身份
  const shared = new Map();
  for (const entry of raw) {
    const groupKey = canonicalGroupKey(entry);
    let canonical = shared.get(groupKey);
    if (!canonical) {
      canonical = entry;
      canonical.id = entry.stem;
      shared.set(groupKey, canonical);
    } else if (idScore(entry.stem) < idScore(canonical.id)) {
      canonical.id = entry.stem;
    }
    entry.canonical = canonical;
  }

  // 每个 desktop 文件的名字/Exec 都指向同一个应用身份，
  // 这样 google-chrome.desktop 的 stem 也能解析到合并后的条目
  for (const entry of raw) {
    const target = entry.canonical;
    const keys = [
      entry.stem,
      entry.wmClass,
      entry.name,
      entry.nameZh,
      entry.nameTw,
      slug(entry.name),
      slug(entry.nameZh),
      target.id,
    ];
    for (const execPath of entry.execPaths) keys.push(path.basename(execPath));
    for (const key of keys) {
      if (!key) continue;
      const normalized = String(key).toLowerCase();
      if (normalized.length < 2) continue;
      if (!entryByKey.has(normalized)) entryByKey.set(normalized, target);
    }
    for (const dir of entry.launchDirs) {
      if (!entryByDir.has(dir)) entryByDir.set(dir, target);
    }
  }
}

function entryName(entry, locale) {
  if (!entry) return '';
  if (locale === 'zh-CN' && entry.nameZh) return entry.nameZh;
  if ((locale === 'zh-TW' || locale === 'zh-HK') && (entry.nameTw || entry.nameZh)) {
    return entry.nameTw || entry.nameZh;
  }
  return entry.name || prettify(entry.stem);
}

function iconRefsFor(entry) {
  const refs = [];
  for (const ref of [entry.icon, entry.stem, entry.id, entry.wmClass]) {
    if (ref && !refs.includes(ref)) refs.push(ref);
  }
  return refs;
}

function lookupName(key) {
  buildIndex();
  if (!key) return null;
  const value = String(key).toLowerCase();
  if (value.length < 2) return null;
  return entryByKey.get(value) || null;
}

function matchLaunchDir(exe) {
  buildIndex();
  if (!exe) return null;
  let dir = path.dirname(exe);
  for (let depth = 0; depth < 6 && dir && dir !== '/'; depth++) {
    if (!GENERIC_DIRS.has(dir)) {
      const entry = entryByDir.get(dir);
      if (entry) return entry;
    }
    dir = path.dirname(dir);
  }
  return null;
}

// ---- 路径 / 脚本分析 ----

const topLevelExecCache = new Map();

function hasTopLevelExecutable(dir) {
  if (topLevelExecCache.has(dir)) return topLevelExecCache.get(dir);
  let result = false;
  try {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      try {
        const stat = fs.statSync(full);
        if (stat.isFile() && (stat.mode & 0o111)) {
          result = true;
          break;
        }
      } catch {
        // 忽略无权限项
      }
    }
  } catch {
    result = false;
  }
  topLevelExecCache.set(dir, result);
  return result;
}

// 估算应用的安装根目录，如 /opt/wechat、/opt/google/chrome、/opt/apps/<pkg>、
// /usr/lib/browserclaw、/snap/<pkg>；无法判断时返回空串（按单二进制处理）。
function installRoot(exe) {
  if (!exe || !exe.startsWith('/')) return '';
  const real = safeRealpath(exe) || exe;
  const parts = real.split('/').filter(Boolean);
  const [first, second, third] = parts;

  if (first === 'opt') {
    if (second === 'apps' && third) return `/opt/apps/${third}`;
    if (second) {
      const vendor = `/opt/${second}`;
      if (third && !GENERIC_SEGMENTS.has(third) && !hasTopLevelExecutable(vendor)) {
        return `${vendor}/${third}`;
      }
      return vendor;
    }
  }
  if (first === 'snap' && second) return `/snap/${second}`;
  if (first === 'usr' && (second === 'lib' || second === 'lib64') && third) {
    if (!GENERIC_SEGMENTS.has(third) && !/^(x86_64|i386|aarch64|lib)/.test(third)) {
      return `/usr/${second}/${third}`;
    }
  }

  let dir = path.dirname(real);
  while (dir && dir !== '/' && GENERIC_SEGMENTS.has(path.basename(dir))) dir = path.dirname(dir);
  if (!dir || dir === '/' || GENERIC_DIRS.has(dir)) return '';
  // /usr/share/... 之类共享目录下的一级子目录也不算应用
  if (dir.split('/').length < 3) return '';
  return dir;
}

function isInterpreter(exe) {
  if (!exe) return false;
  return INTERPRETERS.has(path.basename(exe).toLowerCase());
}

function runtimeLabel(exe) {
  const base = path.basename(exe || '').toLowerCase();
  for (const [pattern, label] of RUNTIME_LABELS) {
    if (pattern.test(base)) return label;
  }
  return '';
}

function scriptFromArgv(argv) {
  if (!Array.isArray(argv) || !argv.length) return '';
  const exe = path.basename(argv[0] || '').toLowerCase();
  if (!INTERPRETERS.has(exe)) return '';
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg) continue;
    if (/^(-e|--eval|-p|--print|-c|-m|--|--inspect.*|--import)$/.test(arg)) return '';
    if (arg.startsWith('-')) continue;
    if (/^\w+=/.test(arg) && !arg.includes('/')) continue;
    const base = path.basename(arg).replace(/\.(js|mjs|cjs|ts|mts|cts|py|php|rb)$/i, '');
    if (base) return base;
  }
  return '';
}

const projectCache = new Map();

function projectInfo(cwd) {
  if (!cwd || !cwd.startsWith('/')) return { marker: '', repo: '' };
  if (projectCache.has(cwd)) return projectCache.get(cwd);

  let marker = '';
  let dir = cwd;
  for (let depth = 0; depth < 8; depth++) {
    if (PROJECT_MARKERS.some((name) => isFile(path.join(dir, name)))) {
      marker = dir;
      break;
    }
    const parent = path.dirname(dir);
    if (!parent || parent === dir) break;
    dir = parent;
  }

  let repo = '';
  dir = marker || cwd;
  for (let depth = 0; depth < 10; depth++) {
    if (isFile(path.join(dir, '.git')) || (() => {
      try {
        return fs.statSync(path.join(dir, '.git')).isDirectory();
      } catch {
        return false;
      }
    })()) {
      repo = dir;
      break;
    }
    const parent = path.dirname(dir);
    if (!parent || parent === dir) break;
    dir = parent;
  }

  const info = { marker, repo };
  projectCache.set(cwd, info);
  return info;
}

function devName(info, script, cwd) {
  const base = info.repo ? path.basename(info.repo) : info.marker ? path.basename(info.marker) : '';
  const sub = info.marker && info.repo && info.marker !== info.repo ? path.basename(info.marker) : '';
  let name = base && sub ? `${base} · ${sub}` : base || '';
  if (name.length > 22) name = base;
  if (!name) name = prettify(script) || prettify(cwd) || '';
  return name;
}

// ---- cgroup ----

function unitOf(cgroup) {
  const parts = String(cgroup || '').split(/[/\n]/).map((item) => item.trim()).filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    if (/\.(scope|service)$/.test(parts[i])) return parts[i];
  }
  return '';
}

function serviceOf(cgroup, unit) {
  if (unit.endsWith('.service')) return unit;
  const parts = String(cgroup || '').split(/[/\n]/).map((item) => item.trim()).filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i].endsWith('.service')) return parts[i];
  }
  return '';
}

// systemd-run --scope 生成的临时 scope 名里带着创建者 pid（如
// dsh-subprocess-5815-18bf563f.scope）；用来把子进程归到创建它的服务上
function serviceFromScopeCreator(unit) {
  const match = /-(\d+)-[0-9a-f]{8,}\.scope$/.exec(unit);
  if (!match) return '';
  const creator = Number(match[1]);
  if (!Number.isInteger(creator) || creator <= 1) return '';
  return serviceOf(readText(`/proc/${creator}/cgroup`), '');
}

function appScopeId(unit) {
  let match = /^app-(.+?)-\d+\.scope$/.exec(unit);
  if (match) return unescapeUnit(match[1]);
  match = /^app-(.+)@[^.]*\.service$/.exec(unit);
  if (match) return unescapeUnit(match[1]);
  return '';
}

const containerCache = new Map();

function containerInfo(id) {
  if (containerCache.has(id)) return containerCache.get(id);
  let name = '';
  let image = '';
  try {
    const out = execFileSync(
      'docker',
      ['inspect', '--format', '{{.Name}}|{{.Config.Image}}', id],
      { encoding: 'utf8', timeout: 900, stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
    const [rawName, rawImage] = out.split('|');
    name = (rawName || '').replace(/^\//, '');
    image = rawImage || '';
  } catch {
    // 没有 docker 命令或没有权限时退回短 id
  }
  const info = { name, image };
  containerCache.set(id, info);
  return info;
}

// ---- 身份解析 ----

function makeApp(fields) {
  return {
    key: fields.key,
    name: fields.name || '',
    kind: fields.kind || 'process',
    iconRef: fields.iconRef || '',
    iconRefs: fields.iconRefs || [],
    iconBundled: fields.iconBundled || '',
    root: fields.root || '',
  };
}

function desktopApp(entry, locale, root) {
  return makeApp({
    key: `app:${entry.id || entry.stem}`,
    name: entryName(entry, locale),
    kind: 'app',
    iconRef: entry.icon,
    iconRefs: iconRefsFor(entry),
    root: root || entry.launchDirs[0] || '',
  });
}

// 应用 scope 只在这个可执行文件确实属于该应用时才算数：终端里启动的
// node / python 进程会继承终端的 app scope，但它们不是“终端”应用本身
function entryOwnsExe(entry, exe, rootDir) {
  if (!exe) return false;
  const real = safeRealpath(exe) || exe;
  const base = path.basename(real).toLowerCase();
  for (const dir of entry.launchDirs) {
    if (real.startsWith(`${dir}/`)) return true;
    if (rootDir && (rootDir === dir || rootDir.startsWith(`${dir}/`) || dir.startsWith(`${rootDir}/`))) {
      return true;
    }
  }
  for (const execPath of entry.execPaths) {
    if (path.basename(execPath).toLowerCase() === base) return true;
  }
  return false;
}

function serviceApp(service, locale) {
  const base = service.replace(/\.service$/, '').split('@')[0];
  // 内存监控自己作为 systemd 单元运行时，子进程不能退化成独立的 “Mem Monitor …” 行
  if (base.startsWith('mem-monitor-')) {
    return makeApp({
      key: 'app:self',
      name: translate(locale, 'app.name'),
      kind: 'self',
      iconRef: path.join(__dirname, '..', 'assets', 'icon.png'),
    });
  }
  // 服务名经常是应用名的变体（uuyc-gui / wechat-helper），先按桌面文件对一次
  const variants = [base, base.replace(/-(gui|helper|daemon|server|agent|app|service)$/, '')];
  for (const variant of variants) {
    const entry = lookupName(variant);
    if (entry) return desktopApp(entry, locale);
  }
  const label = UNIT_LABELS[base] || prettify(base.split('.').pop()) || base;
  return makeApp({
    key: `svc:${base}`,
    name: label,
    kind: 'service',
    iconBundled: SERVICE_BUNDLED_ICONS[base] || (base === 'docker' ? 'docker' : ''),
  });
}

// 解释器进程的 cwd 落在应用安装目录里时（Electron 应用自带的 node/py 服务），
// 把它归回该应用，而不是当成独立脚本
function appFromCwd(cwd) {
  if (!cwd || !cwd.startsWith('/')) return null;
  const byDir = matchLaunchDir(path.join(cwd, '.mem-monitor-probe'));
  if (byDir) return byDir;
  const root = installRoot(cwd);
  if (!root || !/^\/(opt|snap|app|usr\/lib)(\/|$)/.test(root)) return null;
  return lookupName(path.basename(root));
}

// runtime=true 表示 exe 是 node/python 之类的解释器：这时可执行文件名
// 不能当应用名（python3.14.desktop 只是 IDLE 的启动器），comm 若只是
// 解释器名也同样跳过
function nameCandidates(exe, comm, root, runtime = false) {
  const out = [];
  const push = (value) => {
    if (!value) return;
    const base = String(value).toLowerCase().trim();
    if (!base) return;
    const variants = [base];
    const stripped = base
      .replace(/\.(real|bin|appimage)$/g, '')
      .replace(/-(stable|beta|dev|desktop|linux|appimage)$/g, '');
    if (stripped && stripped !== base) variants.push(stripped);
    for (const name of variants.slice()) {
      if (NAME_ALIASES[name]) variants.push(NAME_ALIASES[name]);
      if (NAME_ALIASES[stripped]) variants.push(NAME_ALIASES[stripped]);
    }
    for (const name of variants) {
      if (name && !out.includes(name)) out.push(name);
    }
  };
  const exeBase = exe ? path.basename(exe).toLowerCase() : '';
  const commNorm = normalizeComm(comm);
  if (!runtime) {
    push(root ? path.basename(root) : '');
    push(exeBase);
  }
  if (!runtime || commNorm !== exeBase) push(commNorm);
  return out;
}

function resolveApp(pid, info, options = {}) {
  const locale = options.locale || DEFAULT_LOCALE;
  const selfExe = options.selfExe || '';
  const comm = info.comm || '';
  const exe = info.exe || '';
  const argv = Array.isArray(info.argv) ? info.argv : [];
  const cgroup = info.cgroup || '';
  const unit = unitOf(cgroup);
  buildIndex();

  if (exe && selfExe && exe === selfExe) {
    return makeApp({
      key: 'app:self',
      name: translate(locale, 'app.name'),
      kind: 'self',
      iconRef: path.join(__dirname, '..', 'assets', 'icon.png'),
      root: path.dirname(exe),
    });
  }

  // 1. Docker 容器：整个容器的进程算一个应用
  const docker = /^docker-([0-9a-f]{12,64})\.scope$/.exec(unit) ||
    /\/docker\/([0-9a-f]{12,64})(?:$|[/.])/.exec(cgroup);
  if (docker) {
    const short = docker[1].slice(0, 12);
    const container = containerInfo(docker[1]);
    return makeApp({
      key: `container:${short}`,
      name: container.name || `Docker ${short}`,
      kind: 'container',
      iconBundled: 'docker',
      root: container.image || short,
    });
  }

  // 2. GNOME / systemd 应用 scope：app-<desktop-id>-<pid>.scope
  const rootDir = installRoot(exe);
  const scopeId = appScopeId(unit);
  if (scopeId) {
    const direct = lookupName(scopeId) || lookupName(scopeId.replace(/^gnome-/, ''));
    if (direct && entryOwnsExe(direct, exe, rootDir)) {
      return desktopApp(direct, locale, rootDir || direct.launchDirs[0]);
    }
  }

  // 3. 可执行文件所在目录命中某个 .desktop 的 Exec 目录
  //    例：/opt/wechat/*、/opt/google/chrome/*
  const dirEntry = matchLaunchDir(exe);
  if (dirEntry) return desktopApp(dirEntry, locale, rootDir || dirEntry.launchDirs[0]);

  // 4. 安装根目录 / 可执行文件名 / comm 命中桌面文件名
  //    /usr/libexec 下是系统内部助手，它们经常和某个测试 desktop 文件同名
  if (!exe.startsWith('/usr/libexec/')) {
    for (const candidate of nameCandidates(exe, comm, rootDir, isInterpreter(exe))) {
      const entry = lookupName(candidate);
      if (entry) return desktopApp(entry, locale, rootDir || entry.launchDirs[0]);
    }
  }

  // 5. systemd 用户服务（dsh-web.service、org.gnome.Shell@ubuntu.service…）
  const service = serviceOf(cgroup, unit);
  if (service && !GENERIC_UNIT_RE.test(service)) return serviceApp(service, locale);

  // 6. 解释器脚本 + 项目根：node / python / php 起的开发服务器
  if (isInterpreter(exe)) {
    const script = scriptFromArgv(argv);
    if (script === 'tsserver') {
      return makeApp({
        key: 'tool:tsserver',
        name: 'TypeScript Server',
        kind: 'tool',
        iconBundled: 'typescript',
      });
    }
    const cwd = readLink(`/proc/${pid}/cwd`);
    // Electron 应用常带独立的 node 辅助进程（如微信开发者工具的调试服务），
    // 它们的 cwd 在应用安装目录里，按所在目录归回应用
    const cwdEntry = appFromCwd(cwd);
    if (cwdEntry) return desktopApp(cwdEntry, locale, installRoot(cwd) || cwdEntry.launchDirs[0]);
    const project = projectInfo(cwd);
    if (project.repo || project.marker) {
      const name = devName(project, script, cwd);
      return makeApp({
        key: `dev:${project.repo || project.marker}`,
        name,
        kind: 'dev',
        iconBundled: /^python/i.test(path.basename(exe || '')) ? 'python' : '',
        root: project.marker || project.repo,
      });
    }
    if (script && !JUNK_SCRIPTS.has(script.toLowerCase())) {
      return makeApp({
        key: `dev:${script}`,
        name: prettify(script),
        kind: 'dev',
        iconBundled: /^python/i.test(path.basename(exe || '')) ? 'python' : '',
      });
    }
    return makeApp({
      key: `bin:${exe}`,
      name: runtimeLabel(exe) || prettify(path.basename(exe || 'node')),
      kind: 'process',
      iconBundled: /^python/i.test(path.basename(exe || '')) ? 'python' : '',
      root: path.dirname(exe),
    });
  }

  // 7. 临时 scope 的创建者：dsh-subprocess-<pid>-xxx.scope 归到创建它的服务
  const inherited = serviceFromScopeCreator(unit);
  if (inherited && !GENERIC_UNIT_RE.test(inherited)) return serviceApp(inherited, locale);

  // 8. 安装根目录兜底
  if (rootDir) {
    const base = path.basename(rootDir);
    return makeApp({
      key: `root:${rootDir}`,
      name: PROC_LABELS[base.toLowerCase()] || prettify(base),
      kind: 'app',
      iconBundled: base.toLowerCase() === 'electron' ? 'electron' : '',
      root: rootDir,
    });
  }

  // 桌面门户是一组系统服务，合并成一行
  if (path.basename(exe).startsWith('xdg-desktop-portal')) {
    return makeApp({
      key: 'svc:xdg-desktop-portal',
      name: 'Desktop Portal',
      kind: 'service',
      iconBundled: 'portal',
      root: '/usr/libexec',
    });
  }

  // 9. 单二进制 / comm 兜底
  const binary = exe ? path.basename(exe) : '';
  const norm = normalizeComm(binary) || normalizeComm(comm);
  let fallbackName = PROC_LABELS[norm] || '';
  if (!fallbackName && norm.startsWith('xdg-desktop-portal')) fallbackName = 'Desktop Portal';
  if (!fallbackName) fallbackName = prettify(binary) || prettify(comm) || translate(locale, 'proc.unknown');
  return makeApp({
    key: exe ? `bin:${exe}` : `comm:${norm || 'unknown'}`,
    name: fallbackName,
    kind: 'process',
    iconBundled: /^python/i.test(norm) ? 'python' : '',
    root: path.dirname(exe),
  });
}

module.exports = { resolveApp };
