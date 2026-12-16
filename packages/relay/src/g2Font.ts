/**
 * Even G2 firmware font measurement & glyph sanitization backed by `@evenrealities/pretext`.
 * Ensures every Dashboard Widget line and G2 HUD string fits exact waveguide pixel widths
 * with zero missing-glyph boxes and zero unintended double-wrapping.
 */
import { getAdvW, getTextWidth } from '@evenrealities/pretext';

export const LINE_PX = 27;
export const SAFETY_PX = 2;
export const SCREEN_W = 576;
export const SCREEN_H = 288;

export const textWidth = (text: string): number => getTextWidth(text);
export const charWidth = (char: string): number => getTextWidth(char);

const ELLIPSIS = '…';

const GLYPHS: Record<string, string> = {
  '✅': '√',
  '✔': '√',
  '✓': '√',
  '☑': '√',
  '❌': '×',
  '✗': '×',
  '✘': '×',
  '⚠': '!',
  '➜': '→',
  '▸': '›',
  '▹': '›',
  '►': '›',
  '◦': '-',
  '▪': '•',
  '‣': '•',
  '⁃': '-',
  '—': '-',
  '–': '-',
  '☂': '*',
  '☔': '*',
  '🌧': '*',
  '🎵': '♪',
  '🎶': '♪',
  '♫': '♪',
  '✉': '@',
  '𝕏': 'X',
  '\t': '  ',
};

const MISSING: Record<string, string> = {
  '‑': '-',
  '‒': '-',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
};

const KEEP = new Set([
  '▶',
  '◀',
  '★',
  '☆',
  '©',
  '®',
  '™',
  '·',
  '•',
  '…',
  '→',
  '←',
  '↗',
  '›',
  '°',
  '√',
  '×',
  '♪',
]);

/** Strips or maps glyphs unsupported by the G2 firmware font so no missing-glyph boxes appear. */
export function renderable(text: string): string {
  return text
    .replace(/[\u{FE0F}\u{200D}\u{200B}`]/gu, '')
    .replace(/\p{Extended_Pictographic}|[✓✗▸▹►◦‣⁃—–☂☔♪♫✉𝕏\t]/gu, (ch) => {
      if (KEEP.has(ch) && getAdvW(ch.codePointAt(0)!) > 0) return ch;
      if (ch in GLYPHS) return GLYPHS[ch]!;
      return '';
    })
    .replace(/[^\x00-\x7F]/gu, (ch) => {
      if (ch in MISSING) return MISSING[ch]!;
      const cp = ch.codePointAt(0);
      if (cp !== undefined && getAdvW(cp) > 0) return ch;
      return '';
    });
}

const CUT_AFTER = /[\s/,;:·-]/;
const DANGLING = /\s+(and|or|the|a|an|to|of|for|with|in|on|at|by|is)$/i;
/** Never waste more than ~15% of a waveguide line just to back up past a long word. */
const MIN_KEEP = 0.85;

function tidyEnd(text: string): string {
  let out = text;
  for (let i = 0; i < 3; i++) {
    out = out.replace(/[\s·,;:-]+$/u, '').replace(DANGLING, '');
  }
  return out;
}

function fitPrefix(chars: string[], maxPx: number, tail: string): number {
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (textWidth(chars.slice(0, mid).join('').trimEnd() + tail) <= maxPx) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Fits one single line edge-to-edge within `maxPx`, preferring a clean word boundary
 * as long as it fills >= 85% of the line width (zero premature truncation / wasted blank space).
 */
export function truncatePx(text: string, maxPx: number, minKeep = MIN_KEEP): string {
  if (textWidth(text) <= maxPx) return text;
  const chars = Array.from(text);
  const n = fitPrefix(chars, maxPx, ELLIPSIS);
  let cut = -1;
  for (let k = n; k > 0; k--) {
    if (CUT_AFTER.test(chars[k - 1]!) || (k < chars.length && /\s/.test(chars[k]!))) {
      cut = k;
      break;
    }
  }
  if (cut > 0) {
    const rawCut = chars.slice(0, cut).join('').replace(/[\s·,;:-]+$/u, '');
    const soft = tidyEnd(rawCut);
    if (soft && textWidth(soft + ELLIPSIS) >= maxPx * minKeep) return soft + ELLIPSIS;
    if (rawCut && textWidth(rawCut + ELLIPSIS) >= maxPx * (minKeep - 0.03)) return rawCut + ELLIPSIS;
  }
  return chars.slice(0, n).join('').trimEnd() + ELLIPSIS;
}

/** Renders text safe for G2 firmware font and fills `widthPx` edge-to-edge. */
export function fitWidth(text: string, widthPx: number): string {
  return truncatePx(renderable(text).replace(/\s+/g, ' ').trim(), Math.max(24, widthPx - SAFETY_PX));
}

/** Joins `left` and `right` (e.g. thread title + status) so the right tag always remains visible. */
export function fitTitleWithTail(left: string, right: string, widthPx: number): string {
  const cleanRight = renderable(right).replace(/\s+/g, ' ').trim();
  const cleanLeft = renderable(left).replace(/\s+/g, ' ').trim();
  if (!cleanRight) return fitWidth(cleanLeft, widthPx);
  const sep = ' · ';
  const maxPx = Math.max(24, widthPx - SAFETY_PX);
  const rightW = textWidth(sep + cleanRight);
  if (rightW >= maxPx * 0.65) {
    return truncatePx(`${cleanLeft}${sep}${cleanRight}`, maxPx);
  }
  const leftBudget = maxPx - rightW;
  const fittedLeft = truncatePx(cleanLeft, leftBudget);
  return `${fittedLeft}${sep}${cleanRight}`;
}

/** Wraps text across up to `maxLines` lines using exact G2 firmware pixel measurements. */
export function wrapPx(text: string, widthPx: number, maxLines: number): string[] {
  const clean = renderable(text).replace(/\s+/g, ' ').trim();
  if (!clean || maxLines <= 0) return [];
  const maxPx = Math.max(24, widthPx - SAFETY_PX);
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    const candidate = current ? `${current} ${word}` : word;
    if (textWidth(candidate) <= maxPx) {
      current = candidate;
      continue;
    }
    if (lines.length + 1 >= maxLines) {
      const rest = [current, ...words.slice(i)].filter(Boolean).join(' ');
      lines.push(truncatePx(rest, maxPx));
      return lines;
    }
    if (current) {
      lines.push(current);
      current = word;
    } else {
      lines.push(truncatePx(word, maxPx));
      current = '';
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines;
}

const utf8 = new TextEncoder();
export const byteLength = (text: string): number => utf8.encode(text).length;

/** Joins up to `maxRows` lines, pixel-fitting every line and capping total UTF-8 bytes. */
export function fitBlock(lines: string[], maxRows: number, widthPx: number, maxBytes = 512): string {
  const clean = lines.map((l) => l.trim()).filter(Boolean);
  if (clean.length === 0) return ' ';
  const capped =
    clean.length > maxRows
      ? [...clean.slice(0, Math.max(1, maxRows - 1)), `+${clean.length - maxRows + 1} more`]
      : clean;
  const fitted = capped.map((line) => fitWidth(line, widthPx));
  while (fitted.length > 1 && byteLength(fitted.join('\n')) > maxBytes) {
    fitted.pop();
  }
  return fitted.join('\n') || ' ';
}
