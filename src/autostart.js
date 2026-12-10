'use strict';

// 登录自启用的 .desktop 文件。app 内的「开机自启」开关和
// `npm run autostart:*` 都走这里，保证两条路径写出完全相同的入口。
//
// 两个环境差异会决定自启能不能活下来：
// 1) GNOME/Wayland 下绝对定位依赖 XWayland，所以 Exec 必须带 --ozone-platform=x11；
// 2) npm 下载的 chrome-sandbox 没有 root:4755，Ubuntu 23.10+ 又禁了非特权
//    user namespace，直接 exec Electron 会在登录时 FATAL 退出
//    （sandbox/linux/suid/client/setuid_sandbox_host.cc:166，退出码 133）。
//    和 bin/mem-monitor 的兜底保持一致：确认拿不到 SUID 助手就补 --no-sandbox。

const fs = require('fs');
const os = require('os');
const path = require('path');

const FILE_NAME = 'mem-monitor.desktop';

function autostartFile(home = os.homedir()) {
  return path.join(home, '.config', 'autostart', FILE_NAME);
}

function needsSandboxFallback(execPath = process.execPath) {
  try {
    const helper = path.join(path.dirname(execPath), 'chrome-sandbox');
    return !(fs.statSync(helper).mode & 0o4000);
  } catch {
    return true;
  }
}

function buildEntry({ name, comment, execPath, appPath }) {
  const sandboxFlag = needsSandboxFallback(execPath) ? ' --no-sandbox' : '';
  return [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${name}`,
    `Comment=${comment}`,
    `Exec=env ELECTRON_OZONE_PLATFORM_HINT=x11 "${execPath}" "${appPath}" --ozone-platform=x11${sandboxFlag}`,
    'Terminal=false',
    'StartupNotify=false',
    'X-GNOME-Autostart-enabled=true',
    'X-GNOME-Autostart-Delay=3',
    '',
  ].join('\n');
}

function isEnabled(home = os.homedir()) {
  return fs.existsSync(autostartFile(home));
}

function enable({ home = os.homedir(), ...entry }) {
  const file = autostartFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buildEntry(entry));
  return file;
}

function disable(home = os.homedir()) {
  const file = autostartFile(home);
  try {
    fs.unlinkSync(file);
  } catch {
    // 文件本来就不存在
  }
  return file;
}

module.exports = {
  autostartFile,
  needsSandboxFallback,
  buildEntry,
  isEnabled,
  enable,
  disable,
};
