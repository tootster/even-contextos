import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { CommandRunner, MacMediaControlResult, MacMediaSnapshot } from './macSensors.js';
import { defaultCommandRunner, executeMacMediaControl, readMacNowPlaying } from './macSensors.js';

export type MediaAction = 'play_pause' | 'next' | 'previous';

export interface DesktopMediaProvider {
  readonly id: MacMediaSnapshot['provider'];
  readonly displayName: string;
  readNowPlaying(): Promise<MacMediaSnapshot | null>;
  executeControl(action: MediaAction): Promise<boolean>;
}

export interface YTMDesktop2Options {
  port?: number;
  tokenFile?: string;
  settingsFile?: string;
  timeoutMs?: number;
  onLog?: (msg: string) => void;
}

export interface PearDesktopOptions {
  port?: number;
  token?: string;
  timeoutMs?: number;
}

export interface UniversalMediaManagerOptions {
  commandRunner?: CommandRunner;
  ytmd?: YTMDesktop2Options;
  pear?: PearDesktopOptions;
  onLog?: (msg: string) => void;
}

const DEFAULT_YTMD_PORT = 13091;
const DEFAULT_PEAR_PORT = 26538;
const APP_ID = 'evencontextos';
const APP_NAME = 'Even ContextOS';
const APP_VERSION = '1.1.0';
const TOKEN_REGEX = /^[\x21-\x7e]{8,4096}$/;

function sanitizeText(raw: unknown, maxLen = 120): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw
    .replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return null;
  return clean.length <= maxLen ? clean : `${clean.slice(0, maxLen - 1)}…`;
}

function cleanYouTubeArtist(raw: unknown): string | null {
  const artist = sanitizeText(raw);
  if (!artist) return null;
  if (artist.endsWith(' - Topic')) {
    return sanitizeText(artist.slice(0, -' - Topic'.length));
  }
  return artist;
}

function parseSeconds(v: unknown): number {
  if (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v.trim())) {
    return Math.max(0, Math.round(Number(v.trim())));
  }
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
    return Math.round(v);
  }
  return 0;
}

/**
 * Safe loopback-only HTTP JSON helper (127.0.0.1 only, no redirects, no proxies, short timeout).
 */
export function loopbackHttpJson(params: {
  port: number;
  method: 'GET' | 'POST';
  path: string;
  body?: unknown;
  bearerToken?: string | null;
  timeoutMs?: number;
}): Promise<{ status: number; data: unknown }> {
  return new Promise((resolve, reject) => {
    const payload = params.body !== undefined ? JSON.stringify(params.body) : undefined;
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (payload !== undefined) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = String(Buffer.byteLength(payload, 'utf8'));
    }
    if (params.bearerToken) {
      headers.Authorization = `Bearer ${params.bearerToken}`;
    }

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: params.port,
        method: params.method,
        path: params.path,
        headers,
        timeout: params.timeoutMs ?? 1_500,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total <= 512 * 1024) {
            chunks.push(chunk);
          }
        });
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8').trim();
          let data: unknown = null;
          if (text) {
            try {
              data = JSON.parse(text);
            } catch {
              data = text;
            }
          }
          resolve({ status: res.statusCode ?? 0, data });
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error('Loopback request timed out'));
    });
    req.on('error', reject);

    if (payload !== undefined) {
      req.write(payload);
    }
    req.end();
  });
}

// ============================================================================
// Adapter 1: YouTube Music for Desktop (Venipa/ytmdesktop2, default :13091)
// ============================================================================

export function defaultYtmTokenPath(): string {
  return path.join(os.homedir(), '.config', 'contextos', 'ytmd-token');
}

export function defaultYtmSettingsPath(): string {
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'YouTube Music for Desktop', 'app-settings.yml');
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'YouTube Music for Desktop', 'app-settings.yml');
  }
  return path.join(os.homedir(), '.config', 'YouTube Music for Desktop', 'app-settings.yml');
}

/**
 * Reads only `api.enabled`, `api.port`, `api.authRequired` from YTMDesktop2's `app-settings.yml`.
 * Never reads or parses any credentials outside the `api:` section.
 */
export function readYtmApiSettings(settingsFile = defaultYtmSettingsPath()): {
  enabled: boolean | null;
  port: number | null;
  authRequired: boolean | null;
} {
  const out: { enabled: boolean | null; port: number | null; authRequired: boolean | null } = {
    enabled: null,
    port: null,
    authRequired: null,
  };
  try {
    const raw = fs.readFileSync(settingsFile, 'utf8');
    let insideApi = false;
    for (const lineRaw of raw.split(/\r?\n/)) {
      const trimmed = lineRaw.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      if (!/^\s/.test(lineRaw)) {
        if (insideApi) break;
        insideApi = trimmed === 'api:';
        continue;
      }
      if (!insideApi) continue;
      const m = lineRaw.match(/^\s+(enabled|port|authRequired):\s*['"]?([A-Za-z0-9]{1,8})['"]?\s*$/);
      if (!m) continue;
      const key = m[1];
      const val = m[2];
      if (key === 'port') {
        const parsed = Number(val);
        if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) out.port = parsed;
      } else if (key === 'enabled') {
        out.enabled = val === 'true' ? true : val === 'false' ? false : null;
      } else if (key === 'authRequired') {
        out.authRequired = val === 'true' ? true : val === 'false' ? false : null;
      }
    }
  } catch {
    // App not installed or settings file unreadable — stay silent
  }
  return out;
}

export function readSecureTokenFile(tokenPath: string): string | null {
  try {
    const st = fs.statSync(tokenPath);
    // On POSIX, require owner-only permissions (no group/other read)
    if (process.platform !== 'win32' && (st.mode & 0o077) !== 0) {
      return null;
    }
    const text = fs.readFileSync(tokenPath, 'utf8').trim();
    return TOKEN_REGEX.test(text) ? text : null;
  } catch {
    return null;
  }
}

export function saveSecureTokenFile(tokenPath: string, token: string): void {
  const dir = path.dirname(tokenPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${tokenPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, `${token.trim()}\n`, { encoding: 'utf8', mode: 0o600 });
  if (process.platform !== 'win32') {
    fs.chmodSync(tmp, 0o600);
  }
  fs.renameSync(tmp, tokenPath);
}

/**
 * Interactive one-time pairing flow for ANY user running Venipa/ytmdesktop2 with `authRequired: true`.
 */
export async function pairYTMDesktop2(options: YTMDesktop2Options = {}): Promise<{
  ok: boolean;
  tokenPath: string;
  code?: string;
  error?: string;
}> {
  const settings = readYtmApiSettings(options.settingsFile);
  const port = options.port ?? settings.port ?? DEFAULT_YTMD_PORT;
  const tokenFile = options.tokenFile ?? defaultYtmTokenPath();
  const log = options.onLog ?? (() => {});

  try {
    const codeRes = await loopbackHttpJson({
      port,
      method: 'POST',
      path: '/auth/requestcode',
      body: { appId: APP_ID, appName: APP_NAME, appVersion: APP_VERSION },
      timeoutMs: 4_000,
    });
    if (codeRes.status !== 200 || typeof codeRes.data !== 'object' || codeRes.data === null) {
      return {
        ok: false,
        tokenPath: tokenFile,
        error: `YTMDesktop2 rejected /auth/requestcode (HTTP ${codeRes.status}). Make sure Settings → API is enabled.`,
      };
    }
    const code = (codeRes.data as { code?: unknown }).code;
    if (typeof code !== 'string' || !code.trim()) {
      return { ok: false, tokenPath: tokenFile, error: 'YTMDesktop2 did not return a pairing code.' };
    }

    log(`[YTMDesktop2] Approve "${APP_NAME}" in YouTube Music Desktop (code: ${code.trim()}) — waiting up to 35s...`);

    const authRes = await loopbackHttpJson({
      port,
      method: 'POST',
      path: '/auth/request',
      body: { appId: APP_ID, code: code.trim() },
      timeoutMs: 36_000,
    });
    if (authRes.status !== 200 || typeof authRes.data !== 'object' || authRes.data === null) {
      return {
        ok: false,
        tokenPath: tokenFile,
        code: code.trim(),
        error: `Pairing was not approved (HTTP ${authRes.status}).`,
      };
    }
    const token = (authRes.data as { token?: unknown }).token;
    if (typeof token !== 'string' || !TOKEN_REGEX.test(token.trim())) {
      return { ok: false, tokenPath: tokenFile, code: code.trim(), error: 'Invalid token returned by YTMDesktop2.' };
    }

    saveSecureTokenFile(tokenFile, token.trim());
    log(`[YTMDesktop2] Paired successfully. Token stored privately (0600) at ${tokenFile}.`);
    return { ok: true, tokenPath: tokenFile, code: code.trim() };
  } catch (err) {
    return {
      ok: false,
      tokenPath: tokenFile,
      error: `Could not connect to YTMDesktop2 on 127.0.0.1:${port}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function pickYtmThumbnailUrl(video: Record<string, unknown>, tr: Record<string, unknown>): string | null {
  const candidates: Array<{ url: string; width: number }> = [];
  const list =
    (typeof video.thumbnail === 'object' &&
    video.thumbnail !== null &&
    Array.isArray((video.thumbnail as { thumbnails?: unknown }).thumbnails)
      ? (video.thumbnail as { thumbnails: unknown[] }).thumbnails
      : Array.isArray(video.thumbnails)
        ? video.thumbnails
        : Array.isArray(tr.thumbnails)
          ? tr.thumbnails
          : []) as Array<Record<string, unknown>>;

  for (const item of list) {
    if (item && typeof item.url === 'string' && /^https?:\/\//i.test(item.url)) {
      candidates.push({ url: item.url, width: typeof item.width === 'number' ? item.width : 0 });
    }
  }
  if (candidates.length > 0) {
    candidates.sort((a, b) => a.width - b.width);
    const ideal = candidates.find((c) => c.width >= 120) ?? candidates[candidates.length - 1];
    return ideal?.url ?? null;
  }
  const direct = video.thumbnailUrl ?? tr.thumbnail ?? tr.imageSrc ?? tr.artworkUrl;
  return typeof direct === 'string' && /^https?:\/\//i.test(direct) ? direct : null;
}

export class YTMDesktop2Provider implements DesktopMediaProvider {
  public readonly id = 'ytmdesktop2' as const;
  public readonly displayName = 'YouTube Music Desktop';

  private readonly explicitPort?: number;
  private readonly tokenFile: string;
  private readonly settingsFile: string;
  private readonly timeoutMs: number;
  private readonly onLog: (msg: string) => void;
  private warnedUnpaired = false;
  private lastIsPlaying = false;

  constructor(options: YTMDesktop2Options = {}) {
    this.explicitPort = options.port;
    this.tokenFile = options.tokenFile ?? process.env.CONTEXTOS_YTMD_TOKEN_FILE ?? defaultYtmTokenPath();
    this.settingsFile = options.settingsFile ?? defaultYtmSettingsPath();
    this.timeoutMs = options.timeoutMs ?? 1_500;
    this.onLog = options.onLog ?? (() => {});
  }

  private resolvePort(): number | null {
    if (this.explicitPort) return this.explicitPort;
    const s = readYtmApiSettings(this.settingsFile);
    if (s.enabled === false) return null;
    return s.port ?? DEFAULT_YTMD_PORT;
  }

  private getToken(): string | null {
    return readSecureTokenFile(this.tokenFile);
  }

  async readNowPlaying(): Promise<MacMediaSnapshot | null> {
    const port = this.resolvePort();
    if (!port) return null;

    const token = this.getToken();
    try {
      const [stateRes, trackRes] = await Promise.all([
        loopbackHttpJson({ port, method: 'GET', path: '/track/state', bearerToken: token, timeoutMs: this.timeoutMs }),
        loopbackHttpJson({ port, method: 'GET', path: '/track', bearerToken: token, timeoutMs: this.timeoutMs }),
      ]);

      if (stateRes.status === 401 || trackRes.status === 401) {
        if (!this.warnedUnpaired) {
          this.warnedUnpaired = true;
          this.onLog(
            '[DesktopAgent] YouTube Music Desktop API requires pairing — run `node packages/desktop-agent/dist/cli.js --pair-ytmd` (falling back to OS media-control in the meantime).',
          );
        }
        return null;
      }

      if (stateRes.status !== 200 || trackRes.status !== 200) {
        return null;
      }
      this.warnedUnpaired = false;

      const st = (typeof stateRes.data === 'object' && stateRes.data !== null ? stateRes.data : {}) as Record<
        string,
        unknown
      >;
      const tr = (typeof trackRes.data === 'object' && trackRes.data !== null ? trackRes.data : {}) as Record<
        string,
        unknown
      >;
      const video = (typeof tr.video === 'object' && tr.video !== null ? tr.video : {}) as Record<string, unknown>;
      const music = (typeof tr.music === 'object' && tr.music !== null ? tr.music : {}) as Record<string, unknown>;

      const title = sanitizeText(video.title ?? tr.title);
      const artist = cleanYouTubeArtist(video.author ?? tr.author ?? tr.artist);
      const album = sanitizeText(music.album ?? tr.album);
      const isPlaying = Boolean(st.playing ?? st.isPlaying);
      this.lastIsPlaying = isPlaying;

      if (!title && !isPlaying) return null;

      const videoId = sanitizeText(st.id ?? tr.id ?? video.videoId, 64);
      const durationSec = parseSeconds(st.duration ?? video.lengthSeconds ?? tr.duration);
      const elapsedSec = parseSeconds(st.progress ?? st.elapsed ?? st.time);
      const artworkUrl = pickYtmThumbnailUrl(video, tr);

      return {
        isPlaying,
        mediaType: 'music',
        trackId: videoId ? `ytmd_${videoId}` : title ? `ytmd_${title}_${artist ?? ''}` : null,
        albumId: album,
        title,
        artist,
        durationSec,
        elapsedSec,
        provider: 'ytmdesktop2',
        sourceLabel: 'YouTube Music',
        artworkUrl,
      };
    } catch {
      // Not running or port closed — fail silently so next provider takes over
      return null;
    }
  }

  async executeControl(action: MediaAction): Promise<boolean> {
    const port = this.resolvePort();
    if (!port) return false;
    const token = this.getToken();

    try {
      let endpoint = '/track/next';
      if (action === 'previous') {
        endpoint = '/track/prev';
      } else if (action === 'play_pause') {
        // Query latest playing state briefly to issue deterministic /track/pause or /track/play
        let currentlyPlaying = this.lastIsPlaying;
        try {
          const st = await loopbackHttpJson({
            port,
            method: 'GET',
            path: '/track/state',
            bearerToken: token,
            timeoutMs: 800,
          });
          if (st.status === 200 && typeof st.data === 'object' && st.data !== null) {
            currentlyPlaying = Boolean((st.data as { playing?: unknown }).playing);
          }
        } catch {
          // use cached lastIsPlaying
        }
        endpoint = currentlyPlaying ? '/track/pause' : '/track/play';
      }

      const res = await loopbackHttpJson({
        port,
        method: 'POST',
        path: endpoint,
        bearerToken: token,
        timeoutMs: this.timeoutMs,
      });
      if (res.status >= 200 && res.status < 300) {
        if (action === 'play_pause') this.lastIsPlaying = !this.lastIsPlaying;
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }
}

// ============================================================================
// Adapter 2: Pear Desktop / th-ch/youtube-music API Server (default :26538)
// ============================================================================

export class PearDesktopProvider implements DesktopMediaProvider {
  public readonly id = 'pear-desktop' as const;
  public readonly displayName = 'Pear Desktop (YouTube Music)';

  private readonly port: number;
  private readonly token: string | null;
  private readonly timeoutMs: number;

  constructor(options: PearDesktopOptions = {}) {
    const envPort = Number(process.env.CONTEXTOS_PEAR_PORT);
    this.port = options.port ?? (Number.isInteger(envPort) && envPort > 0 ? envPort : DEFAULT_PEAR_PORT);
    this.token = options.token ?? process.env.CONTEXTOS_PEAR_TOKEN ?? null;
    this.timeoutMs = options.timeoutMs ?? 1_200;
  }

  async readNowPlaying(): Promise<MacMediaSnapshot | null> {
    try {
      const res = await loopbackHttpJson({
        port: this.port,
        method: 'GET',
        path: '/api/v1/song',
        bearerToken: this.token,
        timeoutMs: this.timeoutMs,
      });
      if (res.status !== 200 || typeof res.data !== 'object' || res.data === null) {
        return null;
      }
      const d = res.data as Record<string, unknown>;
      const title = sanitizeText(d.title);
      const artist = cleanYouTubeArtist(d.artist);
      const album = sanitizeText(d.album);
      const isPlaying = d.isPaused === false || d.isPlaying === true;

      if (!title && !isPlaying) return null;

      const videoId = sanitizeText(d.videoId, 64);
      const artworkUrl = typeof d.imageSrc === 'string' && /^https?:\/\//i.test(d.imageSrc) ? d.imageSrc : null;
      return {
        isPlaying,
        mediaType: 'music',
        trackId: videoId ? `pear_${videoId}` : title ? `pear_${title}_${artist ?? ''}` : null,
        albumId: album,
        title,
        artist,
        durationSec: parseSeconds(d.songDuration ?? d.duration),
        elapsedSec: parseSeconds(d.elapsedSeconds ?? d.elapsed),
        provider: 'pear-desktop',
        sourceLabel: 'YouTube Music',
        artworkUrl,
      };
    } catch {
      return null;
    }
  }

  async executeControl(action: MediaAction): Promise<boolean> {
    const endpoint =
      action === 'next' ? '/api/v1/next' : action === 'previous' ? '/api/v1/previous' : '/api/v1/toggle-play';
    try {
      const res = await loopbackHttpJson({
        port: this.port,
        method: 'POST',
        path: endpoint,
        bearerToken: this.token,
        timeoutMs: this.timeoutMs,
      });
      return res.status >= 200 && res.status < 300;
    } catch {
      return false;
    }
  }
}

// ============================================================================
// Adapter 3: Linux MPRIS (`playerctl`) — universal for Linux desktop users
// ============================================================================

export class LinuxMprisProvider implements DesktopMediaProvider {
  public readonly id = 'playerctl' as const;
  public readonly displayName = 'Linux MPRIS (playerctl)';

  constructor(private readonly runner: CommandRunner = defaultCommandRunner) {}

  async readNowPlaying(): Promise<MacMediaSnapshot | null> {
    if (process.platform !== 'linux') return null;
    try {
      const { stdout } = await this.runner(
        'playerctl',
        [
          'metadata',
          '--format',
          '{{status}}|||{{playerName}}|||{{mpris:trackid}}|||{{title}}|||{{artist}}|||{{album}}|||{{mpris:length}}|||{{position}}|||{{mpris:artUrl}}',
        ],
        1_200,
      );
      const trimmed = stdout.trim();
      if (!trimmed) return null;
      const [statusRaw, playerRaw, trackIdRaw, titleRaw, artistRaw, albumRaw, lenUsRaw, posUsRaw, artUrlRaw] =
        trimmed.split('|||');
      const isPlaying = (statusRaw ?? '').trim().toLowerCase() === 'playing';
      const title = sanitizeText(titleRaw);
      const artist = cleanYouTubeArtist(artistRaw);
      if (!title && !isPlaying) return null;

      const durationSec = Math.max(0, Math.round((Number(lenUsRaw) || 0) / 1_000_000));
      const elapsedSec = Math.max(0, Math.round((Number(posUsRaw) || 0) / 1_000_000));
      const sourceLabel = sanitizeText(playerRaw, 32) ?? 'Desktop Media';
      const artworkUrl = artUrlRaw && /^https?:\/\//i.test(artUrlRaw.trim()) ? artUrlRaw.trim() : null;

      return {
        isPlaying,
        mediaType: 'music',
        trackId: sanitizeText(trackIdRaw, 96) ?? (title ? `mpris_${title}_${artist ?? ''}` : null),
        albumId: sanitizeText(albumRaw),
        title,
        artist,
        durationSec,
        elapsedSec,
        provider: 'playerctl',
        sourceLabel,
        artworkUrl,
      };
    } catch {
      return null;
    }
  }

  async executeControl(action: MediaAction): Promise<boolean> {
    if (process.platform !== 'linux') return false;
    const sub = action === 'next' ? 'next' : action === 'previous' ? 'previous' : 'play-pause';
    try {
      await this.runner('playerctl', [sub], 1_200);
      return true;
    } catch {
      return false;
    }
  }
}

// ============================================================================
// Universal Auto-Discovering Media Manager (Works for ANYONE out of the box)
// ============================================================================

export class UniversalMediaManager {
  public readonly ytmd: YTMDesktop2Provider;
  public readonly pear: PearDesktopProvider;
  public readonly mpris: LinuxMprisProvider;
  private readonly runner: CommandRunner;

  private activeOwner: MacMediaSnapshot['provider'] = 'none';
  private lastDirectApiSnapshot: MacMediaSnapshot | null = null;
  private lastDirectApiAtMs = 0;

  constructor(options: UniversalMediaManagerOptions = {}) {
    this.runner = options.commandRunner ?? defaultCommandRunner;
    this.ytmd = new YTMDesktop2Provider({ ...(options.ytmd ?? {}), onLog: options.onLog });
    this.pear = new PearDesktopProvider(options.pear);
    this.mpris = new LinuxMprisProvider(this.runner);
  }

  /**
   * Probes direct local player APIs (YTMDesktop2 :13091, Pear Desktop :26538) in parallel.
   * Returns null silently when neither desktop app API is active.
   */
  async pollDirectApiPlayers(): Promise<MacMediaSnapshot | null> {
    const [ytmdSnap, pearSnap] = await Promise.all([this.ytmd.readNowPlaying(), this.pear.readNowPlaying()]);
    const chosen =
      ytmdSnap?.isPlaying
        ? ytmdSnap
        : pearSnap?.isPlaying
          ? pearSnap
          : ytmdSnap ?? pearSnap ?? null;

    if (chosen) {
      this.lastDirectApiSnapshot = chosen;
      this.lastDirectApiAtMs = Date.now();
      this.activeOwner = chosen.provider;
    }
    return chosen;
  }

  /**
   * Universal read across ALL supported players:
   *  1. Direct desktop music APIs (YTMDesktop2 / Pear Desktop) when actively playing
   *  2. Universal OS Now Playing (macOS media-control + Spotify/Apple Music AppleScript, or Linux MPRIS)
   *  3. Most recent paused player so 1-tap Resume stays ready
   */
  async readBestNowPlaying(): Promise<MacMediaSnapshot> {
    const [directSnap, osSnap] = await Promise.all([
      this.pollDirectApiPlayers(),
      process.platform === 'linux' ? this.mpris.readNowPlaying() : readMacNowPlaying(this.runner),
    ]);

    if (directSnap?.isPlaying) {
      this.activeOwner = directSnap.provider;
      return directSnap;
    }
    if (osSnap && osSnap.isPlaying) {
      this.activeOwner = osSnap.provider;
      return osSnap;
    }
    if (directSnap) {
      this.activeOwner = directSnap.provider;
      return directSnap;
    }
    if (osSnap && osSnap.title) {
      this.activeOwner = osSnap.provider;
      return osSnap;
    }

    this.activeOwner = 'none';
    return {
      isPlaying: false,
      mediaType: 'unknown',
      trackId: null,
      albumId: null,
      title: null,
      artist: null,
      durationSec: 0,
      elapsedSec: 0,
      provider: 'none',
    };
  }

  /**
   * Reconciles a push update from macOS `media-control stream` against fresh direct API state
   * so direct API metadata (cleaned YouTube Music artist, exact videoId) isn't overwritten by generic Electron/browser tags.
   */
  reconcileOsStreamUpdate(osSnap: MacMediaSnapshot): MacMediaSnapshot {
    const directFresh =
      this.lastDirectApiSnapshot &&
      Date.now() - this.lastDirectApiAtMs < 6_000 &&
      this.lastDirectApiSnapshot.isPlaying;

    if (directFresh && osSnap.isPlaying) {
      // Keep direct API track when same title or when OS reports generic Electron/YouTube Music wrapper
      const sameTitle =
        osSnap.title &&
        this.lastDirectApiSnapshot!.title &&
        osSnap.title.toLowerCase() === this.lastDirectApiSnapshot!.title.toLowerCase();
      if (sameTitle) {
        return {
          ...this.lastDirectApiSnapshot!,
          elapsedSec: osSnap.elapsedSec || this.lastDirectApiSnapshot!.elapsedSec,
        };
      }
    }

    if (osSnap.isPlaying || osSnap.title) {
      this.activeOwner = osSnap.provider;
    }
    return osSnap;
  }

  /**
   * Executes playback controls (`next`, `previous`, `play_pause`) against the active player first
   * (e.g. direct YTMDesktop2 API so skipping YT Music never misfires on a browser video),
   * then gracefully cascades through universal OS controls.
   */
  async executeControl(action: MediaAction): Promise<MacMediaControlResult> {
    if (this.activeOwner === 'ytmdesktop2') {
      if (await this.ytmd.executeControl(action)) {
        return { ok: true, action, backend: 'ytmdesktop2' };
      }
    } else if (this.activeOwner === 'pear-desktop') {
      if (await this.pear.executeControl(action)) {
        return { ok: true, action, backend: 'pear-desktop' };
      }
    }

    // Even if OS stream was last seen, prefer direct desktop music API if it's currently playing!
    const directSnap = await this.pollDirectApiPlayers();
    if (directSnap?.isPlaying) {
      if (directSnap.provider === 'ytmdesktop2' && (await this.ytmd.executeControl(action))) {
        return { ok: true, action, backend: 'ytmdesktop2' };
      }
      if (directSnap.provider === 'pear-desktop' && (await this.pear.executeControl(action))) {
        return { ok: true, action, backend: 'pear-desktop' };
      }
    }

    if (process.platform === 'linux') {
      if (await this.mpris.executeControl(action)) {
        return { ok: true, action, backend: 'playerctl' };
      }
    }

    const macRes = await executeMacMediaControl(action, this.runner);
    if (macRes.ok) return macRes;

    // Final fallback: paused direct desktop player (e.g., 1-tap Resume when YTMDesktop2 is paused)
    if (directSnap?.provider === 'ytmdesktop2' && (await this.ytmd.executeControl(action))) {
      return { ok: true, action, backend: 'ytmdesktop2' };
    }
    if (directSnap?.provider === 'pear-desktop' && (await this.pear.executeControl(action))) {
      return { ok: true, action, backend: 'pear-desktop' };
    }

    return macRes;
  }
}
