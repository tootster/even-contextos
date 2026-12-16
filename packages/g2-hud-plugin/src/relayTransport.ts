/**
 * Resilient ContextOS Relay Transport (`wss://` + `https://`) + Durable Bridge Storage
 * + Seamless Standalone `@contextos/core` Engine Mode.
 *
 * Key iOS WKWebView & Even Hub Guarantees:
 *  - Durable settings & engine state stored via `bridge.setLocalStorage` / `bridge.getLocalStorage`
 *    (host-backed Dart key-value store, immune to `.ehpk` WKWebView origin wipes!).
 *  - Mirrors `contextos_pair_code` into `window.localStorage` so the Even Hub 2.5.0 Dashboard
 *    Widget (`config.token.source.localStorage`) automatically picks up the user's pair token.
 *  - Exponential backoff WebSocket reconnect + automatic state recovery (`GET /api/snapshot`)
 *    after iOS `WKWebView` suspension (`visibilitychange`, `pageshow`, `online`, `FOREGROUND_ENTER`).
 *  - Seamless Standalone Local Engine Mode: runs the full `@contextos/core` `ContextOSEngine`
 *    directly inside the WebView whenever Standalone Mode is enabled or Relay URL is blank/offline.
 */

import type { EvenAppBridge } from '@evenrealities/even_hub_sdk';
import {
  ALL_50_CARD_META,
  ContextOSEngine,
  UnifiedContextSelectorEngine,
  type ActiveCardView,
  type CardAction,
  type CardCandidate,
  type ContinuityMessage,
  type DayMapSnapshot,
  type DecisionTrace,
  type HardwareGestureInput,
  type IncomingMessageItem,
  type MicHandoffStatus,
  type SignalEnvelope,
  type UnifiedContextCardId,
  type UnifiedEvaluatedCard,
  type WorldState,
} from '@contextos/core';

import type { ImuVec3, LookUpAxisMode, LookUpSensitivity } from './glassesSensors.js';

export type RootExitPolicy = 'direct_qa' | 'menu_first';

export interface PluginSettings {
  relayUrl: string;
  pairCode: string;
  standaloneMode: boolean;
  exitPolicy: RootExitPolicy;
  etiquetteMicEnabled: boolean;
  lookUpEnabled: boolean;
  lookUpSensitivity: LookUpSensitivity;
  lookUpAxisMode: LookUpAxisMode;
  lookUpBaseline: ImuVec3 | null;
  lookUpTarget: ImuVec3 | null;
}

export const STORAGE_KEYS = {
  RELAY_URL: 'contextos_relay_url',
  PAIR_CODE: 'contextos_pair_code',
  STANDALONE: 'contextos_standalone_mode',
  EXIT_POLICY: 'contextos_exit_policy',
  ETIQUETTE_MIC: 'contextos_etiquette_mic',
  LOOKUP_ENABLED: 'contextos_lookup_enabled',
  LOOKUP_SENSITIVITY: 'contextos_lookup_sensitivity',
  LOOKUP_AXIS: 'contextos_lookup_axis',
  LOOKUP_CALIBRATION: 'contextos_lookup_calibration',
  ENGINE_STATE: 'contextos_engine_state_v1',
} as const;

export interface NewsBriefItem {
  id: string;
  title: string;
  summary: string;
  source: string;
  category?: string;
  publishedAtMs?: number;
}

export const OFFLINE_NEWS_FALLBACK: NewsBriefItem[] = [
  {
    id: 'offline_1',
    title: 'Ambient smart glasses shift to glanceable HUDs',
    summary: 'Context-aware micro-cards replace static app grids with 3-second timely nudges and head-up dashboards.',
    source: 'Tech Brief',
    category: 'tech',
  },
  {
    id: 'offline_2',
    title: 'On-device AI models cut phone context latency',
    summary: 'Compact neural classifiers detect walking, desk focus, and music shifts locally with minimal battery drain.',
    source: 'AI Wire',
    category: 'tech',
  },
  {
    id: 'offline_3',
    title: 'Connect Relay over Tailscale for live RSS & HN',
    summary: 'When your ContextOS Relay is reachable over HTTPS or Tailscale, live RSS, News, and X briefs auto-refresh.',
    source: 'ContextOS',
    category: 'local',
  },
];

function detectDefaultRelay(): { relayUrl: string; standaloneMode: boolean } {
  const buildRelayUrl =
    (typeof import.meta !== 'undefined' &&
      (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_CONTEXTOS_RELAY_URL?.trim()) ||
    '';

  try {
    if (typeof window !== 'undefined' && (window.location.protocol === 'http:' || window.location.protocol === 'https:')) {
      const params = new URLSearchParams(window.location.search);
      const explicit = params.get('relay');
      if (explicit) return { relayUrl: explicit, standaloneMode: false };
      if (buildRelayUrl) return { relayUrl: buildRelayUrl, standaloneMode: false };
      const host = window.location.hostname;
      if (host && host !== 'localhost' && host !== '127.0.0.1') {
        const proto = window.location.protocol === 'https:' ? 'https:' : 'http:';
        if (window.location.port === '5173') {
          return { relayUrl: `${proto}//${host}:8787`, standaloneMode: false };
        }
        return { relayUrl: window.location.origin, standaloneMode: false };
      }
    }
  } catch {
    // ignore
  }
  if (buildRelayUrl) {
    return { relayUrl: buildRelayUrl, standaloneMode: false };
  }
  // Default public placeholder URL (override via Settings, ?relay=..., or scripts/pack.mjs --personal)
  return { relayUrl: 'https://your-relay.example.com', standaloneMode: false };
}

const AUTO_RELAY = detectDefaultRelay();

export const DEFAULT_SETTINGS: PluginSettings = {
  relayUrl: AUTO_RELAY.relayUrl,
  pairCode: '',
  standaloneMode: AUTO_RELAY.standaloneMode,
  exitPolicy: 'direct_qa',
  etiquetteMicEnabled: false,
  lookUpEnabled: true,
  lookUpSensitivity: 'medium',
  lookUpAxisMode: 'auto',
  lookUpBaseline: null,
  lookUpTarget: null,
};

export type TransportConnectionState = 'standalone' | 'connecting' | 'connected' | 'reconnecting' | 'fallback_standalone';

export interface TransportStatusSnapshot {
  connectionState: TransportConnectionState;
  activeRuntime: 'relay' | 'standalone';
  relayUrl: string;
  pairCodeConfigured: boolean;
  reconnectAttempts: number;
  queuedCount: number;
  lastSyncAtMs: number | null;
}

export interface ExternalT3SummaryView {
  ask: number;
  run: number;
  fresh: number;
  failed: number;
  line: string;
  needs: Array<{ title: string; wants: string }>;
  asOf: string;
}

export interface T3UsageMeterView {
  provider: string;
  tag: string;
  usedPercent: number;
  reset?: string;
  secondaryTag?: string;
  secondaryUsedPercent?: number;
  secondaryReset?: string;
}

export interface T3ThreadSummaryView {
  id: string;
  title: string;
  project: string;
  status: 'ask' | 'run' | 'failed' | 'done' | 'idle';
  needsInput: boolean;
  wants: string;
  pendingRequestId?: string;
  pendingKind?: string;
  updatedAt: string;
  elapsedLabel: string;
  modelLabel: string;
  branch?: string;
  pinned: boolean;
}

export interface T3BridgeSnapshotView {
  connected: boolean;
  canOperate: boolean;
  origin: string;
  serverLabel: string;
  counts: { ask: number; run: number; failed: number; done: number; total: number };
  threads: T3ThreadSummaryView[];
  recentlyCompleted: T3ThreadSummaryView[];
  usage: T3UsageMeterView[];
  fetchedAtMs: number;
}

export interface T3PendingPromptView {
  kind: 'approval' | 'question';
  requestId: string;
  what: string;
  detail: string;
  options: Array<{ decision: string; label: string; questionId?: string }>;
}

export interface T3ThreadDetailView {
  thread: T3ThreadSummaryView;
  pending: T3PendingPromptView | null;
  activeStep: string | null;
  readerText: string;
  canOperate: boolean;
}

export interface SocialPostView {
  id: string;
  platform: 'x' | 'bluesky' | 'rss' | 'pulse';
  author: string;
  handle: string;
  text: string;
  publishedAtMs: number;
}

export interface SocialFeedSnapshotView {
  items: SocialPostView[];
  fetchedAtMs: number;
  live: boolean;
  mode: string;
}

export interface WeatherFeedView {
  payload: {
    tempC: number;
    condition: string;
    precipMmPerHr: number;
    precipNext15mMmPerHr: number;
    precipDeltaMmPerHr: number;
    rainStartsInMin: number | null;
  };
  uvIndex: number | null;
  sunsetInMin: number | null;
  precipProbNextHrPct: number | null;
  fetchedAtMs: number;
}

export interface ConnectorStatusView {
  id: string;
  name: string;
  description: string;
  category: 'zero_setup' | 'oauth' | 'instant_feed';
  connected: boolean;
  configuredForOAuth: boolean;
  accountLabel: string | null;
  unlocksCards: string[];
  lastSyncAtMs: number | null;
  lastError: string | null;
  connectUrl: string | null;
}

export interface RuntimeTransportCallbacks {
  onCardRender: (card: ActiveCardView | null) => void;
  onCardAction?: (action: CardAction, card: ActiveCardView) => void;
  onMicHandoffControl: (cmd: { openMic: boolean; status: MicHandoffStatus }) => void;
  onSnapshotUpdated: (snapshot: DayMapSnapshot) => void;
  onStatusChanged: (status: TransportStatusSnapshot) => void;
  onArtworkUpdated?: (version: string) => void;
  onIncomingMessage?: (message: IncomingMessageItem) => void;
  onMessageReplyAck?: (ack: { messageId: string; ok: boolean; error?: string }) => void;
  onLog?: (msg: string) => void;
}

/**
 * Host-backed durable storage wrapper around `EvenAppBridge.setLocalStorage` / `getLocalStorage`.
 * Falls back to `window.localStorage` only when no native Even App bridge is present.
 */
export class DurableBridgeStorage {
  private bridge: EvenAppBridge | null = null;
  private memoryCache = new Map<string, string>();

  attach(bridge: EvenAppBridge | null): void {
    this.bridge = bridge;
  }

  async get(key: string): Promise<string | null> {
    if (this.bridge) {
      try {
        const val = await this.bridge.getLocalStorage(key);
        if (typeof val === 'string' && val.length > 0) {
          this.memoryCache.set(key, val);
          return val;
        }
      } catch {
        // fallback below
      }
    }
    const cached = this.memoryCache.get(key);
    if (cached !== undefined) return cached;

    try {
      const browserVal = window.localStorage.getItem(key);
      if (browserVal !== null) {
        this.memoryCache.set(key, browserVal);
        return browserVal;
      }
    } catch {
      // storage blocked
    }
    return null;
  }

  async set(key: string, value: string, mirrorBrowserLocalStorage = false): Promise<void> {
    this.memoryCache.set(key, value);
    if (this.bridge) {
      try {
        await this.bridge.setLocalStorage(key, value);
      } catch {
        // keep in memory cache
      }
    }
    if (!this.bridge || mirrorBrowserLocalStorage) {
      try {
        window.localStorage.setItem(key, value);
      } catch {
        // ignore quota/private-mode errors
      }
    }
  }
}

function isContinuityWireMessage(obj: Record<string, unknown>): obj is ContinuityMessage {
  const t = obj.type;
  return (
    t === 'PRESENCE_HEARTBEAT' ||
    t === 'MEDIA_STATE' ||
    t === 'MEDIA_CONTROL_CMD' ||
    t === 'MIC_HANDOFF_REQ' ||
    t === 'MIC_HANDOFF_ACK' ||
    t === 'MIC_HANDOFF_NACK' ||
    t === 'MIC_PCM_CHUNK' ||
    t === 'MIC_TRANSCRIPT_DELTA' ||
    t === 'MIC_HANDOFF_COMMIT' ||
    t === 'MIC_HANDOFF_CANCEL'
  );
}

function buildWsUrl(baseHttpUrl: string, token: string, clientId: string): string | null {
  try {
    const parsed = new URL(baseHttpUrl.trim());
    if (parsed.protocol === 'https:') parsed.protocol = 'wss:';
    else if (parsed.protocol === 'http:') parsed.protocol = 'ws:';
    else if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') return null;

    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    parsed.pathname = cleanPath.endsWith('/ws') ? cleanPath : `${cleanPath}/ws`;
    parsed.searchParams.set('role', 'g2_plugin');
    parsed.searchParams.set('clientId', clientId);
    if (token.trim()) {
      parsed.searchParams.set('token', token.trim());
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function buildHttpUrl(baseHttpUrl: string, path: string): string | null {
  try {
    const parsed = new URL(baseHttpUrl.trim());
    if (parsed.protocol === 'wss:') parsed.protocol = 'https:';
    else if (parsed.protocol === 'ws:') parsed.protocol = 'http:';
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const cleanBase = parsed.pathname.replace(/\/+$/, '');
    parsed.pathname = `${cleanBase}${path.startsWith('/') ? path : `/${path}`}`;
    return parsed.toString();
  } catch {
    return null;
  }
}

export class ContextOSRuntimeTransport {
  public readonly storage = new DurableBridgeStorage();
  public readonly localEngine: ContextOSEngine;

  private readonly cb: RuntimeTransportCallbacks;
  private readonly clientId = `g2_hud_${Math.random().toString(36).slice(2, 8)}`;

  private settings: PluginSettings = { ...DEFAULT_SETTINGS };
  private ws: WebSocket | null = null;
  private wsConnected = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private localTickTimer: ReturnType<typeof setInterval> | null = null;
  private persistTimer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;

  private relaySnapshot: DayMapSnapshot | null = null;
  private relayActiveCard: ActiveCardView | null = null;
  private activeMessage: IncomingMessageItem | null = null;
  private t3Summary: ExternalT3SummaryView | null = null;
  private t3Snapshot: T3BridgeSnapshotView = {
    connected: false,
    canOperate: false,
    origin: '',
    serverLabel: 'T3 Code',
    counts: { ask: 0, run: 0, failed: 0, done: 0, total: 0 },
    threads: [],
    recentlyCompleted: [],
    usage: [],
    fetchedAtMs: 0,
  };
  private socialFeed: SocialFeedSnapshotView = {
    items: [],
    fetchedAtMs: 0,
    live: false,
    mode: 'pulse',
  };
  private weatherFeed: WeatherFeedView | null = null;
  private relayContextDeck: { winner: UnifiedEvaluatedCard; rankedDeck: UnifiedEvaluatedCard[] } | null = null;
  private localPreviewCard: UnifiedEvaluatedCard | null = null;
  private readonly localCardSelector = new UnifiedContextSelectorEngine();
  private connectors: ConnectorStatusView[] = [];
  private icsCalendarUrl: string | null = null;
  private relayMicStatus: MicHandoffStatus | null = null;
  private newsItems: NewsBriefItem[] = [...OFFLINE_NEWS_FALLBACK];
  private newsLive = false;
  private newsFetchedAtMs = 0;
  private lastSyncAtMs: number | null = null;
  private outboundQueue: Array<{ path: string; wsPayload: unknown; httpPayload: unknown }> = [];

  private readonly boundRecover = (): void => {
    if (document.visibilityState === 'hidden') return;
    void this.recoverFromForeground();
  };

  constructor(callbacks: RuntimeTransportCallbacks) {
    this.cb = callbacks;
    this.localEngine = new ContextOSEngine({
      callbacks: {
        onCardRender: (card) => {
          if (this.getActiveRuntime() === 'standalone') {
            this.cb.onCardRender(card);
            this.emitSnapshot();
          }
        },
        onCardAction: (action, card) => {
          if (this.getActiveRuntime() === 'standalone') {
            this.cb.onCardAction?.(action, card);
          }
        },
        onMicHandoffControl: (cmd) => {
          if (this.getActiveRuntime() === 'standalone') {
            this.cb.onMicHandoffControl(cmd);
            this.emitSnapshot();
          }
        },
        onDecisionLogged: (_trace: DecisionTrace) => {
          if (this.getActiveRuntime() === 'standalone') {
            this.emitSnapshot();
          }
        },
      },
    });
  }

  getSettings(): PluginSettings {
    return { ...this.settings };
  }

  getActiveRuntime(): 'relay' | 'standalone' {
    if (this.settings.standaloneMode || !this.settings.relayUrl.trim()) {
      return 'standalone';
    }
    return this.wsConnected ? 'relay' : 'standalone';
  }

  getStatus(): TransportStatusSnapshot {
    const hasRelay = Boolean(this.settings.relayUrl.trim()) && !this.settings.standaloneMode;
    let connectionState: TransportConnectionState = 'standalone';
    if (hasRelay) {
      if (this.wsConnected) connectionState = 'connected';
      else if (this.reconnectAttempts === 0 && this.ws?.readyState === WebSocket.CONNECTING) {
        connectionState = 'connecting';
      } else if (this.reconnectAttempts >= 2) {
        connectionState = 'fallback_standalone';
      } else {
        connectionState = 'reconnecting';
      }
    }

    return {
      connectionState,
      activeRuntime: this.getActiveRuntime(),
      relayUrl: this.settings.relayUrl,
      pairCodeConfigured: this.settings.pairCode.trim().length > 0,
      reconnectAttempts: this.reconnectAttempts,
      queuedCount: this.outboundQueue.length,
      lastSyncAtMs: this.lastSyncAtMs,
    };
  }

  getSnapshot(): DayMapSnapshot {
    if (this.getActiveRuntime() === 'relay' && this.relaySnapshot) {
      return this.relaySnapshot;
    }
    return this.localEngine.getDayMapSnapshot(Date.now());
  }

  getActiveCard(): ActiveCardView | null {
    if (this.getActiveRuntime() === 'relay') {
      return this.relayActiveCard;
    }
    return this.localEngine.getActiveCard();
  }

  getMicStatus(): MicHandoffStatus {
    if (this.getActiveRuntime() === 'relay' && this.relayMicStatus) {
      return this.relayMicStatus;
    }
    return this.localEngine.micHandoff.getStatus();
  }

  getNewsFeed(): { items: NewsBriefItem[]; live: boolean; fetchedAtMs: number } {
    return {
      items: this.newsItems.map((i) => ({ ...i })),
      live: this.newsLive,
      fetchedAtMs: this.newsFetchedAtMs,
    };
  }

  getActiveMessage(): IncomingMessageItem | null {
    if (!this.activeMessage || this.activeMessage.dismissed || this.activeMessage.repliedAtMs) return null;
    if (Date.now() - this.activeMessage.receivedAtMs > 15 * 60_000) return null;
    return this.activeMessage;
  }

  getT3Summary(): ExternalT3SummaryView | null {
    return this.t3Summary;
  }

  getT3Snapshot(): T3BridgeSnapshotView {
    return this.t3Snapshot;
  }

  getSocialFeed(): SocialFeedSnapshotView {
    return this.socialFeed;
  }

  getWeatherFeed(): WeatherFeedView | null {
    return this.weatherFeed;
  }

  async refreshT3(force = false): Promise<T3BridgeSnapshotView> {
    const base = this.settings.relayUrl.trim();
    if (!base || this.settings.standaloneMode) return this.t3Snapshot;
    const url = buildHttpUrl(base, `/api/t3/threads${force ? '?refresh=1' : ''}`);
    if (!url) return this.t3Snapshot;
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (this.settings.pairCode) headers.Authorization = `Bearer ${this.settings.pairCode}`;
      const res = await fetch(url, { headers });
      if (res.ok) {
        this.t3Snapshot = (await res.json()) as T3BridgeSnapshotView;
        this.emitSnapshot();
      }
    } catch {
      // ignore offline
    }
    return this.t3Snapshot;
  }

  async fetchT3ThreadDetail(threadId: string): Promise<T3ThreadDetailView | null> {
    const base = this.settings.relayUrl.trim();
    if (!base || this.settings.standaloneMode) return null;
    const url = buildHttpUrl(base, `/api/t3/threads/${encodeURIComponent(threadId)}`);
    if (!url) return null;
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (this.settings.pairCode) headers.Authorization = `Bearer ${this.settings.pairCode}`;
      const res = await fetch(url, { headers });
      if (!res.ok) return null;
      return (await res.json()) as T3ThreadDetailView;
    } catch {
      return null;
    }
  }

  async respondT3Request(
    threadId: string,
    requestId: string,
    payload: { decision: string } | { answers: Record<string, string | string[]> },
  ): Promise<boolean> {
    const ok = await this.postRelayJson(`/api/t3/threads/${encodeURIComponent(threadId)}/respond`, {
      requestId,
      ...payload,
    });
    if (ok) void this.refreshT3(true);
    return ok;
  }

  async sendT3Message(threadId: string, text: string): Promise<boolean> {
    const ok = await this.postRelayJson(`/api/t3/threads/${encodeURIComponent(threadId)}/message`, { text });
    if (ok) void this.refreshT3(true);
    return ok;
  }

  async stopT3Thread(threadId: string): Promise<boolean> {
    const ok = await this.postRelayJson(`/api/t3/threads/${encodeURIComponent(threadId)}/stop`, {});
    if (ok) void this.refreshT3(true);
    return ok;
  }

  async settleT3Thread(threadId: string): Promise<boolean> {
    const ok = await this.postRelayJson(`/api/t3/threads/${encodeURIComponent(threadId)}/settle`, {});
    if (ok) void this.refreshT3(true);
    return ok;
  }

  async refreshSocial(force = false): Promise<SocialFeedSnapshotView> {
    const base = this.settings.relayUrl.trim();
    if (!base || this.settings.standaloneMode) return this.socialFeed;
    const url = buildHttpUrl(base, `/api/social${force ? '?refresh=1' : ''}`);
    if (!url) return this.socialFeed;
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (this.settings.pairCode) headers.Authorization = `Bearer ${this.settings.pairCode}`;
      const res = await fetch(url, { headers });
      if (res.ok) {
        this.socialFeed = (await res.json()) as SocialFeedSnapshotView;
        this.emitSnapshot();
      }
    } catch {
      // ignore offline
    }
    return this.socialFeed;
  }

  getContextDeck(): { winner: UnifiedEvaluatedCard; rankedDeck: UnifiedEvaluatedCard[] } {
    if (this.localPreviewCard) {
      const base = this.relayContextDeck?.rankedDeck ?? [];
      return {
        winner: this.localPreviewCard,
        rankedDeck: [this.localPreviewCard, ...base.filter((c) => c.id !== this.localPreviewCard!.id)],
      };
    }
    if (this.getActiveRuntime() === 'relay' && this.relayContextDeck) {
      return this.relayContextDeck;
    }
    const sel = this.localCardSelector.select({
      worldState: this.getSnapshot().worldState,
      signals: {
        activeMessage: this.getActiveMessage(),
        t3Summary: this.t3Summary,
      },
      nowMs: Date.now(),
    });
    return { winner: sel.winner, rankedDeck: sel.rankedDeck };
  }

  getAllCardCatalog() {
    return ALL_50_CARD_META;
  }

  getConnectors(): { items: ConnectorStatusView[]; icsUrl: string | null; portalUrl: string | null } {
    const base = this.settings.relayUrl.trim();
    const portalUrl = base && !this.settings.standaloneMode ? buildHttpUrl(base, '/connect') : null;
    return {
      items: this.connectors.map((c) => ({ ...c })),
      icsUrl: this.icsCalendarUrl,
      portalUrl,
    };
  }

  async refreshConnectors(): Promise<void> {
    const base = this.settings.relayUrl.trim();
    if (!base || this.settings.standaloneMode) return;
    const url = buildHttpUrl(base, '/api/connectors');
    if (!url) return;
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (this.settings.pairCode) headers.Authorization = `Bearer ${this.settings.pairCode}`;
      const res = await fetch(url, { headers });
      if (!res.ok) return;
      const data = (await res.json()) as {
        connectors?: ConnectorStatusView[];
        icsUrl?: string | null;
      };
      if (Array.isArray(data.connectors)) {
        this.connectors = data.connectors;
      }
      if ('icsUrl' in data) {
        this.icsCalendarUrl = data.icsUrl ?? null;
      }
      this.emitSnapshot();
    } catch {
      // ignore offline
    }
  }

  async saveIcsCalendarUrl(icsUrl: string): Promise<boolean> {
    const ok = await this.postRelayJson('/api/connectors/ics', { url: icsUrl.trim() });
    if (ok) {
      this.icsCalendarUrl = icsUrl.trim() || null;
      await this.refreshConnectors();
    }
    return ok;
  }

  async disconnectConnector(provider: string): Promise<boolean> {
    const ok = await this.postRelayJson('/api/connectors/disconnect', { provider });
    if (ok) {
      await this.refreshConnectors();
    }
    return ok;
  }

  async previewContextCard(cardId: UnifiedContextCardId): Promise<UnifiedEvaluatedCard> {
    const sample = this.localCardSelector.buildSampleCard(cardId, Date.now());
    this.localPreviewCard = sample;
    this.emitSnapshot();

    const base = this.settings.relayUrl.trim();
    const url = base && !this.settings.standaloneMode ? buildHttpUrl(base, '/api/context/preview') : null;
    if (url) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (this.settings.pairCode) headers.Authorization = `Bearer ${this.settings.pairCode}`;
      void fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ cardId, durationSec: 90 }),
      }).catch(() => {});
    }
    return sample;
  }

  clearContextPreview(): void {
    this.localPreviewCard = null;
    const base = this.settings.relayUrl.trim();
    const url = base && !this.settings.standaloneMode ? buildHttpUrl(base, '/api/context/preview') : null;
    if (url) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (this.settings.pairCode) headers.Authorization = `Bearer ${this.settings.pairCode}`;
      void fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ clear: true }),
      }).catch(() => {});
    }
    this.emitSnapshot();
  }

  async dismissContextCard(cardId: string, snoozeMin = 60): Promise<void> {
    if (this.localPreviewCard?.id === cardId) {
      this.localPreviewCard = null;
    }
    if (this.relayContextDeck) {
      const remaining = this.relayContextDeck.rankedDeck.filter((c) => c.id !== cardId);
      if (remaining.length > 0) {
        this.relayContextDeck = { winner: remaining[0]!, rankedDeck: remaining };
      }
    }
    await this.postRelayJson('/api/context/dismiss', { cardId, snoozeMin });
    this.emitSnapshot();
  }

  async advanceNewsStory(delta: 1 | -1 = 1): Promise<void> {
    await this.postRelayJson('/api/context/news/next', { delta });
  }

  sendMessageReply(msg: IncomingMessageItem, replyText: string): void {
    const clean = replyText.trim();
    if (!clean) return;
    if (this.activeMessage && this.activeMessage.id === msg.id) {
      this.activeMessage = { ...this.activeMessage, repliedAtMs: Date.now(), replyText: clean };
    }
    const targetHostId = this.getSnapshot().worldState.continuity.activeHostId ?? '';
    this.sendContinuity({
      type: 'MESSAGE_REPLY_CMD',
      requestId: `reply_${Date.now().toString(36)}`,
      messageId: msg.id,
      targetHostId,
      handle: msg.handle,
      sender: msg.sender,
      channel: msg.channel,
      replyText: clean,
    });
    this.emitSnapshot();
  }

  dismissIncomingMessage(messageId?: string): void {
    if (this.activeMessage && (!messageId || this.activeMessage.id === messageId)) {
      this.activeMessage = { ...this.activeMessage, dismissed: true };
    }
    const base = this.settings.relayUrl.trim();
    const url = base && !this.settings.standaloneMode ? buildHttpUrl(base, '/api/message/dismiss') : null;
    if (url) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (this.settings.pairCode) headers.Authorization = `Bearer ${this.settings.pairCode}`;
      void fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ messageId: messageId ?? null }),
      }).catch(() => {});
    }
    this.emitSnapshot();
  }

  simulateIncomingMessage(sender: string, body: string): void {
    const nowMs = Date.now();
    const msg: IncomingMessageItem = {
      id: `sim_msg_${nowMs.toString(36)}`,
      sender,
      handle: sender,
      body,
      channel: 'imessage',
      receivedAtMs: nowMs,
      quickReplies: ['Yes, sounds good!', 'On my way in 10', 'In a meeting, call soon'],
      repliedAtMs: null,
      replyText: null,
      dismissed: false,
    };
    this.activeMessage = msg;
    this.cb.onIncomingMessage?.(msg);
    this.emitSnapshot();

    const base = this.settings.relayUrl.trim();
    const url = base && !this.settings.standaloneMode ? buildHttpUrl(base, '/api/message') : null;
    if (url) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (this.settings.pairCode) headers.Authorization = `Bearer ${this.settings.pairCode}`;
      void fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ sender, handle: sender, body, channel: 'imessage' }),
      }).catch(() => {});
    }
  }

  getArtworkUrl(cacheBust?: string): string | null {
    const base = this.settings.relayUrl.trim();
    if (!base || this.settings.standaloneMode) return null;
    const raw = buildHttpUrl(base, '/api/media/artwork');
    if (!raw) return null;
    try {
      const u = new URL(raw);
      if (cacheBust) u.searchParams.set('v', cacheBust);
      if (this.settings.pairCode.trim()) u.searchParams.set('token', this.settings.pairCode.trim());
      return u.toString();
    } catch {
      return raw;
    }
  }

  async refreshNews(force = false): Promise<{ items: NewsBriefItem[]; live: boolean; fetchedAtMs: number }> {
    const nowMs = Date.now();
    if (!force && this.newsLive && nowMs - this.newsFetchedAtMs < 5 * 60_000) {
      return this.getNewsFeed();
    }
    const base = this.settings.relayUrl.trim();
    if (!base) return this.getNewsFeed();
    const url = buildHttpUrl(base, force ? '/api/news?refresh=1' : '/api/news');
    if (!url) return this.getNewsFeed();

    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 3_500) : null;
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (this.settings.pairCode) {
        headers.Authorization = `Bearer ${this.settings.pairCode}`;
      }
      const res = await fetch(url, { headers, signal: ctrl?.signal });
      if (res.ok) {
        const data = (await res.json()) as {
          items?: NewsBriefItem[];
          live?: boolean;
          fetchedAtMs?: number;
        };
        if (Array.isArray(data.items) && data.items.length > 0) {
          this.newsItems = data.items.slice(0, 10);
          this.newsLive = Boolean(data.live);
          this.newsFetchedAtMs = data.fetchedAtMs ?? nowMs;
          this.emitSnapshot();
        }
      }
    } catch {
      // keep existing / offline fallback briefs seamlessly
    } finally {
      if (timer) clearTimeout(timer);
    }
    return this.getNewsFeed();
  }

  async init(bridge: EvenAppBridge | null): Promise<void> {
    this.storage.attach(bridge);
    await this.loadPersistedSettingsAndState();

    // Seed an initial standalone desktop host presence so Mic Handoff works out-of-the-box offline
    this.seedStandaloneDefaults();

    // Start local engine deterministic tick loop (250ms)
    this.localTickTimer = setInterval(() => {
      if (this.getActiveRuntime() === 'standalone') {
        this.localEngine.tick(Date.now());
      }
    }, 250);

    // Periodically persist standalone engine state (every 20s) to durable bridge storage
    this.persistTimer = setInterval(() => {
      void this.persistLocalEngineState();
    }, 20_000);

    // iOS WKWebView resume & network recovery hooks
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.boundRecover);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pageshow', this.boundRecover);
      window.addEventListener('online', this.boundRecover);
    }

    if (!this.settings.standaloneMode && this.settings.relayUrl.trim()) {
      this.connectWebSocket();
    } else {
      this.log('Started in Standalone Local Engine mode');
    }
    void this.refreshNews(false);
    this.emitStatus();
    this.emitSnapshot();
  }

  async updateSettings(partial: Partial<PluginSettings>): Promise<PluginSettings> {
    const prevRelay = this.settings.relayUrl;
    const prevCode = this.settings.pairCode;
    const prevStandalone = this.settings.standaloneMode;

    this.settings = {
      ...this.settings,
      ...partial,
      relayUrl: (partial.relayUrl ?? this.settings.relayUrl).trim(),
      pairCode: (partial.pairCode ?? this.settings.pairCode).trim(),
    };

    await this.storage.set(STORAGE_KEYS.RELAY_URL, this.settings.relayUrl);
    // Mirror pair code to window.localStorage so Even Hub 2.5.0 Widget manifest.json reads it!
    await this.storage.set(STORAGE_KEYS.PAIR_CODE, this.settings.pairCode, true);
    await this.storage.set(STORAGE_KEYS.STANDALONE, this.settings.standaloneMode ? '1' : '0');
    await this.storage.set(STORAGE_KEYS.EXIT_POLICY, this.settings.exitPolicy);
    await this.storage.set(STORAGE_KEYS.ETIQUETTE_MIC, this.settings.etiquetteMicEnabled ? '1' : '0');
    await this.storage.set(STORAGE_KEYS.LOOKUP_ENABLED, this.settings.lookUpEnabled ? '1' : '0');
    await this.storage.set(STORAGE_KEYS.LOOKUP_SENSITIVITY, this.settings.lookUpSensitivity);
    await this.storage.set(STORAGE_KEYS.LOOKUP_AXIS, this.settings.lookUpAxisMode);
    await this.storage.set(
      STORAGE_KEYS.LOOKUP_CALIBRATION,
      JSON.stringify({
        baseline: this.settings.lookUpBaseline,
        target: this.settings.lookUpTarget,
      }),
    );

    const transportChanged =
      prevRelay !== this.settings.relayUrl ||
      prevCode !== this.settings.pairCode ||
      prevStandalone !== this.settings.standaloneMode;

    if (transportChanged) {
      this.closeWebSocket();
      this.reconnectAttempts = 0;
      if (!this.settings.standaloneMode && this.settings.relayUrl) {
        this.connectWebSocket();
      } else {
        this.log('Switched to Standalone Local Engine mode');
      }
    }

    this.emitStatus();
    this.emitSnapshot();
    return this.getSettings();
  }

  /**
   * Called on iOS `WKWebView` wake (`visibilitychange`, `pageshow`, `online`) AND G2 `FOREGROUND_ENTER`.
   * Re-establishes WebSocket if suspended and recovers state from `GET /api/snapshot`.
   */
  async recoverFromForeground(): Promise<void> {
    if (this.disposed) return;
    if (this.settings.standaloneMode || !this.settings.relayUrl) return;

    if (!this.ws || this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) {
      this.log('WKWebView/Foreground wakeup: reconnecting Relay WebSocket');
      this.reconnectAttempts = 0;
      this.connectWebSocket();
    } else if (this.ws.readyState === WebSocket.OPEN) {
      this.safeWsSend({ type: 'ping' });
      await this.fetchRelaySnapshot();
      this.flushOutboundQueue();
    }
  }

  sendSignal(signal: SignalEnvelope<unknown>): void {
    // Always ingest locally too so fallback standalone world state stays warm
    this.localEngine.ingestSignal(signal);

    if (this.shouldUseRelay()) {
      const wsPayload = { type: 'signal', signal };
      if (!this.safeWsSend(wsPayload)) {
        this.enqueueOutbound('/api/ingest', wsPayload, { kind: 'signal', signal });
      }
    } else {
      this.localEngine.tick(Date.now());
      this.emitSnapshot();
    }
  }

  sendGesture(gesture: HardwareGestureInput): void {
    if (this.getActiveRuntime() === 'relay') {
      const wsPayload = { type: 'gesture', gesture };
      if (!this.safeWsSend(wsPayload)) {
        void this.postRelayJson('/api/gesture', gesture);
      }
      return;
    }

    this.localEngine.handleHardwareGesture(gesture);
    void this.persistLocalEngineState();
    this.emitSnapshot();
  }

  sendFeedback(params: {
    decisionId: string;
    rating?: 'up' | 'down' | null;
    isUndo?: boolean;
    pinNeverInCurrentSituation?: boolean;
    source?: 'glasses_ring' | 'ios_timeline' | 'studio_ui';
  }): void {
    const payload = {
      type: 'feedback',
      decisionId: params.decisionId,
      rating: params.rating,
      isUndo: Boolean(params.isUndo),
      pinNeverInCurrentSituation: Boolean(params.pinNeverInCurrentSituation),
      source: params.source ?? 'glasses_ring',
    };

    if (this.getActiveRuntime() === 'relay') {
      if (!this.safeWsSend(payload)) {
        this.enqueueOutbound('/api/feedback', payload, payload);
      }
      return;
    }

    this.localEngine.applyExplicitFeedback({
      decisionId: params.decisionId,
      rating: params.rating,
      isUndo: params.isUndo,
      pinNeverInCurrentSituation: params.pinNeverInCurrentSituation,
      nowMs: Date.now(),
      source: params.source ?? 'glasses_ring',
    });
    void this.persistLocalEngineState();
    this.emitSnapshot();
  }

  sendContinuity(msg: ContinuityMessage): ContinuityMessage | null {
    if (this.getActiveRuntime() === 'relay') {
      if (!this.safeWsSend(msg)) {
        // Never queue raw PCM audio chunks over HTTP if socket is dead
        if (msg.type !== 'MIC_PCM_CHUNK') {
          this.enqueueOutbound('/api/continuity', msg, msg);
        }
      }
      return null;
    }

    const reply = this.localEngine.ingestContinuityMessage(msg, Date.now());
    this.emitSnapshot();
    return reply;
  }

  /**
   * Submits a test/manual card candidate through the local engine (or immediately displays it
   * in standalone mode for live G2 lens verification).
   */
  submitLocalTestCard(candidate: CardCandidate): DecisionTrace {
    const trace = this.localEngine.submitCandidate(candidate, Date.now());
    void this.persistLocalEngineState();
    this.emitSnapshot();
    return trace;
  }

  async persistLocalEngineState(): Promise<void> {
    try {
      const serialized = JSON.stringify(this.localEngine.serializeState());
      await this.storage.set(STORAGE_KEYS.ENGINE_STATE, serialized);
    } catch {
      // ignore serialization issues
    }
  }

  dispose(): void {
    this.disposed = true;
    this.closeWebSocket();
    if (this.localTickTimer) clearInterval(this.localTickTimer);
    if (this.persistTimer) clearInterval(this.persistTimer);
    this.localTickTimer = null;
    this.persistTimer = null;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.boundRecover);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pageshow', this.boundRecover);
      window.removeEventListener('online', this.boundRecover);
    }
    void this.persistLocalEngineState();
  }

  // ---------- Relay WebSocket & HTTP Internals ----------

  private shouldUseRelay(): boolean {
    return !this.settings.standaloneMode && this.settings.relayUrl.trim().length > 0;
  }

  private connectWebSocket(): void {
    if (this.disposed || !this.shouldUseRelay()) return;
    this.clearReconnectTimer();

    const wsUrl = buildWsUrl(this.settings.relayUrl, this.settings.pairCode, this.clientId);
    if (!wsUrl) {
      this.log(`Invalid Relay URL: "${this.settings.relayUrl}" — staying in Standalone mode`);
      this.emitStatus();
      return;
    }

    try {
      const socket = new WebSocket(wsUrl);
      this.ws = socket;
      this.emitStatus();

      socket.onopen = () => {
        if (this.ws !== socket) return;
        this.wsConnected = true;
        this.reconnectAttempts = 0;
        this.lastSyncAtMs = Date.now();
        this.log(`Connected to Relay WSS (${new URL(wsUrl).host})`);

        this.safeWsSend({
          type: 'hello',
          role: 'g2_plugin',
          clientId: this.clientId,
        });

        this.startPingLoop();
        this.flushOutboundQueue();
        void this.fetchRelaySnapshot();
        void this.refreshNews(false);
        void this.refreshSocial(false);
        void this.refreshT3(false);
        void this.refreshConnectors();
        this.emitStatus();
      };

      socket.onmessage = (ev) => {
        if (this.ws !== socket) return;
        this.handleWsMessage(typeof ev.data === 'string' ? ev.data : '');
      };

      socket.onerror = () => {
        // Followed by onclose
      };

      socket.onclose = () => {
        if (this.ws !== socket) return;
        const wasConnected = this.wsConnected;
        this.wsConnected = false;
        this.ws = null;
        this.stopPingLoop();
        if (wasConnected) {
          this.log('Relay WSS closed — auto-reconnecting (Standalone fallback ready)');
        }
        this.emitStatus();
        this.scheduleReconnect();
      };
    } catch (err) {
      this.log(`WebSocket init failed: ${err instanceof Error ? err.message : String(err)}`);
      this.scheduleReconnect();
    }
  }

  private closeWebSocket(): void {
    this.clearReconnectTimer();
    this.stopPingLoop();
    const sock = this.ws;
    this.ws = null;
    this.wsConnected = false;
    if (sock) {
      try {
        sock.close(1000, 'reconfigure');
      } catch {
        // ignore
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || !this.shouldUseRelay()) return;
    this.clearReconnectTimer();

    this.reconnectAttempts += 1;
    const baseDelay = Math.min(30_000, 1_000 * Math.pow(2, Math.min(5, this.reconnectAttempts - 1)));
    const jitter = Math.round(Math.random() * 500);
    const delayMs = baseDelay + jitter;

    if (this.reconnectAttempts === 2) {
      this.log('Relay unreachable — seamlessly running Standalone @contextos/core until online');
    }

    this.reconnectTimer = setTimeout(() => {
      this.connectWebSocket();
    }, delayMs);
    this.emitStatus();
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.pingTimer = setInterval(() => {
      this.safeWsSend({ type: 'ping' });
    }, 25_000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private safeWsSend(payload: unknown): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  private handleWsMessage(raw: string): void {
    if (!raw) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    if (typeof parsed !== 'object' || parsed === null) return;
    const msg = parsed as Record<string, unknown>;
    const type = typeof msg.type === 'string' ? msg.type : '';
    this.lastSyncAtMs = Date.now();

    if (type === 'artwork_updated' && typeof msg.version === 'string') {
      this.cb.onArtworkUpdated?.(msg.version);
      return;
    }

    if (type === 'incoming_message' && msg.message && typeof msg.message === 'object') {
      const incoming = msg.message as IncomingMessageItem;
      this.activeMessage = incoming;
      this.cb.onIncomingMessage?.(incoming);
      this.emitSnapshot();
      return;
    }

    if (type === 'MESSAGE_REPLY_ACK') {
      this.cb.onMessageReplyAck?.({
        messageId: typeof msg.messageId === 'string' ? msg.messageId : '',
        ok: Boolean(msg.ok),
        error: typeof msg.error === 'string' ? msg.error : undefined,
      });
      return;
    }

    if (type === 'card_render') {
      const card = (msg.card as ActiveCardView | null | undefined) ?? null;
      this.relayActiveCard = card;
      if (this.relaySnapshot) {
        this.relaySnapshot = { ...this.relaySnapshot, activeCard: card };
      }
      this.cb.onCardRender(card);
      this.emitSnapshot();
      return;
    }

    if (type === 'world_state') {
      const worldState = msg.worldState as WorldState | undefined;
      const activeCard = (msg.activeCard as ActiveCardView | null | undefined) ?? null;
      if ('activeMessage' in msg) {
        const nextMsg = (msg.activeMessage as IncomingMessageItem | null | undefined) ?? null;
        const isBrandNew = nextMsg && (!this.activeMessage || this.activeMessage.id !== nextMsg.id);
        this.activeMessage = nextMsg;
        if (isBrandNew && nextMsg) {
          this.cb.onIncomingMessage?.(nextMsg);
        }
      }
      if ('t3Summary' in msg) {
        this.t3Summary = (msg.t3Summary as ExternalT3SummaryView | null | undefined) ?? null;
      }
      if ('t3' in msg && msg.t3 && typeof msg.t3 === 'object') {
        this.t3Snapshot = msg.t3 as T3BridgeSnapshotView;
      }
      if ('weather' in msg && msg.weather && typeof msg.weather === 'object') {
        this.weatherFeed = msg.weather as WeatherFeedView;
      }
      if ('news' in msg && msg.news && typeof msg.news === 'object') {
        const nf = msg.news as { items?: NewsBriefItem[]; fetchedAtMs?: number; live?: boolean };
        if (Array.isArray(nf.items) && nf.items.length > 0) {
          this.newsItems = nf.items;
          this.newsLive = Boolean(nf.live);
          this.newsFetchedAtMs = nf.fetchedAtMs ?? Date.now();
        }
      }
      if ('social' in msg && msg.social && typeof msg.social === 'object') {
        const sf = msg.social as SocialFeedSnapshotView;
        if (Array.isArray(sf.items)) {
          this.socialFeed = sf;
        }
      }
      if ('contextDeck' in msg && msg.contextDeck && typeof msg.contextDeck === 'object') {
        const deck = msg.contextDeck as { winner?: UnifiedEvaluatedCard; rankedDeck?: UnifiedEvaluatedCard[] };
        if (deck.winner && Array.isArray(deck.rankedDeck)) {
          this.relayContextDeck = { winner: deck.winner, rankedDeck: deck.rankedDeck };
        }
      }
      this.relayActiveCard = activeCard;
      if (worldState) {
        if (this.relaySnapshot) {
          this.relaySnapshot = { ...this.relaySnapshot, worldState, activeCard };
        } else {
          // Hydrate full snapshot from HTTP while updating card immediately
          void this.fetchRelaySnapshot();
        }
      }
      this.cb.onCardRender(activeCard);
      this.emitSnapshot();
      return;
    }

    if (type === 'gesture_result') {
      const activeCard = (msg.activeCard as ActiveCardView | null | undefined) ?? null;
      this.relayActiveCard = activeCard;
      this.cb.onCardRender(activeCard);
      this.emitSnapshot();
      return;
    }

    if (type === 'decision_logged' && msg.trace) {
      const trace = msg.trace as DecisionTrace;
      if (this.relaySnapshot) {
        const nextDecisions = [
          trace,
          ...this.relaySnapshot.decisions.filter((d) => d.decisionId !== trace.decisionId),
        ].slice(0, 60);
        this.relaySnapshot = { ...this.relaySnapshot, decisions: nextDecisions };
        this.emitSnapshot();
      }
      return;
    }

    if (type === 'mic_handoff_control' && msg.status) {
      const openMic = Boolean(msg.openMic);
      const status = msg.status as MicHandoffStatus;
      this.relayMicStatus = status;
      this.cb.onMicHandoffControl({ openMic, status });
      this.emitSnapshot();
      return;
    }

    if (isContinuityWireMessage(msg)) {
      if (msg.type === 'MIC_TRANSCRIPT_DELTA' && this.relayMicStatus) {
        this.relayMicStatus = {
          ...this.relayMicStatus,
          state: msg.isFinal ? 'FINALIZING' : 'STREAMING_TRANSCRIPTION',
          partialTranscript: msg.partialText,
        };
        this.cb.onMicHandoffControl({ openMic: !msg.isFinal, status: this.relayMicStatus });
      } else if (msg.type === 'MIC_HANDOFF_COMMIT' || msg.type === 'MIC_HANDOFF_CANCEL') {
        if (this.relayMicStatus) {
          this.relayMicStatus = {
            ...this.relayMicStatus,
            state: 'IDLE',
            sessionId: null,
          };
          this.cb.onMicHandoffControl({ openMic: false, status: this.relayMicStatus });
        }
      }
    }
  }

  private async fetchRelaySnapshot(): Promise<void> {
    if (!this.shouldUseRelay()) return;
    const url = buildHttpUrl(this.settings.relayUrl, '/api/snapshot');
    if (!url) return;

    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (this.settings.pairCode) {
        headers.Authorization = `Bearer ${this.settings.pairCode}`;
      }
      const res = await fetch(url, { headers });
      if (!res.ok) return;
      const data = (await res.json()) as DayMapSnapshot & {
        activeMessage?: IncomingMessageItem | null;
        t3Summary?: ExternalT3SummaryView | null;
        t3?: T3BridgeSnapshotView | null;
        weather?: WeatherFeedView | null;
        news?: { items?: NewsBriefItem[]; fetchedAtMs?: number; live?: boolean } | null;
        social?: SocialFeedSnapshotView | null;
        contextDeck?: { winner: UnifiedEvaluatedCard; rankedDeck: UnifiedEvaluatedCard[] };
      };
      if (data && data.worldState) {
        this.relaySnapshot = data;
        this.relayActiveCard = data.activeCard ?? null;
        if ('activeMessage' in data) this.activeMessage = data.activeMessage ?? null;
        if ('t3Summary' in data) this.t3Summary = data.t3Summary ?? null;
        if (data.t3 && typeof data.t3 === 'object') this.t3Snapshot = data.t3;
        if (data.weather && typeof data.weather === 'object') this.weatherFeed = data.weather;
        if (data.news && Array.isArray(data.news.items) && data.news.items.length > 0) {
          this.newsItems = data.news.items;
          this.newsLive = Boolean(data.news.live);
          this.newsFetchedAtMs = data.news.fetchedAtMs ?? Date.now();
        }
        if (data.social && Array.isArray(data.social.items)) {
          this.socialFeed = data.social;
        }
        if (data.contextDeck?.winner && Array.isArray(data.contextDeck.rankedDeck)) {
          this.relayContextDeck = data.contextDeck;
        }
        this.lastSyncAtMs = Date.now();
        this.emitSnapshot();
      }
    } catch {
      // ignore transient network errors
    }
  }

  private async postRelayJson(path: string, body: unknown): Promise<boolean> {
    if (!this.shouldUseRelay()) return false;
    const url = buildHttpUrl(this.settings.relayUrl, path);
    if (!url) return false;
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json; charset=utf-8',
      };
      if (this.settings.pairCode) {
        headers.Authorization = `Bearer ${this.settings.pairCode}`;
      }
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  private enqueueOutbound(path: string, wsPayload: unknown, httpPayload: unknown): void {
    this.outboundQueue.push({ path, wsPayload, httpPayload });
    if (this.outboundQueue.length > 32) {
      this.outboundQueue.shift();
    }
    this.emitStatus();
  }

  private flushOutboundQueue(): void {
    if (this.outboundQueue.length === 0) return;
    const pending = this.outboundQueue.splice(0, this.outboundQueue.length);
    for (const item of pending) {
      if (!this.safeWsSend(item.wsPayload)) {
        void this.postRelayJson(item.path, item.httpPayload);
      }
    }
    this.emitStatus();
  }

  private async loadPersistedSettingsAndState(): Promise<void> {
    const [
      relayUrl,
      pairCode,
      standalone,
      exitPolicy,
      etiquetteMic,
      lookUpEnabled,
      lookUpSensitivity,
      lookUpAxis,
      lookUpCalJson,
      engineJson,
    ] = await Promise.all([
      this.storage.get(STORAGE_KEYS.RELAY_URL),
      this.storage.get(STORAGE_KEYS.PAIR_CODE),
      this.storage.get(STORAGE_KEYS.STANDALONE),
      this.storage.get(STORAGE_KEYS.EXIT_POLICY),
      this.storage.get(STORAGE_KEYS.ETIQUETTE_MIC),
      this.storage.get(STORAGE_KEYS.LOOKUP_ENABLED),
      this.storage.get(STORAGE_KEYS.LOOKUP_SENSITIVITY),
      this.storage.get(STORAGE_KEYS.LOOKUP_AXIS),
      this.storage.get(STORAGE_KEYS.LOOKUP_CALIBRATION),
      this.storage.get(STORAGE_KEYS.ENGINE_STATE),
    ]);

    let lookUpBaseline: ImuVec3 | null = null;
    let lookUpTarget: ImuVec3 | null = null;
    if (lookUpCalJson) {
      try {
        const parsed = JSON.parse(lookUpCalJson) as { baseline?: ImuVec3 | null; target?: ImuVec3 | null };
        if (parsed.baseline && typeof parsed.baseline.x === 'number') {
          lookUpBaseline = parsed.baseline;
        }
        if (parsed.target && typeof parsed.target.x === 'number') {
          lookUpTarget = parsed.target;
        }
      } catch {
        // ignore corrupt calibration
      }
    }

    const validSens: LookUpSensitivity =
      lookUpSensitivity === 'high' || lookUpSensitivity === 'low' ? lookUpSensitivity : 'medium';
    const validAxis: LookUpAxisMode =
      lookUpAxis === '+x' ||
      lookUpAxis === '-x' ||
      lookUpAxis === '+y' ||
      lookUpAxis === '-y' ||
      lookUpAxis === '+z' ||
      lookUpAxis === '-z'
        ? lookUpAxis
        : 'auto';

    this.settings = {
      relayUrl: relayUrl ?? DEFAULT_SETTINGS.relayUrl,
      pairCode: pairCode ?? DEFAULT_SETTINGS.pairCode,
      standaloneMode: standalone !== null ? standalone === '1' : DEFAULT_SETTINGS.standaloneMode,
      exitPolicy: exitPolicy === 'menu_first' ? 'menu_first' : 'direct_qa',
      etiquetteMicEnabled: etiquetteMic === '1',
      lookUpEnabled: lookUpEnabled !== null ? lookUpEnabled === '1' : true,
      lookUpSensitivity: validSens,
      lookUpAxisMode: validAxis,
      lookUpBaseline,
      lookUpTarget,
    };

    // Ensure Widget localStorage key stays synchronized on startup
    if (this.settings.pairCode) {
      await this.storage.set(STORAGE_KEYS.PAIR_CODE, this.settings.pairCode, true);
    }

    if (engineJson) {
      try {
        const parsed = JSON.parse(engineJson) as ReturnType<ContextOSEngine['serializeState']>;
        if (parsed && parsed.version === 1) {
          this.localEngine.hydrateState(parsed, Date.now());
          this.log(`Hydrated saved engine state (${parsed.decisions?.length ?? 0} decisions)`);
        }
      } catch {
        this.log('Ignoring corrupt persisted engine state');
      }
    }
  }

  private seedStandaloneDefaults(): void {
    const nowMs = Date.now();
    this.localEngine.ingestSignal({
      id: `seed_glasses_${nowMs}`,
      source: 'glasses.status',
      observedAtMs: nowMs,
      receivedAtMs: nowMs,
      rawConfidence: 0.99,
      payload: {
        connectType: 'connected',
        isWearing: true,
        isInCase: false,
        isCharging: false,
        batteryLevel: 92,
        ringConnected: true,
        ringBatteryLevel: 88,
      },
    });
    this.localEngine.ingestContinuityMessage(
      {
        type: 'PRESENCE_HEARTBEAT',
        hostId: 'macbook-pro',
        hostName: 'MacBook Pro',
        os: 'macos',
        observedAtMs: nowMs,
        screenLocked: false,
        hidIdleSec: 12,
        appCategory: 'ide',
        frontmostApp: 'Cursor',
        micInUse: false,
        camInUse: false,
        fullScreenMedia: false,
        proximityOk: true,
      },
      nowMs,
    );
    this.localEngine.tick(nowMs);
  }

  private emitStatus(): void {
    this.cb.onStatusChanged(this.getStatus());
  }

  private emitSnapshot(): void {
    this.cb.onSnapshotUpdated(this.getSnapshot());
  }

  private log(msg: string): void {
    this.cb.onLog?.(`[Transport] ${msg}`);
  }
}
