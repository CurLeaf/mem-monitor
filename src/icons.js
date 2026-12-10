'use strict';

// 图标引用 → data URL。引用来自桌面文件的 Icon= 字段（图标名或绝对路径），
// 找不到时依次退到应用的 stem / WMClass，仍找不到就返回 null，
// 由界面回退为字母头像。

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const HOME = os.homedir();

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

// 应用里显示 22px，优先取中小尺寸，512 只在没有其它尺寸时使用
const SIZE_DIRS = ['scalable', '128x128', '96x96', '64x64', '256x256', '48x48', '32x32', '192x192', '512x512'];
const EXT_ORDER = ['svg', 'png'];
const MAX_ICON_BYTES = 600 * 1024;

const ASSET_ICON_DIR = path.join(__dirname, '..', 'assets', 'icons');

// 系统里没有对应桌面图标的品牌，使用项目内置图标
const BUNDLED_ICONS = {
  docker: 'docker.svg',
  typescript: 'typescript.svg',
  dsh: 'dsh.svg',
  electron: 'electron.svg',
  gnome: 'gnome.svg',
  python: 'python.svg',
  portal: 'portal.svg',
};

let themesCache = null;
const iconPathCache = new Map();
const dataUrlCache = new Map();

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
      timeout: 600,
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

function findIconFile(icon) {
  if (!icon) return null;
  if (path.isAbsolute(icon)) return isFile(icon) ? icon : null;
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
              : ext === '.ico'
                ? 'image/x-icon'
                : '';
      if (mime) result = `data:${mime};base64,${buffer.toString('base64')}`;
    }
  } catch {
    result = null;
  }
  dataUrlCache.set(file, result);
  return result;
}

function iconDataUrl(ref) {
  if (!ref) return null;
  return toDataUrl(findIconFile(ref));
}

function bundledIconDataUrl(name) {
  const file = BUNDLED_ICONS[name];
  if (!file) return null;
  return toDataUrl(path.join(ASSET_ICON_DIR, file));
}

/**
 * 解析一个应用分组（metrics 返回的结构）对应的官方图标，返回 data URL；
 * 解析不到时返回 null，界面回退为字母头像。
 */
function resolveAppIcon(app) {
  if (!app) return null;
  if (app.iconBundled) {
    const bundled = bundledIconDataUrl(app.iconBundled);
    if (bundled) return bundled;
  }
  const refs = [];
  if (app.iconRef) refs.push(app.iconRef);
  if (Array.isArray(app.iconRefs)) {
    for (const ref of app.iconRefs) {
      if (ref && !refs.includes(ref)) refs.push(ref);
    }
  }
  for (const ref of refs) {
    const dataUrl = iconDataUrl(ref);
    if (dataUrl) return dataUrl;
  }
  return null;
}

module.exports = { iconDataUrl, bundledIconDataUrl, resolveAppIcon };
