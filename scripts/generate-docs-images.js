#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const docsDir = path.join(root, 'docs');
const buildDir = path.join(docsDir, '.build');

const chromeCandidates = [
  process.env.CHROME,
  'google-chrome',
  'google-chrome-stable',
  'chromium',
  'chromium-browser',
  'microsoft-edge',
].filter(Boolean);

function findChrome() {
  for (const candidate of chromeCandidates) {
    try {
      execFileSync('which', [candidate], { stdio: 'ignore' });
      return candidate;
    } catch {
      // keep looking
    }
  }
  throw new Error(
    'Chrome or Chromium not found. Install it or point CHROME at the binary, then rerun npm run docs:images.'
  );
}

const baseStyles = `
  * { box-sizing: border-box; }
  html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; }
  body {
    font-family: "Ubuntu Sans", "Noto Sans", "Liberation Sans", sans-serif;
    -webkit-font-smoothing: antialiased;
    text-rendering: geometricPrecision;
  }
  .zh { font-family: "WenQuanYi Micro Hei", "Noto Sans CJK SC", "Microsoft YaHei", "Ubuntu Sans", sans-serif; }
`;

function banner({ lang }) {
  const zh = lang === 'zh';
  const panelTab = zh ? 'preview-system.png' : 'preview-en-system.png';
  const panelClean = zh ? 'preview-clean.png' : 'preview-en-clean.png';
  const pill = zh ? 'preview-pill.png' : 'preview-en-pill.png';
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
${baseStyles}
  body {
    background:
      radial-gradient(900px 620px at 80% 40%, rgba(99, 102, 241, 0.28), transparent 62%),
      radial-gradient(700px 520px at 6% 104%, rgba(34, 197, 94, 0.14), transparent 60%),
      radial-gradient(520px 420px at 54% 108%, rgba(56, 189, 248, 0.10), transparent 65%),
      linear-gradient(155deg, #0a0c17 0%, #11152a 52%, #0a0c17 100%);
  }
  .dots {
    position: absolute; inset: 0;
    background-image: radial-gradient(rgba(255,255,255,0.14) 1px, transparent 1px);
    background-size: 26px 26px;
    opacity: 0.22;
    mask-image: radial-gradient(700px 520px at 50% 45%, #000 10%, transparent 78%);
  }
  .frame { position: relative; width: 1280px; height: 640px; }
  .ring {
    position: absolute; left: 690px; top: 46px; width: 540px; height: 540px;
    border-radius: 50%;
    border: 1px solid rgba(129, 140, 248, 0.18);
    box-shadow: 0 0 140px rgba(99, 102, 241, 0.22) inset;
  }
  .left { position: absolute; left: 72px; top: 54px; width: 560px; }
  .brand { display: flex; align-items: center; gap: 12px; }
  .brand img {
    width: 36px; height: 36px; border-radius: 10px;
    box-shadow: 0 8px 22px rgba(99, 102, 241, 0.45);
  }
  .brand-name {
    font-size: 11.5px; font-weight: 700; letter-spacing: 0.18em;
    color: #d6d9ee; text-transform: uppercase;
  }
  .brand-tag {
    margin-left: 2px; padding: 3px 8px; border-radius: 999px;
    font-size: 10.5px; letter-spacing: 0.06em; color: #8b94b8;
    border: 1px solid rgba(255,255,255,0.10); background: rgba(255,255,255,0.04);
  }
  h1 {
    margin: 26px 0 10px; font-size: 62px; line-height: 1.04;
    letter-spacing: -0.035em; font-weight: 700; color: #f8f9ff;
    text-shadow: 0 12px 40px rgba(79, 70, 229, 0.35);
  }
  .lead {
    margin: 0; font-size: 24px; line-height: 1.36; font-weight: 600;
    letter-spacing: -0.012em; color: #e6e9ff;
  }
  .body {
    margin: 18px 0 22px; max-width: 512px; font-size: 15.5px; line-height: 1.72;
    color: #9aa3c2;
  }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; max-width: 530px; }
  .chip {
    padding: 7px 12px; border-radius: 999px; font-size: 12px; font-weight: 500;
    letter-spacing: 0.01em; color: #c7cce4;
    background: rgba(255,255,255,0.045);
    border: 1px solid rgba(255,255,255,0.10);
  }
  .url {
    margin-top: 27px; display: flex; align-items: center; gap: 9px;
    font-family: "Ubuntu Mono", "DejaVu Sans Mono", monospace;
    font-size: 12.5px; letter-spacing: 0.01em; color: #8d97b8;
  }
  .url i {
    width: 7px; height: 7px; border-radius: 50%; background: #34d399;
    box-shadow: 0 0 12px rgba(52, 211, 153, 0.85);
  }
  .stage { position: absolute; left: 610px; top: 0; width: 670px; height: 640px; }
  .glow {
    position: absolute; left: 30px; top: 70px; width: 560px; height: 520px;
    background: radial-gradient(closest-side, rgba(99, 102, 241, 0.38), transparent 72%);
    filter: blur(14px);
  }
  .panel {
    position: absolute; height: 556px; width: auto;
    filter: drop-shadow(0 42px 70px rgba(2, 4, 12, 0.62));
  }
  .panel.back { left: 318px; top: 68px; transform: rotate(5deg); opacity: 0.96; }
  .panel.front { left: 58px; top: 48px; transform: rotate(-4deg); }
  .pill-row { margin-top: 26px; display: flex; align-items: center; gap: 16px; }
  .pill-row img {
    height: 66px; width: auto; transform: rotate(-2deg);
    filter: drop-shadow(0 12px 22px rgba(2, 4, 12, 0.5));
  }
  .pill-copy b { display: block; font-size: 13.5px; font-weight: 600; color: #e7e9f8; }
  .pill-copy span { display: block; margin-top: 3px; font-size: 12px; color: #8d97b8; }
</style></head>
<body>
  <div class="frame">
    <div class="dots"></div>
    <div class="ring"></div>
    <div class="left${zh ? ' zh' : ''}">
      <div class="brand">
        <img src="../../assets/icon.png" alt="">
        <span class="brand-name">Memory Monitor</span>
        <span class="brand-tag">${zh ? 'Linux 桌面' : 'for Linux'}</span>
      </div>
      <h1>${zh ? '内存监控' : 'Memory Monitor'}</h1>
      <p class="lead">${zh ? '常驻桌角的 Linux<br>内存压力监控。' : 'Always-on-top memory pressure<br>for your Linux desktop.'}</p>
      <p class="body">${zh
        ? '悬浮球实时显示内存占用与压力等级，点开即可查看占用最高的应用、PSI 压力与 60 秒趋势。无需 root，也不打扰。'
        : 'Live usage, PSI pressure and the top memory consumers in a corner pill. Click to expand — no dashboard, no root, no noise.'}</p>
      <div class="chips">
        <span class="chip">${zh ? '实时 PSI' : 'Real-time PSI'}</span>
        <span class="chip">${zh ? '占用 TOP 8' : 'Top 8 apps'}</span>
        <span class="chip">${zh ? '简体 / 繁体 / EN' : 'EN / 简中 / 繁中'}</span>
        <span class="chip">${zh ? '始终置顶' : 'Always on top'}</span>
      </div>
      <div class="pill-row">
        <img src="../${pill}" alt="">
        <div class="pill-copy">
          <b>${zh ? '桌角悬浮球' : 'The corner pill'}</b>
          <span>${zh ? '点击展开完整面板' : 'Click to expand the full panel'}</span>
        </div>
      </div>
      <div class="url"><i></i>github.com/Huabin1010/mem-monitor</div>
    </div>
    <div class="stage">
      <div class="glow"></div>
      <img class="panel back" src="../${panelTab}" alt="">
      <img class="panel front" src="../${panelClean}" alt="">
    </div>
  </div>
</body></html>`;
}

function desktop({ lang }) {
  const zh = lang === 'zh';
  const panel = zh ? 'preview-system.png' : 'preview-en-system.png';
  const pill = zh ? 'preview-pill.png' : 'preview-en-pill.png';

  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
${baseStyles}
  body {
    background:
      radial-gradient(900px 700px at 16% 18%, rgba(124, 58, 237, 0.30), transparent 62%),
      radial-gradient(800px 620px at 88% 80%, rgba(14, 165, 233, 0.22), transparent 60%),
      radial-gradient(600px 600px at 70% 10%, rgba(236, 72, 153, 0.12), transparent 65%),
      linear-gradient(140deg, #141126 0%, #0d1526 50%, #0b1220 100%);
  }
  .frame { position: relative; width: 1440px; height: 900px; }
  .wall-glow {
    position: absolute; left: 120px; top: 120px; width: 620px; height: 620px;
    border-radius: 50%; border: 1px solid rgba(255,255,255,0.06);
  }
  .wall-glow.two { left: 260px; top: 260px; width: 340px; height: 340px; }
  .topbar {
    position: absolute; left: 0; top: 0; width: 100%; height: 34px;
    display: flex; align-items: center; justify-content: space-between;
    padding: 0 18px; font-size: 12.5px; color: rgba(255,255,255,0.82);
    background: rgba(7, 9, 16, 0.55);
    border-bottom: 1px solid rgba(255,255,255,0.06);
    backdrop-filter: blur(14px);
  }
  .activities { font-weight: 600; }
  .clock { position: absolute; left: 50%; transform: translateX(-50%); font-weight: 500; }
  .status { display: flex; align-items: center; gap: 10px; }
  .status i {
    display: block; width: 15px; height: 9px; border-radius: 2px;
    background: rgba(255,255,255,0.55);
  }
  .status i:nth-child(2) { width: 12px; border-radius: 50%; height: 12px; }
  .status i:nth-child(3) { width: 20px; border-radius: 3px; }
  .mock {
    position: absolute; border-radius: 14px; overflow: hidden;
    background: rgba(255,255,255,0.05);
    border: 1px solid rgba(255,255,255,0.10);
    box-shadow: 0 30px 80px rgba(2, 4, 12, 0.45);
    backdrop-filter: blur(9px);
    opacity: 0.72;
  }
  .mock .bar {
    height: 34px; display: flex; align-items: center; gap: 7px; padding: 0 14px;
    background: rgba(255,255,255,0.04);
    border-bottom: 1px solid rgba(255,255,255,0.07);
  }
  .mock .bar b {
    width: 9px; height: 9px; border-radius: 50%; background: rgba(255,255,255,0.30);
  }
  .mock .bar span {
    margin-left: 10px; width: 38%; height: 7px; border-radius: 4px;
    background: rgba(255,255,255,0.13);
  }
  .browser { left: 74px; top: 116px; width: 600px; height: 372px; }
  .browser .page { padding: 26px 28px; }
  .browser .hero-line {
    width: 56%; height: 16px; border-radius: 6px; background: rgba(255,255,255,0.16);
    margin-bottom: 14px;
  }
  .browser .line {
    height: 8px; border-radius: 5px; background: rgba(255,255,255,0.09);
    margin-bottom: 11px;
  }
  .browser .line.short { width: 64%; }
  .browser .tiles { display: flex; gap: 14px; margin-top: 24px; }
  .browser .tile {
    flex: 1; height: 88px; border-radius: 10px;
    background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.07);
  }
  .terminal {
    left: 110px; top: 524px; width: 520px; height: 258px;
    background: rgba(5, 8, 14, 0.66);
  }
  .terminal .code { padding: 18px 20px; font-family: "Ubuntu Mono", monospace; font-size: 12px; }
  .terminal .code div { height: 8px; border-radius: 4px; margin-bottom: 12px; background: rgba(74, 222, 128, 0.20); }
  .terminal .code div:nth-child(2n) { width: 72%; background: rgba(148, 163, 184, 0.16); }
  .terminal .code div:nth-child(3n) { width: 48%; background: rgba(129, 140, 248, 0.22); }
  .pill-wrap {
    position: absolute; right: 106px; top: 44px;
    filter: drop-shadow(0 18px 32px rgba(2, 4, 12, 0.55));
  }
  .pill-wrap img { height: 90px; width: auto; display: block; }
  .hint {
    position: absolute; right: 112px; top: 138px;
    display: flex; align-items: center; gap: 7px;
    font-size: 11.5px; letter-spacing: 0.04em; color: rgba(255,255,255,0.55);
  }
  .hint .chev {
    width: 7px; height: 7px; border-right: 1.5px solid rgba(255,255,255,0.5);
    border-bottom: 1.5px solid rgba(255,255,255,0.5);
    transform: rotate(45deg) translateY(-2px);
  }
  .panel-wrap {
    position: absolute; right: 84px; top: 178px;
    filter: drop-shadow(0 46px 80px rgba(2, 4, 12, 0.62));
  }
  .panel-wrap img { height: 640px; width: auto; display: block; }
  .bullets {
    position: absolute; left: 74px; bottom: 58px; display: flex; gap: 10px;
  }
  .bullets span {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 9px 14px; border-radius: 999px; font-size: 12px;
    color: rgba(255,255,255,0.78);
    background: rgba(255,255,255,0.055);
    border: 1px solid rgba(255,255,255,0.10);
    backdrop-filter: blur(8px);
  }
  .bullets i {
    width: 6px; height: 6px; border-radius: 50%; background: #34d399;
    box-shadow: 0 0 10px rgba(52, 211, 153, 0.8);
  }
</style></head>
<body>
  <div class="frame${zh ? ' zh' : ''}">
    <div class="wall-glow"></div>
    <div class="wall-glow two"></div>
    <div class="topbar">
      <span class="activities">${zh ? '活动' : 'Activities'}</span>
      <span class="clock">${zh ? '12月9日 周三 17:42' : 'Wed Dec 9  17:42'}</span>
      <span class="status"><i></i><i></i><i></i></span>
    </div>
    <div class="mock browser">
      <div class="bar"><b></b><b></b><b></b><span></span></div>
      <div class="page">
        <div class="hero-line"></div>
        <div class="line"></div>
        <div class="line short"></div>
        <div class="tiles"><div class="tile"></div><div class="tile"></div><div class="tile"></div></div>
      </div>
    </div>
    <div class="mock terminal">
      <div class="bar"><b></b><b></b><b></b></div>
      <div class="code"><div></div><div></div><div></div><div></div><div></div><div></div></div>
    </div>
    <div class="pill-wrap"><img src="../${pill}" alt=""></div>
    <div class="hint">${zh ? '点击展开' : 'Click to expand'}<span class="chev"></span></div>
    <div class="panel-wrap"><img src="../${panel}" alt=""></div>
    <div class="bullets">
      <span><i></i>${zh ? '始终置顶' : 'Always on top'}</span>
      <span><i></i>${zh ? '记住位置' : 'Restores position'}</span>
      <span><i></i>${zh ? '托盘 + 快捷键' : 'Tray + shortcut'}</span>
    </div>
  </div>
</body></html>`;
}

function features({ lang }) {
  const zh = lang === 'zh';
  const panel = zh ? 'preview-system.png' : 'preview-en-system.png';

  const cards = zh
    ? [
        {
          side: 'left',
          y: 330,
          title: '实时系统状态',
          text: 'CPU 温度、已用内存与占用率，每秒刷新。',
        },
        {
          side: 'left',
          y: 475,
          title: '看得懂的压力等级',
          text: '把 Linux PSI（10s / 60s）翻译成低、中、高压力。',
        },
        {
          side: 'right',
          y: 570,
          title: '60 秒趋势',
          text: '内存与可回收缓存并排绘制，并标出 85% 警戒线。',
        },
        {
          side: 'right',
          y: 755,
          title: '按你的习惯配置',
          text: '切换语言、调整悬浮球大小、提醒与自动收起。',
        },
      ]
    : [
        {
          side: 'left',
          y: 330,
          title: 'Live system stats',
          text: 'CPU temperature, used memory and overall usage, sampled every second.',
        },
        {
          side: 'left',
          y: 475,
          title: 'Pressure in plain language',
          text: 'Linux PSI (10s / 60s) translated into low, moderate or high pressure.',
        },
        {
          side: 'right',
          y: 570,
          title: '60-second trend',
          text: 'Memory and reclaimable cache plotted side by side, with the 85% alert line.',
        },
        {
          side: 'right',
          y: 755,
          title: 'Make it yours',
          text: 'Switch language, resize the pill, tune alerts and auto-collapse.',
        },
      ];

  const cardHtml = cards
    .map(
      (card, index) => `
      <div class="callout ${card.side}" style="top:${card.y}px">
        <span class="num">${index + 1}</span>
        <div>
          <b>${card.title}</b>
          <p>${card.text}</p>
        </div>
        <span class="line"></span>
      </div>`
    )
    .join('');

  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
${baseStyles}
  body {
    background:
      radial-gradient(900px 600px at 92% 4%, rgba(99, 102, 241, 0.10), transparent 62%),
      radial-gradient(700px 520px at 4% 100%, rgba(34, 197, 94, 0.07), transparent 60%),
      #f6f8fd;
  }
  body::before {
    content: ""; position: absolute; inset: 0;
    background-image: radial-gradient(rgba(23, 32, 63, 0.09) 1px, transparent 1px);
    background-size: 24px 24px;
    opacity: 0.5;
    mask-image: radial-gradient(1000px 700px at 50% 42%, #000 20%, transparent 82%);
  }
  .frame { position: relative; width: 1280px; height: 860px; }
  header { position: absolute; left: 80px; top: 58px; width: 760px; }
  .eyebrow {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 6px 11px; border-radius: 999px;
    font-size: 11px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase;
    color: #4f46e5; background: rgba(99, 102, 241, 0.09);
    border: 1px solid rgba(99, 102, 241, 0.18);
  }
  h1 {
    margin: 15px 0 10px; font-size: 43px; line-height: 1.12;
    letter-spacing: -0.03em; font-weight: 700; color: #0f172a;
  }
  header p { margin: 0; font-size: 16.5px; line-height: 1.6; color: #64748b; }
  .panel {
    position: absolute; left: 480px; top: 230px; height: 590px; width: auto;
    filter: drop-shadow(0 34px 60px rgba(15, 23, 42, 0.18));
  }
  .callout {
    position: absolute; width: 340px; min-height: 86px;
    display: flex; align-items: flex-start; gap: 12px;
    padding: 15px 16px; border-radius: 16px;
    background: #ffffff; border: 1px solid #e4e9f3;
    box-shadow: 0 14px 34px rgba(15, 23, 42, 0.08);
    transform: translateY(-50%);
  }
  .callout.left { left: 80px; }
  .callout.right { left: 880px; }
  .num {
    flex: 0 0 auto; width: 24px; height: 24px; border-radius: 8px;
    display: inline-flex; align-items: center; justify-content: center;
    font-size: 12px; font-weight: 700; color: #4f46e5;
    background: #eef0ff; border: 1px solid #dfe3ff;
  }
  .callout b { display: block; font-size: 14.5px; line-height: 1.3; color: #0f172a; }
  .callout p { margin: 5px 0 0; font-size: 12.5px; line-height: 1.55; color: #64748b; }
  .line {
    position: absolute; top: 50%; height: 1.5px;
    background: linear-gradient(90deg, #a5b4fc, #c7d2fe);
  }
  .callout.left .line { left: 100%; width: 62px; }
  .callout.right .line { right: 100%; width: 88px; }
  .line::after {
    content: ""; position: absolute; top: 50%; width: 7px; height: 7px;
    border-radius: 50%; background: #6366f1; transform: translateY(-50%);
    box-shadow: 0 0 0 3px rgba(99, 102, 241, 0.16);
  }
  .callout.left .line::after { right: -2px; }
  .callout.right .line::after { left: -2px; }
</style></head>
<body>
  <div class="frame${zh ? ' zh' : ''}">
    <header>
      <span class="eyebrow">${zh ? '功能' : 'Features'}</span>
      <h1>${zh ? '一次点击，看清整机内存。' : 'A complete memory picture,<br>one click away.'}</h1>
      <p>${zh ? '悬浮球汇总的信息，展开就是完整细节。' : 'Everything the corner pill summarizes, expanded into live detail.'}</p>
    </header>
    <img class="panel" src="../${panel}" alt="">
    ${cardHtml}
  </div>
</body></html>`;
}

const scenes = [
  { name: 'banner', width: 1280, height: 640, html: banner({ lang: 'en' }) },
  { name: 'banner-zh', width: 1280, height: 640, html: banner({ lang: 'zh' }) },
  { name: 'desktop', width: 1440, height: 900, html: desktop({ lang: 'en' }) },
  { name: 'desktop-zh', width: 1440, height: 900, html: desktop({ lang: 'zh' }) },
  { name: 'features', width: 1280, height: 860, html: features({ lang: 'en' }) },
  { name: 'features-zh', width: 1280, height: 860, html: features({ lang: 'zh' }) },
];

function main() {
  const chrome = findChrome();
  fs.mkdirSync(buildDir, { recursive: true });
  fs.mkdirSync(docsDir, { recursive: true });

  for (const scene of scenes) {
    const htmlPath = path.join(buildDir, `${scene.name}.html`);
    const outPath = path.join(docsDir, `${scene.name}.png`);
    fs.writeFileSync(htmlPath, scene.html);

    execFileSync(
      chrome,
      [
        '--headless',
        '--disable-gpu',
        '--no-sandbox',
        '--hide-scrollbars',
        '--allow-file-access-from-files',
        '--force-device-scale-factor=1.5',
        `--window-size=${scene.width},${scene.height}`,
        '--virtual-time-budget=1800',
        `--screenshot=${outPath}`,
        `file://${htmlPath}`,
      ],
      { stdio: 'inherit' }
    );

    process.stdout.write(`generated docs/${scene.name}.png\n`);
  }
}

main();
