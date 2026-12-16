#!/usr/bin/env node
/**
 * Generates a 100% @evenrealities/evenhub-cli@0.3.1 compliant 24x24 PNG icon
 * for both `icon.png` (app listing) and `public/widget/icon.png` (Dashboard widget).
 *
 * Even Hub Icon Rules (verified directly in evenhub-cli@0.3.1):
 *  1. Valid 24x24 PNG with valid CRC32 checksums, <= 1 MB.
 *  2. Every pixel is either fully transparent rgba(0, 0, 0, 0)
 *     OR opaque #F4F4F4 rgba(244, 244, 244, 255).
 *  3. Scanning in raster order, every unconsumed lit pixel must form a
 *     complete 2x2 block of lit pixels (no single-pixel edges or last row/col).
 *
 * Designing on a 12x12 logical grid and scaling each lit cell to an exact 2x2
 * pixel block guarantees strict raster-aligned 2x2 compliance.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pkgRoot = path.resolve(__dirname, '..');

// 12x12 minimalist ContextOS HUD frame + concentric optical reticle
const GRID_12X12 = [
  '............',
  '.###....###.',
  '.#........#.',
  '.#...##...#.',
  '....#..#....',
  '...#.##.#...',
  '...#.##.#...',
  '....#..#....',
  '.#...##...#.',
  '.#........#.',
  '.###....###.',
  '............',
];

const WIDTH = 24;
const HEIGHT = 24;
const LIT = 0xf4;

if (GRID_12X12.length !== 12 || GRID_12X12.some((row) => row.length !== 12)) {
  throw new Error('Logical icon grid must be exactly 12x12.');
}

// Build 24x24 RGBA pixel buffer
const rgba = Buffer.alloc(WIDTH * HEIGHT * 4, 0);
for (let gy = 0; gy < 12; gy++) {
  for (let gx = 0; gx < 12; gx++) {
    if (GRID_12X12[gy][gx] !== '#') continue;
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const px = gx * 2 + dx;
        const py = gy * 2 + dy;
        const offset = (py * WIDTH + px) * 4;
        rgba[offset] = LIT;
        rgba[offset + 1] = LIT;
        rgba[offset + 2] = LIT;
        rgba[offset + 3] = 255;
      }
    }
  }
}

// Self-verify against the exact evenhub-cli@0.3.1 pixel & 2x2 block algorithm
function verifyCliIconRules(pixels) {
  const lit = new Uint8Array(WIDTH * HEIGHT);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const i = (y * WIDTH + x) * 4;
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const a = pixels[i + 3];
      if (a === 0) continue;
      if (a !== 255 || r !== LIT || g !== LIT || b !== LIT) {
        throw new Error(`Invalid pixel at (${x}, ${y}): rgba(${r},${g},${b},${a})`);
      }
      lit[y * WIDTH + x] = 1;
    }
  }

  const consumed = new Uint8Array(WIDTH * HEIGHT);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const d = y * WIDTH + x;
      if (!lit[d] || consumed[d]) continue;
      if (x === WIDTH - 1 || y === HEIGHT - 1 || !lit[d + 1] || !lit[d + WIDTH] || !lit[d + WIDTH + 1]) {
        throw new Error(`Pixel (${x}, ${y}) does not start a complete 2x2 block.`);
      }
      consumed[d] = consumed[d + 1] = consumed[d + WIDTH] = consumed[d + WIDTH + 1] = 1;
    }
  }
}

// Pure Node PNG encoder (CRC32 + IHDR + IDAT + IEND)
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePngRgba(width, height, pixels) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth = 8
  ihdr[9] = 6; // color type = RGBA
  ihdr[10] = 0; // compression = deflate
  ihdr[11] = 0; // filter = adaptive
  ihdr[12] = 0; // interlace = none

  // Raw scanlines with filter byte 0 (None) before each row
  const stride = width * 4;
  const raw = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + stride);
    raw[rowStart] = 0;
    pixels.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

verifyCliIconRules(rgba);
const pngBytes = encodePngRgba(WIDTH, HEIGHT, rgba);

const outputs = [
  path.join(pkgRoot, 'icon.png'),
  path.join(pkgRoot, 'public', 'widget', 'icon.png'),
];

for (const outPath of outputs) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, pngBytes);
  console.log(`[icon] Wrote ${path.relative(pkgRoot, outPath)} (${pngBytes.length} bytes, 24x24 #F4F4F4 2x2-block verified)`);
}
