<div align="center">

<img src="docs/banner.png" alt="Memory Monitor — always-on-top memory pressure for Linux desktops" width="100%" />

<h1>Memory Monitor</h1>

<p><strong>Live memory usage, PSI pressure and the top memory consumers — in a corner pill.</strong><br />
Click the pill to expand a panel with per-app rankings, a 60-second trend and system memory details.</p>

<p>
  <a href="https://github.com/Huabin1010/mem-monitor/releases/latest"><img src="https://img.shields.io/github/v/release/Huabin1010/mem-monitor?color=6366f1&amp;label=release" alt="Latest release" /></a>
  <img src="https://img.shields.io/github/license/Huabin1010/mem-monitor?color=blue" alt="MIT license" />
  <img src="https://img.shields.io/badge/platform-Linux-0ea5e9.svg" alt="Platform: Linux" />
  <img src="https://img.shields.io/badge/Electron-44-47848f.svg" alt="Built with Electron" />
  <img src="https://img.shields.io/badge/i18n-EN%20%7C%20%E7%AE%80%E4%B8%AD%20%7C%20%E7%B9%81%E4%B8%AD-8b5cf6.svg" alt="English, Simplified Chinese and Traditional Chinese" />
</p>

<p>English · <a href="README.zh-CN.md">简体中文</a></p>

</div>

## Why Memory Monitor?

- **Pressure, not just a percentage.** Uses Linux PSI (`/proc/pressure/memory`)
  to tell the difference between a full page cache and a system that is actually
  struggling, and colors the pill green, orange or red.
- **No root, no daemon, no dashboard.** It reads `/proc` in the background and
  installs per user. There is no service to enable and nothing to configure
  before first launch.
- **Shows who is using the memory.** Processes are grouped by application across
  child processes, so one browser with 34 renderers appears as a single line.
- **Speaks your language.** English, Simplified Chinese and Traditional Chinese,
  following the desktop locale by default.

## Screenshots

The widget stays above other windows and restores its position on the next launch:

![Memory Monitor running on a Linux desktop](docs/desktop.png)

<table>
  <tr>
    <td align="center" width="25%"><b>Collapsed pill</b></td>
    <td align="center" width="37%"><b>Reclaim tab</b></td>
    <td align="center" width="37%"><b>System tab</b></td>
  </tr>
  <tr>
    <td align="center" valign="top"><img src="docs/preview-en-pill.png" alt="Collapsed memory pill" width="150" /></td>
    <td align="center" valign="top"><img src="docs/preview-en-clean.png" alt="Reclaim tab with top memory usage" width="270" /></td>
    <td align="center" valign="top"><img src="docs/preview-en-system.png" alt="System tab with PSI pressure and trend chart" width="270" /></td>
  </tr>
</table>

## Features

![Feature tour of the Memory Monitor panel](docs/features.png)

- **Corner pill** — percent ring plus pressure state, colored green / orange / red.
  Drag it anywhere; the position survives restarts.
- **Detail panel**
  - `Reclaim`: reclaimable cache size and the top 8 memory consumers, aggregated
    by application across child processes. Desktop icons are resolved from
    `.desktop` files; apps such as TypeScript and Docker use built-in brand icons.
  - `System`: CPU temperature, used memory, usage, Linux PSI memory pressure,
    a 60-second memory/cache chart, and available / swap / cache details.
- **Interaction** — click the pill to expand; drag the pill or the panel header to
  move the window; click outside or press `Esc` to collapse; `Ctrl+Shift+M` toggles
  globally; the tray menu can also open / collapse the panel. The window stays on
  all workspaces and does not appear in the Dock or taskbar.
- **Pill size** — 20% larger than the original by default. Pick small / medium /
  large in `System`, or hold `Ctrl` and scroll on the pill. The value is stored as
  `pillScale` in the config file.
- **Localization** — follows the system language on first run. Switch languages in
  `System` → `Language`; the choice is stored as `language` in the config file.
- **Smooth transitions** — window scaling, panel fade and a subtle pill bounce.
- **Tray menu** — open / collapse the panel and quit.
- **Reclaim is a preview** — the cleanup action is intentionally disabled for now.

## Requirements

- Linux with X11, or Wayland with XWayland available.
- Node.js 18+ and npm.
- GNOME users need the AppIndicator extension for the tray icon (enabled by
  default on Ubuntu). The pill and keyboard shortcut work even without a tray.

> On GNOME/Wayland the compositor ignores absolute window positioning unless the
> app runs through XWayland. Always start it with `npm start` / `bin/mem-monitor`
> (or the installed launcher), which sets `ELECTRON_OZONE_PLATFORM_HINT=x11`.

> On distributions that block unprivileged user namespaces (Ubuntu 23.10+), npm
> cannot create Electron's root-owned SUID sandbox helper. The launcher detects
> this and adds `--no-sandbox`; the UI only loads local files, so no remote
> content is exposed.

## Install

### From a release tarball

Download `mem-monitor-<version>.tar.gz` from the
[latest release](https://github.com/Huabin1010/mem-monitor/releases/latest), then:

```bash
tar -xzf mem-monitor-1.0.0.tar.gz
cd mem-monitor-1.0.0
./install.sh
```

The installer copies the app to `~/.local/share/mem-monitor`, installs
dependencies, creates `~/.local/bin/mem-monitor` and adds a desktop entry. Set
`PREFIX=/some/prefix ./install.sh` to install elsewhere. No root access is needed.

### From source

```bash
git clone https://github.com/Huabin1010/mem-monitor.git
cd mem-monitor
npm install
npm start
```

## Usage

| Action | How |
| --- | --- |
| Expand / collapse | Click the pill, or press `Ctrl+Shift+M` |
| Move the widget | Drag the pill or the panel header |
| Resize the pill | `System` → `Pill size`, or `Ctrl` + scroll on the pill |
| Reset position | `Reset position` in the panel footer |
| Launch at login | Enable `Launch at login`, or run `npm run autostart:enable` |
| Quit | Tray icon → `Quit Memory Monitor` |

Launch at login writes `~/.config/autostart/mem-monitor.desktop`. Position is saved
as `anchorRight` / `anchorTop`; the default is the top-right corner.

## Configuration

Settings live in:

```
${XDG_CONFIG_HOME:-~/.config}/Memory Monitor/config.json
```

```jsonc
{
  "autoCollapse": true,
  "alertEnabled": true,
  "refreshSeconds": 1,
  "pillScale": 1.2,
  "anchorRight": 3030,
  "anchorTop": 1160,
  "language": "auto"
}
```

## Localization

The UI follows the desktop locale on first run and falls back to English.

| Language | Code |
| --- | --- |
| English | `en-US` |
| 简体中文 | `zh-CN` |
| 繁體中文 | `zh-TW` |

Choose a language in `System` → `Language`, or set `language` to `auto`, `en-US`,
`zh-CN` or `zh-TW`. `auto` resolves the desktop locale, mapping `zh-HK` / `zh-TW`
to Traditional Chinese and everything else outside `zh` / `en` to English.

To add a language, copy a dictionary in [`src/locales.js`](src/locales.js) and add
the locale code to the language selector in
[`src/renderer/index.html`](src/renderer/index.html).

## Data sources

| Metric | Source |
| --- | --- |
| Total / available / cache / swap | `/proc/meminfo` |
| Memory pressure (PSI 10s / 60s) | `/proc/pressure/memory` |
| CPU temperature | `/sys/class/hwmon/*/temp*_input`, falling back to `/sys/class/thermal/thermal_zone*/temp` |
| Per-app memory | `VmRSS` from `/proc/<pid>/status`, grouped by process / executable name |
| App icons | `.desktop` files under `/usr/share/applications` (Exec / StartupWMClass / Icon), resolved against the current GTK icon theme |

Notes:

- `Used memory` = `MemTotal - MemAvailable`, matching GNOME System Monitor and
  excluding reclaimable cache.
- The top list can sum to more than physical memory: pages shared by several
  processes are counted for each group. Use it for relative ranking, not exact
  accounting.
- Pressure levels: low (default) / medium (usage ≥ 80%, PSI full ≥ 0.5 or PSI
  some ≥ 10) / high (usage ≥ 92%, PSI full ≥ 5 or PSI some ≥ 40).
- Processes without a matching icon (for example script services) fall back to a
  letter avatar.

## Project structure

```
mem-monitor/
├── bin/mem-monitor               # launcher (sets XWayland environment variables)
├── install.sh                    # per-user installer used by release tarballs
├── src/
│   ├── main.js                   # window placement, tray, IPC, autostart
│   ├── metrics.js                # /proc sampling and process aggregation
│   ├── icons.js                  # .desktop / icon-theme resolution and cache
│   ├── locales.js                # en-US / zh-CN / zh-TW dictionaries
│   ├── preload.js                # contextBridge API
│   └── renderer/                 # pill and panel UI (plain HTML/CSS/JS)
├── scripts/
│   ├── generate-icon.js          # dependency-free PNG icon generator
│   └── generate-docs-images.js   # README banners and feature graphics
├── docs/                         # screenshots and showcase images
└── assets/                       # generated icons
```

## Known limitations

- Linux only.
- Dragging is limited to the primary display; moving the widget to another
  monitor is not supported yet.
- Wayland sessions require XWayland; a pure-Wayland compositor without XWayland
  cannot force the window position.
- Hardware acceleration is disabled to avoid GPU-process crashes on some
  NVIDIA/Mesa setups; the 2D UI uses software rendering.
- The tray icon needs the AppIndicator extension on GNOME. The pill and shortcut
  still work if the tray is unavailable.
- Reclaiming page cache is not implemented yet; the button is disabled.

## Roadmap

- Implement cache reclaim (root / polkit authorization) with a before/after view.
- Per-app actions: inspect processes and kill abnormal consumers with confirmation.
- Persist history and send high-usage notifications.

## Contributing

Issues and pull requests are welcome. Please keep commits focused and written in
English. Before submitting, run:

```bash
node --check src/main.js
node --check src/metrics.js
node --check src/locales.js
node --check src/preload.js
node --check src/renderer/app.js
```

Screenshots can be regenerated without touching a running instance:

```bash
MEM_MONITOR_MODE=collapsed MEM_MONITOR_SNAPSHOT=/tmp/pill.png MEM_MONITOR_SNAPSHOT_EXIT=1 ./bin/mem-monitor
MEM_MONITOR_SNAPSHOT=/tmp/panel.png MEM_MONITOR_SNAPSHOT_EXIT=1 ./bin/mem-monitor
MEM_MONITOR_TAB=system MEM_MONITOR_SNAPSHOT=/tmp/system.png MEM_MONITOR_SNAPSHOT_EXIT=1 ./bin/mem-monitor
```

The README banners and annotated feature graphics are generated from the app
screenshots:

```bash
npm run docs:images   # needs Chrome or Chromium, or CHROME=/path/to/chrome
```

## License

[MIT](LICENSE) © 2026 Huabin1010
