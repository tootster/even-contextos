import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { defaultCommandRunner, type CommandRunner } from './macSensors.js';

const APPLE_EPOCH_OFFSET_MS = 978_307_200_000; // 2001-01-01T00:00:00.000Z
const DEFAULT_POLL_INTERVAL_MS = 3_000;

export const FDA_UNAVAILABLE_MESSAGE =
  'Optional Mac notification mirror unavailable — grant Full Disk Access to enable, or use 1-tap OAuth connectors';

export interface MacNotificationRecord {
  recId: number;
  appId: string;
  appName: string;
  title: string;
  subtitle: string;
  body: string;
  deliveredAtMs: number;
  isFromIphone: boolean;
}

export interface ParsedNotificationPlist {
  app: string;
  title: string;
  subtitle: string;
  body: string;
  isFromIphone: boolean;
}

export type BinaryPlistConverter = (plistData: Buffer) => Promise<string | null>;

export interface MacNotificationsWatcherOptions {
  dbPaths?: string[];
  pollIntervalMs?: number;
  commandRunner?: CommandRunner;
  plistConverter?: BinaryPlistConverter;
  platform?: NodeJS.Platform;
  onNotification: (record: MacNotificationRecord) => void | Promise<void>;
  onLog?: (msg: string) => void;
}

const EXACT_BUNDLE_MAP: Record<string, string> = {
  'com.ubercab.uberclient': 'Uber',
  'com.ubercab.driver': 'Uber',
  'com.ubercab.ubereats': 'Uber Eats',
  'com.zimride.instant': 'Lyft',
  'me.lyft.ios': 'Lyft',
  'com.tinyspeck.tinyspeckmacgap': 'Slack',
  'com.tinyspeck.chatlyio': 'Slack',
  'com.hnc.discord': 'Discord',
  'com.hammerandchisel.discord': 'Discord',
  'com.microsoft.teams': 'Microsoft Teams',
  'com.microsoft.teams2': 'Microsoft Teams',
  'com.microsoft.skype.teams': 'Microsoft Teams',
  'com.ui.protect': 'UniFi Protect',
  'com.ubnt.unifi.protect': 'UniFi Protect',
  'com.ring.ring': 'Ring',
  'io.robbie.homeassistant': 'Home Assistant',
  'io.robbie.homeassistant.dev': 'Home Assistant',
  'com.apple.mobilesms': 'Messages',
  'com.apple.messages': 'Messages',
  'com.apple.mail': 'Mail',
  'com.apple.mobilemail': 'Mail',
  'com.apple.passbook': 'Apple Wallet',
  'com.apple.wallet': 'Apple Wallet',
  'com.apple.ical': 'Calendar',
  'com.apple.mobilecal': 'Calendar',
  'com.apple.facetime': 'FaceTime',
  'com.apple.reminders': 'Reminders',
  'com.apple.findmy': 'Find My',
  'com.apple.weather': 'Weather',
  'com.apple.home': 'Apple Home',
  'com.apple.mobiletimer': 'Clock',
  'com.apple.clock': 'Clock',
  'com.apple.maps': 'Apple Maps',
  'com.apple.music': 'Apple Music',
  'com.apple.screencontinuity': 'iPhone Mirroring',
  'com.apple.iphonemirroring': 'iPhone Mirroring',
  'com.doordash.driver': 'DoorDash',
  'com.doordash.doordash': 'DoorDash',
  'doordash.doordashconsumer': 'DoorDash',
  doordash: 'DoorDash',
  'net.whatsapp.whatsapp': 'WhatsApp',
  'desktop.whatsapp': 'WhatsApp',
  'ru.keepcoder.telegram': 'Telegram',
  'ph.telegra.telegraph': 'Telegram',
  'org.whispersystems.signal-desktop': 'Signal',
  'org.whispersystems.signal': 'Signal',
  'com.facebook.messenger': 'Messenger',
  'com.facebook.archon': 'Messenger',
  'com.google.gmail': 'Gmail',
  'com.microsoft.outlook': 'Outlook',
  'com.readdle.smartemail': 'Spark',
  'com.readdle.smartemail-macos': 'Spark',
  'com.superhuman.mail': 'Superhuman',
  'com.github.stormliss': 'GitHub',
  'com.github.githubclient': 'GitHub',
  'com.github.desktop': 'GitHub',
  'com.teslamotors.teslaapp': 'Tesla',
  'com.amazon.amazon': 'Amazon',
  'com.fedex.fedexmobile': 'FedEx',
  'com.ups.mobile': 'UPS',
  'au.com.auspost.auspost': 'AusPost',
  'com.google.maps': 'Google Maps',
  'com.waze.iphone': 'Waze',
  'com.airbnb.app': 'Airbnb',
  'us.zoom.xos': 'Zoom',
  'us.zoom.videomeetings': 'Zoom',
  'com.spotify.client': 'Spotify',
  'io.heckel.ntfy': 'ntfy',
  'com.americanexpress.amex': 'Amex',
  'com.commbank.netbank': 'CommBank',
  'au.com.up.money': 'Up Bank',
  'com.transferwise.wise': 'Wise',
  'com.revolut.revolut': 'Revolut',
  'com.qantas.qantas': 'Qantas',
  'com.delta.iphone.ver1': 'Delta',
  'com.united.unitedairlines': 'United',
  'notion.id': 'Notion',
};

const GENERIC_BUNDLE_SUFFIXES = new Set([
  'app',
  'ios',
  'macos',
  'mac',
  'client',
  'mobile',
  'desktop',
  'prod',
  'release',
]);

const GENERIC_BUNDLE_PREFIXES = new Set([
  'com',
  'org',
  'net',
  'io',
  'co',
  'me',
  'dev',
  'gov',
  'edu',
  'au',
  'uk',
  'us',
  'app',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readTrimmedString(obj: Record<string, unknown> | null, key: string): string {
  if (!obj) return '';
  const val = obj[key];
  return typeof val === 'string' ? val.trim() : '';
}

function isIphoneMirroringHint(value: string): boolean {
  if (!value) return false;
  return /iphone|screen\s*continuity|screencontinuity|iphone\s*mirroring|iphonemirroring|mirrored|companion/i.test(
    value,
  );
}

function isIphoneMirroringWrapperBundle(bundleId: string): boolean {
  const lower = bundleId.trim().toLowerCase();
  return (
    lower === 'com.apple.screencontinuity' ||
    lower === 'com.apple.iphonemirroring' ||
    lower.startsWith('com.apple.screencontinuity.') ||
    lower.startsWith('com.apple.iphonemirroring.')
  );
}

/**
 * Maps common macOS / iOS bundle IDs to clean human-readable app names,
 * with a tidy fallback derived from the bundle ID's trailing segment.
 */
export function friendlyAppName(bundleId: string): string {
  const raw = (bundleId ?? '').trim();
  if (!raw) return 'Notification';

  const lower = raw.toLowerCase();
  const exact = EXACT_BUNDLE_MAP[lower];
  if (exact) return exact;

  if (lower.includes('ubereats')) return 'Uber Eats';
  if (lower.includes('ubercab')) return 'Uber';
  if (lower.includes('doordash')) return 'DoorDash';
  if (lower.includes('tinyspeck')) return 'Slack';
  if (lower.includes('unifi.protect') || lower.includes('ui.protect')) return 'UniFi Protect';
  if (lower.includes('whatsapp')) return 'WhatsApp';
  if (lower.includes('homeassistant')) return 'Home Assistant';
  if (lower.includes('lyft')) return 'Lyft';

  const segments = raw
    .split('.')
    .map((s) => s.trim())
    .filter(Boolean);

  let chosen = segments[segments.length - 1] ?? raw;
  if (segments.length >= 2 && GENERIC_BUNDLE_SUFFIXES.has(chosen.toLowerCase())) {
    const prev = segments[segments.length - 2]!;
    if (!GENERIC_BUNDLE_PREFIXES.has(prev.toLowerCase())) {
      chosen = prev;
    }
  }

  const spaced = chosen
    .replace(/[-_]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();

  if (!spaced) return 'Notification';

  return spaced
    .split(' ')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * Pure parser for macOS `usernoted` `record.data` binary plist payloads after conversion via
 * `plutil -convert json -o - -` (extracts `titl`, `subt`, `body`, `app`, and iPhone Mirroring cues).
 */
export function parseNotificationPlistJson(jsonText: string): ParsedNotificationPlist | null {
  if (typeof jsonText !== 'string') return null;
  const trimmed = jsonText.trim();
  if (!trimmed) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (!isRecord(parsed)) return null;

  const req = isRecord(parsed.req) ? parsed.req : null;
  const aps =
    req && isRecord(req.aps)
      ? req.aps
      : isRecord(parsed.aps)
        ? parsed.aps
        : null;
  const alert = aps ? aps.alert : undefined;
  const alertObj = isRecord(alert) ? alert : null;

  const topApp = readTrimmedString(parsed, 'app') || readTrimmedString(parsed, 'bundleId') || readTrimmedString(parsed, 'bundleIdentifier');
  const reqApp = readTrimmedString(req, 'app') || readTrimmedString(req, 'bundleId') || readTrimmedString(req, 'bundleIdentifier');
  const orig = readTrimmedString(parsed, 'orig') || readTrimmedString(req, 'orig');
  const srce = readTrimmedString(parsed, 'srce') || readTrimmedString(req, 'srce');
  const durl = readTrimmedString(req, 'durl') || readTrimmedString(parsed, 'durl');
  const deviceHint =
    readTrimmedString(parsed, 'devn') ||
    readTrimmedString(parsed, 'device') ||
    readTrimmedString(parsed, 'srcd') ||
    readTrimmedString(req, 'srcd') ||
    readTrimmedString(parsed, 'source');

  const isFromIphone = Boolean(
    parsed.isFromIphone === true ||
      parsed.mirrored === true ||
      parsed.isRemote === true ||
      parsed.remote === true ||
      parsed.remt === true ||
      parsed.remt === 1 ||
      req?.mirrored === true ||
      req?.mirr === true ||
      req?.remt === true ||
      req?.remt === 1 ||
      isIphoneMirroringHint(topApp) ||
      isIphoneMirroringHint(reqApp) ||
      isIphoneMirroringHint(orig) ||
      isIphoneMirroringHint(srce) ||
      isIphoneMirroringHint(durl) ||
      isIphoneMirroringHint(deviceHint),
  );

  let app = topApp || reqApp;
  if (isIphoneMirroringWrapperBundle(app)) {
    if (reqApp && !isIphoneMirroringWrapperBundle(reqApp)) {
      app = reqApp;
    } else if (orig && orig.includes('.') && !isIphoneMirroringWrapperBundle(orig)) {
      app = orig;
    }
  }

  const title =
    readTrimmedString(req, 'titl') ||
    readTrimmedString(parsed, 'titl') ||
    readTrimmedString(req, 'title') ||
    readTrimmedString(parsed, 'title') ||
    readTrimmedString(alertObj, 'title');

  const subtitle =
    readTrimmedString(req, 'subt') ||
    readTrimmedString(parsed, 'subt') ||
    readTrimmedString(req, 'subtitle') ||
    readTrimmedString(parsed, 'subtitle') ||
    readTrimmedString(alertObj, 'subtitle');

  const body =
    readTrimmedString(req, 'body') ||
    readTrimmedString(parsed, 'body') ||
    (typeof alert === 'string' ? alert.trim() : readTrimmedString(alertObj, 'body'));

  return {
    app,
    title,
    subtitle,
    body,
    isFromIphone,
  };
}

/**
 * Returns true if a notification originated from ContextOS / Even Realities itself,
 * preventing notification -> relay -> glasses -> notification feedback loops.
 */
export function isSelfNotification(fields: {
  appId?: string;
  appName?: string;
  title?: string;
  subtitle?: string;
  body?: string;
}): boolean {
  const appId = (fields.appId ?? '').trim().toLowerCase();
  const appName = (fields.appName ?? '').trim().toLowerCase();
  const title = (fields.title ?? '').trim().toLowerCase();
  const subtitle = (fields.subtitle ?? '').trim().toLowerCase();

  if (
    /contextos|evenrealities|even[-_.]?hub|even[-_.]?g2/i.test(appId) ||
    /(?:^|[.\-_])even(?:$|[.\-_])/i.test(appId)
  ) {
    return true;
  }

  if (/contextos|even\s*realities|even\s*hub|even\s*g2|^even$/i.test(appName)) {
    return true;
  }

  if (/contextos|even\s*realities|even\s*hub|even\s*g2/i.test(`${title} ${subtitle}`)) {
    return true;
  }

  return false;
}

function unescapeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_match, entity: string) => {
    if (entity === 'amp') return '&';
    if (entity === 'lt') return '<';
    if (entity === 'gt') return '>';
    if (entity === 'quot') return '"';
    if (entity === 'apos') return "'";
    if (entity.startsWith('#x')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    }
    return '';
  });
}

/**
 * Converts Apple XML plist (`plutil -convert xml1 -o - -`) into a JSON string.
 * Used automatically when `plutil -convert json` rejects binary plists containing `<data>` or `<date>`.
 */
export function xmlPlistToJson(xmlText: string): string | null {
  if (typeof xmlText !== 'string' || !xmlText.trim()) return null;

  const cleaned = xmlText
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const plistStart = cleaned.search(/<plist\b[^>]*>/i);
  const body = plistStart >= 0 ? cleaned.slice(plistStart).replace(/^<plist\b[^>]*>/i, '') : cleaned;

  const tokenRe = /<(\/?)([a-zA-Z0-9_-]+)\b[^>]*?(\/?)>/g;
  type Token = { kind: 'open' | 'close' | 'self'; tag: string; start: number; end: number };
  const tokens: Token[] = [];
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(body)) !== null) {
    const isClose = m[1] === '/';
    const tag = m[2]!.toLowerCase();
    const isSelf = m[3] === '/';
    if (tag === 'plist') {
      if (isClose) break;
      continue;
    }
    tokens.push({
      kind: isClose ? 'close' : isSelf ? 'self' : 'open',
      tag,
      start: m.index,
      end: tokenRe.lastIndex,
    });
  }

  let idx = 0;

  function parseValue(): unknown {
    if (idx >= tokens.length) return undefined;
    const tok = tokens[idx++]!;

    if (tok.kind === 'self') {
      if (tok.tag === 'true') return true;
      if (tok.tag === 'false') return false;
      if (tok.tag === 'dict') return {};
      if (tok.tag === 'array') return [];
      if (tok.tag === 'string' || tok.tag === 'data' || tok.tag === 'date') return '';
      return null;
    }

    if (tok.kind !== 'open') return undefined;

    if (tok.tag === 'dict') {
      const obj: Record<string, unknown> = {};
      while (idx < tokens.length) {
        const next = tokens[idx]!;
        if (next.kind === 'close' && next.tag === 'dict') {
          idx++;
          break;
        }
        if (next.kind === 'open' && next.tag === 'key') {
          idx++;
          const closeKey = tokens[idx];
          if (!closeKey || closeKey.kind !== 'close' || closeKey.tag !== 'key') break;
          const keyName = unescapeXmlEntities(body.slice(next.end, closeKey.start));
          idx++;
          obj[keyName] = parseValue();
        } else if (next.kind === 'self' && next.tag === 'key') {
          idx++;
          obj[''] = parseValue();
        } else {
          idx++;
        }
      }
      return obj;
    }

    if (tok.tag === 'array') {
      const arr: unknown[] = [];
      while (idx < tokens.length) {
        const next = tokens[idx]!;
        if (next.kind === 'close' && next.tag === 'array') {
          idx++;
          break;
        }
        arr.push(parseValue());
      }
      return arr;
    }

    const closeTok = tokens[idx];
    if (closeTok && closeTok.kind === 'close' && closeTok.tag === tok.tag) {
      idx++;
      const text = unescapeXmlEntities(body.slice(tok.end, closeTok.start));
      if (tok.tag === 'integer' || tok.tag === 'real') {
        const n = Number(text.trim());
        return Number.isFinite(n) ? n : text.trim();
      }
      if (tok.tag === 'data') {
        return text.replace(/\s+/g, '');
      }
      return text;
    }

    return null;
  }

  try {
    const root = parseValue();
    if (root === undefined) return null;
    return JSON.stringify(root);
  } catch {
    return null;
  }
}

function runPlutil(format: 'json' | 'xml1', plistBuffer: Buffer, timeoutMs = 1_500): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    let child;
    try {
      child = spawn('plutil', ['-convert', format, '-o', '-', '-'], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch {
      finish(null);
      return;
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      finish(null);
    }, timeoutMs);
    timer.unref?.();

    child.stdout?.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes <= 2 * 1024 * 1024) {
        chunks.push(chunk);
      }
    });

    child.on('error', () => {
      clearTimeout(timer);
      finish(null);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && chunks.length > 0) {
        finish(Buffer.concat(chunks).toString('utf8'));
      } else {
        finish(null);
      }
    });

    child.stdin?.on('error', () => {
      // ignore EPIPE if plutil exits early
    });
    child.stdin?.end(plistBuffer);
  });
}

/**
 * Converts a macOS `usernoted` `data` binary plist buffer into JSON via `plutil -convert json -o - -`.
 * Automatically falls back to `plutil -convert xml1 -o - -` -> JSON when the binary plist includes
 * `<date>` or `<data>` values that `plutil -convert json` rejects.
 */
export async function defaultBinaryPlistToJson(plistBuffer: Buffer): Promise<string | null> {
  if (!plistBuffer || plistBuffer.length === 0) return null;

  // Fast path if already JSON or XML text
  const prefix = plistBuffer.subarray(0, 16).toString('utf8').trimStart();
  if (prefix.startsWith('{')) {
    return plistBuffer.toString('utf8');
  }
  if (prefix.startsWith('<?xml') || prefix.startsWith('<plist')) {
    return xmlPlistToJson(plistBuffer.toString('utf8'));
  }

  const jsonOut = await runPlutil('json', plistBuffer);
  if (jsonOut) return jsonOut;

  const xmlOut = await runPlutil('xml1', plistBuffer);
  if (xmlOut) return xmlPlistToJson(xmlOut);

  return null;
}

function appleDateToUnixMs(rawValue: number, fallbackMs: number): number {
  if (!Number.isFinite(rawValue) || rawValue <= 0) return fallbackMs;
  if (rawValue > 1e12) return Math.round(rawValue);
  if (rawValue > 1_500_000_000) return Math.round(rawValue * 1_000);
  return Math.round(rawValue * 1_000) + APPLE_EPOCH_OFFSET_MS;
}

function extractErrorText(err: unknown): string {
  if (err && typeof err === 'object') {
    const rec = err as { message?: unknown; stderr?: unknown };
    return `${typeof rec.message === 'string' ? rec.message : ''} ${typeof rec.stderr === 'string' ? rec.stderr : ''}`.trim();
  }
  return String(err ?? '');
}

function isAccessDeniedOrOpenError(errorText: string): boolean {
  return /operation not permitted|authorization denied|unable to open database|permission denied|eacces|eperm/i.test(
    errorText,
  );
}

/**
 * Strictly graceful, read-only macOS Notification Center + iPhone Mirroring watcher.
 * Polls `~/Library/Group Containers/group.com.apple.usernoted/db2/db` (with fallback to
 * `$DARWIN_USER_DIR/com.apple.notificationcenter/db2/db`) using `sqlite3` `file:<path>?mode=ro`.
 *
 * - Seeds `MAX(rec_id)` on start so historical notifications are never replayed.
 * - If macOS Full Disk Access is not granted, logs one helpful message and stays silent with zero crashes.
 * - Filters out ContextOS / Even self-notifications to prevent feedback loops.
 */
export class MacNotificationsWatcher {
  private readonly explicitDbPaths?: string[];
  private readonly pollIntervalMs: number;
  private readonly runner: CommandRunner;
  private readonly plistConverter: BinaryPlistConverter;
  private readonly platform: NodeJS.Platform;
  private readonly onNotification: (record: MacNotificationRecord) => void | Promise<void>;
  private readonly onLog: (msg: string) => void;

  private activeDbPath: string | null = null;
  private lastRecId: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private polling = false;
  private unavailable = false;
  private accessDeniedLogged = false;

  constructor(options: MacNotificationsWatcherOptions) {
    this.explicitDbPaths = options.dbPaths;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.runner = options.commandRunner ?? defaultCommandRunner;
    this.plistConverter = options.plistConverter ?? defaultBinaryPlistToJson;
    this.platform = options.platform ?? process.platform;
    this.onNotification = options.onNotification;
    this.onLog = options.onLog ?? (() => {});
  }

  get isUnavailable(): boolean {
    return this.unavailable;
  }

  get currentWatermark(): number | null {
    return this.lastRecId;
  }

  get dbPath(): string | null {
    return this.activeDbPath;
  }

  private async resolveCandidateDbPaths(): Promise<string[]> {
    if (this.explicitDbPaths && this.explicitDbPaths.length > 0) {
      return [...this.explicitDbPaths];
    }

    const candidates: string[] = [
      path.join(os.homedir(), 'Library', 'Group Containers', 'group.com.apple.usernoted', 'db2', 'db'),
    ];

    let darwinUserDir = (process.env.DARWIN_USER_DIR ?? '').trim();
    if (!darwinUserDir && this.platform === 'darwin') {
      try {
        const { stdout } = await this.runner('getconf', ['DARWIN_USER_DIR'], 1_000);
        darwinUserDir = stdout.trim();
      } catch {
        // ignore if getconf unavailable
      }
    }

    if (darwinUserDir) {
      candidates.push(path.join(darwinUserDir, 'com.apple.notificationcenter', 'db2', 'db'));
    }

    return candidates;
  }

  private markUnavailableAndLogOnce(): void {
    this.unavailable = true;
    this.stopTimer();
    if (!this.accessDeniedLogged) {
      this.accessDeniedLogged = true;
      this.onLog(`[DesktopAgent] ${FDA_UNAVAILABLE_MESSAGE}`);
    }
  }

  private stopTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async initWatermark(): Promise<boolean> {
    if (this.platform !== 'darwin' || this.unavailable) return false;

    const candidates = await this.resolveCandidateDbPaths();
    let lastErrorText = '';

    for (const candidate of candidates) {
      const roUri = `file:${candidate}?mode=ro`;
      try {
        const { stdout } = await this.runner(
          'sqlite3',
          ['-readonly', roUri, 'SELECT COALESCE(MAX(rec_id), 0) FROM record;'],
          1_500,
        );
        const parsed = Number(stdout.trim());
        if (Number.isFinite(parsed) && parsed >= 0) {
          this.activeDbPath = candidate;
          this.lastRecId = parsed;
          return true;
        }
      } catch (err) {
        lastErrorText = extractErrorText(err);
      }
    }

    if (isAccessDeniedOrOpenError(lastErrorText) || candidates.length > 0) {
      this.markUnavailableAndLogOnce();
    }
    return false;
  }

  async start(): Promise<boolean> {
    if (this.running) return !this.unavailable;
    this.running = true;

    if (this.platform !== 'darwin') {
      return false;
    }

    const ok = await this.initWatermark();
    if (!ok || !this.running) {
      return false;
    }

    this.timer = setInterval(() => {
      void this.pollOnce();
    }, this.pollIntervalMs);
    this.timer.unref?.();
    return true;
  }

  stop(): void {
    this.running = false;
    this.stopTimer();
  }

  async pollOnce(): Promise<MacNotificationRecord[]> {
    if (this.platform !== 'darwin' || this.unavailable || this.polling) return [];

    if (this.lastRecId === null || !this.activeDbPath) {
      await this.initWatermark();
      return [];
    }

    this.polling = true;
    try {
      const query = `
        SELECT r.rec_id,
               COALESCE(a.identifier, ''),
               COALESCE(HEX(r.data), ''),
               COALESCE(r.delivered_date, r.request_date, 0)
        FROM record r
        LEFT JOIN app a ON r.app_id = a.app_id
        WHERE r.rec_id > ${Math.floor(this.lastRecId)}
        ORDER BY r.rec_id ASC
        LIMIT 20;
      `.replace(/\s+/g, ' ');

      const roUri = `file:${this.activeDbPath}?mode=ro`;
      const { stdout } = await this.runner('sqlite3', ['-readonly', '-separator', '|||', roUri, query], 1_800);

      const lines = stdout
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      if (lines.length === 0) return [];

      const emitted: MacNotificationRecord[] = [];
      for (const line of lines) {
        const [recIdRaw, sqlAppIdRaw, dataHexRaw, dateRaw] = line.split('|||');
        const recId = Number(recIdRaw);
        if (Number.isFinite(recId) && recId > (this.lastRecId ?? 0)) {
          this.lastRecId = recId;
        }
        if (!Number.isFinite(recId)) continue;

        const dataHex = (dataHexRaw ?? '').trim();
        if (!dataHex || dataHex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(dataHex)) continue;

        const jsonText = await this.plistConverter(Buffer.from(dataHex, 'hex'));
        if (!jsonText) continue;

        const parsed = parseNotificationPlistJson(jsonText);
        if (!parsed) continue;

        const sqlAppId = (sqlAppIdRaw ?? '').trim();
        const isFromIphone =
          parsed.isFromIphone || isIphoneMirroringHint(sqlAppId) || isIphoneMirroringWrapperBundle(sqlAppId);

        let appId = parsed.app || sqlAppId;
        if (isIphoneMirroringWrapperBundle(appId) && sqlAppId && !isIphoneMirroringWrapperBundle(sqlAppId)) {
          appId = sqlAppId;
        }

        const appName = friendlyAppName(appId);
        const title = parsed.title;
        const subtitle = parsed.subtitle;
        const body = parsed.body;

        if (!title && !subtitle && !body) continue;

        if (isSelfNotification({ appId, appName, title, subtitle, body })) {
          continue;
        }

        const record: MacNotificationRecord = {
          recId,
          appId,
          appName,
          title,
          subtitle,
          body,
          deliveredAtMs: appleDateToUnixMs(Number(dateRaw), Date.now()),
          isFromIphone,
        };

        emitted.push(record);
        try {
          await this.onNotification(record);
        } catch {
          // Keep watcher strictly graceful even if downstream intake fails
        }
      }

      return emitted;
    } catch (err) {
      const errorText = extractErrorText(err);
      if (isAccessDeniedOrOpenError(errorText)) {
        this.markUnavailableAndLogOnce();
      }
      return [];
    } finally {
      this.polling = false;
    }
  }
}
