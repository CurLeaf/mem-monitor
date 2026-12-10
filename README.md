<div align="center">

<img src="docs/banner.png" alt="Memory Monitor — always-on-top memory pressure for Linux desktops" width="100%" />

<h1>Memory Monitor</h1>

<p><strong>Live memory usage, PSI pressure and the top memory consumers — in a corner ball.</strong><br />
Click the ball to expand a panel with per-app rankings, a 60-second trend and system memory details.</p>

<p>
  <a href="https://github.com/Huabin1010/mem-monitor/releases/latest"><img src="https://img.shields.io/github/v/release/Huabin1010/mem-monitor?color=866dee&amp;label=release" alt="Latest release" /></a>
  <img src="https://img.shields.io/github/license/Huabin1010/mem-monitor?color=blue" alt="MIT license" />
  <img src="https://img.shields.io/badge/platform-Linux-3F99E8.svg" alt="Platform: Linux" />
  <img src="https://img.shields.io/badge/Electron-44-47848f.svg" alt="Built with Electron" />
  <img src="https://img.shields.io/badge/i18n-EN%20%7C%20%E7%AE%80%E4%B8%AD%20%7C%20%E7%B9%81%E4%B8%AD-866dee.svg" alt="English, Simplified Chinese and Traditional Chinese" />
</p>

<p>English · <a href="README.zh-CN.md">简体中文</a></p>

</div>

## Why Memory Monitor?

- **Pressure, not just a percentage.** Uses Linux PSI (`/proc/pressure/memory`)
  to tell the difference between a full page cache and a system that is actually
  struggling, and colors the ball blue, amber or red.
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
    <td align="center" width="25%"><b>Collapsed ball</b></td>
    <td align="center" width="37%"><b>Reclaim tab</b></td>
    <td align="center" width="37%"><b>System tab</b></td>
  </tr>
  <tr>
    <td align="center" valign="top"><img src="docs/preview-en-pill.png" alt="Collapsed memory ball" width="150" /></td>
    <td align="center" valign="top"><img src="docs/preview-en-clean.png" alt="Reclaim tab with top memory usage" width="270" /></td>
    <td align="center" valign="top"><img src="docs/preview-en-system.png" alt="System tab with PSI pressure and trend chart" width="270" /></td>
  </tr>
</table>

## Features

![Feature tour of the Memory Monitor panel](docs/features.png)

- **Corner ball** — percent ring plus pressure state, colored blue / amber / red.
  Drag it anywhere; the position survives restarts.
- **Detail panel**
  - `Reclaim` (default tab): cleanable memory (the sum of unlocked high-usage apps) and the
    top 12 memory consumers, aggregated by application across child processes,
    plus live download/upload speed with a 60-second throughput chart.
    Desktop icons are resolved from `.desktop` files; apps such as TypeScript
    and Docker use built-in brand icons. Lock apps to keep them during cleanup,
    or end one app with the ✕ button; both use an inline confirmation.
    One-click cleanup ends unlocked high-usage apps after an inline
    confirmation; the monitor itself and desktop system processes are never touched.
  - `System`: CPU temperature, used memory, usage, Linux PSI memory pressure,
    a 60-second memory/cache chart, and available / swap / cache details.
- **Interaction** — click the ball to expand; drag the ball or the panel header to
  move the window; click outside or press `Esc` to collapse; `Ctrl+Shift+M` toggles
  globally; the tray menu can also open / collapse the panel. The window stays on
  all workspaces and does not appear in the Dock or taskbar.
- **Localization** — follows the system language automatically. English,
  Simplified Chinese and Traditional Chinese are bundled; other locales fall
  back to English.
- **Smooth transitions** — the window scales frame by frame on a sine ease; the panel
  grows out of the pill and its content fades up once the shell is nearly grown, while
  collapsing fades out before shrinking back, so text never squeezes mid-animation.
- **Tray menu** — open / collapse the panel and quit.

## Requirements

- Linux with X11, or Wayland with XWayland available.
- Node.js 18+ and npm.
- GNOME users need the AppIndicator extension for the tray icon (enabled by
  default on Ubuntu). The ball and keyboard shortcut work even without a tray.

> On GNOME/Wayland the compositor ignores absolute window positioning unless the
> app runs through XWayland. Always start it with `npm start` / `bin/mem-monitor`
> (or the installed launcher), which sets `ELECTRON_OZONE_PLATFORM_HINT=x11`.

> On distributions that block unprivileged user namespaces (Ubuntu 23.10+), npm
> cannot create Electron's root-owned SUID sandbox helper. The launcher and the
> login autostart entry detect this and add `--no-sandbox`; the UI only loads
> local files, so no remote content is exposed.

## Install

### From a release tarball

Download `mem-monitor-<version>.tar.gz` from the
[latest release](https://github.com/Huabin1010/mem-monitor/releases/latest), then:

```bash
tar -xzf mem-monitor-2.2.1.tar.gz
cd mem-monitor-2.2.1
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
| Expand / collapse | Click the ball, or press `Ctrl+Shift+M` |
| Move the widget | Drag the ball or the panel header |
| Reset position | `Reset position` in the panel footer |
| Launch at login | Enable `Launch at login`, or run `npm run autostart:enable` |
| End an app | `Reclaim` → ✕ on the row → confirm |
| Keep an app during cleanup | `Reclaim` → lock icon on the row |
| Safe cleanup | `Reclaim` → `Safe cleanup` below the gauge → confirm |
| Quit | Tray icon → `Quit Memory Monitor` |

Launch at login writes `~/.config/autostart/mem-monitor.desktop`. Turning the
toggle on in the running app and running `npm run autostart:enable` write the
same entry, so whichever copy you enable — source checkout or installed release —
is the one that starts at login. `npm run autostart:status` prints what is
currently written, `npm run autostart:disable` removes it. Position is saved as
`anchorRight` / `anchorTop`; the default is the top-right corner.

## Cleaning tmpfs leftovers

`/tmp` and `/dev/shm` are tmpfs mounts: files stored there live in RAM and belong
to no process, so the TOP list can never show them. The **Safe cleanup** button
below the gauge on the `Reclaim` tab scans those leftovers and, after
confirmation, removes only unopened files untouched for more than two hours — no
app is closed. The same logic is available in a terminal:

```bash
npm run clean:tmp                              # dry run, changes nothing
npm run clean:tmp -- --apply                   # delete temp files untouched for 2h
npm run clean:tmp -- --age 30m --min-size 4M --mount /tmp --apply
```

| Option | Meaning |
| --- | --- |
| `--apply` | actually delete; without it the run only lists |
| `--age <dur>` | only entries untouched for longer than this, default `2h` (`30m` / `12h` / `3d`) |
| `--min-size <sz>` | ignore smaller entries, default `1M` |
| `--mount <path>` | tmpfs mount to scan, repeatable, default `/tmp` and `/dev/shm` |

Safety: only entries owned by the current user and referenced by no process
(`fd` / `cwd` / `exe`) are removed; sockets, X11/ICE locks, `systemd-private-`,
`snap-private-` and pulse IPC files are always skipped. The process scan is
repeated right before deleting, and anything that became busy is left alone.

The report also lists deleted-but-open files: they are gone from the directory
tree yet pinned in RAM by an inode. Only restarting the holder frees them, so
they are reported, never touched.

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
  "protectedApps": ["chrome"]
}
```

`protectedApps` stores the process-group keys that one-click cleanup must keep;
toggle them with the lock button on a row.

## Localization

The UI follows the desktop locale automatically and falls back to English.

| Language | Code |
| --- | --- |
| English | `en-US` |
| 简体中文 | `zh-CN` |
| 繁體中文 | `zh-TW` |

`zh-HK` and `zh-TW` map to Traditional Chinese, other `zh` locales to Simplified
Chinese, and `en` locales to English; everything else falls back to English.
There is no language switch in the app.

To add a language, copy a dictionary in [`src/locales.js`](src/locales.js) and map
the locale code in `normalizeLocale()`.

## Data sources

| Metric | Source |
| --- | --- |
| Total / available / cache / swap | `/proc/meminfo` |
| Memory pressure (PSI 10s / 60s) | `/proc/pressure/memory` |
| CPU temperature | `/sys/class/hwmon/*/temp*_input`, falling back to `/sys/class/thermal/thermal_zone*/temp` |
| Network speed | `/proc/net/dev` counters for the default-route interface (falling back to the busiest non-loopback interface), sampled on every refresh |
| Per-app memory | `VmRSS` from `/proc/<pid>/status`, grouped by application identity: `.desktop` entries (Exec / StartupWMClass), GNOME app scopes, Docker containers, systemd units, or the project of an interpreter script |
| App icons | `.desktop` files under `/usr/share/applications` (Icon / Exec / StartupWMClass), resolved against the current GTK icon theme; Docker and TypeScript use bundled brand icons |

Notes:

- `Used memory` = `MemTotal - MemAvailable`, matching GNOME System Monitor and
  excluding reclaimable cache.
- The top list can sum to more than physical memory: pages shared by several
  processes are counted for each group. Use it for relative ranking, not exact
  accounting.
- An application's main, renderer and helper processes are merged into one row;
  processes owned by root (for example container workers) or part of the
  desktop session cannot be ended, so their ✕ button is disabled.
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
│   ├── main.js                   # window placement, tray, IPC
│   ├── autostart.js              # login autostart .desktop entry (shared with the CLI)
│   ├── metrics.js                # /proc sampling and per-app aggregation
│   ├── apps.js                   # app identity (.desktop / cgroup / container / unit / script)
│   ├── icons.js                  # icon reference → data URL (theme lookup and cache)
│   ├── locales.js                # en-US / zh-CN / zh-TW dictionaries
│   ├── preload.js                # contextBridge API
│   └── renderer/                 # ball and panel UI (plain HTML/CSS/JS)
├── scripts/
│   ├── autostart.js              # npm run autostart:enable / :disable / :status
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
- The tray icon needs the AppIndicator extension on GNOME. The ball and shortcut
  still work if the tray is unavailable.
- Cleanup frees memory by ending unlocked high-usage apps; dropping the page cache
  still requires root / polkit and is not implemented.

## Roadmap

- Implement cache reclaim (root / polkit authorization) with a before/after view.
- Per-app process details and historical memory trends.
- Persist history and send high-usage notifications.

## Contributing

Issues and pull requests are welcome. Please keep commits focused and written in
English. Before submitting, run:

```bash
npm run check   # node --check every source file, bash -n the launchers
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
