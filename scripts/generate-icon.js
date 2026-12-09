#!/usr/bin/env node
/**
 * 生成无外部依赖的 PNG 图标（内存芯片 + 渐变底）。
 * 输出：assets/tray.png (32)、assets/tray@2x.png (64)、assets/icon.png (256)
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT_DIR = path.join(__dirname, '..', 'assets');
const SUPER = 4;

const BG_FROM = [79, 125, 249];
const BG_TO = [124, 92, 240];

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const smooth = (edge0, edge1, x) => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

function sdRoundRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r);
  const qy = Math.abs(py - cy) - (hh - r);
  const ax = Math.max(qx, 0);
  const ay = Math.max(qy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - r;
}

function render(size) {
  const S = size * SUPER;
  const pixels = new Float32Array(size * size * 4);
  const aa = 0.9 / S;
  const slots = [
    [0.5, 0.415, 0.155, 0.033],
    [0.5, 0.585, 0.155, 0.033],
  ];

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SUPER; sy++) {
        for (let sx = 0; sx < SUPER; sx++) {
          const px = (x * SUPER + sx + 0.5) / S;
          const py = (y * SUPER + sy + 0.5) / S;

          const bgD = sdRoundRect(px, py, 0.5, 0.5, 0.5, 0.5, 0.24);
          const bgCov = 1 - smooth(-aa, aa, bgD);
          if (bgCov <= 0) continue;

          const t = clamp01(0.18 + 0.55 * (0.5 - (px * 0.42 + py * 0.58)) + 0.27);
          const grad = mix(BG_FROM, BG_TO, clamp01(t));

          const chipD = sdRoundRect(px, py, 0.5, 0.5, 0.285, 0.285, 0.09);
          const chipCov = 1 - smooth(-aa, aa, chipD);

          let slotCov = 0;
          for (const [cx, cy, hw, hh] of slots) {
            const d = sdRoundRect(px, py, cx, cy, hw, hh, hh);
            slotCov = Math.max(slotCov, 1 - smooth(-aa, aa, d));
          }

          let cr = grad[0], cg = grad[1], cb = grad[2];
          if (chipCov > 0) {
            const white = [255, 253, 250];
            cr = cr + (white[0] - cr) * chipCov;
            cg = cg + (white[1] - cg) * chipCov;
            cb = cb + (white[2] - cb) * chipCov;
            const cut = slotCov * chipCov;
            cr = cr + (grad[0] - cr) * cut;
            cg = cg + (grad[1] - cg) * cut;
            cb = cb + (grad[2] - cb) * cut;
          }

          r += cr * bgCov;
          g += cg * bgCov;
          b += cb * bgCov;
          a += bgCov;
        }
      }
      const n = SUPER * SUPER;
      const idx = (y * size + x) * 4;
      const alpha = a / n;
      if (alpha <= 0.001) continue;
      pixels[idx] = r / n;
      pixels[idx + 1] = g / n;
      pixels[idx + 2] = b / n;
      pixels[idx + 3] = alpha;
    }
  }

  const buf = Buffer.alloc(size * size * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    buf[i] = Math.round(clamp01(pixels[i] / 255) * 255);
    buf[i + 1] = Math.round(clamp01(pixels[i + 1] / 255) * 255);
    buf[i + 2] = Math.round(clamp01(pixels[i + 2] / 255) * 255);
    buf[i + 3] = Math.round(clamp01(pixels[i + 3]) * 255);
  }
  return buf;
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
for (const [size, name] of [[32, 'tray.png'], [64, 'tray@2x.png'], [256, 'icon.png']]) {
  const png = encodePNG(size, render(size));
  fs.writeFileSync(path.join(OUT_DIR, name), png);
  console.log(`wrote assets/${name} (${size}x${size}, ${png.length} bytes)`);
}
