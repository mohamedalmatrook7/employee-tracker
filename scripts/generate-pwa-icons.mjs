// Generates the PWA/iOS home-screen icons as plain PNGs using only Node's
// built-in zlib (no image library / no npm install needed). Re-run with
// `node scripts/generate-pwa-icons.mjs` if the icon design ever needs to
// change. Design: a rounded square in the app's primary theme color
// (hsl(222.2 47.4% 11.2%) -> #0f172a, from src/app/globals.css) with a
// simple white checkmark glyph.

import { writeFileSync, mkdirSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicDir = join(__dirname, "..", "public");
const iconsDir = join(publicDir, "icons");

const PRIMARY = [0x0f, 0x17, 0x2a]; // #0f172a — matches --primary in globals.css
const WHITE = [0xff, 0xff, 0xff];

// ---------------------------------------------------------------------
// Minimal PNG encoder (signature + IHDR + IDAT + IEND), RGBA, filter 0.
// ---------------------------------------------------------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // color type: RGBA
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;
  const ihdr = chunk("IHDR", ihdrData);

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type: none
    rgba.copy(raw, rowStart + 1, y * stride, y * stride + stride);
  }
  const idat = chunk("IDAT", deflateSync(raw, { level: 9 }));
  const iend = chunk("IEND", Buffer.alloc(0));

  return Buffer.concat([signature, ihdr, idat, iend]);
}

// ---------------------------------------------------------------------
// Drawing helpers (signed-distance-field style, pure math, 1px anti-alias)
// ---------------------------------------------------------------------

// Rounded-rect SDF (Inigo Quilez). x,y are centered on the rect's center.
function roundedBoxSDF(x, y, halfW, halfH, r) {
  const qx = Math.abs(x) - halfW + r;
  const qy = Math.abs(y) - halfH + r;
  return (
    Math.min(Math.max(qx, qy), 0) +
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) -
    r
  );
}

// Distance from point (x,y) to the segment (ax,ay)-(bx,by).
function segmentDistance(x, y, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const apx = x - ax;
  const apy = y - ay;
  const t = Math.max(0, Math.min(1, (apx * abx + apy * aby) / (abx * abx + aby * aby)));
  const cx = ax + t * abx;
  const cy = ay + t * aby;
  return Math.hypot(x - cx, y - cy);
}

function setPixel(rgba, width, x, y, color, alpha) {
  const i = (y * width + x) * 4;
  rgba[i] = color[0];
  rgba[i + 1] = color[1];
  rgba[i + 2] = color[2];
  rgba[i + 3] = Math.round(alpha * 255);
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

/**
 * Renders one icon.
 * @param {number} size - output width/height in px
 * @param {boolean} rounded - round the outer corners (false for maskable/apple, which must be full-bleed)
 */
function renderIcon(size, rounded) {
  const rgba = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const halfW = size / 2;
  const halfH = size / 2;
  const cornerRadius = rounded ? size * 0.22 : 0;

  // Checkmark geometry, normalized 0..1, scaled to a safe inner area so it
  // stays clear of maskable-icon crop zones on any platform.
  const scale = size * 0.78;
  const ox = cx - scale / 2;
  const oy = cy - scale / 2;
  const p1 = [ox + scale * 0.22, oy + scale * 0.52];
  const p2 = [ox + scale * 0.42, oy + scale * 0.72];
  const p3 = [ox + scale * 0.8, oy + scale * 0.3];
  const strokeHalfWidth = size * 0.055;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const bgSdf = rounded
        ? roundedBoxSDF(x + 0.5 - cx, y + 0.5 - cy, halfW, halfH, cornerRadius)
        : -1; // always inside when not rounding (full bleed)
      const bgAlpha = clamp01(0.5 - bgSdf);

      if (bgAlpha <= 0) {
        setPixel(rgba, size, x, y, PRIMARY, 0);
        continue;
      }

      const d1 = segmentDistance(x + 0.5, y + 0.5, p1[0], p1[1], p2[0], p2[1]);
      const d2 = segmentDistance(x + 0.5, y + 0.5, p2[0], p2[1], p3[0], p3[1]);
      const strokeDist = Math.min(d1, d2) - strokeHalfWidth;
      const strokeAlpha = clamp01(0.5 - strokeDist);

      if (strokeAlpha > 0) {
        setPixel(rgba, size, x, y, WHITE, Math.min(1, strokeAlpha) * bgAlpha);
      } else {
        setPixel(rgba, size, x, y, PRIMARY, bgAlpha);
      }
    }
  }

  return rgba;
}

mkdirSync(iconsDir, { recursive: true });

const targets = [
  { file: join(iconsDir, "icon-192.png"), size: 192, rounded: true },
  { file: join(iconsDir, "icon-512.png"), size: 512, rounded: true },
  { file: join(iconsDir, "icon-512-maskable.png"), size: 512, rounded: false },
  { file: join(publicDir, "..", "src", "app", "apple-icon.png"), size: 180, rounded: false },
];

for (const { file, size, rounded } of targets) {
  const rgba = renderIcon(size, rounded);
  writeFileSync(file, encodePNG(size, size, rgba));
  console.log(`wrote ${file} (${size}x${size})`);
}
