import type { CalendarEventItem } from '@contextos/core';

// ============================================================================
// Travel FX Live Feed (Frankfurter — Zero API Key)
// ============================================================================

export interface TravelFxSnapshot {
  base: string;
  quote: string;
  rate: number;
  fetchedAtMs: number;
}

export interface TravelFxFeedOptions {
  base?: string;
  quote?: string;
  cacheTtlMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const DEFAULT_FX_BASE = 'AUD';
const DEFAULT_FX_QUOTE = 'USD';
const DEFAULT_FX_CACHE_TTL_MS = 6 * 60 * 60_000; // 6 hours
const DEFAULT_FX_TIMEOUT_MS = 3_500; // 3.5s
const CURRENCY_CODE_RE = /^[A-Z]{3}$/;

function normalizeCurrencyCode(raw: string): string | null {
  const code = raw.trim().toUpperCase();
  return CURRENCY_CODE_RE.test(code) ? code : null;
}

/**
 * Zero-API-key live FX rate fetcher backed by https://api.frankfurter.app.
 * Uses a 6-hour in-memory cache, a strict 3.5s AbortController timeout,
 * and never throws on network or parsing failures.
 */
export class TravelFxFeed {
  private base: string;
  private quote: string;
  private readonly cacheTtlMs: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl?: typeof fetch;

  private cached: TravelFxSnapshot | null = null;
  private inFlight: { generation: number; promise: Promise<TravelFxSnapshot | null> } | null = null;
  private pairGeneration = 0;

  constructor(options: TravelFxFeedOptions = {}) {
    this.base = normalizeCurrencyCode(options.base ?? DEFAULT_FX_BASE) ?? DEFAULT_FX_BASE;
    this.quote = normalizeCurrencyCode(options.quote ?? DEFAULT_FX_QUOTE) ?? DEFAULT_FX_QUOTE;
    this.cacheTtlMs =
      typeof options.cacheTtlMs === 'number' && options.cacheTtlMs >= 0
        ? options.cacheTtlMs
        : DEFAULT_FX_CACHE_TTL_MS;
    this.timeoutMs =
      typeof options.timeoutMs === 'number' && options.timeoutMs > 0
        ? options.timeoutMs
        : DEFAULT_FX_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl;
  }

  getPair(): { base: string; quote: string } {
    return { base: this.base, quote: this.quote };
  }

  setPair(base: string, quote: string): boolean {
    const nextBase = normalizeCurrencyCode(base);
    const nextQuote = normalizeCurrencyCode(quote);
    if (!nextBase || !nextQuote) return false;
    if (nextBase === this.base && nextQuote === this.quote) return true;

    this.base = nextBase;
    this.quote = nextQuote;
    this.cached = null;
    this.pairGeneration += 1;
    this.inFlight = null;
    return true;
  }

  getLatest(): TravelFxSnapshot | null {
    return this.cached ? { ...this.cached } : null;
  }

  async refreshIfStale(nowMs = Date.now(), force = false): Promise<TravelFxSnapshot | null> {
    if (this.base === this.quote) {
      const same: TravelFxSnapshot = {
        base: this.base,
        quote: this.quote,
        rate: 1,
        fetchedAtMs: nowMs,
      };
      this.cached = same;
      return { ...same };
    }

    if (
      !force &&
      this.cached &&
      this.cached.base === this.base &&
      this.cached.quote === this.quote &&
      nowMs - this.cached.fetchedAtMs < this.cacheTtlMs
    ) {
      return { ...this.cached };
    }

    const generation = this.pairGeneration;
    if (this.inFlight && this.inFlight.generation === generation) {
      return this.inFlight.promise;
    }

    const reqBase = this.base;
    const reqQuote = this.quote;
    const promise = this.fetchPair(reqBase, reqQuote, nowMs, generation).finally(() => {
      if (this.inFlight?.generation === generation) {
        this.inFlight = null;
      }
    });
    this.inFlight = { generation, promise };
    return promise;
  }

  private async fetchPair(
    base: string,
    quote: string,
    nowMs: number,
    generation: number,
  ): Promise<TravelFxSnapshot | null> {
    const fetchFn = this.fetchImpl ?? globalThis.fetch;
    if (typeof fetchFn !== 'function') {
      return this.getLatest();
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const url = `https://api.frankfurter.app/latest?from=${encodeURIComponent(base)}&to=${encodeURIComponent(quote)}`;
      const res = await fetchFn(url, {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'ContextOS-Relay/1.0 (TravelFxFeed)',
        },
      });
      if (!res.ok) {
        return this.cached && this.pairGeneration === generation ? { ...this.cached } : null;
      }
      const data = (await res.json()) as {
        base?: string;
        rates?: Record<string, unknown>;
      };
      const rawRate = data?.rates?.[quote];
      if (typeof rawRate !== 'number' || !Number.isFinite(rawRate) || rawRate <= 0) {
        return this.cached && this.pairGeneration === generation ? { ...this.cached } : null;
      }

      const snapshot: TravelFxSnapshot = {
        base,
        quote,
        rate: rawRate,
        fetchedAtMs: nowMs,
      };
      if (this.pairGeneration === generation) {
        this.cached = snapshot;
        return { ...snapshot };
      }
      return this.getLatest();
    } catch {
      return this.cached && this.pairGeneration === generation ? { ...this.cached } : null;
    } finally {
      clearTimeout(timer);
    }
  }
}

// ============================================================================
// Pure RFC-5545 .ics Calendar Parser & SSRF-Safe Cached Feed
// ============================================================================

export interface IcsCalendarEventItem extends CalendarEventItem {
  location: string | null;
  isInPerson: boolean;
  brief: string | null;
}

export interface IcsPendingInvite {
  id: string;
  title: string;
  organizer: string | null;
  startMs: number;
  endMs: number;
  durationMin: number;
  location: string | null;
  attendeeCount: number;
  rsvpStatus: 'pending';
  event: IcsCalendarEventItem;
}

export interface IcsBirthdayEvent {
  id: string;
  title: string;
  person: string;
  turningAge: number | null;
  startMs: number;
  endMs: number;
  note: string | null;
  event: IcsCalendarEventItem;
}

export interface ParsedIcsResult {
  events: IcsCalendarEventItem[];
  pendingInvites: IcsPendingInvite[];
  birthdays: IcsBirthdayEvent[];
}

export interface ParseIcsOptions {
  ownerEmail?: string;
  pastWindowMs?: number;
  futureWindowMs?: number;
}

export interface IcsCalendarFeedSnapshot extends ParsedIcsResult {
  url: string;
  fetchedAtMs: number;
}

export interface IcsCalendarFeedOptions {
  url?: string | null;
  refreshIntervalMs?: number;
  timeoutMs?: number;
  maxBytes?: number;
  ownerEmail?: string;
  fetchImpl?: typeof fetch;
}

const DEFAULT_ICS_PAST_WINDOW_MS = 2 * 60 * 60_000; // 2 hours
const DEFAULT_ICS_FUTURE_WINDOW_MS = 48 * 60 * 60_000; // 48 hours
const DEFAULT_ICS_REFRESH_MS = 10 * 60_000; // 10 minutes
const DEFAULT_ICS_TIMEOUT_MS = 5_000;
const DEFAULT_ICS_MAX_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_ICS_REDIRECTS = 3;

const CONFERENCE_URL_RE =
  /https?:\/\/[^\s<>()"']*(?:zoom\.us|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|meet\.jit\.si|huddle|facetime\.apple\.com)[^\s<>()"']*/i;
const VIRTUAL_LOCATION_RE =
  /\b(?:zoom|google\s*meet|microsoft\s*teams|ms\s*teams|teams\s*meeting|webex|whereby|jitsi|huddle|facetime|online|virtual|remote|video\s*call|phone\s*call|conference\s*call)\b/i;
const BIRTHDAY_RE = /\b(?:birthday|b-?day)\b/i;

const WINDOWS_TZ_ALIASES: Record<string, string> = {
  'UTC': 'UTC',
  'GMT': 'UTC',
  'GMT STANDARD TIME': 'Europe/London',
  'GREENWICH STANDARD TIME': 'UTC',
  'W. EUROPE STANDARD TIME': 'Europe/Berlin',
  'CENTRAL EUROPE STANDARD TIME': 'Europe/Budapest',
  'ROMANCE STANDARD TIME': 'Europe/Paris',
  'EASTERN STANDARD TIME': 'America/New_York',
  'US EASTERN STANDARD TIME': 'America/New_York',
  'CENTRAL STANDARD TIME': 'America/Chicago',
  'MOUNTAIN STANDARD TIME': 'America/Denver',
  'PACIFIC STANDARD TIME': 'America/Los_Angeles',
  'ALASKAN STANDARD TIME': 'America/Anchorage',
  'HAWAIIAN STANDARD TIME': 'Pacific/Honolulu',
  'AUS EASTERN STANDARD TIME': 'Australia/Sydney',
  'E. AUSTRALIA STANDARD TIME': 'Australia/Brisbane',
  'CEN. AUSTRALIA STANDARD TIME': 'Australia/Adelaide',
  'W. AUSTRALIA STANDARD TIME': 'Australia/Perth',
  'NEW ZEALAND STANDARD TIME': 'Pacific/Auckland',
  'TOKYO STANDARD TIME': 'Asia/Tokyo',
  'SINGAPORE STANDARD TIME': 'Asia/Singapore',
  'CHINA STANDARD TIME': 'Asia/Shanghai',
  'INDIA STANDARD TIME': 'Asia/Kolkata',
  'KOREA STANDARD TIME': 'Asia/Seoul',
};

interface ParsedContentLine {
  name: string;
  params: Record<string, string>;
  value: string;
}

/**
 * Unfolds RFC-5545 folded lines (`CRLF` or `LF` followed by a single space or horizontal tab).
 */
export function unfoldIcsLines(icsText: string): string {
  return icsText.replace(/\r?\n[ \t]/g, '');
}

function unescapeIcsText(raw: string): string {
  return raw.replace(/\\([nN,;\\])/g, (_match, ch: string) => {
    if (ch === 'n' || ch === 'N') return '\n';
    return ch;
  });
}

function cleanSingleLine(raw: string, maxLen = 180): string | null {
  const unescaped = unescapeIcsText(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!unescaped) return null;
  if (unescaped.length <= maxLen) return unescaped;
  return `${unescaped.slice(0, maxLen - 3).trimEnd()}...`;
}

function stripMailto(raw: string): string {
  return raw.trim().replace(/^mailto:/i, '').trim();
}

function parseContentLine(line: string): ParsedContentLine | null {
  let inQuotes = false;
  let colonIdx = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ':' && !inQuotes) {
      colonIdx = i;
      break;
    }
  }
  if (colonIdx <= 0) return null;

  const header = line.slice(0, colonIdx);
  const value = line.slice(colonIdx + 1);

  // Split header on unquoted semicolons
  const segments: string[] = [];
  let start = 0;
  inQuotes = false;
  for (let i = 0; i < header.length; i++) {
    const ch = header[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ';' && !inQuotes) {
      segments.push(header.slice(start, i));
      start = i + 1;
    }
  }
  segments.push(header.slice(start));

  const name = (segments[0] ?? '').trim().toUpperCase();
  if (!name) return null;

  const params: Record<string, string> = {};
  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i]!;
    const eqIdx = seg.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = seg.slice(0, eqIdx).trim().toUpperCase();
    let val = seg.slice(eqIdx + 1).trim();
    if (val.length >= 2 && val.startsWith('"') && val.endsWith('"')) {
      val = val.slice(1, -1);
    }
    params[key] = val;
  }

  return { name, params, value };
}

function resolveIanaTimeZone(rawTzid: string): string | null {
  const cleaned = rawTzid.trim().replace(/^"|"$/g, '').replace(/^\/+/, '');
  if (!cleaned) return null;

  const alias = WINDOWS_TZ_ALIASES[cleaned.toUpperCase()];
  const candidates = [alias, cleaned].filter((v): v is string => Boolean(v));

  for (const candidate of candidates) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: candidate });
      return candidate;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function zonedWallClockToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): number | null {
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    const extractWallAsUtc = (epochMs: number): number => {
      const parts = fmt.formatToParts(new Date(epochMs));
      let y = 0;
      let mo = 1;
      let d = 1;
      let h = 0;
      let mi = 0;
      let s = 0;
      for (const part of parts) {
        const n = Number(part.value);
        switch (part.type) {
          case 'year':
            y = n;
            break;
          case 'month':
            mo = n;
            break;
          case 'day':
            d = n;
            break;
          case 'hour':
            h = n === 24 ? 0 : n;
            break;
          case 'minute':
            mi = n;
            break;
          case 'second':
            s = n;
            break;
        }
      }
      return Date.UTC(y, mo - 1, d, h, mi, s);
    };

    const targetWallUtc = Date.UTC(year, month - 1, day, hour, minute, second);
    let guess = targetWallUtc;
    for (let i = 0; i < 2; i++) {
      const wallAtGuess = extractWallAsUtc(guess);
      const diff = wallAtGuess - targetWallUtc;
      if (diff === 0) break;
      guess -= diff;
    }
    return Number.isFinite(guess) ? guess : null;
  } catch {
    return null;
  }
}

interface ParsedIcsDate {
  ms: number;
  isAllDay: boolean;
}

function parseIcsDateValue(value: string, params: Record<string, string>): ParsedIcsDate | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  // All-day date: YYYYMMDD
  const dateOnly = trimmed.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly) {
    const y = Number(dateOnly[1]);
    const mo = Number(dateOnly[2]);
    const d = Number(dateOnly[3]);
    const ms = Date.UTC(y, mo - 1, d, 0, 0, 0);
    return Number.isFinite(ms) ? { ms, isAllDay: true } : null;
  }

  // Date-time: YYYYMMDDTHHMMSS(Z)?
  const dtMatch = trimmed.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i);
  if (!dtMatch) return null;

  const y = Number(dtMatch[1]);
  const mo = Number(dtMatch[2]);
  const d = Number(dtMatch[3]);
  const hh = Number(dtMatch[4]);
  const mm = Number(dtMatch[5]);
  const ss = Number(dtMatch[6]);
  const isUtc = Boolean(dtMatch[7]);

  if (isUtc) {
    const ms = Date.UTC(y, mo - 1, d, hh, mm, ss);
    return Number.isFinite(ms) ? { ms, isAllDay: false } : null;
  }

  const rawTzid = params.TZID;
  if (rawTzid) {
    const iana = resolveIanaTimeZone(rawTzid);
    if (iana) {
      const ms = zonedWallClockToUtcMs(y, mo, d, hh, mm, ss, iana);
      if (ms !== null) {
        return { ms, isAllDay: false };
      }
    }
  }

  // Floating local time (no Z and no resolvable TZID)
  const localMs = new Date(y, mo - 1, d, hh, mm, ss).getTime();
  return Number.isFinite(localMs) ? { ms: localMs, isAllDay: false } : null;
}

function parseIcsDurationMs(raw: string): number | null {
  const m = raw.trim().match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i);
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  const weeks = Number(m[2] ?? 0);
  const days = Number(m[3] ?? 0);
  const hours = Number(m[4] ?? 0);
  const mins = Number(m[5] ?? 0);
  const secs = Number(m[6] ?? 0);
  const totalSec = (((weeks * 7 + days) * 24 + hours) * 60 + mins) * 60 + secs;
  if (totalSec <= 0) return null;
  return sign * totalSec * 1_000;
}

function toUtcDateKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function extractBirthdayPerson(title: string): { person: string; turningAge: number | null } {
  const ageMatch =
    title.match(/\b(\d{1,3})(?:st|nd|rd|th)\s+(?:birthday|b-?day)\b/i) ??
    title.match(/\(\s*(\d{1,3})\s*\)/) ??
    title.match(/\bturns?\s+(\d{1,3})\b/i);
  const turningAge = ageMatch ? Number(ageMatch[1]) : null;

  let person = title
    .replace(/\(\s*\d{1,3}\s*\)/g, '')
    .replace(/\b\d{1,3}(?:st|nd|rd|th)\b/gi, '')
    .replace(/\bhappy\s+(?:birthday|b-?day)\b[:!\s-]*/i, '')
    .replace(/^(?:birthday|b-?day)\s*[:\-–—]\s*/i, '')
    .replace(/(?:'s|’s|s')\s*(?:birthday|b-?day)\b.*/i, (m) => (m.startsWith("s'") ? 's' : ''))
    .replace(/\b(?:birthday|b-?day)\b.*/i, '')
    .replace(/[!:,–—-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!person) person = title.trim() || 'Friend';
  return {
    person,
    turningAge: turningAge !== null && Number.isFinite(turningAge) && turningAge > 0 && turningAge < 130 ? turningAge : null,
  };
}

interface RawAttendee {
  label: string;
  email: string;
  partstat: string | null;
}

interface RawVEvent {
  uid?: string;
  summary?: string;
  description?: string;
  location?: string;
  dtstart?: ParsedIcsDate;
  dtend?: ParsedIcsDate;
  durationMs?: number;
  status?: string;
  directPartstat?: string;
  transp?: string;
  organizer?: string;
  organizerEmail?: string;
  conferenceUrl?: string;
  url?: string;
  isRecurring: boolean;
  attendees: RawAttendee[];
}

function mapPartstatToSelfResponse(raw: string): CalendarEventItem['selfResponse'] {
  const upper = raw.trim().toUpperCase();
  if (upper === 'NEEDS-ACTION') return 'pending';
  if (upper === 'DECLINED') return 'declined';
  if (upper === 'TENTATIVE') return 'tentative';
  return 'accepted';
}

function resolveSelfResponse(raw: RawVEvent, ownerEmail?: string): CalendarEventItem['selfResponse'] {
  if (raw.directPartstat) {
    return mapPartstatToSelfResponse(raw.directPartstat);
  }

  const normalizedOwner = ownerEmail?.trim().toLowerCase();
  if (normalizedOwner) {
    const match = raw.attendees.find((a) => a.email.toLowerCase() === normalizedOwner);
    if (match?.partstat) {
      return mapPartstatToSelfResponse(match.partstat);
    }
  }

  // Exclude organizer's own ACCEPTED attendee row when checking attendee PARTSTAT
  const nonOrganizerAttendees = raw.organizerEmail
    ? raw.attendees.filter((a) => a.email.toLowerCase() !== raw.organizerEmail!.toLowerCase())
    : raw.attendees;
  const candidates = nonOrganizerAttendees.length > 0 ? nonOrganizerAttendees : raw.attendees;

  if (candidates.some((a) => a.partstat?.toUpperCase() === 'NEEDS-ACTION')) {
    return 'pending';
  }
  if (candidates.length > 0 && candidates.every((a) => a.partstat?.toUpperCase() === 'DECLINED')) {
    return 'declined';
  }
  if (candidates.some((a) => a.partstat?.toUpperCase() === 'TENTATIVE')) {
    return 'tentative';
  }
  return 'accepted';
}

/**
 * Pure zero-dependency RFC-5545 `.ics` calendar parser.
 *
 * - Unfolds folded lines (`\r?\n[ \t]`).
 * - Extracts `VEVENT` blocks (ignoring nested `VALARM` blocks).
 * - Supports UTC `YYYYMMDDTHHMMSSZ`, `TZID` & floating `YYYYMMDDTHHMMSS`, and all-day `YYYYMMDD`.
 * - Filters to upcoming / in-progress events overlapping `[nowMs - 2h, nowMs + 48h]`, sorted chronologically.
 * - Returns `@contextos/core`-compatible `IcsCalendarEventItem[]`, `pendingInvites` (`PARTSTAT=NEEDS-ACTION`),
 *   and `birthdays` (birthday events happening today).
 */
export function parseIcsEvents(
  icsText: string,
  nowMs = Date.now(),
  options: ParseIcsOptions = {},
): ParsedIcsResult {
  if (!icsText || typeof icsText !== 'string') {
    return { events: [], pendingInvites: [], birthdays: [] };
  }

  const pastWindowMs = options.pastWindowMs ?? DEFAULT_ICS_PAST_WINDOW_MS;
  const futureWindowMs = options.futureWindowMs ?? DEFAULT_ICS_FUTURE_WINDOW_MS;
  const windowStartMs = nowMs - pastWindowMs;
  const windowEndMs = nowMs + futureWindowMs;
  const todayUtcKey = toUtcDateKey(nowMs);

  const unfolded = unfoldIcsLines(icsText);
  const lines = unfolded.split(/\r?\n/);

  const rawEvents: RawVEvent[] = [];
  let current: RawVEvent | null = null;
  let nestedDepth = 0;

  for (const rawLine of lines) {
    if (!rawLine) continue;
    const upperTrim = rawLine.trim().toUpperCase();

    if (upperTrim === 'BEGIN:VEVENT') {
      current = { isRecurring: false, attendees: [] };
      nestedDepth = 0;
      continue;
    }
    if (upperTrim === 'END:VEVENT') {
      if (current) {
        rawEvents.push(current);
        current = null;
      }
      nestedDepth = 0;
      continue;
    }
    if (!current) continue;

    // Ignore nested components like BEGIN:VALARM ... END:VALARM inside VEVENT
    if (upperTrim.startsWith('BEGIN:')) {
      nestedDepth += 1;
      continue;
    }
    if (upperTrim.startsWith('END:')) {
      nestedDepth = Math.max(0, nestedDepth - 1);
      continue;
    }
    if (nestedDepth > 0) continue;

    const parsed = parseContentLine(rawLine);
    if (!parsed) continue;

    switch (parsed.name) {
      case 'UID':
        current.uid = parsed.value.trim();
        break;
      case 'SUMMARY':
        current.summary = unescapeIcsText(parsed.value).trim();
        break;
      case 'DESCRIPTION':
        current.description = parsed.value;
        break;
      case 'LOCATION':
        current.location = unescapeIcsText(parsed.value).trim();
        break;
      case 'DTSTART': {
        const dt = parseIcsDateValue(parsed.value, parsed.params);
        if (dt) current.dtstart = dt;
        break;
      }
      case 'DTEND': {
        const dt = parseIcsDateValue(parsed.value, parsed.params);
        if (dt) current.dtend = dt;
        break;
      }
      case 'DURATION': {
        const dur = parseIcsDurationMs(parsed.value);
        if (dur !== null) current.durationMs = dur;
        break;
      }
      case 'STATUS':
        current.status = parsed.value.trim().toUpperCase();
        break;
      case 'PARTSTAT':
        current.directPartstat = parsed.value.trim().toUpperCase();
        break;
      case 'TRANSP':
        current.transp = parsed.value.trim().toUpperCase();
        break;
      case 'URL':
        current.url = parsed.value.trim();
        break;
      case 'X-GOOGLE-CONFERENCE':
        current.conferenceUrl = parsed.value.trim();
        break;
      case 'RRULE':
      case 'RECURRENCE-ID':
        current.isRecurring = true;
        break;
      case 'ORGANIZER': {
        const email = stripMailto(parsed.value);
        const cn = parsed.params.CN?.trim();
        current.organizerEmail = email || undefined;
        current.organizer = cn || email || undefined;
        break;
      }
      case 'ATTENDEE': {
        const email = stripMailto(parsed.value);
        const cn = parsed.params.CN?.trim();
        const partstat = parsed.params.PARTSTAT?.trim().toUpperCase() ?? null;
        const label = cn || email;
        if (label) {
          current.attendees.push({ label, email, partstat });
        }
        break;
      }
      default:
        break;
    }
  }

  const events: IcsCalendarEventItem[] = [];
  const pendingInvites: IcsPendingInvite[] = [];
  const birthdays: IcsBirthdayEvent[] = [];

  rawEvents.forEach((raw, idx) => {
    if (!raw.dtstart) return;

    const statusUpper = raw.status ?? 'CONFIRMED';
    if (statusUpper === 'CANCELLED' || statusUpper === 'CANCELED') {
      return;
    }

    const startMs = raw.dtstart.ms;
    const isAllDay = raw.dtstart.isAllDay;
    let endMs: number;
    if (raw.dtend) {
      endMs = raw.dtend.ms;
    } else if (typeof raw.durationMs === 'number' && raw.durationMs > 0) {
      endMs = startMs + raw.durationMs;
    } else {
      endMs = startMs + (isAllDay ? 24 * 60 * 60_000 : 60 * 60_000);
    }
    if (endMs <= startMs) {
      endMs = startMs + (isAllDay ? 24 * 60 * 60_000 : 30 * 60_000);
    }

    // Window overlap: include upcoming and currently in-progress events in [nowMs - 2h, nowMs + 48h]
    if (endMs < windowStartMs || startMs > windowEndMs) {
      return;
    }

    const id = raw.uid || `ics_${idx + 1}_${startMs}`;
    const title = raw.summary || 'Untitled Event';
    const locationText = raw.location && raw.location.length > 0 ? raw.location : undefined;
    const briefText = raw.description ? cleanSingleLine(raw.description, 180) : null;

    const conferenceUrl =
      raw.conferenceUrl ||
      (raw.url && CONFERENCE_URL_RE.test(raw.url) ? raw.url : undefined) ||
      (locationText?.match(CONFERENCE_URL_RE)?.[0] ?? undefined) ||
      (raw.description ? unescapeIcsText(raw.description).match(CONFERENCE_URL_RE)?.[0] : undefined);

    const isInPerson = Boolean(
      locationText &&
        !VIRTUAL_LOCATION_RE.test(locationText) &&
        !/^https?:\/\//i.test(locationText),
    );

    const status: CalendarEventItem['status'] =
      statusUpper === 'TENTATIVE' ? 'tentative' : 'confirmed';
    const selfResponse = resolveSelfResponse(raw, options.ownerEmail);
    const availability: CalendarEventItem['availability'] =
      raw.transp === 'TRANSPARENT'
        ? 'free'
        : status === 'tentative' || selfResponse === 'tentative'
          ? 'tentative'
          : 'busy';

    const attendeeLabels = raw.attendees.map((a) => a.label);
    const isExternal = Boolean(raw.organizerEmail || attendeeLabels.length > 1);

    const item: IcsCalendarEventItem = {
      id,
      title,
      startMs,
      endMs,
      isAllDay,
      status,
      selfResponse,
      availability,
      attendees: attendeeLabels,
      isExternal,
      ...(raw.isRecurring ? { isRecurring: true } : {}),
      ...(locationText ? { locationText } : {}),
      ...(conferenceUrl ? { conferenceUrl } : {}),
      ...(briefText ? { aiBrief: briefText } : {}),
      location: locationText ?? null,
      isInPerson,
      brief: briefText,
    };

    events.push(item);

    if (selfResponse === 'pending') {
      pendingInvites.push({
        id,
        title,
        organizer: raw.organizer ?? null,
        startMs,
        endMs,
        durationMin: Math.max(1, Math.round((endMs - startMs) / 60_000)),
        location: locationText ?? (conferenceUrl ? 'Video Call' : null),
        attendeeCount: attendeeLabels.length,
        rsvpStatus: 'pending',
        event: item,
      });
    }

    if (BIRTHDAY_RE.test(title)) {
      const happeningToday = isAllDay
        ? startMs <= nowMs && nowMs < endMs
        : (startMs <= nowMs && nowMs < endMs) || toUtcDateKey(startMs) === todayUtcKey;
      if (happeningToday) {
        const { person, turningAge } = extractBirthdayPerson(title);
        birthdays.push({
          id,
          title,
          person,
          turningAge,
          startMs,
          endMs,
          note: briefText,
          event: item,
        });
      }
    }
  });

  const byStartChrono = (a: { startMs: number; endMs: number; id: string }, b: { startMs: number; endMs: number; id: string }) => {
    if (a.startMs !== b.startMs) return a.startMs - b.startMs;
    if (a.endMs !== b.endMs) return a.endMs - b.endMs;
    return a.id.localeCompare(b.id);
  };

  events.sort(byStartChrono);
  pendingInvites.sort(byStartChrono);
  birthdays.sort(byStartChrono);

  return { events, pendingInvites, birthdays };
}

// ---------- SSRF-Safe Public HTTPS / WebCal URL Validation ----------

function isPrivateOrDisallowedIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  const octets = parts.map((p) => Number(p));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;

  const [a, b] = octets as [number, number, number, number];
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // RFC 6598 CGNAT / Tailscale range
  if (a === 192 && b === 0 && (octets[2] === 0 || octets[2] === 2)) return true; // IETF / TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateOrDisallowedIpv6(rawHost: string): boolean {
  const host = rawHost.toLowerCase();
  if (!host.includes(':')) return false;

  // Strip zone index if any
  const clean = host.split('%')[0]!;
  if (clean === '::' || clean === '::1' || /^0+:0+:0+:0+:0+:0+:0+:[01]$/.test(clean)) {
    return true;
  }
  // Unique Local Addresses fc00::/7 (fc.. or fd..)
  if (/^f[cd][0-9a-f]{0,2}:/i.test(clean)) return true;
  // Link-local fe80::/10 (fe80..febf)
  if (/^fe[89ab][0-9a-f]?:/i.test(clean)) return true;
  // Multicast ff00::/8
  if (/^ff[0-9a-f]{0,2}:/i.test(clean)) return true;

  // IPv4-mapped IPv6 in dotted form (::ffff:127.0.0.1)
  const v4Dotted = clean.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (v4Dotted) {
    return isPrivateOrDisallowedIpv4(v4Dotted[1]!);
  }
  // IPv4-mapped IPv6 in hex form (::ffff:7f00:1 — how Node URL normalizes ::ffff:127.0.0.1)
  const v4Hex = clean.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (v4Hex) {
    const hi = parseInt(v4Hex[1]!, 16);
    const lo = parseInt(v4Hex[2]!, 16);
    const ip = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return isPrivateOrDisallowedIpv4(ip);
  }

  return false;
}

/**
 * Validates and normalizes an `.ics` subscription URL:
 * - Converts `webcal://` and `webcals://` to `https://`.
 * - Rejects non-HTTPS protocols (`http://`, `file://`, `ftp://`, etc.).
 * - Rejects loopback, RFC-1918 private IPs, link-local / cloud metadata IPs,
 *   CGNAT/Tailscale ranges, private IPv6 ranges, and local hostnames.
 */
export function normalizeAndValidateIcsUrl(rawUrl: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const converted = trimmed.replace(/^webcals?:\/\//i, 'https://');
  let parsed: URL;
  try {
    parsed = new URL(converted);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;

  const host = parsed.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (!host) return null;

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa') ||
    host.endsWith('.localdomain')
  ) {
    return null;
  }

  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    if (isPrivateOrDisallowedIpv4(host)) return null;
  } else if (host.includes(':')) {
    if (isPrivateOrDisallowedIpv6(host)) return null;
  } else if (!host.includes('.')) {
    // Reject single-label intranet hostnames (e.g. https://calendar/feed.ics)
    return null;
  }

  return parsed.toString();
}

/**
 * Cached, SSRF-safe `.ics` calendar subscription feed (10-minute default refresh interval).
 */
export class IcsCalendarFeed {
  private url: string | null = null;
  private readonly refreshIntervalMs: number;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;
  private readonly ownerEmail?: string;
  private readonly fetchImpl?: typeof fetch;

  private cached: IcsCalendarFeedSnapshot | null = null;
  private lastError: string | null = null;
  private inFlight: { generation: number; promise: Promise<IcsCalendarFeedSnapshot | null> } | null = null;
  private urlGeneration = 0;

  constructor(options: IcsCalendarFeedOptions = {}) {
    this.refreshIntervalMs =
      typeof options.refreshIntervalMs === 'number' && options.refreshIntervalMs >= 0
        ? options.refreshIntervalMs
        : DEFAULT_ICS_REFRESH_MS;
    this.timeoutMs =
      typeof options.timeoutMs === 'number' && options.timeoutMs > 0
        ? options.timeoutMs
        : DEFAULT_ICS_TIMEOUT_MS;
    this.maxBytes =
      typeof options.maxBytes === 'number' && options.maxBytes > 0
        ? options.maxBytes
        : DEFAULT_ICS_MAX_BYTES;
    this.ownerEmail = options.ownerEmail;
    this.fetchImpl = options.fetchImpl;

    if (options.url) {
      this.setUrl(options.url);
    }
  }

  getUrl(): string | null {
    return this.url;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  setUrl(rawUrl: string | null): boolean {
    if (rawUrl === null || rawUrl.trim() === '') {
      this.url = null;
      this.cached = null;
      this.lastError = null;
      this.urlGeneration += 1;
      this.inFlight = null;
      return true;
    }

    const safeUrl = normalizeAndValidateIcsUrl(rawUrl);
    if (!safeUrl) {
      this.lastError = 'Rejected unsafe or invalid ICS URL';
      return false;
    }

    if (safeUrl === this.url) {
      this.lastError = null;
      return true;
    }

    this.url = safeUrl;
    this.cached = null;
    this.lastError = null;
    this.urlGeneration += 1;
    this.inFlight = null;
    return true;
  }

  getLatest(): IcsCalendarFeedSnapshot | null {
    return this.cached;
  }

  async refreshIfStale(nowMs = Date.now(), force = false): Promise<IcsCalendarFeedSnapshot | null> {
    if (!this.url) return null;

    if (
      !force &&
      this.cached &&
      this.cached.url === this.url &&
      nowMs - this.cached.fetchedAtMs < this.refreshIntervalMs
    ) {
      return this.cached;
    }

    const generation = this.urlGeneration;
    if (this.inFlight && this.inFlight.generation === generation) {
      return this.inFlight.promise;
    }

    const targetUrl = this.url;
    const promise = this.fetchAndParse(targetUrl, nowMs, generation).finally(() => {
      if (this.inFlight?.generation === generation) {
        this.inFlight = null;
      }
    });
    this.inFlight = { generation, promise };
    return promise;
  }

  private async fetchAndParse(
    initialUrl: string,
    nowMs: number,
    generation: number,
  ): Promise<IcsCalendarFeedSnapshot | null> {
    const fetchFn = this.fetchImpl ?? globalThis.fetch;
    if (typeof fetchFn !== 'function') {
      this.lastError = 'Fetch API unavailable';
      return this.cached;
    }

    let currentUrl = normalizeAndValidateIcsUrl(initialUrl);
    if (!currentUrl) {
      this.lastError = 'Rejected unsafe or invalid ICS URL';
      return this.cached;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      let res: Response | null = null;
      for (let hop = 0; hop <= MAX_ICS_REDIRECTS; hop++) {
        res = await fetchFn(currentUrl, {
          signal: controller.signal,
          redirect: 'manual',
          headers: {
            Accept: 'text/calendar, text/plain;q=0.9',
            'User-Agent': 'ContextOS-Relay/1.0 (IcsCalendarFeed)',
          },
        });

        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get('location');
          if (!loc || hop === MAX_ICS_REDIRECTS) {
            this.lastError = 'ICS redirect failed or exceeded hop limit';
            return this.cached && this.urlGeneration === generation ? this.cached : null;
          }
          let resolved: string;
          try {
            resolved = new URL(loc, currentUrl).toString();
          } catch {
            this.lastError = 'Invalid ICS redirect target';
            return this.cached && this.urlGeneration === generation ? this.cached : null;
          }
          const safeNext = normalizeAndValidateIcsUrl(resolved);
          if (!safeNext) {
            this.lastError = 'Rejected unsafe ICS redirect target';
            return this.cached && this.urlGeneration === generation ? this.cached : null;
          }
          currentUrl = safeNext;
          continue;
        }
        break;
      }

      if (!res || !res.ok) {
        this.lastError = res ? `ICS HTTP ${res.status}` : 'ICS fetch failed';
        return this.cached && this.urlGeneration === generation ? this.cached : null;
      }

      const contentLength = Number(res.headers.get('content-length') ?? '0');
      if (Number.isFinite(contentLength) && contentLength > this.maxBytes) {
        this.lastError = 'ICS response exceeded size limit';
        return this.cached && this.urlGeneration === generation ? this.cached : null;
      }

      const text = await res.text();
      if (Buffer.byteLength(text, 'utf8') > this.maxBytes) {
        this.lastError = 'ICS body exceeded size limit';
        return this.cached && this.urlGeneration === generation ? this.cached : null;
      }

      const parsed = parseIcsEvents(text, nowMs, { ownerEmail: this.ownerEmail });
      const snapshot: IcsCalendarFeedSnapshot = {
        url: initialUrl,
        ...parsed,
        fetchedAtMs: nowMs,
      };
      if (this.urlGeneration === generation) {
        this.cached = snapshot;
        this.lastError = null;
        return snapshot;
      }
      return this.cached;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'ICS fetch error';
      return this.cached && this.urlGeneration === generation ? this.cached : null;
    } finally {
      clearTimeout(timer);
    }
  }
}
