/**
 * Pure-Node Even-OS Optical Icon Card PNG Renderer for the Built-In Even 2.5.0 Dashboard Widget.
 *
 * Strictly complies with Even Realities App 2.5.0 Widget image limits (`20–100 × 20–100 px`,
 * max 4 image containers per view):
 *  - `tileLeft` (`84×84`): Rounded Even corner-accent frame + Circular T3 Activity Ring with bold live count
 *  - `tileRight` (`84×84`): Rounded Even corner-accent frame + Crisp 3× pixel-art icon (Rain Cloud, Sun,
 *    Moon, Cloud, Music Note + EQ, Compass Arrow, or Alert Triangle)
 * Native Even firmware text containers sit directly beside each 84×84 icon for razor-sharp readability.
 */
import zlib from 'node:zlib';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

export function encodeOpticalPng(w: number, h: number, px: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // 8-bit grayscale (quantized to Even's crisp 4-bit levels)
  ihdr[9] = 0;
  const raw = Buffer.alloc(h * (w + 1));
  for (let y = 0; y < h; y++) {
    raw[y * (w + 1)] = 0;
    raw.set(px.subarray(y * w, (y + 1) * w), y * (w + 1) + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

// Crisp 5x7 uppercase + digit pixel font (zero anti-aliasing — razor sharp on micro-LED!)
const FONT_5X7: Record<string, readonly string[]> = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '°': ['01100', '10010', '10010', '01100', '00000', '00000', '00000'],
  '%': ['11001', '11010', '00100', '01000', '10110', '00011', '00000'],
  '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  ':': ['00000', '00100', '00100', '00000', '00100', '00100', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

// Even Realities official-style 16×16 crisp 2px-stroke pixel-art icons (`#` = 255, `+` = 170)
const ICON_RAIN: readonly string[] = [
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
];

const ICON_SUN: readonly string[] = [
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
];

const ICON_MOON: readonly string[] = [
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
];

const ICON_CLOUD: readonly string[] = [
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
];

const ICON_MUSIC: readonly string[] = [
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
];

const ICON_NAV: readonly string[] = [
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
];

const ICON_ALERT: readonly string[] = [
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
];

class PixelBuf {
  readonly data: Uint8Array;
  constructor(readonly w: number, readonly h: number) {
    this.data = new Uint8Array(w * h);
  }

  set(x: number, y: number, v: number): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix >= 0 && ix < this.w && iy >= 0 && iy < this.h) {
      this.data[iy * this.w + ix] = v;
    }
  }

  rect(x: number, y: number, rw: number, rh: number, v: number): void {
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.w, Math.round(x + rw));
    const y1 = Math.min(this.h, Math.round(y + rh));
    for (let yy = y0; yy < y1; yy++) {
      for (let xx = x0; xx < x1; xx++) {
        this.data[yy * this.w + xx] = v;
      }
    }
  }

  /** Even-OS rounded card frame with subtle corner highlight arcs (matches 05-dashboard.png). */
  roundedFrame(urgent = false): void {
    const w = this.w;
    const h = this.h;
    const base = urgent ? 187 : 102;
    const hi = 255;
    const r = 8;
    // Straight edges (2px thick)
    this.rect(r, 0, w - 2 * r, 2, base);
    this.rect(r, h - 2, w - 2 * r, 2, base);
    this.rect(0, r, 2, h - 2 * r, base);
    this.rect(w - 2, r, 2, h - 2 * r, base);

    // Rounded corners (2px ring)
    const corners: Array<[number, number, number, number]> = [
      [r, r, -1, -1],
      [w - 1 - r, r, 1, -1],
      [r, h - 1 - r, -1, 1],
      [w - 1 - r, h - 1 - r, 1, 1],
    ];
    for (let idx = 0; idx < corners.length; idx++) {
      const [cx, cy, sx, sy] = corners[idx]!;
      const col = idx === 0 || idx === 3 ? hi : base;
      for (let dy = 0; dy <= r; dy++) {
        for (let dx = 0; dx <= r; dx++) {
          const dist = Math.hypot(dx, dy);
          if (dist >= r - 1.6 && dist <= r + 0.4) {
            this.set(cx + sx * dx, cy + sy * dy, col);
          }
        }
      }
    }
    // Bright top-left & bottom-right corner accents
    this.rect(r, 0, 18, 2, hi);
    this.rect(0, r, 2, 16, hi);
    this.rect(w - r - 18, h - 2, 18, 2, hi);
    this.rect(w - 2, h - r - 16, 2, 16, hi);
  }

  /** Circular gauge ring (dim full track + bright active arc from 12 o'clock). */
  ring(cx: number, cy: number, radius: number, thickness: number, pct: number, activeLum = 255): void {
    const clamped = Math.max(0, Math.min(100, pct));
    const maxAngle = (clamped / 100) * Math.PI * 2;
    const rOuter = radius;
    const rInner = Math.max(2, radius - thickness);
    for (let y = Math.floor(cy - rOuter - 1); y <= Math.ceil(cy + rOuter + 1); y++) {
      for (let x = Math.floor(cx - rOuter - 1); x <= Math.ceil(cx + rOuter + 1); x++) {
        const dx = x - cx;
        const dy = y - cy;
        const d = Math.hypot(dx, dy);
        if (d < rInner || d > rOuter) continue;
        let ang = Math.atan2(dy, dx) + Math.PI / 2;
        if (ang < 0) ang += Math.PI * 2;
        this.set(x, y, ang <= maxAngle ? activeLum : 85);
      }
    }
  }

  icon16(rows: readonly string[], ox: number, oy: number, scale = 3): void {
    for (let r = 0; r < rows.length; r++) {
      const line = rows[r]!;
      for (let c = 0; c < line.length; c++) {
        const ch = line[c];
        if (ch === '#') this.rect(ox + c * scale, oy + r * scale, scale, scale, 255);
        else if (ch === '+') this.rect(ox + c * scale, oy + r * scale, scale, scale, 170);
      }
    }
  }

  text(str: string, ox: number, oy: number, scale = 2, lum = 255, centered = false): void {
    const clean = str.toUpperCase();
    const charW = 6 * scale;
    const totalW = Math.max(0, clean.length * charW - scale);
    let x = centered ? Math.round(ox - totalW / 2) : Math.round(ox);
    for (const ch of clean) {
      const glyph = FONT_5X7[ch] ?? FONT_5X7[' ']!;
      for (let r = 0; r < glyph.length; r++) {
        const row = glyph[r]!;
        for (let c = 0; c < row.length; c++) {
          if (row[c] === '1') {
            this.rect(x + c * scale, oy + r * scale, scale, scale, lum);
          }
        }
      }
      x += charW;
    }
  }

  pillBar(x: number, y: number, rw: number, rh: number, ratio: number): void {
    this.rect(x, y, rw, rh, 85);
    const fill = Math.max(4, Math.round(rw * Math.max(0, Math.min(1, ratio))));
    this.rect(x, y, fill, rh, 255);
  }
}

export interface WidgetTilesInput {
  askCount: number;
  runCount: number;
  doneCount: number;
  t3Connected: boolean;
  musicPlaying: boolean;
  musicTitle: string | null;
  musicProgress: number;
  tempC: number | null;
  condition: string;
  rainInMin: number | null;
  isRainingNow: boolean;
  isNight: boolean;
  hasUrgentAlert: boolean;
  alertLabel?: string;
  walking?: boolean;
  navLabel?: string;
}

export const WIDGET_TILE_SIZE = 84;

/**
 * Renders the 2 top Even-Native Optical Icon tiles (`84×84` each — strictly within Even 2.5.0's
 * `20–100 × 20–100 px` widget image limit, matching BOTH Card & Expanded views 1:1 with zero cropping!):
 *  - `tileLeft`: Circular T3 Activity Ring with bold live ask/active/done count
 *  - `tileRight`: Crisp 3× Pixel-Art Context Icon (Alert > Rain > Music > Nav > Weather)
 */
export function renderWidgetIconTiles(input: WidgetTilesInput): {
  tileLeftBase64: string;
  tileRightBase64: string;
} {
  const S = WIDGET_TILE_SIZE; // 84 × 84

  // ── TILE LEFT (84×84): Circular T3 Activity Ring ──
  const left = new PixelBuf(S, S);
  const t3Urgent = input.askCount > 0;
  left.roundedFrame(t3Urgent);

  const ringNum = t3Urgent
    ? `${input.askCount}!`
    : input.runCount > 0
      ? String(input.runCount)
      : input.doneCount > 0
        ? String(input.doneCount)
        : 'OK';
  const ringPct = t3Urgent ? 100 : input.runCount > 0 ? 74 : 100;
  left.ring(42, 42, 29, 6, ringPct, 255);
  const scale = ringNum.length > 1 ? 2 : 3;
  const textY = ringNum.length > 1 ? 35 : 31;
  left.text(ringNum, 42, textY, scale, 255, true);

  // ── TILE RIGHT (84×84): Pure Crisp Pixel-Art Icon (Alert > Rain > Music > Nav > Weather) ──
  const right = new PixelBuf(S, S);
  const rainSoon = !input.isRainingNow && input.rainInMin !== null && input.rainInMin > 0 && input.rainInMin <= 60;
  right.roundedFrame(input.hasUrgentAlert || input.isRainingNow || rainSoon);

  let icon: readonly string[];
  if (input.hasUrgentAlert) {
    icon = ICON_ALERT;
  } else if (input.isRainingNow || rainSoon) {
    icon = ICON_RAIN;
  } else if (input.musicPlaying && input.musicTitle) {
    icon = ICON_MUSIC;
  } else if (input.walking) {
    icon = ICON_NAV;
  } else {
    const condLower = input.condition.toLowerCase();
    icon = /rain|drizzle|shower|storm/.test(condLower)
      ? ICON_RAIN
      : /cloud|fog|overcast/.test(condLower)
        ? ICON_CLOUD
        : input.isNight
          ? ICON_MOON
          : ICON_SUN;
  }

  // Center 16×16 icon at 3× scale (48×48) inside 84×84 frame -> offset (18, 18)
  right.icon16(icon, 18, 16, 3);
  if (input.musicPlaying && input.musicTitle && !input.hasUrgentAlert && !input.isRainingNow && !rainSoon) {
    right.pillBar(14, 70, 56, 5, input.musicProgress);
  }

  return {
    tileLeftBase64: encodeOpticalPng(S, S, left.data).toString('base64'),
    tileRightBase64: encodeOpticalPng(S, S, right.data).toString('base64'),
  };
}
