import os from 'node:os';
import { WebSocket } from 'ws';
import type { ContinuityMessage } from '@contextos/core';
import {
  readMacPresenceHeartbeat,
  startMediaControlStream,
  type CommandRunner,
  type MacMediaSnapshot,
  type MediaControlStreamHandle,
} from './macSensors.js';
import {
  UniversalMediaManager,
  type PearDesktopOptions,
  type YTMDesktop2Options,
} from './mediaProviders.js';
import { MacMessagesBridge, readMacCalendarEvents } from './messagesBridge.js';
import {
  MacMicReceiver,
  type DictationCommitResult,
  type MicReceiverStatus,
} from './micReceiver.js';

export interface DesktopAgentOptions {
  relayUrl?: string;
  hostId?: string;
  hostName?: string;
  triggerPort?: number;
  triggerHost?: string;
  autoPaste?: boolean;
  whisperModelPath?: string;
  presenceIntervalMs?: number;
  mediaIntervalMs?: number;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  authToken?: string;
  ytmd?: YTMDesktop2Options;
  pear?: PearDesktopOptions;
  commandRunner?: CommandRunner;
  clipboardWriter?: (text: string) => Promise<boolean>;
  onLog?: (msg: string) => void;
  onTranscriptCommitted?: (result: DictationCommitResult) => void;
}

export interface DesktopAgentStatus {
  hostId: string;
  hostName: string;
  relayUrl: string;
  connected: boolean;
  triggerUrl: string | null;
  mediaStreamActive: boolean;
  lastHeartbeatAtMs: number | null;
  lastMediaSnapshot: MacMediaSnapshot | null;
  mic: MicReceiverStatus;
}

export class ContextOSDesktopAgent {
  public readonly hostId: string;
  public readonly hostName: string;
  public readonly relayUrl: string;
  public readonly micReceiver: MacMicReceiver;

  private readonly presenceIntervalMs: number;
  private readonly mediaIntervalMs: number;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly authToken?: string;
  private readonly commandRunner?: CommandRunner;
  private readonly onLog: (msg: string) => void;
  public readonly mediaManager: UniversalMediaManager;
  public readonly messagesBridge: MacMessagesBridge;

  private ws: WebSocket | null = null;
  private running = false;
  private connected = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private presenceTimer: ReturnType<typeof setInterval> | null = null;
  private mediaTimer: ReturnType<typeof setInterval> | null = null;
  private messagesTimer: ReturnType<typeof setInterval> | null = null;
  private calendarTimer: ReturnType<typeof setInterval> | null = null;
  private mediaStream: MediaControlStreamHandle | null = null;

  private lastHeartbeatAtMs: number | null = null;
  private lastEarbudsActive = false;
  private lastMediaSnapshot: MacMediaSnapshot | null = null;
  private lastMediaKey = '';
  private lastUserControlAtMs = 0;

  constructor(options: DesktopAgentOptions = {}) {
    const cleanHost = os.hostname().split('.')[0]?.trim() || 'Mac';
    this.hostName = options.hostName ?? cleanHost;
    this.hostId =
      options.hostId ??
      `mac-${cleanHost.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}`;
    this.relayUrl = options.relayUrl ?? 'ws://127.0.0.1:8787/ws';
    this.presenceIntervalMs = options.presenceIntervalMs ?? 3_000;
    this.mediaIntervalMs = options.mediaIntervalMs ?? 2_500;
    this.reconnectBaseMs = options.reconnectBaseMs ?? 1_000;
    this.reconnectMaxMs = options.reconnectMaxMs ?? 30_000;
    this.authToken = options.authToken;
    this.commandRunner = options.commandRunner;
    this.onLog = options.onLog ?? (() => {});
    this.mediaManager = new UniversalMediaManager({
      commandRunner: this.commandRunner,
      ytmd: options.ytmd,
      pear: options.pear,
      onLog: this.onLog,
    });
    this.messagesBridge = new MacMessagesBridge({
      commandRunner: this.commandRunner,
      onLog: this.onLog,
    });

    this.micReceiver = new MacMicReceiver({
      hostId: this.hostId,
      triggerHost: options.triggerHost ?? '127.0.0.1',
      triggerPort: options.triggerPort ?? 8791,
      autoPaste: options.autoPaste ?? false,
      whisperModelPath: options.whisperModelPath,
      commandRunner: this.commandRunner,
      clipboardWriter: options.clipboardWriter,
      sendContinuity: (msg) => this.sendJson(msg),
      onTranscriptCommitted: (res) => {
        this.onLog(
          `[Mic] Committed (${res.source}): "${res.finalText}" [copied=${res.copied}, pasted=${res.pasted}]`,
        );
        options.onTranscriptCommitted?.(res);
      },
      onStateChange: (st) => {
        if (st.lastError && st.phase === 'IDLE') {
          this.onLog(`[Mic] Idle (lastError=${st.lastError})`);
        }
      },
    });
  }

  async start(): Promise<DesktopAgentStatus> {
    if (this.running) return this.getStatus();
    this.running = true;

    const triggerUrl = await this.micReceiver.startTriggerServer();
    this.onLog(`[DesktopAgent] Local dictation trigger ready: POST ${triggerUrl}`);

    // Prefer macOS 15.4–26 `media-control stream` for instant OS media updates AND
    // always run a light background poll for direct desktop player APIs (YTMDesktop2 / Pear Desktop / Linux MPRIS).
    this.mediaStream = startMediaControlStream(
      (snap) => this.publishMediaSnapshot(this.mediaManager.reconcileOsStreamUpdate(snap), false),
      () => {
        if (this.running && !this.mediaTimer) {
          this.startMediaPollLoop();
        }
      },
    );

    if (this.mediaStream.active) {
      this.onLog(`[DesktopAgent] Live media stream active via ${this.mediaStream.binaryPath} (+ auto-detect YTMDesktop2/Pear API)`);
    } else {
      this.onLog('[DesktopAgent] Using universal media polling (YTMDesktop2 / Pear Desktop / OS Now Playing)');
    }
    this.startMediaPollLoop();

    this.presenceTimer = setInterval(() => {
      void this.pollAndSendPresence();
    }, this.presenceIntervalMs);
    this.presenceTimer.unref?.();

    void this.messagesBridge.initWatermark();
    this.messagesTimer = setInterval(() => {
      void this.pollAndSendIncomingMessages();
    }, 2_500);
    this.messagesTimer.unref?.();

    this.calendarTimer = setInterval(() => {
      void this.pollAndSendCalendar();
    }, 120_000);
    this.calendarTimer.unref?.();

    this.connectWebSocket();
    return this.getStatus();
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.presenceTimer) {
      clearInterval(this.presenceTimer);
      this.presenceTimer = null;
    }
    if (this.mediaTimer) {
      clearInterval(this.mediaTimer);
      this.mediaTimer = null;
    }
    if (this.messagesTimer) {
      clearInterval(this.messagesTimer);
      this.messagesTimer = null;
    }
    if (this.calendarTimer) {
      clearInterval(this.calendarTimer);
      this.calendarTimer = null;
    }
    if (this.mediaStream) {
      this.mediaStream.stop();
      this.mediaStream = null;
    }

    if (this.ws) {
      try {
        this.ws.close(1000, 'Desktop agent stopping');
      } catch {
        // ignore close errors
      }
      this.ws = null;
    }
    this.connected = false;
    await this.micReceiver.stopTriggerServer();
  }

  getStatus(): DesktopAgentStatus {
    return {
      hostId: this.hostId,
      hostName: this.hostName,
      relayUrl: this.relayUrl,
      connected: this.connected,
      triggerUrl: this.micReceiver.triggerUrl,
      mediaStreamActive: Boolean(this.mediaStream?.active),
      lastHeartbeatAtMs: this.lastHeartbeatAtMs,
      lastMediaSnapshot: this.lastMediaSnapshot,
      mic: this.micReceiver.getStatus(),
    };
  }

  toggleDictation() {
    return this.micReceiver.toggleDictation({ initiator: 'desktop_hotkey' });
  }

  startDictation() {
    return this.micReceiver.startDictation({ initiator: 'desktop_hotkey' });
  }

  stopDictation() {
    return this.micReceiver.stopAndCommitDictation();
  }

  cancelDictation(reason = 'USER_CANCELED') {
    return this.micReceiver.cancelDictation(reason);
  }

  // ---------- WebSocket Connection & Routing ----------

  private connectWebSocket(): void {
    if (!this.running) return;

    const url = new URL(this.relayUrl);
    url.searchParams.set('role', 'desktop_agent');
    url.searchParams.set('hostId', this.hostId);
    url.searchParams.set('hostName', this.hostName);

    const headers: Record<string, string> = {
      'X-ContextOS-Client': 'desktop-agent',
    };
    if (this.authToken) {
      headers.Authorization = `Bearer ${this.authToken}`;
    }

    const ws = new WebSocket(url.toString(), { headers });
    this.ws = ws;

    ws.on('open', () => {
      this.connected = true;
      this.reconnectAttempt = 0;
      this.onLog(`[DesktopAgent] Connected to Relay (${this.relayUrl}) as ${this.hostId}`);

      this.sendJson({
        type: 'HELLO',
        role: 'desktop_agent',
        clientId: this.hostId,
        hostId: this.hostId,
        hostName: this.hostName,
      });

      // Push fresh presence + media + calendar immediately on connect
      void this.pollAndSendPresence();
      void this.pollAndSendMedia(true);
      void this.pollAndSendCalendar();
    });

    ws.on('message', (raw) => {
      const text = typeof raw === 'string' ? raw : raw.toString('utf8');
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return;
      }
      void this.handleRelayMessage(parsed);
    });

    ws.on('close', () => {
      this.connected = false;
      if (this.ws === ws) this.ws = null;
      if (this.running) {
        this.scheduleReconnect();
      }
    });

    ws.on('error', (err) => {
      this.onLog(`[DesktopAgent] Relay WebSocket error: ${err.message}`);
    });
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || !this.running) return;
    const delay = Math.min(
      this.reconnectMaxMs,
      Math.round(this.reconnectBaseMs * Math.pow(2, this.reconnectAttempt)),
    );
    this.reconnectAttempt += 1;
    this.onLog(`[DesktopAgent] Reconnecting to Relay in ${delay}ms...`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectWebSocket();
    }, delay);
  }

  private async handleRelayMessage(msg: unknown): Promise<void> {
    if (typeof msg !== 'object' || msg === null || typeof (msg as { type?: unknown }).type !== 'string') {
      return;
    }
    const typed = msg as ContinuityMessage;

    if (typed.type === 'MESSAGE_REPLY_CMD') {
      if (typed.targetHostId && typed.targetHostId !== this.hostId) return;
      const result = await this.messagesBridge.sendReply({
        handle: typed.handle,
        replyText: typed.replyText,
        channel: typed.channel,
      });
      this.onLog(
        `[DesktopAgent] Text reply to ${typed.sender} -> ${result.ok ? result.backend : result.error ?? 'failed'}`,
      );
      this.sendJson({
        type: 'MESSAGE_REPLY_ACK',
        requestId: typed.requestId,
        messageId: typed.messageId,
        ok: result.ok,
        backend: result.backend,
        error: result.error,
      } satisfies Extract<ContinuityMessage, { type: 'MESSAGE_REPLY_ACK' }>);
      return;
    }

    if (typed.type === 'MEDIA_CONTROL_CMD') {
      if (typed.targetHostId && typed.targetHostId !== this.hostId) return;
      const result = await this.mediaManager.executeControl(typed.action);
      this.lastUserControlAtMs = Date.now();
      this.onLog(
        `[DesktopAgent] Media cmd '${typed.action}' -> ${result.ok ? result.backend : result.error ?? 'failed'}`,
      );
      // Push updated media state shortly after command executes
      setTimeout(() => {
        void this.pollAndSendMedia(true);
      }, 450);
      return;
    }

    if (
      typed.type === 'MIC_HANDOFF_REQ' ||
      typed.type === 'MIC_HANDOFF_ACK' ||
      typed.type === 'MIC_HANDOFF_NACK' ||
      typed.type === 'MIC_PCM_CHUNK' ||
      typed.type === 'MIC_TRANSCRIPT_DELTA' ||
      typed.type === 'MIC_HANDOFF_COMMIT' ||
      typed.type === 'MIC_HANDOFF_CANCEL'
    ) {
      await this.micReceiver.handleInboundMessage(typed);
    }
  }

  private startMediaPollLoop(): void {
    if (this.mediaTimer) return;
    this.mediaTimer = setInterval(() => {
      void this.pollAndSendMedia(false);
    }, this.mediaIntervalMs);
    this.mediaTimer.unref?.();
  }

  private async pollAndSendIncomingMessages(): Promise<void> {
    if (!this.connected) return;
    try {
      const items = await this.messagesBridge.pollNewIncoming();
      for (const item of items) {
        this.sendJson({
          type: 'INCOMING_MESSAGE',
          hostId: this.hostId,
          id: item.id,
          sender: item.sender,
          handle: item.handle,
          body: item.body,
          channel: item.channel,
          receivedAtMs: item.receivedAtMs,
        } satisfies Extract<ContinuityMessage, { type: 'INCOMING_MESSAGE' }>);
      }
    } catch {
      // ignore transient message poll errors
    }
  }

  private async pollAndSendCalendar(): Promise<void> {
    if (!this.connected) return;
    try {
      const events = await readMacCalendarEvents(this.commandRunner, 4);
      const nowMs = Date.now();
      this.sendJson({
        type: 'signal',
        signal: {
          id: `mac_cal_${nowMs}`,
          source: 'calendar.events',
          observedAtMs: nowMs,
          receivedAtMs: nowMs,
          rawConfidence: 0.98,
          deviceId: this.hostId,
          payload: { events },
        },
      });
    } catch {
      // ignore transient calendar poll errors
    }
  }

  private async pollAndSendPresence(): Promise<void> {
    if (!this.connected) return;
    try {
      const nowMs = Date.now();
      const { heartbeat, earbudsOutputActive } = await readMacPresenceHeartbeat(
        this.hostId,
        this.hostName,
        nowMs,
        this.commandRunner,
      );
      this.lastEarbudsActive = earbudsOutputActive;
      this.lastHeartbeatAtMs = nowMs;
      this.sendJson(heartbeat);
    } catch {
      // ignore transient macOS sensor poll errors
    }
  }

  private async pollAndSendMedia(force: boolean): Promise<void> {
    if (!this.connected) return;
    try {
      // If media-control stream is already pushing OS media updates, only poll direct API players on ticks unless forced
      if (this.mediaStream?.active && !force) {
        const directSnap = await this.mediaManager.pollDirectApiPlayers();
        if (directSnap) {
          this.publishMediaSnapshot(directSnap, false);
        }
        return;
      }
      const snap = await this.mediaManager.readBestNowPlaying();
      this.publishMediaSnapshot(snap, force);
    } catch {
      // ignore transient poll errors
    }
  }

  private publishMediaSnapshot(snap: MacMediaSnapshot, force: boolean): void {
    this.lastMediaSnapshot = snap;
    if (!this.connected) return;

    const mediaKey = `${snap.provider}|${snap.isPlaying}|${snap.trackId ?? ''}|${snap.title ?? ''}|${snap.artist ?? ''}|${snap.artworkUrl ?? (snap.artworkDataBase64 ? 'b64' : '')}`;
    const trackChanged = mediaKey !== this.lastMediaKey;
    if (!force && !trackChanged && !snap.isPlaying) {
      return;
    }
    this.lastMediaKey = mediaKey;

    const nowMs = Date.now();
    const msg: Extract<ContinuityMessage, { type: 'MEDIA_STATE' }> = {
      type: 'MEDIA_STATE',
      hostId: this.hostId,
      observedAtMs: nowMs,
      isPlaying: snap.isPlaying,
      mediaType: snap.mediaType,
      trackId: snap.trackId,
      albumId: snap.albumId,
      title: snap.title,
      artist: snap.artist,
      durationSec: snap.durationSec,
      elapsedSec: snap.elapsedSec,
      sourceLabel: snap.sourceLabel ?? null,
      artworkUrl: snap.artworkUrl ?? null,
      // Only attach base64 artwork bytes on track change / forced sync to keep ticks tiny
      artworkDataBase64: trackChanged || force ? (snap.artworkDataBase64 ?? null) : undefined,
      artworkMimeType: trackChanged || force ? (snap.artworkMimeType ?? null) : undefined,
      earbudsConnectedHere: this.lastEarbudsActive,
      lastUserControlAtMs: this.lastUserControlAtMs || nowMs,
    };
    this.sendJson(msg);
  }

  private sendJson(payload: unknown): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(payload));
    return true;
  }
}
