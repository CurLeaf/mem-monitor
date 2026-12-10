<div align="center">

<img src="docs/banner-zh.png" alt="内存监控 — 常驻桌角的 Linux 内存压力监控" width="100%" />

<h1>内存监控 · Memory Monitor</h1>

<p><strong>悬浮球里，看清 Linux 桌面的内存压力。</strong><br />
实时占用、PSI 压力与占用最高的应用，一次点击展开完整面板。</p>

<p>
  <a href="https://github.com/Huabin1010/mem-monitor/releases/latest"><img src="https://img.shields.io/github/v/release/Huabin1010/mem-monitor?color=866dee&amp;label=release" alt="最新版本" /></a>
  <img src="https://img.shields.io/github/license/Huabin1010/mem-monitor?color=blue" alt="MIT 许可证" />
  <img src="https://img.shields.io/badge/platform-Linux-3F99E8.svg" alt="平台：Linux" />
  <img src="https://img.shields.io/badge/Electron-44-47848f.svg" alt="基于 Electron" />
  <img src="https://img.shields.io/badge/i18n-EN%20%7C%20%E7%AE%80%E4%B8%AD%20%7C%20%E7%B9%81%E4%B8%AD-866dee.svg" alt="支持简体中文、繁體中文和 English" />
</p>

<p><a href="README.md">English</a> · 简体中文</p>

</div>

## 为什么选择 Memory Monitor？

- **看压力，而不只是百分比。** 读取 Linux PSI（`/proc/pressure/memory`），区分「缓存占满但系统很轻松」和「系统真的开始吃紧」，悬浮球相应显示蓝 / 琥珀 / 红。
- **不需要 root、守护进程或额外仪表盘。** 后台读取 `/proc`，以当前用户安装，没有需要启用的服务，也没有启动前必须完成的配置。
- **直接告诉你谁在占内存。** 按应用聚合所有子进程，一个开了 34 个渲染进程的浏览器只显示一行。
- **跟随你的语言。** 内置简体中文、繁體中文与 English，默认跟随系统语言。

## 截图

窗口始终置顶，下次启动会回到上次的位置：

![内存监控运行在 Linux 桌面](docs/desktop-zh.png)

<table>
  <tr>
    <td align="center" width="25%"><b>收起状态</b></td>
    <td align="center" width="37%"><b>清理释放</b></td>
    <td align="center" width="37%"><b>系统功能</b></td>
  </tr>
  <tr>
    <td align="center" valign="top"><img src="docs/preview-pill.png" alt="收起后的内存悬浮球" width="150" /></td>
    <td align="center" valign="top"><img src="docs/preview-clean.png" alt="清理释放页签与内存占用 TOP" width="270" /></td>
    <td align="center" valign="top"><img src="docs/preview-system.png" alt="系统功能页签、PSI 压力与趋势图" width="270" /></td>
  </tr>
</table>

## 功能

![内存监控面板功能图解](docs/features-zh.png)

- **悬浮球**：常驻置顶，显示内存占用百分比与压力等级，颜色随压力变化（蓝 / 琥珀 / 红）；可拖动到任意位置并记住位置
- **详情面板**
  - `清理释放`（默认页签）：可清理内存（未锁定高占用应用的合计）、内存占用 TOP 12、实时上下行网速与 60 秒网速曲线。按应用聚合所有子进程 RSS，并显示应用真实图标；TypeScript、Docker 等没有桌面图标的进程使用内置品牌图标。点击行尾的锁图标可在「一键清理」时保留该应用；点击 ✕ 可结束单个应用，均带二次确认。清理不会结束自身进程和桌面系统进程
  - `系统功能`：CPU 温度、已用内存、占用率、内存压力（PSI）、60 秒内存 / 缓存曲线、可用内存 / Swap / 缓存明细
- **交互**：点击悬浮球展开；拖动悬浮球或面板标题栏移动窗口；点击外部或按 `Esc` 收起；`Ctrl+Shift+M` 全局切换；托盘菜单也能打开 / 收起面板；在所有虚拟桌面 / 工作区保持可见；仅作为托盘常驻应用，不占用左侧 Dock / 任务栏
- **多语言**：自动跟随系统语言，内置简体中文、繁體中文与 English，不支持的语言回退英文
- **过渡动画**：展开 / 收起时窗口逐帧平滑缩放；展开时卡片从胶囊尺寸长成面板、内容在窗口接近成型时淡入上浮，收起时先淡出再缩回胶囊，中途文字不会被挤压
- **托盘菜单**：打开 / 收起面板、退出
- **一键清理**：结束所有未锁定、非系统的高占用应用，操作前在面板内二次确认

## 环境要求

- Linux（X11，或带 XWayland 的 Wayland 桌面）
- Node.js 18+ 与 npm
- GNOME 需要 AppIndicator 扩展才能显示托盘图标（Ubuntu 默认启用）；即使托盘不可用，悬浮球与快捷键仍可正常使用

> 在 GNOME/Wayland 下，Wayland 合成器会忽略窗口的绝对定位。请始终通过 `npm start` / `bin/mem-monitor`（或安装后的启动器）启动，它会设置 `ELECTRON_OZONE_PLATFORM_HINT=x11`，保证悬浮球固定在右上角。

> 在限制非特权 user namespace 的发行版（Ubuntu 23.10+）上，npm 无法创建 root 所有的 SUID sandbox 辅助程序。启动脚本和开机自启入口都会自动检测并添加 `--no-sandbox`；界面只加载本地文件，不加载远程内容。

## 安装

### 使用 Release 压缩包

从 [最新 Release](https://github.com/Huabin1010/mem-monitor/releases/latest) 下载 `mem-monitor-<version>.tar.gz`，然后：

```bash
tar -xzf mem-monitor-2.2.1.tar.gz
cd mem-monitor-2.2.1
./install.sh
```

安装脚本会把程序复制到 `~/.local/share/mem-monitor`，安装依赖，创建 `~/.local/bin/mem-monitor` 命令和桌面入口。无需 root 权限；可通过 `PREFIX=/your/prefix ./install.sh` 安装到其他位置。

### 从源码运行

```bash
git clone https://github.com/Huabin1010/mem-monitor.git
cd mem-monitor
npm install
npm start
```

## 使用

| 操作 | 方式 |
| --- | --- |
| 展开 / 收起 | 点击悬浮球，或按 `Ctrl+Shift+M` |
| 移动组件 | 拖动悬浮球或面板标题栏 |
| 重置位置 | 面板底栏「重置位置」 |
| 开机自启 | 打开「开机自启」，或执行 `npm run autostart:enable` |
| 结束应用 | 「清理释放」→ 行尾 ✕ → 确认 |
| 清理时保留应用 | 「清理释放」→ 点击行尾锁图标 |
| 安全清理 | 「清理释放」→ 清理仪表下方「安全清理」→ 确认 |
| 退出 | 右键托盘图标 →「退出内存监控」 |

开机自启会写入 `~/.config/autostart/mem-monitor.desktop`。在正在运行的 app 里打开开关，和执行 `npm run autostart:enable`，写出的是同一份入口；从源码目录还是安装后的目录开启，登录时启动的就是那一份。`npm run autostart:status` 查看当前写入内容，`npm run autostart:disable` 移除。位置保存在 `anchorRight` / `anchorTop`，默认在右上角。

## 清理 tmpfs 残留

`/tmp`、`/dev/shm` 挂在 tmpfs 上，里面的文件直接占用内存，却不属于任何进程，所以 TOP 列表永远看不到它们。面板「清理释放」页里清理仪表下方的 **安全清理** 按钮会扫描这类「悬挂」残留，确认后只删除无人占用、且超过 2 小时没有改动的文件，不结束任何应用。同样的能力在终端里：

```bash
npm run clean:tmp                              # 只列出，不改动
npm run clean:tmp -- --apply                   # 删除没人占用、超过 2 小时的临时文件
npm run clean:tmp -- --age 30m --min-size 4M --mount /tmp --apply
```

| 选项 | 作用 |
| --- | --- |
| `--apply` | 真正删除，默认只做试运行 |
| `--age <时长>` | 只看超过这么久没被改动的条目，默认 `2h`（`30m` / `12h` / `3d`） |
| `--min-size <大小>` | 忽略太小的条目，默认 `1M` |
| `--mount <路径>` | 指定 tmpfs 挂载点，可重复，默认 `/tmp` 和 `/dev/shm` |

安全边界：只删当前用户拥有、且确认未被任何进程（`fd` / `cwd` / `exe`）引用的条目；socket、X11/ICE 锁、`systemd-private-`、`snap-private-`、pulse 等 IPC 文件永远跳过。删除前会重新扫一遍，期间被打开就放弃。

脚本同时会报告「已删除但仍被进程打开」（deleted-but-open）的文件：它们已经不在目录树里，却仍被 inode 钉在内存中，只能靠重启持有进程释放，所以只报告、不处理。

## 配置

配置文件位于：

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

## 多语言

界面会自动跟随桌面语言，遇到不支持的语言时回退到英文。

| 语言 | 代码 |
| --- | --- |
| English | `en-US` |
| 简体中文 | `zh-CN` |
| 繁體中文 | `zh-TW` |

`zh-HK` / `zh-TW` 归为繁体，其余 `zh` 归为简体，`en` 归为英文，其他语言回退英文。界面不再提供语言切换。

新增语言：在 [`src/locales.js`](src/locales.js) 中复制一份字典，并在 `normalizeLocale()` 中映射对应语言代码。

## 数据来源

| 指标 | 来源 |
| --- | --- |
| 内存总量 / 可用 / 缓存 / Swap | `/proc/meminfo` |
| 内存压力（PSI 10s / 60s） | `/proc/pressure/memory` |
| CPU 温度 | `/sys/class/hwmon/*/temp*_input`，回退 `/sys/class/thermal/thermal_zone*/temp` |
| 网速 | 默认路由所在网卡的 `/proc/net/dev` 计数器（无默认路由时取流量最大的非 lo 网卡），每次刷新计算一次速率 |
| 应用内存占用 | 遍历 `/proc/<pid>/status` 的 `VmRSS`，按应用身份聚合：`.desktop`（Exec / StartupWMClass）、GNOME 应用 scope、Docker 容器、systemd 服务、解释器脚本所在项目 |
| 应用图标 | 解析 `/usr/share/applications` 等目录下的 `.desktop`（Icon / Exec / StartupWMClass），再按当前 GTK 图标主题查找 PNG / SVG；Docker、TypeScript 使用内置品牌图标 |

说明：

- 「已用内存」= `MemTotal - MemAvailable`，与 GNOME 系统监视器口径一致，不含可回收缓存
- TOP 列表的合计可以超过物理内存：多个进程共享的页会被各自统计，该列表用于相对排名，不是精确用量
- 同一应用的主进程、渲染进程、辅助进程会合并成一行；容器内以 root 运行、或属于桌面系统的进程无法结束，对应 ✕ 按钮会禁用
- 压力等级：低（默认）/ 中（占用 ≥ 80%、PSI full ≥ 0.5 或 PSI some ≥ 10）/ 高（占用 ≥ 92%、PSI full ≥ 5 或 PSI some ≥ 40）
- 找不到对应图标的进程（如脚本型服务）会回退为名称首字母头像

## 目录结构

```
mem-monitor/
├── bin/mem-monitor               # 启动包装脚本（注入 XWayland 环境变量）
├── install.sh                    # Release 压缩包使用的当前用户安装脚本
├── src/
│   ├── main.js                   # 窗口定位、托盘、IPC
│   ├── autostart.js              # 开机自启 .desktop 入口（与 CLI 共用）
│   ├── metrics.js                # /proc 指标采集与按应用聚合
│   ├── apps.js                   # 应用身份解析（.desktop / cgroup / 容器 / 服务 / 脚本）
│   ├── icons.js                  # 图标引用 → data URL（图标主题查找与缓存）
│   ├── locales.js                # en-US / zh-CN / zh-TW 文案字典
│   ├── preload.js                # contextBridge 安全桥
│   └── renderer/                 # 悬浮球 + 面板 UI（原生 HTML/CSS/JS）
├── scripts/
│   ├── autostart.js              # npm run autostart:enable / :disable / :status
│   ├── generate-icon.js          # 无依赖生成托盘/应用 PNG 图标
│   └── generate-docs-images.js   # README 横幅与功能图解
├── docs/                         # 截图与展示图
└── assets/                       # 生成好的图标
```

## 已知限制

- 仅支持 Linux
- 位置与拖动范围当前限制在主显示器的工作区内，多显示器场景暂不支持拖到其他屏幕
- Wayland 桌面依赖 XWayland；纯 Wayland 且无 XWayland 的环境无法强制窗口位置
- 为规避部分 NVIDIA/Mesa 驱动导致的 GPU 进程崩溃，应用关闭了硬件加速，2D 界面使用软件渲染
- 托盘图标在 GNOME 上需要 AppIndicator 扩展（Ubuntu 默认启用）
- 清理通过结束未锁定的高占用应用释放内存；页缓存回收仍需 root / polkit，暂未实现

## 后续计划

- 清理释放：实现页缓存回收（需要 root / polkit 授权）并展示释放前后对比
- 应用级操作：进程详情页与历史趋势
- 趋势历史落盘与高占用通知

## 参与贡献

欢迎提交 Issue 和 Pull Request。请保持提交信息为英文，并在提交前运行：

```bash
npm run check   # 对全部源码做 node --check，并对启动/安装脚本做 bash -n
```

截图可用以下命令重新生成（不会影响正在运行的实例）：

```bash
MEM_MONITOR_MODE=collapsed MEM_MONITOR_SNAPSHOT=/tmp/pill.png MEM_MONITOR_SNAPSHOT_EXIT=1 ./bin/mem-monitor
MEM_MONITOR_SNAPSHOT=/tmp/panel.png MEM_MONITOR_SNAPSHOT_EXIT=1 ./bin/mem-monitor
MEM_MONITOR_TAB=system MEM_MONITOR_SNAPSHOT=/tmp/system.png MEM_MONITOR_SNAPSHOT_EXIT=1 ./bin/mem-monitor
```

README 横幅与功能图解由应用截图自动排版生成：

```bash
npm run docs:images   # 需要 Chrome 或 Chromium，也可用 CHROME=/path/to/chrome 指定
```

## 许可证

[MIT](LICENSE) © 2026 Huabin1010
