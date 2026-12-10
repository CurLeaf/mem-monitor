#!/usr/bin/env node
/**
 * 生成无外部依赖的 PNG 品牌图标：仪表环。
 * 输出：assets/tray.png (32, 透明)、assets/tray@2x.png (64, 透明)、assets/icon.png (256, 纯黑瓦片)
 *
 * 视觉取自 docs/design 的仪表语言：
 *   薰衣草进度 #866DEE、冰白轨道 #DFF0F0、白针 #F4F5F8、85% 告警红 #E52A01。
 * 环、针、轴心与悬浮球同构；托盘版去掉黑瓦片，直接浮在系统栏上。
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT_DIR = path.join(__dirname, '..', 'assets');

const LAVENDER = [134, 109, 238];
const INK = [244, 245, 248];
const ALERT = [229, 42, 1];
const ICE = [223, 240, 240];
const BLACK = [0, 0, 0];
const CHARCOAL = [26, 26, 26];

// 设计单位与像素解耦：app 用 256 网格，托盘用 32 网格。
// 62% 是常态占位；针尖、85% 红刻度与球体仪表一致。
const APP = {
  base: 256,
  cx: 128,
  cy: 128,
  radius: 88,
  width: 18,
  pct: 0.62,
  trackAlpha: 0.5,
  needleWidth: 9,
  hub: 11,
  hole: 0,
  redWidth: 6,
  redSpan: 0.72,
  tipGap: 1,
  tile: 58,
  rim: 1.5,
};
const TRAY = {
  base: 32,
  cx: 16,
  cy: 16,
  radius: 11.6,
  width: 3.2,
  pct: 0.62,
  trackAlpha: 0.55,
  needleWidth: 1.98,
  hub: 2.31,
  hole: 0,
  redWidth: 1.32,
  redSpan: 0.72,
  tipGap: 0.2,
  tile: 0,
  rim: 0,
};

const START = -90;
const SUPER = 6;
const DEG = Math.PI / 180;

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const norm = (deg) => ((deg % 360) + 360) % 360;
function sdRoundRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r);
  const qy = Math.abs(py - cy) - (hh - r);
  const ax = Math.max(qx, 0);
  const ay = Math.max(qy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - r;
}

function inRoundRect(px, py, cx, cy, hw, hh, r) {
  return sdRoundRect(px, py, cx, cy, hw, hh, r) <= 0;
}

function inRing(px, py, cfg) {
  const d = Math.hypot(px - cfg.cx, py - cfg.cy);
  return Math.abs(d - cfg.radius) <= cfg.width / 2;
}

function inArc(px, py, cfg) {
  const dx = px - cfg.cx;
  const dy = py - cfg.cy;
  const d = Math.hypot(dx, dy);
  if (Math.abs(d - cfg.radius) > cfg.width / 2) return false;
  return norm(Math.atan2(dy, dx) / DEG - START) <= cfg.pct * 360;
}

function inCapsule(px, py, ax, ay, bx, by, r) {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  const t = len2 === 0 ? 0 : clamp01(((px - ax) * vx + (py - ay) * vy) / len2);
  const dx = px - (ax + vx * t);
  const dy = py - (ay + vy * t);
  return dx * dx + dy * dy <= r * r;
}

// 平头短线：红刻度用。投影落在 [0,len] 且法向距离 <= half。
function inBar(px, py, ax, ay, bx, by, half) {
  const vx = bx - ax;
  const vy = by - ay;
  const len = Math.hypot(vx, vy);
  if (len === 0) return false;
  const ux = vx / len;
  const uy = vy / len;
  const t = (px - ax) * ux + (py - ay) * uy;
  if (t < 0 || t > len) return false;
  return Math.abs((px - ax) * -uy + (py - ay) * ux) <= half;
}

function polar(cx, cy, r, deg) {
  return [cx + r * Math.cos(deg * DEG), cy + r * Math.sin(deg * DEG)];
}

function over(dst, sr, sg, sb, sa) {
  const na = sa + dst[3] * (1 - sa);
  if (na <= 0) {
    dst[0] = dst[1] = dst[2] = dst[3] = 0;
    return;
  }
  const da = dst[3];
  dst[0] = (sr * sa + dst[0] * da * (1 - sa)) / na;
  dst[1] = (sg * sa + dst[1] * da * (1 - sa)) / na;
  dst[2] = (sb * sa + dst[2] * da * (1 - sa)) / na;
  dst[3] = na;
}

function sample(px, py, cfg) {
  const out = [0, 0, 0, 0];

  if (cfg.tile > 0) {
    const outer = inRoundRect(px, py, cfg.cx, cfg.cy, cfg.cx, cfg.cy, cfg.tile);
    if (!outer) return out;
    const inner = inRoundRect(
      px,
      py,
      cfg.cx,
      cfg.cy,
      cfg.cx - cfg.rim,
      cfg.cy - cfg.rim,
      cfg.tile - cfg.rim
    );
    const base = inner ? BLACK : CHARCOAL;
    out[0] = base[0];
    out[1] = base[1];
    out[2] = base[2];
    out[3] = 1;
  }

  if (inRing(px, py, cfg)) over(out, ...ICE, cfg.trackAlpha);

  if (inArc(px, py, cfg)) over(out, ...LAVENDER, 1);

  const redAngle = START + 360 * 0.85;
  const [r1x, r1y] = polar(cfg.cx, cfg.cy, cfg.radius - cfg.width * cfg.redSpan, redAngle);
  const [r2x, r2y] = polar(cfg.cx, cfg.cy, cfg.radius + cfg.width * cfg.redSpan, redAngle);
  if (inBar(px, py, r1x, r1y, r2x, r2y, cfg.redWidth / 2)) over(out, ...ALERT, 1);

  const tipAngle = START + 360 * cfg.pct;
  const [tx, ty] = polar(cfg.cx, cfg.cy, cfg.radius - cfg.width / 2 - cfg.tipGap, tipAngle);
  if (inCapsule(px, py, cfg.cx, cfg.cy, tx, ty, cfg.needleWidth / 2)) {
    over(out, ...INK, 1);
  }

  const hubDist = Math.hypot(px - cfg.cx, py - cfg.cy);
  if (hubDist <= cfg.hub) {
    over(out, ...LAVENDER, 1);
    if (cfg.hole > 0 && hubDist <= cfg.hole) over(out, ...BLACK, 1);
  }

  return out;
}

function render(size, cfg) {
  const pixels = Buffer.alloc(size * size * 4);
  const n = SUPER * SUPER;
  const scale = size / cfg.base;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let ar = 0;
      let ag = 0;
      let ab = 0;
      let aa = 0;
      for (let sy = 0; sy < SUPER; sy++) {
        for (let sx = 0; sx < SUPER; sx++) {
          const u = (x + (sx + 0.5) / SUPER) / scale;
          const v = (y + (sy + 0.5) / SUPER) / scale;
          const [r, g, b, a] = sample(u, v, cfg);
          ar += r * a;
          ag += g * a;
          ab += b * a;
          aa += a;
        }
      }
      const alpha = aa / n;
      if (alpha <= 0.001) continue;
      const idx = (y * size + x) * 4;
      pixels[idx] = Math.round(ar / aa);
      pixels[idx + 1] = Math.round(ag / aa);
      pixels[idx + 2] = Math.round(ab / aa);
      pixels[idx + 3] = Math.round(clamp01(alpha) * 255);
    }
  }
  return pixels;
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePNG(size, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const [size, name, cfg] of [
  [32, 'tray.png', TRAY],
  [64, 'tray@2x.png', TRAY],
  [256, 'icon.png', APP],
]) {
  const png = encodePNG(size, render(size, cfg));
  fs.writeFileSync(path.join(OUT_DIR, name), png);
  console.log(`wrote assets/${name} (${size}x${size}, ${png.length} bytes)`);
}
