#!/usr/bin/env node
import { ContextOSDesktopAgent } from './agent.js';
import { MacNotificationsWatcher } from './macNotificationsBridge.js';
import { pairYTMDesktop2 } from './mediaProviders.js';

function deriveRelayHttpBase(relayWsUrl: string): string {
  const parsed = new URL(relayWsUrl);
  parsed.protocol = parsed.protocol === 'wss:' ? 'https:' : 'http:';
  const cleanPath = parsed.pathname.replace(/\/ws\/?$/, '').replace(/\/+$/, '');
  return `${parsed.origin}${cleanPath}`;
}

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

async function main(): Promise<void> {
  const relayUrl = parseArg('--relay') ?? process.env.CONTEXTOS_RELAY_URL ?? 'ws://127.0.0.1:8787/ws';
  const hostId = parseArg('--host-id') ?? process.env.CONTEXTOS_HOST_ID;
  const hostName = parseArg('--host-name') ?? process.env.CONTEXTOS_HOST_NAME;
  const triggerPortRaw = parseArg('--trigger-port') ?? process.env.CONTEXTOS_TRIGGER_PORT ?? '8791';
  const triggerPort = Number.isFinite(Number(triggerPortRaw)) ? Number(triggerPortRaw) : 8791;
  const autoPaste = hasFlag('--auto-paste') || process.env.CONTEXTOS_AUTO_PASTE === '1';
  const watchNotifications = hasFlag('--watch-notifications');
  const whisperModelPath = parseArg('--whisper-model') ?? process.env.CONTEXTOS_WHISPER_MODEL;
  const authToken = parseArg('--token') ?? process.env.CONTEXTOS_AUTH_TOKEN;
  const ytmdTokenFile = parseArg('--ytmd-token-file') ?? process.env.CONTEXTOS_YTMD_TOKEN_FILE;
  const ytmdPortRaw = parseArg('--ytmd-port') ?? process.env.CONTEXTOS_YTMD_PORT;
  const ytmdPort = ytmdPortRaw && Number.isInteger(Number(ytmdPortRaw)) ? Number(ytmdPortRaw) : undefined;

  if (hasFlag('--pair-ytmd')) {
    const res = await pairYTMDesktop2({
      port: ytmdPort,
      tokenFile: ytmdTokenFile,
      onLog: (msg) => console.log(msg),
    });
    if (!res.ok) {
      console.error(`[YTMDesktop2] Pairing failed: ${res.error}`);
      process.exit(1);
    }
    process.exit(0);
  }

  const agent = new ContextOSDesktopAgent({
    relayUrl,
    hostId,
    hostName,
    triggerPort,
    autoPaste,
    whisperModelPath,
    authToken,
    ytmd: { port: ytmdPort, tokenFile: ytmdTokenFile },
    onLog: (msg) => console.log(msg),
  });

  const status = await agent.start();

  let notificationsWatcher: MacNotificationsWatcher | null = null;
  if (watchNotifications) {
    const relayHttpBase = deriveRelayHttpBase(relayUrl);
    notificationsWatcher = new MacNotificationsWatcher({
      onLog: (msg) => console.log(msg),
      onNotification: async (rec) => {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (authToken) {
          headers.Authorization = `Bearer ${authToken}`;
        }
        try {
          const res = await fetch(`${relayHttpBase}/api/context/intake`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              app: rec.appName,
              source: rec.isFromIphone ? 'iphone-mirroring' : 'macos',
              title: rec.title || rec.appName,
              body: [rec.subtitle, rec.body].filter(Boolean).join(' - '),
            }),
            signal: AbortSignal.timeout(4_000),
          });
          if (!res.ok) {
            console.log(`[DesktopAgent] Notification intake HTTP ${res.status} (${rec.appName})`);
          }
        } catch {
          // Stay strictly graceful if relay HTTP intake is momentarily unreachable
        }
      },
    });
    await notificationsWatcher.start();
  }

  console.log('──────────────────────────────────────────────────────────');
  console.log(' Even ContextOS — Desktop Continuity & Mic Handoff Agent');
  console.log('──────────────────────────────────────────────────────────');
  console.log(` Host ID:          ${status.hostId} (${status.hostName})`);
  console.log(` Relay WS:         ${status.relayUrl}`);
  console.log(` Dictate Endpoint: POST ${status.triggerUrl}`);
  console.log(` Whisper Backend:  ${status.mic.whisperBackend}`);
  console.log(` Auto-Paste Guard: ${autoPaste ? 'ENABLED (blocked on lock/password apps)' : 'CLIPBOARD ONLY (pass --auto-paste to enable)'}`);
  console.log(
    ` Notif Mirror:     ${watchNotifications ? (notificationsWatcher?.isUnavailable ? 'UNAVAILABLE (no Full Disk Access)' : 'ENABLED (read-only opt-in)') : 'OFF (pass --watch-notifications to enable)'}`,
  );
  if (process.stdin.isTTY) {
    console.log(' Controls:         [Space / Enter] Toggle G2 Dictation | [Esc] Cancel | [s] Status | [q] Quit');
  }
  console.log('──────────────────────────────────────────────────────────');

  let shuttingDown = false;
  const shutdown = async (sig: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (process.stdin.isTTY) {
      try {
        process.stdin.setRawMode(false);
      } catch {
        // ignore
      }
      process.stdin.pause();
    }
    console.log(`\n[DesktopAgent] Received ${sig}, shutting down cleanly...`);
    notificationsWatcher?.stop();
    await agent.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  // Interactive keyboard trigger (`Space` / `Enter` toggles G2 mic dictation!)
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (key: string) => {
      if (key === '\u0003' || key === 'q' || key === 'Q') {
        void shutdown('KEY_EXIT');
        return;
      }
      if (key === ' ' || key === '\r' || key === '\n') {
        void agent.toggleDictation().then((res) => {
          if (res.error) {
            console.log(`[Mic] Cannot toggle dictation: ${res.error}`);
          } else if (res.action === 'started') {
            console.log(`[Mic] Requested G2 mic dictation (session=${res.sessionId}). Press Space/Enter again to stop.`);
          } else {
            console.log(
              `[Mic] Dictation stopped (session=${res.sessionId}): "${res.result?.finalText ?? ''}"`,
            );
          }
        });
        return;
      }
      if (key === '\u001b') {
        const canceled = agent.cancelDictation('KEY_ESC_CANCELED');
        if (canceled) console.log('[Mic] Dictation canceled.');
        return;
      }
      if (key === 's' || key === 'S') {
        console.log('[Status]', JSON.stringify(agent.getStatus(), null, 2));
      }
    });
  }
}

main().catch((err) => {
  console.error('[DesktopAgent] Fatal error:', err);
  process.exit(1);
});
