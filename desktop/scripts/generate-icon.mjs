#!/usr/bin/env node
/**
 * Generates desktop/assets/icon.png — a clean 1024×1024 RGBA app icon — with zero dependencies and
 * no external assets. electron-builder turns a ≥512px PNG into the macOS .icns automatically, so a
 * fresh checkout can build a .dmg without a hand-made icon.
 *
 * Design: a deep teal→navy rounded square (the macOS icon grid, 824px on a 1024px canvas), a white
 * résumé page with a folded corner, header and text lines, and a green "ATS pass" check badge.
 *
 *   node desktop/scripts/generate-icon.mjs [--out path/to/icon.png]
 */
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ICON_SIZE = 1024;

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

// --- signed distance helpers (negative inside) -----------------------------------------------
const sdRoundRect = (x, y, x0, y0, x1, y1, r) => {
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, hx = (x1 - x0) / 2 - r, hy = (y1 - y0) / 2 - r;
  const dx = Math.abs(x - cx) - hx, dy = Math.abs(y - cy) - hy;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
};
const sdCircle = (x, y, cx, cy, r) => Math.hypot(x - cx, y - cy) - r;
const sdSegment = (x, y, ax, ay, bx, by, r) => {
  const pax = x - ax, pay = y - ay, bax = bx - ax, bay = by - ay;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
  return Math.hypot(pax - bax * h, pay - bay * h) - r;
};

const lerp = (a, b, t) => a + (b - a) * t;
const TOP = hex("#14b8a6");
const BOTTOM = hex("#0f172a");
const PAGE = hex("#f8fafc");
const FOLD = hex("#cbd5e1");
const INK = hex("#94a3b8");
const HEADER = hex("#0f766e");
const GREEN = hex("#22c55e");
const WHITE = [255, 255, 255];

/** Colour + alpha (0..1) of the icon at one sample point. */
function shade(x, y) {
  // 1) icon plate
  const plate = sdRoundRect(x, y, 100, 100, 924, 924, 185);
  if (plate > 0.5) return [0, 0, 0, 0];
  const t = (y - 100) / 824;
  let c = [lerp(TOP[0], BOTTOM[0], t), lerp(TOP[1], BOTTOM[1], t), lerp(TOP[2], BOTTOM[2], t)];
  let a = plate <= 0 ? 1 : 0.5 - plate;

  const paint = (d, col, alpha = 1) => {
    if (d > 0.5) return;
    const k = (d <= -0.5 ? 1 : 0.5 - d) * alpha;
    c = [lerp(c[0], col[0], k), lerp(c[1], col[1], k), lerp(c[2], col[2], k)];
  };

  // 2) soft page shadow
  paint(sdRoundRect(x, y, 300, 250, 704, 806, 30), [4, 20, 30], 0.22);
  // 3) résumé page with a folded top-right corner. `cut` is the signed distance to the fold line
  //    (positive on the removed corner's side); the flap is the triangle just under that line.
  const cut = (x - 584 - (y - 226)) * 0.7071;
  paint(Math.max(sdRoundRect(x, y, 290, 226, 694, 790, 28), cut), PAGE);
  paint(Math.max(sdRoundRect(x, y, 584, 226, 694, 336, 0), cut), FOLD);
  // header bar + name line
  paint(sdRoundRect(x, y, 340, 290, 520, 330, 20), HEADER);
  // text lines (single column, like the resumes it produces)
  const lines = [[340, 390, 640], [340, 440, 600], [340, 490, 640], [340, 560, 520], [340, 610, 620], [340, 660, 580]];
  for (const [lx, ly, rx] of lines) paint(sdRoundRect(x, y, lx, ly - 11, rx, ly + 11, 11), INK);

  // 4) ATS-pass badge
  paint(sdCircle(x, y, 690, 742, 138), [6, 30, 40], 0.35);
  paint(sdCircle(x, y, 690, 736, 132), WHITE);
  paint(sdCircle(x, y, 690, 736, 112), GREEN);
  const stroke = Math.min(sdSegment(x, y, 636, 738, 676, 780, 20), sdSegment(x, y, 676, 780, 750, 692, 20));
  paint(stroke, WHITE);

  return [c[0], c[1], c[2], a];
}

/** 3×3 supersampled RGBA buffer. */
export function renderIcon(size = ICON_SIZE) {
  const buf = Buffer.alloc(size * size * 4);
  const S = 3;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++)
        for (let sx = 0; sx < S; sx++) {
          const [cr, cg, cb, ca] = shade(px + (sx + 0.5) / S, py + (sy + 0.5) / S);
          r += cr * ca; g += cg * ca; b += cb * ca; a += ca;
        }
      const o = (py * size + px) * 4;
      if (a > 0) {
        buf[o] = Math.round(r / a);
        buf[o + 1] = Math.round(g / a);
        buf[o + 2] = Math.round(b / a);
        buf[o + 3] = Math.round((a / (S * S)) * 255);
      }
    }
  }
  return buf;
}

// --- PNG encoder -----------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

export function encodePng(rgba, size = ICON_SIZE) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function generateIcon(outPath) {
  const png = encodePng(renderIcon());
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, png);
  return { outPath, bytes: png.length, size: ICON_SIZE };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf("--out");
  const out = resolve(i > 0 ? process.argv[i + 1] : resolve(dirname(fileURLToPath(import.meta.url)), "../assets/icon.png"));
  const r = generateIcon(out);
  console.log(`icon: wrote ${r.outPath} (${r.size}x${r.size}, ${r.bytes} bytes)`);
}
