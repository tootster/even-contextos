/**
 * Even Realities G2 Crisp Pixel-Edged Action Overlay Graphics Engine (576 x 288).
 *
 * Designed to COMPLEMENT Even's own built-in Dashboard & Look-Up (zero duplicate clock,
 * zero duplicate weather/news). Uses ONLY 2 fast 256x144 tiles (`512x144` centered at
 * y=72 in the optical sweet spot) with:
 *  - Large, effortlessly readable waveguide typography (16px eyebrow, 28-30px bold title, 20px detail)
 *  - Crisp optical edge thresholding (`CRISP_OPTICAL_LUT`) — zero blurry anti-alias halos
 *  - Even-style 2px chamfered pixel frames with bright corner brackets & 2x2 pixel-art icons
 */

import UPNG from 'upng-js';
import type {
  ActiveCardView,
  DayMapSnapshot,
  IncomingMessageItem,
  MicHandoffState,
  UnifiedEvaluatedCard,
} from '@contextos/core';

export const G2_WIDTH = 576;
export const G2_HEIGHT = 288;

export interface TileRect {
  id: number;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Centered 512x144 Action Overlay (2 tiles of 256x144 = ~280ms fast open, generous clear margins!).
 * Used for the seamless Music Remote, Voice-to-Mac, 3s Context Toasts, and Live Dictation Pill.
 */
export const OVERLAY_TILES: readonly TileRect[] = [
  { id: 2, name: 'ov_l', x: 32, y: 72, w: 256, h: 144 },
  { id: 3, name: 'ov_r', x: 288, y: 72, w: 256, h: 144 },
] as const;

export type ActionSlideKind = 'message' | 'music' | 'context' | 'voice';

export interface ContextSlideBrief {
  icon: 'route' | 'rain' | 'spark';
  eyebrow: string;
  headline: string;
  detail: string;
  primaryLabel: string;
}

export interface ActionOverlayScene {
  slide: ActionSlideKind;
  availableSlides?: ActionSlideKind[];
  isPlaying: boolean;
  trackTitle: string;
  trackArtist: string;
  progressRatio: number;
  elapsedLabel: string;
  durationLabel: string;
  hostName: string;
  feedbackBanner?: string | null;
  artworkImage?: HTMLImageElement | HTMLCanvasElement | null;
  incomingMessage?: IncomingMessageItem | null;
  quickReplyMode?: boolean;
  quickReplyIndex?: number;
  contextBrief?: ContextSlideBrief | null;
  contextCard?: UnifiedEvaluatedCard | null;
}

export interface EncodedG2Tile {
  id: number;
  name: string;
  bytes: Uint8Array;
  hash: number;
}

/**
 * Crisp optical 4-bit LUT: eliminates fuzzy CoreGraphics gray halos on micro-LED waveguides.
 */
export const CRISP_OPTICAL_LUT = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  if (i < 58) CRISP_OPTICAL_LUT[i] = 0;
  else if (i < 105) CRISP_OPTICAL_LUT[i] = 5 * 17;
  else if (i < 155) CRISP_OPTICAL_LUT[i] = 9 * 17;
  else if (i < 205) CRISP_OPTICAL_LUT[i] = 12 * 17;
  else CRISP_OPTICAL_LUT[i] = 15 * 17;
}

function fnv32a(bytes: Uint8Array): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i]!;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = String(s % 60).padStart(2, '0');
  return `${m}:${r}`;
}

export function buildContextSlideBrief(
  snapshot: DayMapSnapshot,
  t3Summary?: { ask: number; run: number; failed: number; line: string; needs?: Array<{ title: string; wants: string }> } | null,
): ContextSlideBrief | null {
  const ws = snapshot.worldState;
  const topNext = ws.place.predictedNextPlaces[0] ?? null;

  if (
    ws.calendar.nextMeetingTitle &&
    ws.calendar.nextMeetingStartsInSec !== null &&
    ws.calendar.nextMeetingStartsInSec <= 1800
  ) {
    const mins = Math.max(1, Math.round(ws.calendar.nextMeetingStartsInSec / 60));
    return {
      icon: 'spark',
      eyebrow: `UP NEXT · IN ${mins}M`,
      headline: ws.calendar.nextMeetingTitle,
      detail: ws.calendar.nextMeetingBrief || `Starts in ${mins} min`,
      primaryLabel: 'RUNNING LATE',
    };
  }

  if (ws.weather.rainStartsInMin !== null && ws.weather.rainStartsInMin <= 30) {
    return {
      icon: 'rain',
      eyebrow: `RAIN IN ${ws.weather.rainStartsInMin}M`,
      headline: `${ws.weather.condition ?? 'Rain'} Approaching`,
      detail: ws.weather.tempC !== null ? `${Math.round(ws.weather.tempC)}°C · Take an umbrella` : 'Take an umbrella',
      primaryLabel: 'GOT IT',
    };
  }

  if (topNext && (ws.dominantSituation === 'COMMUTING_WALK' || ws.dominantSituation === 'ERRAND_WALK' || ws.motion.outdoorWalkActive)) {
    const mins = topNext.etaSeconds !== null ? `${Math.max(1, Math.round(topNext.etaSeconds / 60))}m walk` : 'Route ready';
    return {
      icon: 'route',
      eyebrow: 'WALK ROUTE',
      headline: topNext.label,
      detail: `${mins} · ${Math.round(topNext.probability * 100)}% likely`,
      primaryLabel: 'DIRECTIONS',
    };
  }

  if (t3Summary && (t3Summary.ask > 0 || t3Summary.failed > 0 || t3Summary.run > 0)) {
    const topNeed = t3Summary.needs?.[0];
    return {
      icon: 'spark',
      eyebrow: t3Summary.ask > 0 ? 'T3 CODE · NEEDS YOU' : 'T3 CODE',
      headline: topNeed ? topNeed.title : t3Summary.line,
      detail: topNeed ? `${topNeed.wants} · ${t3Summary.line}` : 'Open T3 Code on G2',
      primaryLabel: 'OK',
    };
  }

  if (ws.weather.condition && ws.weather.tempC !== null) {
    return {
      icon: ws.weather.precipNext15mMmPerHr > 0.2 ? 'rain' : 'spark',
      eyebrow: ws.dominantSituation.replace(/_/g, ' '),
      headline: `${Math.round(ws.weather.tempC)}°C · ${ws.weather.condition}`,
      detail: topNext ? `Likely next: ${topNext.label}` : 'All clear right now',
      primaryLabel: 'OK',
    };
  }

  return null;
}

export function buildActionOverlayScene(params: {
  snapshot: DayMapSnapshot;
  slide: ActionSlideKind;
  availableSlides?: ActionSlideKind[];
  feedbackBanner?: string | null;
  artworkImage?: HTMLImageElement | HTMLCanvasElement | null;
  incomingMessage?: IncomingMessageItem | null;
  quickReplyMode?: boolean;
  quickReplyIndex?: number;
  contextBrief?: ContextSlideBrief | null;
  contextCard?: UnifiedEvaluatedCard | null;
}): ActionOverlayScene {
  const ws = params.snapshot.worldState;
  const m = ws.media;
  const progressRatio =
    m.durationSec > 0 ? Math.max(0.05, Math.min(1, m.elapsedSec / m.durationSec)) : m.isPlaying ? 0.42 : 0;
  const sourceLabel = m.sourceLabel?.trim();
  const trackArtist = m.artist
    ? sourceLabel
      ? `${m.artist} · ${sourceLabel}`
      : m.artist
    : sourceLabel || 'Play on Mac or iPhone';

  return {
    slide: params.slide,
    availableSlides: params.availableSlides,
    isPlaying: m.isPlaying,
    trackTitle: m.title ?? 'Now Playing',
    trackArtist,
    progressRatio,
    elapsedLabel: m.title ? formatDuration(m.elapsedSec) : '',
    durationLabel: m.title && m.durationSec > 0 ? formatDuration(m.durationSec) : '',
    hostName: ws.continuity.activeHostName ?? 'MacBook Pro',
    feedbackBanner: params.feedbackBanner ?? null,
    artworkImage: params.artworkImage ?? null,
    incomingMessage: params.incomingMessage ?? null,
    quickReplyMode: Boolean(params.quickReplyMode),
    quickReplyIndex: params.quickReplyIndex ?? 0,
    contextBrief: params.contextBrief ?? null,
    contextCard: params.contextCard ?? null,
  };
}

// ============================================================================
// Crisp Pixel-Art Drawing Primitives
// ============================================================================

const UI_FONT = `-apple-system, 'SF Pro Display', 'Helvetica Neue', Arial, sans-serif`;

function drawCrispFrame(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color = '#666666',
  accentColor?: string,
): void {
  const rx = Math.round(x);
  const ry = Math.round(y);
  const rw = Math.round(w);
  const rh = Math.round(h);
  const c = 6;

  ctx.fillStyle = color;
  ctx.fillRect(rx + c, ry, rw - c * 2, 2);
  ctx.fillRect(rx + c, ry + rh - 2, rw - c * 2, 2);
  ctx.fillRect(rx, ry + c, 2, rh - c * 2);
  ctx.fillRect(rx + rw - 2, ry + c, 2, rh - c * 2);

  for (const [cx, cy, dx, dy] of [
    [rx + c - 2, ry + 2, -2, 2],
    [rx + rw - c, ry + 2, 2, 2],
    [rx + c - 2, ry + rh - 4, -2, -2],
    [rx + rw - c, ry + rh - 4, 2, -2],
  ] as const) {
    ctx.fillRect(cx, cy, 2, 2);
    ctx.fillRect(cx + dx, cy + dy, 2, 2);
  }

  if (accentColor) {
    ctx.fillStyle = accentColor;
    ctx.fillRect(rx + c, ry, 34, 2);
    ctx.fillRect(rx, ry + c, 2, 20);
    ctx.fillRect(rx + rw - c - 34, ry + rh - 2, 34, 2);
    ctx.fillRect(rx + rw - 2, ry + rh - c - 20, 2, 20);
    ctx.fillRect(rx + c - 2, ry + 2, 2, 2);
    ctx.fillRect(rx + c - 4, ry + 4, 2, 2);
    ctx.fillRect(rx + rw - c, ry + rh - 4, 2, 2);
    ctx.fillRect(rx + rw - c + 2, ry + rh - 6, 2, 2);
  }
}

function drawPixelSprite(
  ctx: CanvasRenderingContext2D,
  rows: readonly string[],
  x: number,
  y: number,
  pixelSize = 2,
): void {
  const ox = Math.round(x);
  const oy = Math.round(y);
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]!;
    for (let c = 0; c < row.length; c++) {
      const ch = row[c];
      if (ch === '#') {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(ox + c * pixelSize, oy + r * pixelSize, pixelSize, pixelSize);
      } else if (ch === '+') {
        ctx.fillStyle = '#AAAAAA';
        ctx.fillRect(ox + c * pixelSize, oy + r * pixelSize, pixelSize, pixelSize);
      }
    }
  }
}

const ICON_MUSIC = [
  '.....##....',
  '.....##..##',
  '..+..##..##',
  '..+..##..##',
  '##+..##..##',
  '##+..##..##',
  '##+..##+##.',
  '##+..##+##.',
  '##+..##+##.',
  '##+..##+##.',
  '...........',
];

const ICON_VOICE = [
  '.....#.....',
  '.....#.....',
  '..+..#..+..',
  '..+..#..+..',
  '#.#..#..#.#',
  '#.#..#..#.#',
  '#.#..#..#.#',
  '..+..#..+..',
  '..+..#..+..',
  '.....#.....',
  '.....#.....',
];

const ICON_ROUTE = [
  '.....#.....',
  '....###....',
  '...##.##...',
  '..##...##..',
  '.##.....##.',
  '##.......##',
  '##..###..##',
  '##.##.##.##',
  '####...####',
  '##.......##',
  '...........',
];

const ICON_RAIN = [
  '....###....',
  '...#...#...',
  '..#.....##.',
  '.#........#',
  '#.........#',
  '.#########.',
  '...........',
  '..+..+..+..',
  '.+..+..+...',
  '..+..+..+..',
  '...........',
];

const ICON_SPARK = [
  '.....#.....',
  '.....#.....',
  '....###....',
  '...#####...',
  '..#######..',
  '###########',
  '..#######..',
  '...#####...',
  '....###....',
  '.....#.....',
  '.....#.....',
];

const ICON_MESSAGE = [
  '.#########.',
  '#.........#',
  '#..+++++..#',
  '#.........#',
  '#..+++....#',
  '#.........#',
  '.###...###.',
  '..#...#....',
  '..#..#.....',
  '..##.......',
  '...........',
];

function wrapTwoLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): [string, string] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return ['', ''];
  let line1 = '';
  let i = 0;
  for (; i < words.length; i++) {
    const cand = line1 ? `${line1} ${words[i]}` : words[i]!;
    if (ctx.measureText(cand).width <= maxWidth) {
      line1 = cand;
    } else {
      if (!line1) {
        line1 = wrapOneLine(ctx, words[i]!, maxWidth);
        i++;
      }
      break;
    }
  }
  const rest = words.slice(i).join(' ');
  const line2 = rest ? wrapOneLine(ctx, rest, maxWidth) : '';
  return [line1, line2];
}

function wrapOneLine(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (ctx.measureText(clean).width <= maxWidth) return clean;
  let out = clean;
  while (out.length > 2 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out.trimEnd()}…`;
}

function drawCrispBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  keyLabel: string,
  actionLabel: string,
): number {
  const rx = Math.round(x);
  const ry = Math.round(y);
  ctx.save();
  ctx.font = `700 15px ${UI_FONT}`;
  const kw = Math.ceil(ctx.measureText(keyLabel).width) + 14;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(rx + 2, ry - 17, kw - 4, 22);
  ctx.fillRect(rx, ry - 15, kw, 18);

  ctx.fillStyle = '#000000';
  ctx.fillText(keyLabel, rx + 7, ry - 1);

  ctx.font = `600 16px ${UI_FONT}`;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(actionLabel, rx + kw + 8, ry);
  const totalW = kw + 8 + Math.ceil(ctx.measureText(actionLabel).width);
  ctx.restore();
  return totalW;
}

// ============================================================================
// Scene Renderers (All sit cleanly inside the 512x144 center optical frame!)
// ============================================================================

/** 4x4 Bayer ordered dithering matrix (values 0..15) for razor-sharp 4-bit micro-LED album art. */
const BAYER_4X4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
] as const;

/** Optical luminance levels aligned with CRISP_OPTICAL_LUT so dithered pixels pass through 1:1 without blurring. */
const ART_LEVELS = [0, 85, 153, 204, 255] as const;

let artworkScratchCanvas: HTMLCanvasElement | null = null;
let artworkScratchCtx: CanvasRenderingContext2D | null = null;

function drawBayerAlbumArt(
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

  if (!artworkScratchCanvas || artworkScratchCanvas.width !== size || artworkScratchCanvas.height !== size) {
    artworkScratchCanvas = document.createElement('canvas');
    artworkScratchCanvas.width = size;
    artworkScratchCanvas.height = size;
    artworkScratchCtx = artworkScratchCanvas.getContext('2d');
  }
  const sctx = artworkScratchCtx;
  if (!sctx) return false;

  // Center-crop source into square
  const side = Math.min(sw, sh);
  const sx = Math.floor((sw - side) / 2);
  const sy = Math.floor((sh - side) / 2);
  sctx.fillStyle = '#000000';
  sctx.fillRect(0, 0, size, size);
  sctx.imageSmoothingEnabled = true;
  sctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);

  let srcData: ImageData;
  try {
    srcData = sctx.getImageData(0, 0, size, size);
  } catch {
    return false;
  }

  const sp = srcData.data;
  const n = size * size;
  const luma = new Uint8Array(n);
  const hist = new Uint32Array(256);

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const a = sp[o + 3]! / 255;
    const y = Math.round((0.299 * sp[o]! + 0.587 * sp[o + 1]! + 0.114 * sp[o + 2]!) * a);
    luma[i] = y;
    hist[y]! += 1;
  }

  // Auto-contrast stretch (5th..95th percentile) so dark & bright album covers both pop on G2 waveguides
  let acc = 0;
  let lo = 0;
  let hi = 255;
  const loTarget = Math.floor(n * 0.05);
  const hiTarget = Math.floor(n * 0.95);
  for (let v = 0; v < 256; v++) {
    acc += hist[v]!;
    if (acc >= loTarget) {
      lo = v;
      break;
    }
  }
  acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v]!;
    if (acc >= hiTarget) {
      hi = v;
      break;
    }
  }
  const span = Math.max(32, hi - lo);

  const out = sctx.createImageData(size, size);
  const dp = out.data;
  const maxStep = ART_LEVELS.length - 1;

  for (let py = 0; py < size; py++) {
    const bayerRow = BAYER_4X4[py & 3]!;
    for (let px = 0; px < size; px++) {
      const idx = py * size + px;
      const norm = Math.max(0, Math.min(1, (luma[idx]! - lo) / span));
      // Slight gamma lift (0.9) for dark waveguide detail + crisp 4x4 Bayer threshold
      const lifted = Math.pow(norm, 0.9);
      const bayerBias = (bayerRow[px & 3]! + 0.5) / 16 - 0.5;
      const levelIdx = Math.max(0, Math.min(maxStep, Math.round(lifted * maxStep + bayerBias * 0.85)));
      const val = ART_LEVELS[levelIdx]!;
      const o = idx * 4;
      dp[o] = val;
      dp[o + 1] = val;
      dp[o + 2] = val;
      dp[o + 3] = 255;
    }
  }

  sctx.putImageData(out, 0, 0);
  ctx.drawImage(artworkScratchCanvas, Math.round(dx), Math.round(dy));
  return true;
}

export function renderActionOverlayToCanvas(
  ctx: CanvasRenderingContext2D,
  scene: ActionOverlayScene,
): void {
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, G2_WIDTH, G2_HEIGHT);

  const tx = 32;
  const ty = 72;
  const tw = 512;
  const th = 144;

  drawCrispFrame(ctx, tx, ty, tw, th, '#666666', '#FFFFFF');

  // Top-right dynamic slide indicator dots
  const slides: ActionSlideKind[] =
    scene.availableSlides && scene.availableSlides.length > 0 ? scene.availableSlides : ['music', 'voice'];
  let dotX = tx + tw - 20;
  for (let i = slides.length - 1; i >= 0; i--) {
    const active = slides[i] === scene.slide;
    const dw = active ? 20 : 8;
    dotX -= dw;
    ctx.fillStyle = active ? '#FFFFFF' : '#555555';
    ctx.fillRect(dotX, ty + 20, dw, 6);
    dotX -= 6;
  }

  if (scene.slide === 'message' && scene.incomingMessage) {
    const msg = scene.incomingMessage;
    drawCrispFrame(ctx, tx + 18, ty + 24, 54, 54, '#AAAAAA', '#FFFFFF');
    drawPixelSprite(ctx, ICON_MESSAGE, tx + 34, ty + 40, 2);

    const cx = tx + 88;
    const cw = 404;

    ctx.font = `700 15px ${UI_FONT}`;
    ctx.fillStyle = scene.feedbackBanner ? '#FFFFFF' : '#AAAAAA';
    const eyebrow = scene.feedbackBanner
      ? scene.feedbackBanner.toUpperCase()
      : scene.quickReplyMode
        ? `QUICK REPLY → ${msg.sender.toUpperCase().slice(0, 14)}`
        : `TEXT · ${msg.sender.toUpperCase().slice(0, 18)}`;
    ctx.fillText(eyebrow, cx, ty + 31);

    if (scene.quickReplyMode) {
      const replies = msg.quickReplies.length > 0 ? msg.quickReplies : ['Sounds good!', 'On my way!', 'Call you soon'];
      const idx = ((scene.quickReplyIndex ?? 0) % replies.length + replies.length) % replies.length;
      const chosen = replies[idx]!;
      ctx.font = `700 24px ${UI_FONT}`;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(wrapOneLine(ctx, `"${chosen}"`, cw), cx, ty + 68);

      ctx.font = `500 15px ${UI_FONT}`;
      ctx.fillStyle = '#AAAAAA';
      ctx.fillText(`Option ${idx + 1} of ${replies.length} · ${msg.sender}`, cx, ty + 96);

      const w1 = drawCrispBadge(ctx, cx, ty + 132, 'TAP', 'SEND');
      const w2 = drawCrispBadge(ctx, cx + w1 + 14, ty + 132, 'HOLD', 'NEXT');
      drawCrispBadge(ctx, cx + w1 + w2 + 28, ty + 132, '2×TAP', 'BACK');
    } else {
      ctx.font = `700 22px ${UI_FONT}`;
      ctx.fillStyle = '#FFFFFF';
      const [line1, line2] = wrapTwoLines(ctx, msg.body, cw);
      ctx.fillText(line1, cx, ty + 62);
      if (line2) {
        ctx.font = `600 20px ${UI_FONT}`;
        ctx.fillStyle = '#CCCCCC';
        ctx.fillText(line2, cx, ty + 91);
      }

      const w1 = drawCrispBadge(ctx, cx, ty + 132, 'TAP', 'VOICE REPLY');
      const w2 = drawCrispBadge(ctx, cx + w1 + 12, ty + 132, 'HOLD', 'QUICK');
      drawCrispBadge(ctx, cx + w1 + w2 + 24, ty + 132, '↓', 'NEXT');
    }
    return;
  }

  if (scene.slide === 'context' && scene.contextCard) {
    const card = scene.contextCard;
    const isUrgent = card.accentStyle === 'urgent';
    const artX = tx + 18;
    const artY = ty + 26;
    const artSize = 72;
    drawCrispFrame(
      ctx,
      artX,
      artY,
      artSize,
      artSize,
      isUrgent ? '#CCCCCC' : '#888888',
      isUrgent ? '#FFFFFF' : undefined,
    );
    if (isUrgent) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(artX + artSize - 12, artY + 6, 5, 5);
    }
    drawPixelSprite(ctx, card.sprite, artX + 14, artY + 14, 4);

    const cx = tx + 104;
    const cw = 388;

    ctx.font = `700 15px ${UI_FONT}`;
    ctx.fillStyle = scene.feedbackBanner || isUrgent ? '#FFFFFF' : '#AAAAAA';
    ctx.fillText(
      wrapOneLine(ctx, (scene.feedbackBanner ?? card.overlay.eyebrow).toUpperCase(), cw - 60),
      cx,
      ty + 31,
    );

    ctx.font = `700 26px ${UI_FONT}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(wrapOneLine(ctx, card.overlay.headline, cw), cx, ty + 64);

    ctx.font = `500 18px ${UI_FONT}`;
    ctx.fillStyle = '#CCCCCC';
    ctx.fillText(wrapOneLine(ctx, card.overlay.detail, cw), cx, ty + 92);

    if (typeof card.overlay.progressRatio === 'number') {
      ctx.fillStyle = '#555555';
      ctx.fillRect(cx, ty + 103, cw, 4);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(cx, ty + 103, Math.max(8, Math.round(cw * card.overlay.progressRatio)), 4);
    }

    const w1 = drawCrispBadge(ctx, cx, ty + 132, 'TAP', card.overlay.tapLabel.toUpperCase());
    const w2 = drawCrispBadge(ctx, cx + w1 + 12, ty + 132, 'HOLD', card.overlay.holdLabel.toUpperCase());
    drawCrispBadge(ctx, cx + w1 + w2 + 22, ty + 132, '↓', 'NEXT');
    return;
  }

  if (scene.slide === 'context' && scene.contextBrief) {
    const brief = scene.contextBrief;
    drawCrispFrame(ctx, tx + 18, ty + 24, 54, 54, '#AAAAAA');
    const sprite = brief.icon === 'route' ? ICON_ROUTE : brief.icon === 'rain' ? ICON_RAIN : ICON_SPARK;
    drawPixelSprite(ctx, sprite, tx + 34, ty + 40, 2);

    const cx = tx + 88;
    const cw = 404;

    ctx.font = `700 15px ${UI_FONT}`;
    ctx.fillStyle = scene.feedbackBanner ? '#FFFFFF' : '#AAAAAA';
    ctx.fillText((scene.feedbackBanner ?? brief.eyebrow).toUpperCase().slice(0, 28), cx, ty + 31);

    ctx.font = `700 27px ${UI_FONT}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(wrapOneLine(ctx, brief.headline, cw), cx, ty + 66);

    ctx.font = `500 18px ${UI_FONT}`;
    ctx.fillStyle = '#CCCCCC';
    ctx.fillText(wrapOneLine(ctx, brief.detail, cw), cx, ty + 96);

    const w1 = drawCrispBadge(ctx, cx, ty + 132, 'TAP', brief.primaryLabel);
    const w2 = drawCrispBadge(ctx, cx + w1 + 14, ty + 132, '↓', 'NEXT');
    drawCrispBadge(ctx, cx + w1 + w2 + 28, ty + 132, '2×TAP', 'EXIT');
    return;
  }

  if (scene.slide === 'music') {
    // Left 92x92 crisp framed album cover (88x88 Bayer-dithered artwork inside, pixel-art icon fallback)
    const artBoxX = tx + 18;
    const artBoxY = ty + 26;
    const artBoxSize = 92;
    const drewArt =
      scene.artworkImage ? drawBayerAlbumArt(ctx, scene.artworkImage, artBoxX + 2, artBoxY + 2, artBoxSize - 4) : false;
    if (drewArt) {
      // Mask outer 45-degree chamfer triangles cleanly to pitch black so artwork hugs the stepped frame
      ctx.fillStyle = '#000000';
      const rX = artBoxX + artBoxSize;
      const bY = artBoxY + artBoxSize;
      ctx.fillRect(artBoxX, artBoxY, 6, 2); ctx.fillRect(artBoxX, artBoxY + 2, 4, 2); ctx.fillRect(artBoxX, artBoxY + 4, 2, 2);
      ctx.fillRect(rX - 6, artBoxY, 6, 2); ctx.fillRect(rX - 4, artBoxY + 2, 4, 2); ctx.fillRect(rX - 2, artBoxY + 4, 2, 2);
      ctx.fillRect(artBoxX, bY - 2, 6, 2); ctx.fillRect(artBoxX, bY - 4, 4, 2); ctx.fillRect(artBoxX, bY - 6, 2, 2);
      ctx.fillRect(rX - 6, bY - 2, 6, 2); ctx.fillRect(rX - 4, bY - 4, 4, 2); ctx.fillRect(rX - 2, bY - 6, 2, 2);
    }
    drawCrispFrame(ctx, artBoxX, artBoxY, artBoxSize, artBoxSize, drewArt ? '#AAAAAA' : '#666666', drewArt ? '#FFFFFF' : undefined);
    if (!drewArt) {
      drawPixelSprite(ctx, ICON_MUSIC, artBoxX + 30, artBoxY + 30, 3);
    }

    const cx = tx + 124;
    const cw = 368;

    // Eyebrow (shows brief action feedback like "✓ SKIPPED" when tapped)
    ctx.font = `700 15px ${UI_FONT}`;
    ctx.fillStyle = scene.feedbackBanner ? '#FFFFFF' : '#AAAAAA';
    const eyebrow = scene.feedbackBanner
      ? scene.feedbackBanner.toUpperCase()
      : scene.isPlaying
        ? 'NOW PLAYING'
        : 'PAUSED';
    ctx.fillText(eyebrow, cx, ty + 31);

    // Big 28px bold track title
    ctx.font = `700 28px ${UI_FONT}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(wrapOneLine(ctx, scene.trackTitle, cw), cx, ty + 65);

    // Clear 18px artist + duration
    ctx.font = `500 18px ${UI_FONT}`;
    ctx.fillStyle = '#CCCCCC';
    ctx.fillText(wrapOneLine(ctx, scene.trackArtist, scene.durationLabel ? cw - 86 : cw), cx, ty + 93);

    if (scene.durationLabel) {
      ctx.font = `600 14px ${UI_FONT}`;
      ctx.fillStyle = '#AAAAAA';
      const ts = `${scene.elapsedLabel} / ${scene.durationLabel}`;
      const tsw = ctx.measureText(ts).width;
      ctx.fillText(ts, tx + tw - 20 - tsw, ty + 92);
    }

    // Crisp 4px progress bar right above action badges
    ctx.fillStyle = '#555555';
    ctx.fillRect(cx, ty + 103, cw, 4);
    if (scene.progressRatio > 0) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(cx, ty + 103, Math.max(8, Math.round(cw * scene.progressRatio)), 4);
    }

    // Crisp action badges
    const w1 = drawCrispBadge(ctx, cx, ty + 132, 'TAP', scene.isPlaying ? 'SKIP' : 'PLAY');
    const w2 = drawCrispBadge(ctx, cx + w1 + 12, ty + 132, 'HOLD', scene.isPlaying ? 'PAUSE' : 'SKIP');
    drawCrispBadge(ctx, cx + w1 + w2 + 24, ty + 132, '↓', 'MIC');
  } else {
    // Slide 2: Voice Dictation to Mac
    drawCrispFrame(ctx, tx + 18, ty + 24, 54, 54, '#666666');
    drawPixelSprite(ctx, ICON_VOICE, tx + 34, ty + 40, 2);

    const cx = tx + 88;

    ctx.font = `700 15px ${UI_FONT}`;
    ctx.fillStyle = '#AAAAAA';
    ctx.fillText(`VOICE · ${scene.hostName.toUpperCase().slice(0, 14)}`, cx, ty + 31);

    ctx.font = `700 29px ${UI_FONT}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText('Dictate to Cursor', cx, ty + 68);

    // Crisp acoustic waveform bars
    const bars = [10, 18, 28, 22, 34, 24, 30, 16, 10];
    for (let i = 0; i < bars.length; i++) {
      const bh = bars[i]!;
      ctx.fillStyle = i === 4 ? '#FFFFFF' : i >= 2 && i <= 6 ? '#CCCCCC' : '#666666';
      ctx.fillRect(cx + i * 16, Math.round(ty + 94 - bh / 2), 8, bh);
    }

    const w1 = drawCrispBadge(ctx, cx, ty + 132, 'TAP', 'SPEAK');
    const w2 = drawCrispBadge(ctx, cx + w1 + 16, ty + 132, '↑', 'MUSIC');
    drawCrispBadge(ctx, cx + w1 + w2 + 32, ty + 132, '2×TAP', 'EXIT');
  }
}

export function renderToastCardToCanvas(ctx: CanvasRenderingContext2D, active: ActiveCardView): void {
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, G2_WIDTH, G2_HEIGHT);

  const tx = 32;
  const ty = 72;
  const tw = 512;
  const th = 144;

  drawCrispFrame(ctx, tx, ty, tw, th, '#666666', '#FFFFFF');

  if (active.ackMessage) {
    ctx.font = `700 28px ${UI_FONT}`;
    ctx.fillStyle = '#FFFFFF';
    const msg = active.ackMessage.replace(/[^\x20-\x7E✓→•·-]/g, '').trim() || 'Done';
    const mw = ctx.measureText(msg).width;
    ctx.fillText(msg, Math.round(tx + (tw - mw) / 2), ty + 82);
    return;
  }

  drawCrispFrame(ctx, tx + 18, ty + 24, 54, 54, '#666666');
  const sprite =
    active.card.family === 'music'
      ? ICON_MUSIC
      : active.card.family === 'walk_nav' || active.card.family === 'commute_eta'
        ? ICON_ROUTE
        : active.card.family === 'weather_shift'
          ? ICON_RAIN
          : active.card.family === 'voice_ambient'
            ? ICON_VOICE
            : ICON_SPARK;
  drawPixelSprite(ctx, sprite, tx + 34, ty + 40, 2);

  const cx = tx + 88;
  const cw = 404;

  ctx.font = `700 15px ${UI_FONT}`;
  ctx.fillStyle = '#AAAAAA';
  ctx.fillText(active.card.eyebrow.toUpperCase().slice(0, 30), cx, ty + 31);

  ctx.font = `700 28px ${UI_FONT}`;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(wrapOneLine(ctx, active.card.headline, cw), cx, ty + 67);

  ctx.font = `500 19px ${UI_FONT}`;
  ctx.fillStyle = '#CCCCCC';
  ctx.fillText(wrapOneLine(ctx, active.card.detail, cw), cx, ty + 96);

  const primaryLabel = (active.card.actions[0]?.label ?? 'OK').toUpperCase();
  const w1 = drawCrispBadge(ctx, cx, ty + 132, 'TAP', primaryLabel);
  drawCrispBadge(ctx, cx + w1 + 18, ty + 132, '2×TAP', 'CLOSE');
}

export function renderDictationToCanvas(
  ctx: CanvasRenderingContext2D,
  params: {
    hostName: string;
    targetLabel?: string | null;
    elapsedSec: number;
    partialTranscript: string;
    state: MicHandoffState;
    noisyWarning?: boolean;
  },
): void {
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, G2_WIDTH, G2_HEIGHT);

  const tx = 32;
  const ty = 72;
  const tw = 512;
  const th = 144;

  drawCrispFrame(ctx, tx, ty, tw, th, '#999999', '#FFFFFF');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(tx + 22, ty + 22, 12, 12);

  ctx.font = `700 16px ${UI_FONT}`;
  ctx.fillStyle = '#CCCCCC';
  const headerLabel = params.targetLabel
    ? params.targetLabel.toUpperCase().slice(0, 26)
    : `MIC → ${(params.hostName || 'MAC').toUpperCase().slice(0, 14)}`;
  ctx.fillText(headerLabel, tx + 44, ty + 34);

  const timerText = formatDuration(params.elapsedSec);
  ctx.font = `700 17px ${UI_FONT}`;
  ctx.fillStyle = '#FFFFFF';
  const timerW = ctx.measureText(timerText).width;
  ctx.fillText(timerText, tx + tw - 22 - timerW, ty + 34);

  let transcript = 'Listening…';
  if (params.state === 'ARMING_BLE_MIC' || params.state === 'REQUESTED') {
    transcript = 'Opening G2 mic…';
  } else if (params.state === 'FINALIZING') {
    transcript = 'Sending to cursor…';
  } else if (params.partialTranscript.trim()) {
    const words = params.partialTranscript.trim().split(/\s+/);
    transcript = words.length > 5 ? `… ${words.slice(-5).join(' ')}` : words.join(' ');
  }

  ctx.font = `700 26px ${UI_FONT}`;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillText(wrapOneLine(ctx, transcript, tw - 44), tx + 22, ty + 84);

  const w1 = drawCrispBadge(ctx, tx + 22, ty + 130, 'TAP', 'SEND');
  drawCrispBadge(ctx, tx + 22 + w1 + 20, ty + 130, '2×TAP', 'CANCEL');
}

// ============================================================================
// Crisp 4-Bit Indexed PNG Tile Encoder
// ============================================================================

export class G2CanvasComposer {
  private mainCanvas: HTMLCanvasElement | null = null;
  private mainCtx: CanvasRenderingContext2D | null = null;
  private tileCanvases = new Map<string, { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D }>();
  private rgbaScratch: Uint8Array | null = null;

  private ensureMainCtx(): CanvasRenderingContext2D | null {
    if (typeof document === 'undefined') return null;
    if (!this.mainCanvas) {
      this.mainCanvas = document.createElement('canvas');
      this.mainCanvas.width = G2_WIDTH;
      this.mainCanvas.height = G2_HEIGHT;
      this.mainCtx = this.mainCanvas.getContext('2d');
      if (this.mainCtx) this.mainCtx.imageSmoothingEnabled = false;
    }
    return this.mainCtx;
  }

  renderActionOverlay(scene: ActionOverlayScene): EncodedG2Tile[] {
    const ctx = this.ensureMainCtx();
    if (!ctx || !this.mainCanvas) return [];
    renderActionOverlayToCanvas(ctx, scene);
    return this.encodeTiles(OVERLAY_TILES);
  }

  renderToastCard(active: ActiveCardView): EncodedG2Tile[] {
    const ctx = this.ensureMainCtx();
    if (!ctx || !this.mainCanvas) return [];
    renderToastCardToCanvas(ctx, active);
    return this.encodeTiles(OVERLAY_TILES);
  }

  renderDictation(params: {
    hostName: string;
    targetLabel?: string | null;
    elapsedSec: number;
    partialTranscript: string;
    state: MicHandoffState;
    noisyWarning?: boolean;
  }): EncodedG2Tile[] {
    const ctx = this.ensureMainCtx();
    if (!ctx || !this.mainCanvas) return [];
    renderDictationToCanvas(ctx, params);
    return this.encodeTiles(OVERLAY_TILES);
  }

  paintGreenMirror(targetCanvas: HTMLCanvasElement): void {
    const src = this.mainCanvas;
    const sctx = this.mainCtx;
    if (!src || !sctx) return;
    if (targetCanvas.width !== G2_WIDTH || targetCanvas.height !== G2_HEIGHT) {
      targetCanvas.width = G2_WIDTH;
      targetCanvas.height = G2_HEIGHT;
    }
    const tctx = targetCanvas.getContext('2d');
    if (!tctx) return;

    const sp = sctx.getImageData(0, 0, G2_WIDTH, G2_HEIGHT).data;
    const outData = tctx.createImageData(G2_WIDTH, G2_HEIGHT);
    const dp = outData.data;

    for (let i = 0; i < sp.length; i += 4) {
      const lum = CRISP_OPTICAL_LUT[sp[i]!]!;
      if (lum === 0) {
        dp[i] = 0; dp[i + 1] = 0; dp[i + 2] = 0; dp[i + 3] = 255;
      } else {
        const f = lum / 255;
        dp[i] = Math.round(77 * f);
        dp[i + 1] = Math.round(255 * f);
        dp[i + 2] = Math.round(155 * f);
        dp[i + 3] = 255;
      }
    }
    tctx.putImageData(outData, 0, 0);
  }

  private encodeTiles(rects: readonly TileRect[]): EncodedG2Tile[] {
    if (!this.mainCanvas) return [];
    return rects.map((rect) => this.encodeSingleTile(this.mainCanvas!, rect));
  }

  private encodeSingleTile(source: HTMLCanvasElement, rect: TileRect): EncodedG2Tile {
    const key = `${rect.w}x${rect.h}`;
    let cached = this.tileCanvases.get(key);
    if (!cached) {
      const c = document.createElement('canvas');
      c.width = rect.w;
      c.height = rect.h;
      const ctx = c.getContext('2d')!;
      ctx.imageSmoothingEnabled = false;
      cached = { canvas: c, ctx };
      this.tileCanvases.set(key, cached);
    }

    const { ctx } = cached;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, rect.w, rect.h);
    ctx.drawImage(source, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);

    const pixels = ctx.getImageData(0, 0, rect.w, rect.h).data;
    const pixelCount = rect.w * rect.h;
    const needed = pixelCount * 4;
    if (!this.rgbaScratch || this.rgbaScratch.length < needed) {
      this.rgbaScratch = new Uint8Array(needed);
    }
    const buf = this.rgbaScratch;

    for (let i = 0; i < pixelCount; i++) {
      const si = i * 4;
      const lum = Math.round(0.299 * pixels[si]! + 0.587 * pixels[si + 1]! + 0.114 * pixels[si + 2]!);
      const v = CRISP_OPTICAL_LUT[Math.max(0, Math.min(255, lum))]!;
      buf[si] = v; buf[si + 1] = v; buf[si + 2] = v; buf[si + 3] = 255;
    }

    const pngBuf = UPNG.encode([buf.buffer.slice(0, needed) as ArrayBuffer], rect.w, rect.h, 16);
    const bytes = new Uint8Array(pngBuf);
    return { id: rect.id, name: rect.name, bytes, hash: fnv32a(bytes) };
  }
}
