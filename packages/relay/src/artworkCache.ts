import crypto from 'node:crypto';
import zlib from 'node:zlib';

export interface CachedArtwork {
  key: string;
  version: string;
  mimeType: string;
  buffer: Buffer;
  base64: string;
  isFallback: boolean;
}

const MAX_ARTWORK_BYTES = 512 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);

// ---------- Pure-Node PNG Encoder for Crisp 96x96 Fallback Equalizer Artwork ----------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodeGrayscalePng(width: number, height: number, pixels: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const raw = Buffer.alloc(height * (width + 1));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width + 1);
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < width; x++) {
      raw[rowStart + 1 + x] = pixels[y * width + x]!;
    }
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

/**
 * Renders ANY 11x11 custom pixel-art bitmap sprite (`#` = bright 255, `+` = mid 170, `.` = off)
 * centered inside a crisp Even-style chamfered 96x96 grayscale PNG (~280-400 bytes).
 * Used for all 20 custom ContextOS cards on the Even 2.5.0 Built-In Dashboard Widget!
 */
export function buildCardSpritePng(
  spriteRows: readonly string[],
  accentStyle: 'urgent' | 'active' | 'ambient' = 'active',
  size = 96,
): Buffer {
  const px = new Uint8Array(size * size);
  const fillRect = (x: number, y: number, w: number, h: number, val: number) => {
    for (let yy = Math.max(0, y); yy < Math.min(size, y + h); yy++) {
      for (let xx = Math.max(0, x); xx < Math.min(size, x + w); xx++) {
        px[yy * size + xx] = val;
      }
    }
  };

  const borderLum = accentStyle === 'urgent' ? 204 : accentStyle === 'active' ? 136 : 102;
  const accentLum = 255;

  // Chamfered 2px frame
  const c = 8;
  fillRect(c, 0, size - c * 2, 2, borderLum);
  fillRect(c, size - 2, size - c * 2, 2, borderLum);
  fillRect(0, c, 2, size - c * 2, borderLum);
  fillRect(size - 2, c, 2, size - c * 2, borderLum);
  for (let i = 0; i < c; i += 2) {
    fillRect(c - 2 - i, i, 2, 2, accentLum);
    fillRect(size - c + i, i, 2, 2, borderLum);
    fillRect(c - 2 - i, size - 2 - i, 2, 2, borderLum);
    fillRect(size - c + i, size - 2 - i, 2, 2, accentLum);
  }

  // Bright optical corner brackets
  const armW = accentStyle === 'urgent' ? 28 : 22;
  const armH = accentStyle === 'urgent' ? 24 : 18;
  fillRect(c, 0, armW, 2, accentLum);
  fillRect(0, c, 2, armH, accentLum);
  fillRect(size - c - armW, size - 2, armW, 2, accentLum);
  fillRect(size - 2, size - c - armH, 2, armH, accentLum);

  if (accentStyle === 'urgent') {
    // Urgent top-right diamond pip
    fillRect(size - 16, 8, 6, 6, 255);
  }

  // Center the 11x11 pixel-art bitmap at integer 5x5 pixel scale (55x55 inside 96x96)
  const rows = spriteRows.length;
  const cols = spriteRows[0]?.length ?? 11;
  const scale = Math.max(2, Math.floor((size - 34) / Math.max(rows, cols)));
  const spriteW = cols * scale;
  const spriteH = rows * scale;
  const ox = Math.floor((size - spriteW) / 2);
  const oy = Math.floor((size - spriteH) / 2);

  for (let r = 0; r < rows; r++) {
    const row = spriteRows[r]!;
    for (let col = 0; col < row.length; col++) {
      const ch = row[col];
      if (ch === '#') {
        fillRect(ox + col * scale, oy + r * scale, scale, scale, 255);
      } else if (ch === '+') {
        fillRect(ox + col * scale, oy + r * scale, scale, scale, 170);
      }
    }
  }

  return encodeGrayscalePng(size, size, px);
}

/**
 * Generates a crisp 96x96 pixel-art Even-style chamfered music badge PNG (~280 bytes).
 * Used as default/fallback widget artwork when no track cover is available.
 */
export function buildFallbackArtworkPng(size = 96): Buffer {
  const px = new Uint8Array(size * size);
  const fillRect = (x: number, y: number, w: number, h: number, val: number) => {
    for (let yy = Math.max(0, y); yy < Math.min(size, y + h); yy++) {
      for (let xx = Math.max(0, x); xx < Math.min(size, x + w); xx++) {
        px[yy * size + xx] = val;
      }
    }
  };

  // Chamfered 2px frame
  const c = 8;
  fillRect(c, 0, size - c * 2, 2, 136);
  fillRect(c, size - 2, size - c * 2, 2, 136);
  fillRect(0, c, 2, size - c * 2, 136);
  fillRect(size - 2, c, 2, size - c * 2, 136);
  for (let i = 0; i < c; i += 2) {
    fillRect(c - 2 - i, i, 2, 2, 255);
    fillRect(size - c + i, i, 2, 2, 136);
    fillRect(c - 2 - i, size - 2 - i, 2, 2, 136);
    fillRect(size - c + i, size - 2 - i, 2, 2, 255);
  }
  // Bright top-left and bottom-right accents
  fillRect(c, 0, 22, 2, 255);
  fillRect(0, c, 2, 18, 255);
  fillRect(size - c - 22, size - 2, 22, 2, 255);
  fillRect(size - 2, size - c - 18, 2, 18, 255);

  // Crisp 5-bar equalizer waveform centered
  const bars = [20, 38, 52, 32, 44];
  const barW = 8;
  const gap = 6;
  const totalW = bars.length * barW + (bars.length - 1) * gap;
  const startX = Math.round((size - totalW) / 2);
  const baseY = size - 20;
  for (let i = 0; i < bars.length; i++) {
    const bh = bars[i]!;
    const lum = i === 2 ? 255 : i === 1 || i === 4 ? 204 : 153;
    fillRect(startX + i * (barW + gap), baseY - bh, barW, bh, lum);
  }

  return encodeGrayscalePng(size, size, px);
}

const FALLBACK_PNG_BUF = buildFallbackArtworkPng(96);
export const DEFAULT_WIDGET_ARTWORK_BASE64 = FALLBACK_PNG_BUF.toString('base64');

function isSafePublicArtworkUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.home.arpa') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ||
      /^169\.254\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function sniffImageMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  return null;
}

export class MediaArtworkCache {
  private current: CachedArtwork | null = null;
  private inFlightKey: string | null = null;
  private readonly spriteCache = new Map<string, CachedArtwork>();
  private readonly fallback: CachedArtwork = {
    key: 'fallback',
    version: 'fallback',
    mimeType: 'image/png',
    buffer: FALLBACK_PNG_BUF,
    base64: DEFAULT_WIDGET_ARTWORK_BASE64,
    isFallback: true,
  };

  getCurrent(): CachedArtwork {
    return this.current ?? this.fallback;
  }

  /**
   * Returns a cached 96x96 crisp pixel-art PNG for any of the 20 ContextOS cards.
   * For `music_now_playing`, prefers live album artwork whenever loaded!
   */
  getCardArtwork(params: {
    cardId: string;
    spriteRows: readonly string[];
    accentStyle?: 'urgent' | 'active' | 'ambient';
    preferLiveAlbumArt?: boolean;
  }): CachedArtwork {
    if (params.preferLiveAlbumArt && this.hasLiveArtwork() && this.current) {
      return this.current;
    }
    const accent = params.accentStyle ?? 'active';
    const cacheKey = `${params.cardId}:${accent}`;
    const existing = this.spriteCache.get(cacheKey);
    if (existing) return existing;

    const buffer = buildCardSpritePng(params.spriteRows, accent, 96);
    const art: CachedArtwork = {
      key: cacheKey,
      version: `card_${params.cardId}_${accent}`,
      mimeType: 'image/png',
      buffer,
      base64: buffer.toString('base64'),
      isFallback: false,
    };
    this.spriteCache.set(cacheKey, art);
    return art;
  }

  hasLiveArtwork(): boolean {
    return this.current !== null && !this.current.isFallback;
  }

  clear(): void {
    this.current = null;
    this.inFlightKey = null;
  }

  ingestBase64(key: string, rawBase64: string, mimeHint?: string | null): CachedArtwork | null {
    if (!rawBase64 || typeof rawBase64 !== 'string') return null;
    const trimmed = rawBase64.trim();
    const dataUrlMatch = trimmed.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
    const b64Body = dataUrlMatch ? dataUrlMatch[2]!.trim() : trimmed;
    const hint = (dataUrlMatch ? dataUrlMatch[1]! : mimeHint ?? '').toLowerCase();

    let buf: Buffer;
    try {
      buf = Buffer.from(b64Body, 'base64');
    } catch {
      return null;
    }
    if (buf.length < 16 || buf.length > MAX_ARTWORK_BYTES) return null;

    const sniffed = sniffImageMime(buf);
    const mimeType = sniffed ?? (ALLOWED_MIME_TYPES.has(hint) ? (hint === 'image/jpg' ? 'image/jpeg' : hint) : null);
    if (!mimeType) return null;

    const version = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12);
    this.current = {
      key,
      version,
      mimeType,
      buffer: buf,
      base64: buf.toString('base64'),
      isFallback: false,
    };
    return this.current;
  }

  async ingestUrl(key: string, url: string): Promise<CachedArtwork | null> {
    if (!url || !isSafePublicArtworkUrl(url)) return null;
    if (this.current && this.current.key === key && !this.current.isFallback) {
      return this.current;
    }
    if (this.inFlightKey === key) return this.current;

    this.inFlightKey = key;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4_000);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        redirect: 'follow',
        headers: { Accept: 'image/png,image/jpeg,image/webp,*/*' },
      });
      if (!res.ok) return null;
      const contentLen = Number(res.headers.get('content-length') ?? '0');
      if (contentLen > MAX_ARTWORK_BYTES) return null;

      const arr = await res.arrayBuffer();
      if (arr.byteLength < 16 || arr.byteLength > MAX_ARTWORK_BYTES) return null;

      const buf = Buffer.from(arr);
      const mimeType = sniffImageMime(buf);
      if (!mimeType) return null;

      const version = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12);
      this.current = {
        key,
        version,
        mimeType,
        buffer: buf,
        base64: buf.toString('base64'),
        isFallback: false,
      };
      return this.current;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      if (this.inFlightKey === key) {
        this.inFlightKey = null;
      }
    }
  }
}
