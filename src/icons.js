'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const HOME = os.homedir();

const DESKTOP_DIRS = [
  '/usr/share/applications',
  '/usr/local/share/applications',
  '/var/lib/snapd/desktop/applications',
  '/var/lib/flatpak/exports/share/applications',
  path.join(HOME, '.local/share/applications'),
  path.join(HOME, '.local/share/flatpak/exports/share/applications'),
];

const ICON_BASES = [
  '/usr/share/icons',
  '/usr/local/share/icons',
  '/var/lib/flatpak/exports/share/icons',
  path.join(HOME, '.local/share/icons'),
  path.join(HOME, '.icons'),
];

const PIXMAP_DIRS = [
  '/usr/share/pixmaps',
  '/usr/local/share/pixmaps',
  path.join(HOME, '.local/share/pixmaps'),
];

const SIZE_DIRS = ['scalable', '512x512', '256x256', '192x192', '128x128', '96x96', '64x64', '48x48', '32x32'];
const EXT_ORDER = ['svg', 'png'];
const MAX_ICON_BYTES = 600 * 1024;

const ASSET_ICON_DIR = path.join(__dirname, '..', 'assets', 'icons');

// 系统里没有对应桌面图标的进程，使用项目内置的品牌图标
const BUNDLED_ICONS = {
  docker: 'docker.svg',
  dockerd: 'docker.svg',
  'docker-engine': 'docker.svg',
  'docker-proxy': 'docker.svg',
  'docker-daemon': 'docker.svg',
  typescript: 'typescript.svg',
  tsserver: 'typescript.svg',
  'typescript-server': 'typescript.svg',
};

// 进程名与桌面图标名不一致时的补充映射
const ALIASES = {
  chrome: ['google-chrome'],
  'google-chrome-stable': ['google-chrome'],
  msedge: ['microsoft-edge'],
  edge: ['microsoft-edge'],
  'microsoft-edge-stable': ['microsoft-edge'],
  chromium: ['chromium-browser'],
  dockerd: ['docker'],
  'docker-proxy': ['docker'],
  'docker-engine': ['docker'],
  tsserver: ['typescript'],
  'typescript-server': ['typescript'],
  'cursor-byok-des': ['cursor-byok-desktop'],
};

const STOP_TOKENS = new Set([
  'env', 'sh', 'bash', 'run', 'snap', 'flatpak', 'gtk-launch', 'sh', '-c',
]);

let desktopIndexReady = false;
const entryByKey = new Map();
const iconPathCache = new Map();
const dataUrlCache = new Map();
const resolvedByKey = new Map();
let themesCache = null;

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

function getThemes() {
  if (themesCache) return themesCache;
  let active = '';
  try {
    active = execFileSync('gsettings', ['get', 'org.gnome.desktop.interface', 'icon-theme'], {
      encoding: 'utf8',
      timeout: 800,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .trim()
      .replace(/^'|'$/g, '');
  } catch {
    // 没有 gsettings 时使用常见主题
  }
  themesCache = [...new Set([active, 'Yaru', 'Yaru-dark', 'hicolor', 'Adwaita', 'breeze', 'Papirus'].filter(Boolean))];
  return themesCache;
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

function slug(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function addEntry(key, entry) {
  if (!key) return;
  const normalized = String(key).toLowerCase();
  if (normalized.length < 2) return;
  if (!entryByKey.has(normalized)) entryByKey.set(normalized, entry);
}

function parseDesktopFile(file, filename) {
  const text = readText(file);
  if (!text) return;

  let section = '';
  let name = '';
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
    else if (!execLine && line.startsWith('Exec=')) execLine = line.slice(5).trim();
    else if (!icon && line.startsWith('Icon=')) icon = line.slice(5).trim();
    else if (!wmClass && line.startsWith('StartupWMClass=')) wmClass = line.slice(15).trim();
  }

  if (!icon) return;
  const entry = { icon, name: name || path.basename(filename, '.desktop') };

  const stem = path.basename(filename, '.desktop');
  addEntry(stem, entry);
  if (wmClass) addEntry(wmClass, entry);
  if (name) {
    addEntry(slug(name), entry);
    addEntry(name, entry);
  }

  const tokens = tokenize(execLine.replace(/%[fFuUdDnNickvm]/g, ' '));
  for (const token of tokens) {
    if (!token || token.startsWith('-')) continue;
    if (/^\w+=/.test(token) && !token.includes('/')) continue;
    const base = path.basename(token).toLowerCase();
    if (!base || STOP_TOKENS.has(base)) continue;
    addEntry(base, entry);
  }
  // flatpak run org.example.App / snap 包名
  for (let i = 0; i < tokens.length - 1; i++) {
    if (tokens[i] === 'run' || tokens[i] === 'snap') {
      const base = path.basename(tokens[i + 1]).toLowerCase();
      if (base) addEntry(base, entry);
    }
  }
}

function buildDesktopIndex() {
  if (desktopIndexReady) return;
  desktopIndexReady = true;
  for (const dir of DESKTOP_DIRS) {
    let files;
    try {
      files = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const file of files) {
      if (file.endsWith('.desktop')) parseDesktopFile(path.join(dir, file), file);
    }
  }
}

function findIconFile(icon) {
  if (!icon) return null;
  if (path.isAbsolute(icon)) {
    return isFile(icon) ? icon : null;
  }
  if (iconPathCache.has(icon)) return iconPathCache.get(icon);

  const name = path.basename(icon).replace(/\.(png|svg|xpm|ico)$/i, '');
  let found = null;

  for (const dir of PIXMAP_DIRS) {
    for (const ext of EXT_ORDER) {
      const candidate = path.join(dir, `${name}.${ext}`);
      if (isFile(candidate)) {
        found = candidate;
        break;
      }
    }
    if (found) break;
  }

  if (!found) {
    const themes = getThemes();
    for (const base of ICON_BASES) {
      for (const theme of themes) {
        for (const size of SIZE_DIRS) {
          for (const ext of EXT_ORDER) {
            const candidate = path.join(base, theme, size, 'apps', `${name}.${ext}`);
            if (isFile(candidate)) {
              found = candidate;
              break;
            }
          }
          if (found) break;
        }
        if (found) break;
      }
      if (found) break;
    }
  }

  iconPathCache.set(icon, found);
  return found;
}

function toDataUrl(file) {
  if (!file) return null;
  if (dataUrlCache.has(file)) return dataUrlCache.get(file);
  let result = null;
  try {
    const buffer = fs.readFileSync(file);
    if (buffer.length <= MAX_ICON_BYTES) {
      const ext = path.extname(file).toLowerCase();
      const mime =
        ext === '.svg'
          ? 'image/svg+xml'
          : ext === '.png'
            ? 'image/png'
            : ext === '.jpg' || ext === '.jpeg'
              ? 'image/jpeg'
              : '';
      if (mime) result = `data:${mime};base64,${buffer.toString('base64')}`;
    }
  } catch {
    result = null;
  }
  dataUrlCache.set(file, result);
  return result;
}

function candidateNames(proc) {
  const names = [];
  const push = (value) => {
    if (!value) return;
    const base = String(value).toLowerCase().trim();
    if (!base) return;
    if (!names.includes(base)) names.push(base);

    const stripped = base.replace(/-(stable|beta|dev|desktop|bin|linux|appimage)$/g, '');
    if (stripped && stripped !== base && !names.includes(stripped)) names.push(stripped);

    for (const alias of ALIASES[base] || ALIASES[stripped] || []) {
      if (!names.includes(alias)) names.push(alias);
    }
  };

  if (proc.exe) push(path.basename(proc.exe));
  push(proc.comm);
  push(proc.name);
  return names;
}

function bundledIconFile(names) {
  for (const name of names) {
    const key = name.replace(/[\s_.]+/g, '-');
    if (BUNDLED_ICONS[key]) return path.join(ASSET_ICON_DIR, BUNDLED_ICONS[key]);
  }
  return null;
}

/**
 * 解析进程分组的应用图标，返回 data URL；无法解析时返回 null（界面回退为字母头像）。
 */
function resolveProcessIcon(proc) {
  if (!proc || !proc.key) return null;
  if (resolvedByKey.has(proc.key)) return resolvedByKey.get(proc.key);

  buildDesktopIndex();
  const names = candidateNames(proc);

  const bundled = bundledIconFile(names);
  if (bundled) {
    const dataUrl = toDataUrl(bundled);
    if (dataUrl) {
      resolvedByKey.set(proc.key, dataUrl);
      return dataUrl;
    }
  }

  let iconRef = '';
  for (const name of names) {
    const entry = entryByKey.get(name);
    if (entry && entry.icon) {
      iconRef = entry.icon;
      break;
    }
  }

  if (!iconRef) {
    for (const name of names) {
      if (findIconFile(name)) {
        iconRef = name;
        break;
      }
    }
  }

  let dataUrl = null;
  if (iconRef) {
    const file = findIconFile(iconRef);
    dataUrl = toDataUrl(file);
  }
  resolvedByKey.set(proc.key, dataUrl);
  return dataUrl;
}

module.exports = { resolveProcessIcon };
