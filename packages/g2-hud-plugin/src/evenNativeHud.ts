/**
 * Even-OS Native Hybrid Screen Builder & Crisp Optical Graphic Tiles (576 x 288).
 *
 * Adopts every hardware-proven G2 rule verified across `t3-g2` (`even-ux`):
 *  - Strict `containerTotalNum <= 4` per page
 *  - Strict `ImageContainerProperty` dimensions `20..200 x 20..100`
 *  - Consistent 16px side margins (`CONTENT_W = 544`) across header, rounded cards, and native lists
 *  - True 60 Hz native G2 firmware scrolling (`ListContainerProperty` with `isItemSelectBorderEn: 1`
 *    and Even News `TextContainerProperty` reading card with `borderWidth: 1, borderRadius: 6`)
 *  - Crisp optical 4-bit grayscale PNG encoding (`CRISP_OPTICAL_LUT` + 4x4 Bayer album art)
 */

import UPNG from 'upng-js';
import {
  ImageContainerProperty,
  ListContainerProperty,
  ListItemContainerProperty,
  MenuContainerProperty,
  RebuildPageContainer,
  TextContainerProperty,
} from '@evenrealities/even_hub_sdk';
import { CRISP_OPTICAL_LUT, G2_HEIGHT, G2_WIDTH } from './g2CanvasEngine.js';
import { formatListItem, sanitizeLvglText, truncateUtf8Bytes } from './lvglFormat.js';

export interface NativeHybridListRow {
  key: string;
  label: string;
}

export interface NativeHybridImageTile {
  id: number;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  bytes: Uint8Array;
  hash: number;
  canvas?: HTMLCanvasElement;
}

export interface NativeHybridPageSpec {
  layoutKey: string;
  headerText: string;
  footerText?: string;
  /** Optional rounded text box (e.g., right focus card or Even News reader or metadata box). */
  textBoxes: Array<{
    id: number;
    name: string;
    x: number;
    y: number;
    w: number;
    h: number;
    content: string;
    borderWidth: number;
    borderRadius: number;
    paddingLength: number;
    textColor: number;
    isEventCapture: 0 | 1;
  }>;
  /** Optional native 60Hz list container (`isEventCapture: 1`). */
  list?: {
    id: number;
    name: string;
    x: number;
    y: number;
    w: number;
    h: number;
    rows: NativeHybridListRow[];
    selectedIndex: number;
  };
  /** Crisp optical image tiles, strictly `20..200 x 20..100`. */
  images: NativeHybridImageTile[];
}

const MARGIN_X = 16;
const CONTENT_W = G2_WIDTH - MARGIN_X * 2; // 544
const UI_FONT = `-apple-system, 'SF Pro Display', 'Helvetica Neue', Arial, sans-serif`;

const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
] as const;
const ART_LEVELS = [0, 85, 153, 204, 255] as const;

function fnv32a(bytes: Uint8Array): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i]!;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function formatClock24(date = new Date()): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** Right-aligns clock at the end of the 544px header line using safe ASCII padding. */
export function buildHeaderLine(leftText: string, rightText = formatClock24()): string {
  const cleanLeft = sanitizeLvglText(leftText).slice(0, 38);
  const cleanRight = sanitizeLvglText(rightText).slice(0, 12);
  const targetCols = 48;
  const gap = Math.max(2, targetCols - cleanLeft.length - cleanRight.length);
  return truncateUtf8Bytes(`${cleanLeft}${' '.repeat(gap)}${cleanRight}`, 96);
}

/** Renders an ASCII/Unicode progress bar for native firmware text cards. */
export function buildTextProgressBar(ratio: number, width = 14): string {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  const pos = Math.round(clamped * (width - 1));
  let out = '';
  for (let i = 0; i < width; i++) {
    out += i === pos ? '●' : i < pos ? '━' : '─';
  }
  return out;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function drawSprite(
  ctx: CanvasRenderingContext2D,
  sprite: readonly string[],
  x: number,
  y: number,
  scale: number,
): void {
  const ox = Math.round(x);
  const oy = Math.round(y);
  for (let r = 0; r < sprite.length; r++) {
    const row = sprite[r]!;
    for (let c = 0; c < row.length; c++) {
      const ch = row[c];
      if (ch === '#') {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(ox + c * scale, oy + r * scale, scale, scale);
      } else if (ch === '+') {
        ctx.fillStyle = '#AAAAAA';
        ctx.fillRect(ox + c * scale, oy + r * scale, scale, scale);
      }
    }
  }
}

function drawBayerSquare(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | HTMLCanvasElement,
  dx: number,
  dy: number,
  size: number,
): boolean {
  if (typeof document === 'undefined') return false;
  const sw = 'naturalWidth' in img ? img.naturalWidth : img.width;
  const sh = 'naturalHeight' in img ? img.naturalHeight : img.height;
  if (!sw || !sh) return false;

  const sc = document.createElement('canvas');
  sc.width = size;
  sc.height = size;
  const sctx = sc.getContext('2d');
  if (!sctx) return false;

  const side = Math.min(sw, sh);
  const sx = Math.floor((sw - side) / 2);
  const sy = Math.floor((sh - side) / 2);
  sctx.fillStyle = '#000000';
  sctx.fillRect(0, 0, size, size);
  sctx.imageSmoothingEnabled = true;
  sctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);

  let data: ImageData;
  try {
    data = sctx.getImageData(0, 0, size, size);
  } catch {
    return false;
  }

  const sp = data.data;
  const n = size * size;
  const luma = new Uint8Array(n);
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const y = Math.round((0.299 * sp[o]! + 0.587 * sp[o + 1]! + 0.114 * sp[o + 2]!) * (sp[o + 3]! / 255));
    luma[i] = y;
    hist[y]! += 1;
  }

  let acc = 0;
  let lo = 0;
  let hi = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v]!;
    if (acc >= n * 0.05) {
      lo = v;
      break;
    }
  }
  acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v]!;
    if (acc >= n * 0.95) {
      hi = v;
      break;
    }
  }
  const span = Math.max(32, hi - lo);
  const out = sctx.createImageData(size, size);
  const dp = out.data;
  const maxStep = ART_LEVELS.length - 1;
  for (let py = 0; py < size; py++) {
    const brow = BAYER_4X4[py & 3]!;
    for (let px = 0; px < size; px++) {
      const idx = py * size + px;
      const norm = Math.max(0, Math.min(1, (luma[idx]! - lo) / span));
      const lifted = Math.pow(norm, 0.9);
      const bias = (brow[px & 3]! + 0.5) / 16 - 0.5;
      const lvl = Math.max(0, Math.min(maxStep, Math.round(lifted * maxStep + bias * 0.85)));
      const val = ART_LEVELS[lvl]!;
      const o = idx * 4;
      dp[o] = val;
      dp[o + 1] = val;
      dp[o + 2] = val;
      dp[o + 3] = 255;
    }
  }
  sctx.putImageData(out, 0, 0);
  ctx.drawImage(sc, Math.round(dx), Math.round(dy));
  return true;
}

function encodeCanvasToTile(
  id: number,
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
): NativeHybridImageTile {
  if (typeof document === 'undefined') {
    const empty = new Uint8Array([137, 80, 78, 71]);
    return { id, name, x, y, w, h, bytes: empty, hash: fnv32a(empty) };
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, w, h);
  draw(ctx);

  const src = ctx.getImageData(0, 0, w, h).data;
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    const lum = Math.round(0.299 * src[o]! + 0.587 * src[o + 1]! + 0.114 * src[o + 2]!);
    const v = CRISP_OPTICAL_LUT[Math.max(0, Math.min(255, lum))]!;
    rgba[o] = v;
    rgba[o + 1] = v;
    rgba[o + 2] = v;
    rgba[o + 3] = 255;
  }
  const png = new Uint8Array(UPNG.encode([rgba.buffer], w, h, 16));
  return { id, name, x, y, w, h, bytes: png, hash: fnv32a(png), canvas };
}

/**
 * Renders a crisp `200x100` rounded Even-style Hero Graphic Card (modeled on `t3-g2`'s KPI cards):
 *  - Shows Bayer-dithered live album art when `artworkImage` is supplied, OR
 *  - Shows the active card's bespoke `11x11` pixel-art sprite + bold badge/metric + progress bar!
 */
export function buildHeroGraphicTile(params: {
  id: number;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  sprite: readonly string[];
  badge: string;
  metric: string;
  sublabel?: string;
  urgent?: boolean;
  progressRatio?: number;
  artworkImage?: HTMLImageElement | HTMLCanvasElement | null;
}): NativeHybridImageTile {
  return encodeCanvasToTile(params.id, params.name, params.x, params.y, params.w, params.h, (ctx) => {
    const w = params.w;
    const h = params.h;

    // Rounded Even-style card border (matching `05-dashboard.png`)
    ctx.strokeStyle = params.urgent ? '#FFFFFF' : '#AAAAAA';
    ctx.lineWidth = 2;
    drawRoundedRectPath(ctx, 2, 2, w - 4, h - 4, 10);
    ctx.stroke();

    if (params.urgent) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(w - 14, 10, 6, 6);
    }

    // Square 100x100 badge mode (used on Detail screen)
    if (w <= 112) {
      const drewArt = params.artworkImage ? drawBayerSquare(ctx, params.artworkImage, 10, 10, w - 20) : false;
      if (!drewArt) {
        const scale = Math.max(3, Math.floor((w - 28) / 11));
        const ox = Math.floor((w - 11 * scale) / 2);
        const oy = Math.floor((h - 11 * scale) / 2);
        drawSprite(ctx, params.sprite, ox, oy, scale);
      }
      return;
    }

    // Wide 188-200 x 100 Hero KPI / Art Card
    const leftSize = 76;
    const drewArt = params.artworkImage ? drawBayerSquare(ctx, params.artworkImage, 10, 12, leftSize) : false;
    if (drewArt) {
      ctx.strokeStyle = '#AAAAAA';
      ctx.lineWidth = 2;
      drawRoundedRectPath(ctx, 10, 12, leftSize, leftSize, 6);
      ctx.stroke();
    } else {
      // Rounded icon ring / badge on the left
      ctx.strokeStyle = params.urgent ? '#FFFFFF' : '#CCCCCC';
      ctx.lineWidth = 2;
      drawRoundedRectPath(ctx, 12, 16, 68, 68, 12);
      ctx.stroke();
      drawSprite(ctx, params.sprite, 24, 28, 4);
    }

    const tx = drewArt ? 94 : 90;
    const tw = w - tx - 10;

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 13px ${UI_FONT}`;
    ctx.fillText(params.badge.toUpperCase().slice(0, 12), tx, 30);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 22px ${UI_FONT}`;
    ctx.fillText(params.metric.slice(0, 10), tx, 58);

    if (params.sublabel) {
      ctx.fillStyle = '#CCCCCC';
      ctx.font = `600 12px ${UI_FONT}`;
      ctx.fillText(params.sublabel.slice(0, 14), tx, 76);
    }

    if (typeof params.progressRatio === 'number') {
      ctx.fillStyle = '#555555';
      ctx.fillRect(tx, h - 16, tw, 4);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(tx, h - 16, Math.max(6, Math.round(tw * Math.max(0, Math.min(1, params.progressRatio)))), 4);
    }
  });
}

// Crisp 16x16 Even-OS pixel-art icons (`#` = bright 255, `+` = mid 170)
const PIXEL_ICONS = {
  rain: [
    '......####......',
    '....########....',
    '...##########...',
    '..############..',
    '.##############.',
    '.##############.',
    '..############..',
    '................',
    '...++..++..++...',
    '..++..++..++....',
    '..++..++..++....',
    '................',
    '....##....##....',
    '...##....##.....',
    '...##....##.....',
    '................',
  ],
  sun: [
    '.......##.......',
    '..#....##....#..',
    '...#........#...',
    '.....######.....',
    '....########....',
    '...##########...',
    '##.##########.##',
    '##.##########.##',
    '...##########...',
    '....########....',
    '.....######.....',
    '...#........#...',
    '..#....##....#..',
    '.......##.......',
    '................',
    '................',
  ],
  moon: [
    '......#####.....',
    '....#######.....',
    '...######.......',
    '..#####.........',
    '.#####.......+..',
    '.#####......+++.',
    '.#####.......+..',
    '.#####..........',
    '.######.........',
    '..#######.......',
    '...##########...',
    '....#########...',
    '......#####.....',
    '................',
    '................',
    '................',
  ],
  cloud: [
    '................',
    '......####......',
    '....########....',
    '...##########...',
    '..############..',
    '.##############.',
    '################',
    '################',
    '################',
    '.##############.',
    '..############..',
    '................',
    '................',
    '................',
    '................',
    '................',
  ],
  music: [
    '......##########',
    '......##########',
    '......##......##',
    '......##......##',
    '......##......##',
    '......##......##',
    '......##......##',
    '......##......##',
    '......##....####',
    '....####...#####',
    '...#####...#####',
    '...#####....###.',
    '....###.........',
    '................',
    '++..++..++++..++',
    '++..++..++++..++',
  ],
  nav: [
    '.......##.......',
    '......####......',
    '.....######.....',
    '....########....',
    '...##########...',
    '..############..',
    '.....######.....',
    '.....######.....',
    '.....######.....',
    '.....######.....',
    '.....######.....',
    '.....######.....',
    '....########....',
    '...##......##...',
    '................',
    '................',
  ],
  alert: [
    '.......##.......',
    '......####......',
    '.....######.....',
    '....###..###....',
    '...###.##.###...',
    '...###.##.###...',
    '..###..##..###..',
    '..###..##..###..',
    '.####..##..####.',
    '.####......####.',
    '#####..##..####.',
    '################',
    '.##############.',
    '................',
    '................',
    '................',
  ],
} as const;

function drawCornerAccentedCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  urgent = false,
): void {
  const r = 10;
  ctx.save();
  ctx.strokeStyle = urgent ? '#BBBBBB' : '#585858';
  ctx.lineWidth = 2;
  drawRoundedRectPath(ctx, x + 1, y + 1, w - 2, h - 2, r);
  ctx.stroke();

  // Signature Even-OS bright top-left & bottom-right corner highlight arcs
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  const len = 14;
  ctx.beginPath();
  ctx.moveTo(x + 1, y + 1 + r + len);
  ctx.lineTo(x + 1, y + 1 + r);
  ctx.quadraticCurveTo(x + 1, y + 1, x + 1 + r, y + 1);
  ctx.lineTo(x + 1 + r + len, y + 1);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x + w - 1 - r - len, y + h - 1);
  ctx.lineTo(x + w - 1 - r, y + h - 1);
  ctx.quadraticCurveTo(x + w - 1, y + h - 1, x + w - 1, y + h - 1 - r);
  ctx.lineTo(x + w - 1, y + h - 1 - r - len);
  ctx.stroke();
  ctx.restore();
}

function drawRingGauge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  pct: number,
  centerText: string,
  label: string,
  strokeWidth = 5,
): void {
  const start = -Math.PI / 2;
  const clamped = Math.max(0, Math.min(100, pct));
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = '#555555';
  ctx.lineWidth = strokeWidth;
  ctx.stroke();

  if (clamped > 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius, start, start + (Math.PI * 2 * Math.max(clamped, 3)) / 100);
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = strokeWidth;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${centerText.length > 3 ? 12 : centerText.length > 1 ? 15 : 20}px ${UI_FONT}`;
  ctx.fillText(centerText, cx, cy + 1);

  if (label) {
    ctx.fillStyle = '#CCCCCC';
    ctx.font = `700 11px ${UI_FONT}`;
    ctx.textBaseline = 'top';
    ctx.fillText(label.toUpperCase().slice(0, 7), cx, cy + radius + 5);
  }
  ctx.restore();
}

function drawPillProgress(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, ratio: number): void {
  ctx.save();
  ctx.fillStyle = '#555555';
  drawRoundedRectPath(ctx, x, y, w, h, h / 2);
  ctx.fill();
  const fillW = Math.max(h, Math.round(w * Math.max(0, Math.min(1, ratio))));
  ctx.fillStyle = '#FFFFFF';
  drawRoundedRectPath(ctx, x, y, fillW, h, h / 2);
  ctx.fill();
  ctx.restore();
}

function clipCanvasText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let s = text;
  while (s.length > 2 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
  return s.trimEnd() + '…';
}

export interface HomeBentoInput {
  askCount: number;
  runCount: number;
  doneCount: number;
  topThreadName: string;
  recentDoneName: string;
  musicPlaying: boolean;
  musicTitle: string;
  musicArtist: string;
  musicProgress: number;
  artworkImage: HTMLImageElement | HTMLCanvasElement | null;
  usageMeters: Array<{ provider: string; usedPercent: number }>;
  tempC: number | null;
  condition: string;
  rainInMin: number | null;
  rainProbPct: number | null;
  isRainingNow: boolean;
  isNight: boolean;
  walking: boolean;
  navDestination: string;
  urgentAlertTitle: string | null;
}

/**
 * Renders the unified 544×96 Even-OS Home 3-Card Icon Bento as TWO seamless 272×96 PNG tiles
 * (`id=2` at `x=16, y=34` and `id=3` at `x=288, y=34` — matching `05-dashboard.png`!):
 *  - Card 1 (0..176):   T3 Agents Ring + Real Active Thread Name + Recently Completed
 *  - Card 2 (184..360): Active Context (Bayer Album Art/Music OR Navigate Compass OR AI Usage Rings)
 *  - Card 3 (368..544): Crisp Even Pixel-Art Weather / Rain / HomeLab Alert Card
 */
export function buildHomeBentoTiles(input: HomeBentoInput): NativeHybridImageTile[] {
  const W = 544;
  const H = 96;
  if (typeof document === 'undefined') {
    const empty = new Uint8Array([137, 80, 78, 71]);
    return [
      { id: 2, name: 'bento_l', x: 16, y: 34, w: 272, h: H, bytes: empty, hash: fnv32a(empty) },
      { id: 3, name: 'bento_r', x: 288, y: 34, w: 272, h: H, bytes: empty, hash: fnv32a(empty) },
    ];
  }

  const master = document.createElement('canvas');
  master.width = W;
  master.height = H;
  const ctx = master.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, W, H);

  // ── CARD 1 (0..176): T3 Agents Ring + Real Thread Name + Recently Done ──
  const c1W = 176;
  const t3Urgent = input.askCount > 0;
  drawCornerAccentedCard(ctx, 0, 0, c1W, H, t3Urgent);
  const ringVal = t3Urgent ? String(input.askCount) : input.runCount > 0 ? String(input.runCount) : 'OK';
  const ringPct = t3Urgent ? 100 : input.runCount > 0 ? 72 : 100;
  drawRingGauge(ctx, 36, 48, 24, ringPct, ringVal, '', 5);

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 13px ${UI_FONT}`;
  const c1Head = t3Urgent ? 'NEED YOU' : input.runCount > 0 ? `${input.runCount} ACTIVE` : 'T3 QUIET';
  ctx.fillText(c1Head, 69, 14);

  ctx.fillStyle = '#DDDDDD';
  ctx.font = `600 12px ${UI_FONT}`;
  const lineA = input.topThreadName || (input.runCount > 0 ? 'Running task' : 'No active runs');
  ctx.fillText(clipCanvasText(ctx, lineA, c1W - 78), 69, 36);

  ctx.fillStyle = '#AAAAAA';
  ctx.font = `600 11px ${UI_FONT}`;
  const lineB = input.recentDoneName
    ? `√ ${input.recentDoneName}`
    : input.doneCount > 0
      ? `√ ${input.doneCount} completed`
      : 'Tap to inspect';
  ctx.fillText(clipCanvasText(ctx, lineB, c1W - 78), 69, 57);
  ctx.restore();

  // ── CARD 2 (184..360): Dynamic Active Tile (Music Art / Nav Compass / AI Usage Rings) ──
  const c2X = 184;
  const c2W = 176;
  drawCornerAccentedCard(ctx, c2X, 0, c2W, H, input.musicPlaying);
  if (input.musicPlaying && input.musicTitle) {
    const drewArt = input.artworkImage ? drawBayerSquare(ctx, input.artworkImage, c2X + 10, 18, 58) : false;
    if (drewArt) {
      ctx.strokeStyle = '#AAAAAA';
      ctx.lineWidth = 1.5;
      drawRoundedRectPath(ctx, c2X + 10, 18, 58, 58, 6);
      ctx.stroke();
    } else {
      drawSprite(ctx, PIXEL_ICONS.music, c2X + 14, 24, 3);
    }
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 12px ${UI_FONT}`;
    ctx.fillText('NOW PLAYING', c2X + 76, 13);
    ctx.font = `700 13px ${UI_FONT}`;
    ctx.fillText(clipCanvasText(ctx, input.musicTitle, c2W - 84), c2X + 76, 32);
    ctx.fillStyle = '#BBBBBB';
    ctx.font = `600 11px ${UI_FONT}`;
    ctx.fillText(clipCanvasText(ctx, input.musicArtist || 'Playing', c2W - 84), c2X + 76, 51);
    drawPillProgress(ctx, c2X + 76, 72, c2W - 86, 6, input.musicProgress);
    ctx.restore();
  } else if (input.walking) {
    drawSprite(ctx, PIXEL_ICONS.nav, c2X + 14, 24, 3);
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 13px ${UI_FONT}`;
    ctx.fillText('NAVIGATE', c2X + 72, 16);
    ctx.fillStyle = '#DDDDDD';
    ctx.font = `600 13px ${UI_FONT}`;
    ctx.fillText(clipCanvasText(ctx, input.navDestination || 'Walking', c2W - 80), c2X + 72, 38);
    ctx.fillStyle = '#AAAAAA';
    ctx.font = `600 11px ${UI_FONT}`;
    ctx.fillText('Tap for route', c2X + 72, 60);
    ctx.restore();
  } else if (input.usageMeters.length > 0) {
    const meters = input.usageMeters.slice(0, 2);
    const slotW = c2W / meters.length;
    meters.forEach((m, i) => {
      drawRingGauge(
        ctx,
        Math.round(c2X + slotW * (i + 0.5)),
        39,
        22,
        m.usedPercent,
        `${m.usedPercent}%`,
        m.provider.slice(0, 6),
        4,
      );
    });
  } else {
    drawSprite(ctx, PIXEL_ICONS.music, c2X + 14, 24, 3);
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 13px ${UI_FONT}`;
    ctx.fillText('MEDIA & NAV', c2X + 72, 20);
    ctx.fillStyle = '#BBBBBB';
    ctx.font = `600 12px ${UI_FONT}`;
    ctx.fillText('Ready', c2X + 72, 44);
    ctx.restore();
  }

  // ── CARD 3 (368..544): Crisp Pixel-Art Weather / Rain / HomeLab Alert Icon Card ──
  const c3X = 368;
  const c3W = W - c3X;
  const rainSoon = !input.isRainingNow && input.rainInMin !== null && input.rainInMin > 0 && input.rainInMin <= 60;
  const c3Urgent = Boolean(input.urgentAlertTitle) || input.isRainingNow || rainSoon;
  drawCornerAccentedCard(ctx, c3X, 0, c3W, H, c3Urgent);

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  if (input.urgentAlertTitle) {
    drawSprite(ctx, PIXEL_ICONS.alert, c3X + 12, 24, 3);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 13px ${UI_FONT}`;
    ctx.fillText('ALERT', c3X + 68, 16);
    ctx.fillStyle = '#DDDDDD';
    ctx.font = `600 12px ${UI_FONT}`;
    ctx.fillText(clipCanvasText(ctx, input.urgentAlertTitle, c3W - 76), c3X + 68, 38);
    ctx.fillStyle = '#AAAAAA';
    ctx.font = `600 11px ${UI_FONT}`;
    ctx.fillText('HomeLab', c3X + 68, 60);
  } else {
    const condLow = input.condition.toLowerCase();
    const icon =
      input.isRainingNow || rainSoon || /rain|drizzle|shower|storm/.test(condLow)
        ? PIXEL_ICONS.rain
        : /cloud|fog|overcast/.test(condLow)
          ? PIXEL_ICONS.cloud
          : input.isNight
            ? PIXEL_ICONS.moon
            : PIXEL_ICONS.sun;
    drawSprite(ctx, icon, c3X + 12, 24, 3);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 24px ${UI_FONT}`;
    ctx.fillText(input.tempC !== null ? `${Math.round(input.tempC)}°` : '--°', c3X + 68, 14);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 12px ${UI_FONT}`;
    const condLabel = input.isRainingNow
      ? 'RAIN NOW'
      : rainSoon
        ? `RAIN ${input.rainInMin}M`
        : (input.condition || 'Clear').toUpperCase();
    ctx.fillText(clipCanvasText(ctx, condLabel, c3W - 76), c3X + 68, 46);

    ctx.fillStyle = '#BBBBBB';
    ctx.font = `600 11px ${UI_FONT}`;
    const subLabel =
      rainSoon && input.rainProbPct
        ? `${input.rainProbPct}% chance`
        : input.isRainingNow
          ? 'Umbrella'
          : 'Nav & Lab OK';
    ctx.fillText(clipCanvasText(ctx, subLabel, c3W - 76), c3X + 68, 66);
  }
  ctx.restore();

  // Slice seamless 544×96 canvas into TWO 272×96 hardware-validated optical PNG tiles
  const slice = (id: number, name: string, sx: number, x: number): NativeHybridImageTile =>
    encodeCanvasToTile(id, name, x, 34, 272, H, (tctx) => {
      tctx.drawImage(master, sx, 0, 272, H, 0, 0, 272, H);
    });

  return [slice(2, 'bento_l', 0, 16), slice(3, 'bento_r', 272, 288)];
}

/** Converts a `NativeHybridPageSpec` into a hardware-validated Even Hub `RebuildPageContainer`. */
export function buildNativeHybridPage(
  spec: NativeHybridPageSpec,
  menuObject: MenuContainerProperty,
): RebuildPageContainer {
  const textObject: TextContainerProperty[] = [
    new TextContainerProperty({
      xPosition: MARGIN_X,
      yPosition: 4,
      width: CONTENT_W,
      height: 28,
      borderWidth: 0,
      borderColor: 0,
      borderRadius: 0,
      paddingLength: 0,
      containerID: 1,
      containerName: 'hdr',
      isEventCapture: 0,
      content: spec.headerText || ' ',
      textColor: 4,
    }),
    ...spec.textBoxes.map(
      (tb) =>
        new TextContainerProperty({
          xPosition: tb.x,
          yPosition: tb.y,
          width: tb.w,
          height: tb.h,
          borderWidth: tb.borderWidth,
          borderColor: tb.borderWidth > 0 ? 5 : 0,
          borderRadius: tb.borderRadius,
          paddingLength: tb.paddingLength,
          containerID: tb.id,
          containerName: tb.name,
          isEventCapture: tb.isEventCapture,
          content: truncateUtf8Bytes(sanitizeLvglText(tb.content) || ' ', 990),
          textColor: tb.textColor,
        }),
    ),
  ];

  if (spec.footerText) {
    textObject.push(
      new TextContainerProperty({
        xPosition: MARGIN_X,
        yPosition: 260,
        width: CONTENT_W,
        height: 26,
        borderWidth: 0,
        borderColor: 0,
        borderRadius: 0,
        paddingLength: 0,
        containerID: 9,
        containerName: 'ftr',
        isEventCapture: 0,
        content: truncateUtf8Bytes(sanitizeLvglText(spec.footerText), 96),
        textColor: 2,
      }),
    );
  }

  const listObject = spec.list
    ? [
        new ListContainerProperty({
          xPosition: spec.list.x,
          yPosition: spec.list.y,
          width: spec.list.w,
          height: spec.list.h,
          containerID: spec.list.id,
          containerName: spec.list.name,
          isEventCapture: 1,
          paddingLength: 0,
          borderWidth: 0,
          itemContainer: new ListItemContainerProperty({
            itemCount: spec.list.rows.length,
            itemWidth: spec.list.w,
            isItemSelectBorderEn: 1,
            itemName: spec.list.rows.map((r) => formatListItem(r.label)),
          }),
        }),
      ]
    : undefined;

  const imageObject = spec.images.length
    ? spec.images.map(
        (im) =>
          new ImageContainerProperty({
            xPosition: im.x,
            yPosition: im.y,
            width: im.w,
            height: im.h,
            containerID: im.id,
            containerName: im.name,
          }),
      )
    : undefined;

  return new RebuildPageContainer({
    containerTotalNum: textObject.length + (listObject?.length ?? 0) + (imageObject?.length ?? 0),
    textObject,
    ...(listObject ? { listObject } : {}),
    ...(imageObject ? { imageObject } : {}),
    menuObject,
  });
}

/** Paints a crisp Even-green 576x288 lens preview of any `NativeHybridPageSpec` onto `#lensMirror`. */
export function paintHybridMirrorCanvas(target: HTMLCanvasElement, spec: NativeHybridPageSpec): void {
  if (target.width !== G2_WIDTH || target.height !== G2_HEIGHT) {
    target.width = G2_WIDTH;
    target.height = G2_HEIGHT;
  }
  const ctx = target.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, G2_WIDTH, G2_HEIGHT);

  const GREEN = '#4DFF9B';
  const GREEN_MID = '#2EB86C';
  const GREEN_DIM = '#1B6B3E';

  // Header line
  ctx.fillStyle = GREEN;
  ctx.font = `500 18px ${UI_FONT}`;
  ctx.fillText(spec.headerText, MARGIN_X, 23);

  if (spec.footerText) {
    ctx.fillStyle = GREEN_DIM;
    ctx.font = `400 16px ${UI_FONT}`;
    ctx.fillText(spec.footerText, MARGIN_X, 279);
  }

  // Image tiles (tinted monochrome green like real G2 waveguides!)
  for (const im of spec.images) {
    if (!im.canvas) continue;
    const sctx = im.canvas.getContext('2d');
    if (!sctx) continue;
    const sp = sctx.getImageData(0, 0, im.w, im.h).data;
    const out = ctx.createImageData(im.w, im.h);
    const dp = out.data;
    for (let i = 0; i < sp.length; i += 4) {
      const lum = CRISP_OPTICAL_LUT[sp[i]!]!;
      const f = lum / 255;
      dp[i] = Math.round(77 * f);
      dp[i + 1] = Math.round(255 * f);
      dp[i + 2] = Math.round(155 * f);
      dp[i + 3] = 255;
    }
    ctx.putImageData(out, im.x, im.y);
  }

  // Rounded native text boxes
  for (const tb of spec.textBoxes) {
    if (tb.borderWidth > 0) {
      ctx.strokeStyle = GREEN_MID;
      ctx.lineWidth = 1.5;
      drawRoundedRectPath(ctx, tb.x, tb.y, tb.w, tb.h, tb.borderRadius || 6);
      ctx.stroke();
    }
    const pad = tb.paddingLength || 8;
    const maxW = tb.w - pad * 2 - (tb.isEventCapture ? 12 : 0);
    ctx.fillStyle = tb.textColor >= 4 ? GREEN : GREEN_MID;
    ctx.font = `500 18px ${UI_FONT}`;
    let cy = tb.y + pad + 17;
    const paragraphs = tb.content.split('\n');
    for (const para of paragraphs) {
      if (!para.trim()) {
        cy += 12;
        continue;
      }
      const words = para.split(/\s+/);
      let line = '';
      for (const word of words) {
        const cand = line ? `${line} ${word}` : word;
        if (ctx.measureText(cand).width <= maxW) {
          line = cand;
        } else {
          if (line && cy < tb.y + tb.h - 6) {
            ctx.fillText(line, tb.x + pad, cy);
            cy += 23;
          }
          line = word;
        }
      }
      if (line && cy < tb.y + tb.h - 6) {
        ctx.fillText(line, tb.x + pad, cy);
        cy += 23;
      }
    }
    // Native scrollbar indicator on Even News capture box
    if (tb.isEventCapture) {
      ctx.fillStyle = GREEN_MID;
      ctx.fillRect(tb.x + tb.w - 8, tb.y + 10, 3, Math.min(54, Math.floor(tb.h * 0.35)));
    }
  }

  // Native pill-highlighted list (`ListContainerProperty`)
  if (spec.list) {
    const { x, y, w, h, rows, selectedIndex } = spec.list;
    const visible = Math.max(1, Math.floor(h / 40));
    const sel = Math.max(0, Math.min(rows.length - 1, selectedIndex));
    const start = Math.max(0, Math.min(sel, Math.max(0, rows.length - visible)));
    for (let i = 0; i < visible && start + i < rows.length; i++) {
      const idx = start + i;
      const row = rows[idx]!;
      const ry = y + i * 40;
      const focused = idx === sel;
      if (focused) {
        ctx.strokeStyle = GREEN;
        ctx.lineWidth = 1.5;
        drawRoundedRectPath(ctx, x, ry + 2, w, 34, 8);
        ctx.stroke();
      }
      ctx.fillStyle = focused ? GREEN : GREEN_MID;
      ctx.font = `${focused ? '600' : '400'} 19px ${UI_FONT}`;
      ctx.fillText(row.label.slice(0, 44), x + 12, ry + 25);
    }
    if (rows.length > visible) {
      ctx.fillStyle = GREEN_DIM;
      ctx.fillRect(x + w - 4, y + 6, 2, h - 12);
    }
  }
}
