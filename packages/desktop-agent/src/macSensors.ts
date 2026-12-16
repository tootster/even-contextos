import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import type { ContinuityMessage, HostPresencePayload } from '@contextos/core';

const execFileAsync = promisify(execFile);

export type CommandRunner = (
  cmd: string,
  args: string[],
  timeoutMs?: number,
) => Promise<{ stdout: string; stderr: string }>;

export interface MacMediaSnapshot {
  isPlaying: boolean;
  mediaType: 'music' | 'podcast' | 'video' | 'unknown';
  trackId: string | null;
  albumId: string | null;
  title: string | null;
  artist: string | null;
  durationSec: number;
  elapsedSec: number;
  provider:
    | 'media-control'
    | 'spotify-applescript'
    | 'music-applescript'
    | 'ytmdesktop2'
    | 'pear-desktop'
    | 'playerctl'
    | 'none';
  sourceLabel?: string | null;
  artworkUrl?: string | null;
  artworkDataBase64?: string | null;
  artworkMimeType?: string | null;
}

export interface MacCallHeuristics {
  micInUse: boolean;
  camInUse: boolean;
  earbudsOutputActive: boolean;
}

export interface MacMediaControlResult {
  ok: boolean;
  action: 'play_pause' | 'next' | 'previous';
  backend:
    | 'media-control'
    | 'applescript-spotify'
    | 'applescript-music'
    | 'ytmdesktop2'
    | 'pear-desktop'
    | 'playerctl'
    | 'noop';
  error?: string;
}

export interface MediaControlStreamHandle {
  active: boolean;
  binaryPath: string | null;
  stop: () => void;
}

export const defaultCommandRunner: CommandRunner = async (cmd, args, timeoutMs = 2_000) => {
  const { stdout, stderr } = await execFileAsync(cmd, args, {
    timeout: timeoutMs,
    maxBuffer: 2 * 1024 * 1024,
  });
  return { stdout: String(stdout ?? ''), stderr: String(stderr ?? '') };
};

let cachedMediaControlBin: string | null | undefined;

export function findMediaControlBinary(): string | null {
  if (cachedMediaControlBin !== undefined) return cachedMediaControlBin;
  if (process.platform !== 'darwin') {
    cachedMediaControlBin = null;
    return null;
  }

  const candidates = [
    '/opt/homebrew/bin/media-control',
    '/usr/local/bin/media-control',
    ...(process.env.PATH ?? '')
      .split(':')
      .filter(Boolean)
      .map((dir) => `${dir}/media-control`),
  ];

  for (const bin of candidates) {
    try {
      fs.accessSync(bin, fs.constants.X_OK);
      cachedMediaControlBin = bin;
      return bin;
    } catch {
      // keep searching
    }
  }
  cachedMediaControlBin = null;
  return null;
}

export function resetMediaControlBinaryCache(): void {
  cachedMediaControlBin = undefined;
}

/** Parses nanoseconds from `ioreg -c IOHIDSystem` output into seconds. */
export function parseHidIdleSeconds(ioregStdout: string): number {
  const match = ioregStdout.match(/"HIDIdleTime"\s*=\s*(\d+)/);
  if (!match) return 0;
  const ns = Number(match[1]);
  if (!Number.isFinite(ns) || ns < 0) return 0;
  return Number((ns / 1_000_000_000).toFixed(1));
}

export async function readMacHidIdleSec(runner: CommandRunner = defaultCommandRunner): Promise<number> {
  if (process.platform !== 'darwin') return 0;
  try {
    const { stdout } = await runner('ioreg', ['-c', 'IOHIDSystem', '-d', '4'], 1_500);
    return parseHidIdleSeconds(stdout);
  } catch {
    return 0;
  }
}

/** Maps a macOS frontmost application name to a ContextOS HostPresencePayload appCategory. */
export function categorizeAppName(appName: string | null | undefined): HostPresencePayload['appCategory'] {
  const name = (appName ?? '').trim().toLowerCase();
  if (!name) return 'other';

  if (
    /(^code$|visual studio code|cursor|xcode|webstorm|intellij|pycharm|goland|rustrover|clion|rider|zed|windsurf|antigravity|sublime text|nova|android studio|neovide|emacs)/i.test(
      name,
    )
  ) {
    return 'ide';
  }
  if (/(terminal|iterm|warp|ghostty|alacritty|kitty|wezterm|hyper|rio)/i.test(name)) {
    return 'terminal';
  }
  if (/(zoom\.us|^zoom$|facetime|microsoft teams|^teams$|slack|discord|webex|around|tuple|loom|skype|meet|gather)/i.test(name)) {
    return 'comms_call';
  }
  if (/(safari|google chrome|^chrome$|arc|firefox|brave|microsoft edge|zen|dia|orion|vivaldi|opera|chromium)/i.test(name)) {
    return 'browser';
  }
  if (/(spotify|^music$|^tv$|vlc|iina|quicktime|podcasts|plex|netflix|youtube|mpv|infuse)/i.test(name)) {
    return 'media';
  }
  return 'other';
}

export async function readMacFrontmostInfo(
  runner: CommandRunner = defaultCommandRunner,
): Promise<{ frontmostApp: string; appCategory: HostPresencePayload['appCategory']; screenLocked: boolean; fullScreenMedia: boolean }> {
  if (process.platform !== 'darwin') {
    return {
      frontmostApp: 'Desktop',
      appCategory: 'other',
      screenLocked: false,
      fullScreenMedia: false,
    };
  }

  let frontmostApp = '';
  let fullScreen = false;

  try {
    const script = [
      'tell application "System Events"',
      '  set p to first application process whose frontmost is true',
      '  set appName to name of p',
      '  set isFS to false',
      '  try',
      '    if (count of windows of p) > 0 then',
      '      set isFS to value of attribute "AXFullScreen" of window 1 of p',
      '    end if',
      '  end try',
      '  return appName & "|||" & (isFS as text)',
      'end tell',
    ].join('\n');
    const { stdout } = await runner('osascript', ['-e', script], 1_500);
    const trimmed = stdout.trim();
    const [namePart, fsPart] = trimmed.split('|||');
    frontmostApp = (namePart ?? '').trim();
    fullScreen = (fsPart ?? '').trim().toLowerCase() === 'true';
  } catch {
    frontmostApp = '';
  }

  let screenLocked = /^(loginwindow|screensaverengine|lockscreen)$/i.test(frontmostApp);
  if (!screenLocked) {
    try {
      const { stdout } = await runner('ioreg', ['-n', 'Root', '-d1'], 1_000);
      if (/CGSSessionScreenIsLocked\s*=\s*(Yes|1|true)/i.test(stdout)) {
        screenLocked = true;
      }
    } catch {
      // ignore ioreg check errors
    }
  }

  const appCategory = categorizeAppName(frontmostApp);
  const fullScreenMedia = fullScreen && (appCategory === 'media' || appCategory === 'browser');

  return {
    frontmostApp: frontmostApp || 'Unknown',
    appCategory,
    screenLocked,
    fullScreenMedia,
  };
}

/**
 * Parses `pmset -g assertions` to detect active microphone input, camera capture, and earbud audio output
 * with zero TCC prompts on macOS 15.4–26.
 */
export function parsePmsetAssertions(pmsetStdout: string, frontmostApp = ''): MacCallHeuristics {
  // Only flag an active call when an actual voice/video conferencing process holds an assertion —
  // never treat always-on virtual audio routers (dotwave, AudioDriverPluginDevice, BlackHole, Loopback)
  // or generic `coreaudiod` `Resources: audio-in` taps as an in-progress conversation!
  const micInUse =
    /(avconferenced|CptHost|zoom\.us|FaceTime|Microsoft Teams|MSTeams|Cisco Webex|Webex|Discord|Slack Helper)[^\n]*(PreventUserIdleSystemSleep|PreventUserIdleDisplaySleep|audio-in)/i.test(
      pmsetStdout,
    ) || /^(facetime|zoom\.us|microsoft teams|webex)$/i.test(frontmostApp.trim());

  const camInUse =
    /(VDCAssistant|AppleH\d+Cam|AppleCamera|camera-in|avconferenced)/i.test(pmsetStdout) ||
    /^(facetime|zoom\.us)$/i.test(frontmostApp.trim());

  const earbudsOutputActive = /audio-out[^\n]*(airpods|beats|headphone|buds|wh-1000|bose|earpods)/i.test(pmsetStdout);

  return { micInUse, camInUse, earbudsOutputActive };
}

export async function readMacCallHeuristics(
  frontmostApp = '',
  runner: CommandRunner = defaultCommandRunner,
): Promise<MacCallHeuristics> {
  if (process.platform !== 'darwin') {
    return { micInUse: false, camInUse: false, earbudsOutputActive: false };
  }
  try {
    const { stdout } = await runner('pmset', ['-g', 'assertions'], 1_500);
    return parsePmsetAssertions(stdout, frontmostApp);
  } catch {
    const isDirectCallApp = /^(facetime|zoom\.us)$/i.test(frontmostApp.trim());
    return { micInUse: isDirectCallApp, camInUse: isDirectCallApp, earbudsOutputActive: false };
  }
}

/** Parses JSON emitted by `media-control get` or `media-control stream` (macOS 15.4–26). */
export function parseMediaControlJson(rawJson: string): MacMediaSnapshot | null {
  const trimmed = rawJson.trim();
  if (!trimmed || trimmed === 'null' || trimmed === '{}') return null;

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return null;
  }

  const p =
    typeof parsed.payload === 'object' && parsed.payload !== null
      ? (parsed.payload as Record<string, unknown>)
      : parsed;

  const title = typeof p.title === 'string' && p.title.trim() ? p.title.trim() : null;
  const artist = typeof p.artist === 'string' && p.artist.trim() ? p.artist.trim() : null;
  const album = typeof p.album === 'string' && p.album.trim() ? p.album.trim() : null;
  const bundleId = typeof p.bundleIdentifier === 'string' ? p.bundleIdentifier.toLowerCase() : '';

  const playbackRate = typeof p.playbackRate === 'number' ? p.playbackRate : undefined;
  const isPlaying =
    typeof p.playing === 'boolean'
      ? p.playing
      : playbackRate !== undefined
        ? playbackRate > 0
        : false;

  const durationSec =
    typeof p.duration === 'number' && Number.isFinite(p.duration) ? Math.max(0, Math.round(p.duration)) : 0;
  const elapsedSec =
    typeof p.elapsedTime === 'number' && Number.isFinite(p.elapsedTime)
      ? Math.max(0, Math.round(p.elapsedTime))
      : 0;

  if (!title && !isPlaying) return null;

  let mediaType: MacMediaSnapshot['mediaType'] = 'music';
  const combinedMeta = `${title ?? ''} ${artist ?? ''} ${album ?? ''}`.toLowerCase();
  const isYouTubeMusic =
    bundleId.includes('youtube-music') ||
    bundleId.includes('youtubemusic') ||
    bundleId.includes('pear-desktop') ||
    bundleId.includes('chrome.app') ||
    combinedMeta.includes('youtube music') ||
    (Boolean(artist) && (Boolean(album) || (durationSec > 45 && durationSec <= 720)));

  if (bundleId.includes('podcast') || bundleId.includes('overcast')) {
    mediaType = 'podcast';
  } else if (
    !isYouTubeMusic &&
    (bundleId.includes('vlc') ||
      bundleId.includes('iina') ||
      bundleId.includes('quicktime') ||
      bundleId.includes('tv') ||
      ((bundleId.includes('chrome') || bundleId.includes('safari') || bundleId.includes('arc')) &&
        /youtube|netflix|twitch|vimeo/i.test(`${title ?? ''} ${artist ?? ''}`)))
  ) {
    mediaType = 'video';
  }

  const trackId =
    typeof p.contentItemIdentifier === 'string' && p.contentItemIdentifier
      ? p.contentItemIdentifier
      : title
        ? `mc_${bundleId || 'mac'}_${title}_${artist ?? ''}`
        : null;

  const artworkDataBase64 =
    typeof p.artworkData === 'string' && p.artworkData.length > 32 && p.artworkData.length <= 750_000
      ? p.artworkData.trim()
      : null;
  const artworkMimeType =
    typeof p.artworkMimeType === 'string' && p.artworkMimeType.startsWith('image/')
      ? p.artworkMimeType.trim()
      : artworkDataBase64
        ? 'image/jpeg'
        : null;

  const sourceLabel = bundleId.includes('spotify')
    ? 'Spotify'
    : bundleId === 'com.apple.music'
      ? 'Apple Music'
      : bundleId.includes('podcast')
        ? 'Podcasts'
        : isYouTubeMusic
          ? 'YouTube Music'
          : bundleId.includes('tidal')
            ? 'TIDAL'
            : null;

  return {
    isPlaying,
    mediaType,
    trackId,
    albumId: album,
    title,
    artist,
    durationSec,
    elapsedSec,
    provider: 'media-control',
    sourceLabel,
    artworkDataBase64,
    artworkMimeType,
  };
}

async function readAppleScriptPlayer(
  app: 'Spotify' | 'Music',
  runner: CommandRunner,
): Promise<MacMediaSnapshot | null> {
  const script =
    app === 'Spotify'
      ? [
          'if application "Spotify" is running then',
          '  tell application "Spotify"',
          '    set st to (player state as string)',
          '    if st is "playing" or st is "paused" then',
          '      return st & "|||" & (id of current track) & "|||" & (name of current track) & "|||" & (artist of current track) & "|||" & (album of current track) & "|||" & ((duration of current track) / 1000) & "|||" & (player position)',
          '    end if',
          '  end tell',
          'end if',
          'return ""',
        ].join('\n')
      : [
          'if application "Music" is running then',
          '  tell application "Music"',
          '    set st to (player state as string)',
          '    if st is "playing" or st is "paused" then',
          '      return st & "|||" & (persistent ID of current track) & "|||" & (name of current track) & "|||" & (artist of current track) & "|||" & (album of current track) & "|||" & (duration of current track) & "|||" & (player position)',
          '    end if',
          '  end tell',
          'end if',
          'return ""',
        ].join('\n');

  try {
    const { stdout } = await runner('osascript', ['-e', script], 1_800);
    const trimmed = stdout.trim();
    if (!trimmed) return null;
    const [stateRaw, trackId, title, artist, album, durRaw, posRaw] = trimmed.split('|||');
    const isPlaying = (stateRaw ?? '').trim().toLowerCase() === 'playing';
    return {
      isPlaying,
      mediaType: 'music',
      trackId: trackId?.trim() || null,
      albumId: album?.trim() || null,
      title: title?.trim() || null,
      artist: artist?.trim() || null,
      durationSec: Math.max(0, Math.round(Number(durRaw) || 0)),
      elapsedSec: Math.max(0, Math.round(Number(posRaw) || 0)),
      provider: app === 'Spotify' ? 'spotify-applescript' : 'music-applescript',
      sourceLabel: app === 'Spotify' ? 'Spotify' : 'Apple Music',
    };
  } catch {
    return null;
  }
}

/**
 * Reads universal Mac Now Playing:
 *  1. Primary: `media-control get` (works on macOS 15.4–26 Tahoe across Spotify, Music, Chrome, Safari, Arc, VLC).
 *  2. Fallback: AppleScript against running Spotify / Apple Music apps (100% public, never launches closed apps).
 */
export async function readMacNowPlaying(runner: CommandRunner = defaultCommandRunner): Promise<MacMediaSnapshot> {
  if (process.platform !== 'darwin') {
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

  const mcBin = findMediaControlBinary();
  if (mcBin) {
    try {
      const { stdout } = await runner(mcBin, ['get'], 1_500);
      const parsed = parseMediaControlJson(stdout);
      if (parsed) return parsed;
    } catch {
      // fall through cleanly to AppleScript fallback
    }
  }

  const spotify = await readAppleScriptPlayer('Spotify', runner);
  if (spotify && spotify.isPlaying) return spotify;

  const music = await readAppleScriptPlayer('Music', runner);
  if (music && music.isPlaying) return music;

  return (
    spotify ??
    music ?? {
      isPlaying: false,
      mediaType: 'unknown',
      trackId: null,
      albumId: null,
      title: null,
      artist: null,
      durationSec: 0,
      elapsedSec: 0,
      provider: 'none',
    }
  );
}

/**
 * Starts a low-latency (~50ms) `media-control stream` child process if installed on macOS 15.4–26.
 * Falls back cleanly (`active: false`) if `media-control` is unavailable.
 */
export function startMediaControlStream(
  onUpdate: (snapshot: MacMediaSnapshot) => void,
  onExit?: (code: number | null) => void,
): MediaControlStreamHandle {
  const bin = findMediaControlBinary();
  if (!bin) {
    return { active: false, binaryPath: null, stop: () => {} };
  }

  let child: ChildProcess | null = null;
  try {
    child = spawn(bin, ['stream'], { stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return { active: false, binaryPath: bin, stop: () => {} };
  }

  let buffer = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8');
    let nlIdx = buffer.indexOf('\n');
    while (nlIdx >= 0) {
      const line = buffer.slice(0, nlIdx).trim();
      buffer = buffer.slice(nlIdx + 1);
      if (line) {
        const snap = parseMediaControlJson(line);
        if (snap) onUpdate(snap);
      }
      nlIdx = buffer.indexOf('\n');
    }
  });

  child.on('exit', (code) => {
    child = null;
    onExit?.(code);
  });

  child.on('error', () => {
    child = null;
    onExit?.(-1);
  });

  return {
    active: true,
    binaryPath: bin,
    stop: () => {
      if (child && !child.killed) {
        child.kill('SIGTERM');
        child = null;
      }
    },
  };
}

/**
 * Executes inbound `MEDIA_CONTROL_CMD` (`next`, `previous`, `play_pause`) via `media-control`
 * with automatic AppleScript fallback for Spotify / Apple Music.
 */
export async function executeMacMediaControl(
  action: 'play_pause' | 'next' | 'previous',
  runner: CommandRunner = defaultCommandRunner,
): Promise<MacMediaControlResult> {
  if (process.platform !== 'darwin') {
    return { ok: false, action, backend: 'noop', error: 'Not running on macOS' };
  }

  const mcBin = findMediaControlBinary();
  if (mcBin) {
    const subCmd =
      action === 'next' ? 'next-track' : action === 'previous' ? 'previous-track' : 'toggle-play-pause';
    try {
      await runner(mcBin, [subCmd], 1_500);
      return { ok: true, action, backend: 'media-control' };
    } catch {
      // fall through to AppleScript
    }
  }

  const asVerb = action === 'next' ? 'next track' : action === 'previous' ? 'previous track' : 'playpause';

  for (const app of ['Spotify', 'Music'] as const) {
    try {
      const script = [
        `if application "${app}" is running then`,
        `  tell application "${app}" to ${asVerb}`,
        '  return "OK"',
        'end if',
        'return ""',
      ].join('\n');
      const { stdout } = await runner('osascript', ['-e', script], 1_800);
      if (stdout.trim() === 'OK') {
        return {
          ok: true,
          action,
          backend: app === 'Spotify' ? 'applescript-spotify' : 'applescript-music',
        };
      }
    } catch {
      // try next player
    }
  }

  return { ok: false, action, backend: 'noop', error: 'No active media player handled command' };
}

export async function readMacPresenceHeartbeat(
  hostId: string,
  hostName: string,
  nowMs = Date.now(),
  runner: CommandRunner = defaultCommandRunner,
): Promise<{
  heartbeat: Extract<ContinuityMessage, { type: 'PRESENCE_HEARTBEAT' }>;
  earbudsOutputActive: boolean;
}> {
  const [hidIdleSec, frontInfo] = await Promise.all([
    readMacHidIdleSec(runner),
    readMacFrontmostInfo(runner),
  ]);
  const callHeuristics = await readMacCallHeuristics(frontInfo.frontmostApp, runner);
  const osKind: 'macos' | 'windows' | 'linux' =
    process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux';

  return {
    heartbeat: {
      type: 'PRESENCE_HEARTBEAT',
      hostId,
      hostName,
      os: osKind,
      observedAtMs: nowMs,
      screenLocked: frontInfo.screenLocked,
      hidIdleSec,
      appCategory: frontInfo.appCategory,
      frontmostApp: frontInfo.frontmostApp,
      micInUse: callHeuristics.micInUse,
      camInUse: callHeuristics.camInUse,
      fullScreenMedia: frontInfo.fullScreenMedia,
      proximityOk: !frontInfo.screenLocked,
    },
    earbudsOutputActive: callHeuristics.earbudsOutputActive,
  };
}
