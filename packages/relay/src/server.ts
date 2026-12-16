import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import {
  ALL_50_CARD_META,
  ALL_50_CARD_SPRITES,
  ContextOSEngine,
  UnifiedContextSelectorEngine,
  isValidUnifiedCardId,
  type ActiveCardView,
  type AmbientSigPayload,
  type CardAction,
  type CardFamily,
  type ContinuityMessage,
  type DayMapSnapshot,
  type DecisionTrace,
  type FocusPayload,
  type HardwareGestureInput,
  type IncomingMessageItem,
  type MotionActivityPayload,
  type PhoneScreenPayload,
  type PolicyRule,
  type SignalEnvelope,
  type SignalSource,
  type SituationState,
  type UnifiedContextCardId,
  type UnifiedEvaluatedCard,
  type UnifiedSelectionResult,
  type WorldState,
} from '@contextos/core';
import {
  SpotifyAdaptivePoller,
  type SpotifyPollerOptions,
  type SpotifyPollerStatus,
  type SpotifyTokenBundle,
} from './spotifyPoller.js';
import { NewsFeedService, type NewsFeedSnapshot } from './newsFeed.js';
import { SocialFeedService, type SocialFeedSnapshot } from './socialFeed.js';
import {
  FEED_PRESETS,
  UniversalFeedService,
  parseOpmlFeeds,
  smartBuildFeedSource,
  type UniversalFeedSnapshot,
} from './feedEngine.js';
import { T3NativeBridge, type T3BridgeSnapshot } from './t3Bridge.js';
import { composeSmartWidget, type SmartWidgetFields } from './smartWidgetComposer.js';
import { MediaArtworkCache } from './artworkCache.js';
import { OpenMeteoWeatherFeed } from './weatherFeed.js';
import { classifyContextIntake, type RawContextIntake } from './signalClassifier.js';
import { IcsCalendarFeed, TravelFxFeed } from './ambientFeeds.js';
import { extractCardsFromEmails } from './emailCardExtractor.js';
import { ConnectorStore, type ConnectorProviderId } from './connectorStore.js';
import { OAuthConnectorManager, type OAuthProviderKey } from './oauthManager.js';
import { renderConnectPortalHtml } from './connectPortal.js';
import {
  INTEGRATION_CATALOG,
  normalizeIntegrationWebhook,
  resolveWebhookProvider,
} from './integrationCatalog.js';

export type RelayClientRole = 'g2_plugin' | 'ios_companion' | 'desktop_agent' | 'studio_ui' | 'unknown';

export interface ConnectedClientInfo {
  clientId: string;
  role: RelayClientRole;
  hostId: string | null;
  hostName: string | null;
  connectedAtMs: number;
  lastSeenMs: number;
}

export interface WidgetDataPayload extends SmartWidgetFields {
  eyebrow: string; // e.g. "NOW PLAYING" / "ROUTE" / "UP NEXT"
  summary: string; // <= 32 UTF-8 bytes for Even Hub 2.5.0 Card View
  headline: string;
  detail: string;
  secondary: string;
  footer: string;
  artwork: string; // base64 PNG/JPEG for Even Hub 2.5.0 imageObject
  artworkVersion: string;
  cardId: string;
  cardDomain: string;
  cardTier: string;
  situation: SituationState;
  nextPlace: string | null;
  battery: number;
  updatedAt: string;
}

export interface InterruptPolicyDecision {
  allow: boolean;
  deferSec: number;
  situation: SituationState;
  confidence: number;
  interruptibility: number;
  reason: string;
}

export interface ExternalT3Summary {
  ask: number;
  run: number;
  fresh: number;
  failed: number;
  line: string;
  needs: Array<{ title: string; wants: string }>;
  asOf: string;
}

export interface WidgetNotificationItem {
  id: string;
  title: string; // <= 100 chars
  description: string; // <= 1000 chars
  createdAtMs: number;
}

export type WidgetNotifyResponse =
  | { notification: { available: false } }
  | {
      notification: {
        available: true;
        id: string;
        title: string;
        description: string;
      };
    };

export type ShortcutEventType =
  | 'app_open'
  | 'wifi_join'
  | 'wifi_leave'
  | 'focus_change'
  | 'workout_start'
  | 'mic_handoff';

export interface ShortcutWebhookPayload {
  event: ShortcutEventType;
  value?: string;
  enabled?: boolean;
  hostId?: string;
  nowMs?: number;
}

export interface ContextOSRelayOptions {
  port?: number;
  host?: string;
  statePath?: string;
  tickIntervalMs?: number;
  deterministicBandit?: boolean;
  nowFn?: () => number;
  authToken?: string;
  controlToken?: string;
  allowedIps?: string[];
  t3SummaryUrl?: string | null;
  defaultLat?: number;
  defaultLon?: number;
  publicBaseUrl?: string;
  connectorsPath?: string | null;
  spotify?: SpotifyPollerOptions;
}

interface TrackedSocket {
  ws: WebSocket;
  info: ConnectedClientInfo;
}

interface RecipientDedupState {
  ackedOrder: string[];
  ackedSet: Set<string>;
  lastPolledAtMs: number;
  pluginVersion: string | null;
}

const MAX_NOTIFY_DEDUP_IDS = 256;
const MAX_NOTIFY_QUEUE = 256;
const MAX_HTTP_BODY_BYTES = 1_048_576; // 1 MB

const CONTINUITY_TYPES = new Set<ContinuityMessage['type']>([
  'PRESENCE_HEARTBEAT',
  'MEDIA_STATE',
  'MEDIA_CONTROL_CMD',
  'INCOMING_MESSAGE',
  'MESSAGE_REPLY_CMD',
  'MESSAGE_REPLY_ACK',
  'MIC_HANDOFF_REQ',
  'MIC_HANDOFF_ACK',
  'MIC_HANDOFF_NACK',
  'MIC_PCM_CHUNK',
  'MIC_TRANSCRIPT_DELTA',
  'MIC_HANDOFF_COMMIT',
  'MIC_HANDOFF_CANCEL',
]);

function generateQuickRepliesForSituation(situation: SituationState, body = ''): string[] {
  const lower = body.toLowerCase();
  if (/\?/.test(body) && /(free|coffee|lunch|dinner|call|meet|coming|there|ready)/i.test(lower)) {
    if (situation === 'DRIVING') return ['Driving now, call you soon', 'On my way!', 'Give me 10 mins'];
    if (situation === 'IN_MEETING' || situation === 'IN_CONVERSATION') {
      return ['In a meeting, call you after', 'Give me 15 mins', 'Sounds good!'];
    }
    if (situation === 'COMMUTING_WALK' || situation === 'ERRAND_WALK') {
      return ['On my way now!', 'Almost there, 5 mins', 'Yes, sounds good!'];
    }
    return ['Yes, sounds good!', 'Give me 5 mins', 'Free to call?'];
  }
  switch (situation) {
    case 'DRIVING':
      return ['Driving right now, text you soon', 'On my way!', 'Call you when I park'];
    case 'IN_MEETING':
    case 'IN_CONVERSATION':
      return ['In a meeting, call you after', 'Give me 10 mins', 'Got it, thanks!'];
    case 'COMMUTING_WALK':
    case 'ERRAND_WALK':
      return ['On my way now!', '5 mins away', 'Sounds good!'];
    default:
      return ['Sounds good!', 'Give me 5 mins', 'Free to call?'];
  }
}

// ---------- LVGL-Safe & Utility Helpers ----------

/**
 * Strips emoji, astral-plane symbols, and control characters unsupported by G2 firmware LVGL font.
 */
export function sanitizeLvglText(input: string): string {
  return input
    .replace(/[\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/[\u2600-\u27BF\uFE00-\uFE0F\u200D]/g, '')
    .replace(/[\x00-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Guarantees a UTF-8 byte length <= maxBytes (required for Even Hub 2.5.0 Widget 32B card summary).
 */
export function truncateUtf8Bytes(input: string, maxBytes: number): string {
  const clean = sanitizeLvglText(input);
  if (Buffer.byteLength(clean, 'utf8') <= maxBytes) return clean;
  if (maxBytes <= 0) return '';

  const ellipsis = maxBytes >= 4 ? '...' : '';
  const budget = maxBytes - Buffer.byteLength(ellipsis, 'utf8');
  let out = '';
  for (const ch of clean) {
    const candidate = out + ch;
    if (Buffer.byteLength(candidate, 'utf8') > budget) break;
    out = candidate;
  }
  return `${out.trimEnd()}${ellipsis}`;
}

export function truncateChars(input: string, maxChars: number): string {
  const clean = sanitizeLvglText(input);
  if (clean.length <= maxChars) return clean;
  if (maxChars <= 3) return clean.slice(0, maxChars);
  return `${clean.slice(0, maxChars - 3).trimEnd()}...`;
}

export function hashRadioSignature(value: string): string {
  return crypto
    .createHash('sha256')
    .update(`contextos:wifi:${value.trim().toLowerCase()}`)
    .digest('hex')
    .slice(0, 16);
}

export function shortcutToSignals(
  body: ShortcutWebhookPayload,
  nowMs: number,
): { signals: SignalEnvelope[]; micHandoffHostId?: string; spotifyTriggered?: boolean } {
  const value = (body.value ?? '').trim();
  const idBase = `shortcut_${body.event}_${nowMs}`;

  switch (body.event) {
    case 'app_open': {
      const payload: PhoneScreenPayload = {
        isScreenActive: body.enabled ?? true,
        foregroundApp: value || 'Unknown',
      };
      return {
        signals: [
          {
            id: idBase,
            source: 'os.phone_screen',
            observedAtMs: nowMs,
            receivedAtMs: nowMs,
            rawConfidence: 0.98,
            deviceId: 'ios-shortcut',
            payload: payload as unknown as Record<string, unknown>,
          },
        ],
        spotifyTriggered: /spotify/i.test(value),
      };
    }

    case 'wifi_join': {
      const payload: AmbientSigPayload = {
        wifiConnected: true,
        radioHashes: value ? [hashRadioSignature(value)] : [],
      };
      return {
        signals: [
          {
            id: idBase,
            source: 'net.ambient_sig',
            observedAtMs: nowMs,
            receivedAtMs: nowMs,
            rawConfidence: 0.96,
            deviceId: 'ios-shortcut',
            payload: payload as unknown as Record<string, unknown>,
          },
        ],
      };
    }

    case 'wifi_leave': {
      const payload: AmbientSigPayload = {
        wifiConnected: false,
        radioHashes: [],
      };
      return {
        signals: [
          {
            id: idBase,
            source: 'net.ambient_sig',
            observedAtMs: nowMs,
            receivedAtMs: nowMs,
            rawConfidence: 0.96,
            deviceId: 'ios-shortcut',
            payload: payload as unknown as Record<string, unknown>,
          },
        ],
      };
    }

    case 'focus_change': {
      const lower = value.toLowerCase();
      const turningOff = body.enabled === false || !value || lower === 'off' || lower === 'none' || lower === 'clear';
      const payload: FocusPayload = {
        isFocused: !turningOff,
        focusName: turningOff ? null : value,
        isOnPhoneCall: false,
      };
      return {
        signals: [
          {
            id: idBase,
            source: 'os.focus',
            observedAtMs: nowMs,
            receivedAtMs: nowMs,
            rawConfidence: 0.99,
            deviceId: 'ios-shortcut',
            payload: payload as unknown as Record<string, unknown>,
          },
        ],
      };
    }

    case 'workout_start': {
      const lower = value.toLowerCase();
      const ending = body.enabled === false || lower === 'end' || lower === 'stop' || lower === 'off';
      const isCycling = /cycl|bike|spin/i.test(value);
      const isWalking = /walk|hike/i.test(value);
      const payload: MotionActivityPayload = {
        stationary: ending,
        walking: !ending && isWalking,
        running: !ending && !isCycling && !isWalking,
        cycling: !ending && isCycling,
        automotive: false,
      };
      return {
        signals: [
          {
            id: idBase,
            source: 'motion.activity',
            observedAtMs: nowMs,
            receivedAtMs: nowMs,
            rawConfidence: 0.97,
            deviceId: 'ios-shortcut',
            payload: payload as unknown as Record<string, unknown>,
          },
        ],
      };
    }

    case 'mic_handoff': {
      return {
        signals: [],
        micHandoffHostId: body.hostId || value || undefined,
      };
    }
  }
}

function isContinuityMessage(value: unknown): value is ContinuityMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof (value as { type: unknown }).type === 'string' &&
    CONTINUITY_TYPES.has((value as { type: ContinuityMessage['type'] }).type)
  );
}

function normalizeIp(raw: string | undefined | null): string {
  if (!raw) return '';
  const trimmed = raw.trim().toLowerCase();
  return trimmed.startsWith('::ffff:') ? trimmed.slice('::ffff:'.length) : trimmed;
}

function isLoopbackIp(raw: string | undefined | null): boolean {
  const ip = normalizeIp(raw);
  return ip === '127.0.0.1' || ip === '::1';
}

function normalizeClientRole(raw: string | null | undefined): RelayClientRole {
  const v = (raw ?? '').toLowerCase().trim();
  if (v === 'g2_plugin' || v === 'g2-plugin' || v === 'plugin' || v === 'even-hub') return 'g2_plugin';
  if (v === 'ios_companion' || v === 'ios-companion' || v === 'ios') return 'ios_companion';
  if (v === 'desktop_agent' || v === 'desktop-agent' || v === 'desktop' || v === 'mac') return 'desktop_agent';
  if (v === 'studio_ui' || v === 'studio-ui' || v === 'studio') return 'studio_ui';
  return 'unknown';
}

// ---------- ContextOSRelayServer ----------

export class ContextOSRelayServer {
  public readonly engine: ContextOSEngine;
  public readonly cardSelector = new UnifiedContextSelectorEngine();
  public readonly spotifyPoller: SpotifyAdaptivePoller;
  public readonly newsFeed = new NewsFeedService();
  public readonly socialFeed = new SocialFeedService();
  public readonly universalFeed = new UniversalFeedService();
  public readonly t3Bridge: T3NativeBridge;
  public readonly artworkCache = new MediaArtworkCache();
  public readonly weatherFeed = new OpenMeteoWeatherFeed();
  public readonly travelFxFeed = new TravelFxFeed();
  public readonly icsCalendarFeed = new IcsCalendarFeed();
  public readonly connectorStore: ConnectorStore;
  public readonly oauthManager: OAuthConnectorManager;

  private readonly requestedPort: number;
  private readonly host: string;
  private readonly statePath?: string;
  private readonly publicBaseUrl?: string;
  private readonly tickIntervalMs: number;
  private readonly nowFn: () => number;
  private readonly authToken?: string;
  private readonly controlToken?: string;
  private readonly allowedIps: Set<string> | null;
  private readonly t3SummaryUrl: string | null;
  private readonly defaultLat?: number;
  private readonly defaultLon?: number;
  private latestT3Summary: ExternalT3Summary | null = null;
  private t3PollTimer: ReturnType<typeof setInterval> | null = null;
  private weatherTimer: ReturnType<typeof setInterval> | null = null;
  private ambientTimer: ReturnType<typeof setInterval> | null = null;
  private newsTimer: ReturnType<typeof setInterval> | null = null;
  private socialTimer: ReturnType<typeof setInterval> | null = null;
  private latestNewsFeed: NewsFeedSnapshot | null = null;
  private latestSocialFeed: SocialFeedSnapshot | null = null;
  private latestUniversalFeed: UniversalFeedSnapshot | null = null;
  private newsStoryIndex = 0;
  private socialPostIndex = 0;
  private readonly dismissedCards = new Map<string, number>();
  private readonly incomingMessages: IncomingMessageItem[] = [];
  private readonly activeContextEvents = new Map<
    string,
    { payload: Record<string, unknown>; expiresAtMs: number }
  >();
  private pinnedPreviewCard: { card: UnifiedEvaluatedCard; expiresAtMs: number } | null = null;

  private httpServer: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private startedAtMs = 0;
  private boundPort = 0;

  private readonly clients = new Map<WebSocket, TrackedSocket>();
  private readonly widgetNotifications: WidgetNotificationItem[] = [];
  private readonly widgetNotificationIds = new Set<string>();
  private readonly recipientStates = new Map<string, RecipientDedupState>();
  private clientSeq = 0;
  private notifySeq = 0;

  constructor(options: ContextOSRelayOptions = {}) {
    this.requestedPort = options.port ?? 8787;
    this.host = options.host ?? '0.0.0.0';
    this.statePath = options.statePath;
    this.tickIntervalMs = options.tickIntervalMs ?? 1_000;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.authToken = options.authToken;
    this.controlToken = options.controlToken;
    this.allowedIps =
      options.allowedIps && options.allowedIps.length > 0
        ? new Set(options.allowedIps.map((ip) => normalizeIp(ip)).filter(Boolean))
        : null;
    this.t3SummaryUrl = options.t3SummaryUrl?.trim() || null;
    this.defaultLat = options.defaultLat;
    this.defaultLon = options.defaultLon;
    this.publicBaseUrl = options.publicBaseUrl?.trim().replace(/\/+$/, '') || undefined;

    const storePath =
      options.connectorsPath !== undefined
        ? options.connectorsPath
        : options.statePath
          ? path.join(path.dirname(options.statePath), 'connectors.json')
          : null;
    this.connectorStore = new ConnectorStore(storePath);
    const savedIcs = this.connectorStore.getIcsCalendarUrl();
    if (savedIcs) this.icsCalendarFeed.setUrl(savedIcs);
    const savedFx = this.connectorStore.getTravelFxPair();
    if (savedFx) this.travelFxFeed.setPair(savedFx.base, savedFx.quote);
    const savedSocial = this.connectorStore.getSocialFeedConfig();
    if (savedSocial) this.socialFeed.setConfig(savedSocial);
    const savedUniversal = this.connectorStore.getUniversalFeedConfig();
    if (savedUniversal) {
      this.universalFeed.setConfig(savedUniversal);
    } else if (savedSocial) {
      if (savedSocial.xBearerToken) this.universalFeed.setConfig({ xBearerToken: savedSocial.xBearerToken });
      for (const h of savedSocial.xHandles) {
        this.universalFeed.upsertSource({ id: `x_${h.toLowerCase()}`, kind: 'x_handle', label: `@${h.slice(0, 12)}`, target: h, category: 'social', enabled: true });
      }
      for (const u of savedSocial.rssUrls) {
        this.universalFeed.upsertSource({ id: `rss_${u.slice(-16).replace(/\W+/g, '_')}`, kind: 'rss', label: 'RSS', target: u, category: 'social', enabled: true });
      }
      for (const b of savedSocial.bskyHandles) {
        this.universalFeed.upsertSource({ id: `bsky_${b.toLowerCase()}`, kind: 'bluesky', label: `@${b.split('.')[0]}`, target: b, category: 'social', enabled: true });
      }
    }

    this.t3Bridge = new T3NativeBridge({
      summaryUrl: this.t3SummaryUrl,
      credPath: options.statePath
        ? path.join(path.dirname(options.statePath), 't3-credential.json')
        : options.connectorsPath === null
          ? null
          : undefined,
      nowFn: this.nowFn,
    });

    this.oauthManager = new OAuthConnectorManager({
      store: this.connectorStore,
      nowFn: this.nowFn,
      callbacks: {
        onCalendarEvents: (events, source) => {
          const nowMs = this.nowFn();
          this.engine.ingestSignal({
            id: `cal_${source}_${nowMs}`,
            source: 'calendar.events',
            observedAtMs: nowMs,
            receivedAtMs: nowMs,
            rawConfidence: 0.98,
            deviceId: source,
            payload: { events },
          });
          this.engine.tick(nowMs);
          this.broadcastWorldState();
        },
        onContextEvent: (cardId, payload, ttlMs) => {
          this.ingestNormalizedCardEvent(cardId, payload, ttlMs, this.nowFn());
        },
        onSpotifyTokens: (bundle) => {
          this.spotifyPoller.setTokens(bundle);
        },
        extractEmailCards: extractCardsFromEmails,
      },
    });

    this.engine = new ContextOSEngine({
      nowMs: this.nowFn(),
      deterministicBandit: options.deterministicBandit ?? false,
      callbacks: {
        onCardRender: (card) => this.handleEngineCardRender(card),
        onCardAction: (action, card) => this.handleEngineCardAction(action, card),
        onMicHandoffControl: (cmd) => this.handleEngineMicControl(cmd),
        onContinuityOutbound: (msg) => this.handleEngineContinuityOutbound(msg),
        onDecisionLogged: (trace) => this.handleEngineDecisionLogged(trace),
      },
    });

    this.spotifyPoller = new SpotifyAdaptivePoller({
      ...(options.spotify ?? {}),
      nowFn: options.spotify?.nowFn ?? this.nowFn,
      onNowPlaying: (payload, env) => {
        options.spotify?.onNowPlaying?.(payload, env);
        if (payload.artworkUrl) {
          const key = payload.trackId ?? `${payload.title ?? ''}_${payload.artist ?? ''}`;
          void this.artworkCache.ingestUrl(key, payload.artworkUrl).then((art) => {
            if (art) this.broadcastArtworkUpdated(art.version);
          });
        } else if (!payload.isPlaying && !payload.title) {
          this.artworkCache.clear();
        }
        this.engine.ingestSignal(env);
        this.engine.tick(this.nowFn());
        this.broadcastWorldState();
      },
    });
  }

  get port(): number {
    return this.boundPort;
  }

  get baseUrl(): string {
    const connectHost = this.host === '0.0.0.0' || this.host === '::' ? '127.0.0.1' : this.host;
    return `http://${connectHost}:${this.boundPort}`;
  }

  get wsUrl(): string {
    const connectHost = this.host === '0.0.0.0' || this.host === '::' ? '127.0.0.1' : this.host;
    return `ws://${connectHost}:${this.boundPort}/ws`;
  }

  async start(): Promise<{ port: number; baseUrl: string; wsUrl: string }> {
    if (this.httpServer) {
      return { port: this.boundPort, baseUrl: this.baseUrl, wsUrl: this.wsUrl };
    }

    this.startedAtMs = this.nowFn();
    this.loadPersistedState();

    this.httpServer = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });

    this.wss = new WebSocketServer({ noServer: true });

    this.httpServer.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname !== '/ws' && url.pathname !== '/') {
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return;
      }
      if (!this.checkPeerIp(req)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      if (!this.checkAuth(req, true)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      this.wss!.handleUpgrade(req, socket, head, (ws) => {
        this.wss!.emit('connection', ws, req);
      });
    });

    this.wss.on('connection', (ws, req) => {
      this.handleWsConnection(ws, req);
    });

    await new Promise<void>((resolve, reject) => {
      this.httpServer!.once('error', reject);
      this.httpServer!.listen(this.requestedPort, this.host, () => {
        this.httpServer!.off('error', reject);
        resolve();
      });
    });

    const addr = this.httpServer.address();
    this.boundPort = typeof addr === 'object' && addr ? addr.port : this.requestedPort;

    if (this.tickIntervalMs > 0) {
      this.tickTimer = setInterval(() => {
        this.engine.tick(this.nowFn());
      }, this.tickIntervalMs);
      this.tickTimer.unref?.();
    }

    this.spotifyPoller.start();
    this.oauthManager.start();

    if (this.tickIntervalMs > 0) {
      if (this.connectorStore.getIcsCalendarUrl()) {
        void this.syncIcsCalendar(true);
      }
      if (this.connectorStore.getTravelFxPair()) {
        void this.refreshTravelFx(true);
      }
      this.ambientTimer = setInterval(() => {
        if (this.connectorStore.getIcsCalendarUrl()) {
          void this.syncIcsCalendar(false);
        }
        if (this.connectorStore.getTravelFxPair() || this.engine.getWorldState().isTravelMode) {
          void this.refreshTravelFx(false);
        }
      }, 5 * 60_000);
      this.ambientTimer.unref?.();

      void this.refreshUniversalFeed(false);
      this.newsTimer = setInterval(() => {
        void this.refreshUniversalFeed(false);
      }, 60_000);
      this.newsTimer.unref?.();

      void this.pollT3Bridge();
      this.t3PollTimer = setInterval(() => {
        void this.pollT3Bridge();
      }, 10_000);
      this.t3PollTimer.unref?.();
    } else if (this.t3SummaryUrl) {
      void this.pollT3Summary();
    }

    if (typeof this.defaultLat === 'number' && typeof this.defaultLon === 'number') {
      void this.refreshWeatherForCoords(this.defaultLat, this.defaultLon, true);
      this.weatherTimer = setInterval(() => {
        if (typeof this.defaultLat === 'number' && typeof this.defaultLon === 'number') {
          void this.refreshWeatherForCoords(this.defaultLat, this.defaultLon, false);
        }
      }, 10 * 60_000);
      this.weatherTimer.unref?.();
    }

    return { port: this.boundPort, baseUrl: this.baseUrl, wsUrl: this.wsUrl };
  }

  async stop(): Promise<void> {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.t3PollTimer) {
      clearInterval(this.t3PollTimer);
      this.t3PollTimer = null;
    }
    if (this.weatherTimer) {
      clearInterval(this.weatherTimer);
      this.weatherTimer = null;
    }
    if (this.ambientTimer) {
      clearInterval(this.ambientTimer);
      this.ambientTimer = null;
    }
    if (this.newsTimer) {
      clearInterval(this.newsTimer);
      this.newsTimer = null;
    }
    if (this.socialTimer) {
      clearInterval(this.socialTimer);
      this.socialTimer = null;
    }
    this.oauthManager.stop();
    this.spotifyPoller.stop();
    this.persistState();

    for (const { ws } of this.clients.values()) {
      try {
        ws.close(1001, 'Relay shutting down');
      } catch {
        // ignore close errors
      }
    }
    this.clients.clear();

    if (this.wss) {
      await new Promise<void>((resolve) => {
        this.wss!.close(() => resolve());
      });
      this.wss = null;
    }

    if (this.httpServer) {
      await new Promise<void>((resolve) => {
        this.httpServer!.close(() => resolve());
      });
      this.httpServer = null;
    }

    this.boundPort = 0;
  }

  getConnectedClientsSummary(): {
    total: number;
    byRole: Record<RelayClientRole, number>;
    clients: ConnectedClientInfo[];
  } {
    const byRole: Record<RelayClientRole, number> = {
      g2_plugin: 0,
      ios_companion: 0,
      desktop_agent: 0,
      studio_ui: 0,
      unknown: 0,
    };
    const list: ConnectedClientInfo[] = [];
    for (const { info } of this.clients.values()) {
      byRole[info.role] += 1;
      list.push({ ...info });
    }
    return { total: list.length, byRole, clients: list };
  }

  /**
   * Enqueues a notification for Even Hub 2.5.0 Widget `POST /api/widget/notify`.
   * Deduplicated by `id`, enforces `title <= 100 chars` and `description <= 1000 chars`.
   */
  enqueueWidgetNotification(input: { id?: string; title: string; description: string }): WidgetNotificationItem {
    const nowMs = this.nowFn();
    const id = (input.id ?? `notif_${nowMs.toString(36)}_${++this.notifySeq}`).trim();
    const existing = this.widgetNotifications.find((n) => n.id === id);
    if (existing) return existing;

    const item: WidgetNotificationItem = {
      id,
      title: truncateChars(input.title || 'ContextOS', 100),
      description: truncateChars(input.description || '', 1000),
      createdAtMs: nowMs,
    };
    this.widgetNotifications.push(item);
    this.widgetNotificationIds.add(id);

    while (this.widgetNotifications.length > MAX_NOTIFY_QUEUE) {
      const removed = this.widgetNotifications.shift();
      if (removed) this.widgetNotificationIds.delete(removed.id);
    }
    return item;
  }

  getActiveIncomingMessage(nowMs = this.nowFn()): IncomingMessageItem | null {
    const cutoff = nowMs - 15 * 60_000;
    return (
      this.incomingMessages.find(
        (m) => !m.dismissed && !m.repliedAtMs && m.receivedAtMs >= cutoff,
      ) ?? null
    );
  }

  ingestIncomingMessage(input: {
    id?: string;
    sender: string;
    handle: string;
    body: string;
    channel?: 'imessage' | 'sms' | 'whatsapp' | 'other';
    receivedAtMs?: number;
  }): IncomingMessageItem {
    const nowMs = input.receivedAtMs ?? this.nowFn();
    const id = (input.id ?? `msg_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`).trim();
    const existing = this.incomingMessages.find((m) => m.id === id);
    if (existing) return existing;

    const ws = this.engine.getWorldState();
    const item: IncomingMessageItem = {
      id,
      sender: sanitizeLvglText(input.sender || input.handle || 'Text').slice(0, 32) || 'Text',
      handle: input.handle.trim() || input.sender.trim(),
      body: sanitizeLvglText(input.body).slice(0, 240),
      channel: input.channel ?? 'imessage',
      receivedAtMs: nowMs,
      quickReplies: generateQuickRepliesForSituation(ws.dominantSituation, input.body),
      repliedAtMs: null,
      replyText: null,
      dismissed: false,
    };
    this.incomingMessages.unshift(item);
    while (this.incomingMessages.length > 30) {
      this.incomingMessages.pop();
    }

    // Gate Even glasses notification with ContextOS I(t)
    const gate = this.evaluateInterruptPolicy({ category: 'incoming_message', urgency: 'high' });
    if (gate.allow) {
      this.enqueueWidgetNotification({
        id: `text_${item.id}`,
        title: `Text from ${item.sender}`,
        description: item.body,
      });
    }

    this.broadcastJson({ type: 'incoming_message', message: item, timestampMs: nowMs });
    this.broadcastWorldState();
    return item;
  }

  private getActiveContextEventsMap(nowMs: number): Record<string, Record<string, unknown>> {
    const out: Record<string, Record<string, unknown>> = {};
    for (const [cardId, entry] of this.activeContextEvents.entries()) {
      if (nowMs >= entry.expiresAtMs) {
        this.activeContextEvents.delete(cardId);
        continue;
      }
      out[cardId] = entry.payload;
    }

    // Auto-inject passive Open-Meteo UV & Golden Hour signals when available globally (zero config)
    const latestWeather = this.weatherFeed.getLatest();
    if (latestWeather) {
      if (!out.uv_air_quality && latestWeather.uvIndex !== null && latestWeather.uvIndex >= 6) {
        out.uv_air_quality = {
          uvIndex: latestWeather.uvIndex,
          tempC: latestWeather.payload.tempC,
          receivedAtMs: latestWeather.fetchedAtMs,
        };
      }
      if (
        !out.sunset_golden_hour &&
        latestWeather.sunsetInMin !== null &&
        latestWeather.sunsetInMin > 0 &&
        latestWeather.sunsetInMin <= 50
      ) {
        out.sunset_golden_hour = {
          sunsetInMin: latestWeather.sunsetInMin,
          condition: latestWeather.payload.condition,
          receivedAtMs: latestWeather.fetchedAtMs,
        };
      }
    }

    // Auto-inject zero-key live Frankfurter FX rate when configured or travelling
    const latestFx = this.travelFxFeed.getLatest();
    if (latestFx && !out.currency_travel) {
      out.currency_travel = {
        baseCurrency: latestFx.base,
        localCurrency: latestFx.quote,
        rate: latestFx.rate,
        forceShow: Boolean(this.connectorStore.getTravelFxPair()),
        receivedAtMs: latestFx.fetchedAtMs,
      };
    }

    // Always feed live RSS/HN news into the 50-card deck so the user can always read News!
    if (this.latestNewsFeed && this.latestNewsFeed.items.length > 0 && !out.breaking_news_brief) {
      out.breaking_news_brief = {
        stories: this.latestNewsFeed.items.slice(0, 8).map((item) => ({
          headline: item.title,
          summary: item.summary,
          source: item.source,
          category: item.category ?? 'news',
          publishedAtMs: item.publishedAtMs ?? this.latestNewsFeed!.fetchedAtMs,
        })),
        storyIndex: this.newsStoryIndex,
        storyCount: Math.min(8, this.latestNewsFeed.items.length),
        forceShow: true,
        receivedAtMs: this.latestNewsFeed.fetchedAtMs,
      };
    }

    return out;
  }

  private syncFeedsFromUniversal(snap: UniversalFeedSnapshot): void {
    this.latestUniversalFeed = snap;
    this.latestNewsFeed = {
      items: snap.newsItems.slice(0, 24).map((item) => ({
        id: item.id,
        title: item.title,
        summary: item.summary,
        source: item.sourceLabel,
        category: item.category === 'tech' ? 'tech' : item.category === 'news' ? 'world' : 'local',
        publishedAtMs: item.publishedAtMs,
        url: item.url,
      })),
      fetchedAtMs: snap.fetchedAtMs,
      live: snap.live,
    };
    const cfg = this.universalFeed.getConfig();
    const hasX = cfg.hasXBearerToken || cfg.sources.some((s) => s.enabled && (s.kind === 'x_handle' || s.kind === 'x_query' || s.kind === 'x_list'));
    this.latestSocialFeed = {
      items: snap.socialItems.slice(0, 24).map((item) => ({
        id: item.id,
        platform:
          item.kind === 'x_handle' || item.kind === 'x_query' || item.kind === 'x_list'
            ? 'x'
            : item.kind === 'bluesky'
              ? 'bluesky'
              : item.kind === 'rss' || item.kind === 'mastodon'
                ? 'rss'
                : 'pulse',
        author: item.author || item.sourceLabel,
        handle: item.handle || `@${item.sourceLabel.replace(/^@+/, '')}`,
        text: item.title,
        publishedAtMs: item.publishedAtMs,
        url: item.url,
      })),
      fetchedAtMs: snap.fetchedAtMs,
      live: snap.socialItems.length > 0,
      configuredSources: cfg.sources.filter((s) => s.enabled).length,
      mode: hasX ? 'x_api' : cfg.sources.some((s) => s.enabled && s.kind === 'rss') ? 'rss_bridge' : 'bluesky',
    };
  }

  private async refreshUniversalFeed(force: boolean): Promise<UniversalFeedSnapshot | null> {
    try {
      const snap = await this.universalFeed.getFeed(force, this.nowFn());
      this.syncFeedsFromUniversal(snap);
      this.broadcastWorldState();
      return snap;
    } catch {
      return this.latestUniversalFeed;
    }
  }

  private async refreshLiveNews(force: boolean): Promise<void> {
    const snap = await this.refreshUniversalFeed(force);
    if (snap && snap.items.length > 0) return;
    try {
      const fallback = await this.newsFeed.getHeadlines(force, this.nowFn());
      if (fallback.items.length > 0) {
        this.latestNewsFeed = fallback;
        this.broadcastWorldState();
      }
    } catch {
      // non-fatal
    }
  }

  private async refreshSocialFeed(force: boolean): Promise<void> {
    const snap = await this.refreshUniversalFeed(force);
    if (snap && snap.socialItems.length > 0) return;
    try {
      const fallback = await this.socialFeed.getPosts(force, this.nowFn());
      if (fallback.items.length > 0) {
        this.latestSocialFeed = fallback;
        this.broadcastWorldState();
      }
    } catch {
      // non-fatal
    }
  }

  private async pollT3Bridge(): Promise<void> {
    try {
      const snap: T3BridgeSnapshot = await this.t3Bridge.refresh(false);
      if (snap.connected) {
        const needs = snap.threads
          .filter((t) => t.status === 'ask' || t.status === 'failed')
          .slice(0, 3)
          .map((t) => ({ title: t.title, wants: t.wants }));
        const lineParts: string[] = [];
        if (snap.counts.ask > 0) lineParts.push(`★ ${snap.counts.ask} need you`);
        if (snap.counts.run > 0) lineParts.push(`▶ ${snap.counts.run} running`);
        if (snap.counts.failed > 0) lineParts.push(`× ${snap.counts.failed} failed`);
        this.latestT3Summary = {
          ask: snap.counts.ask,
          run: snap.counts.run,
          fresh: 0,
          failed: snap.counts.failed,
          line: lineParts.join(' · ') || 'All quiet',
          needs,
          asOf: new Date(snap.fetchedAtMs || this.nowFn()).toISOString(),
        };
        this.broadcastWorldState();
        return;
      }
    } catch {
      // fall back to summary URL
    }
    if (this.t3SummaryUrl) {
      await this.pollT3Summary();
    }
  }

  private ingestNormalizedCardEvent(
    cardId: string,
    payload: Record<string, unknown>,
    ttlMs: number,
    nowMs: number,
  ): void {
    if (payload.dismissed === true) {
      this.activeContextEvents.delete(cardId);
      this.broadcastWorldState();
      return;
    }
    if (cardId === 'incoming_text') {
      this.ingestIncomingMessage({
        sender: String(payload.sender ?? 'Text'),
        handle: String(payload.handle ?? payload.sender ?? 'unknown'),
        body: String(payload.body ?? payload.title ?? ''),
        channel:
          payload.channel === 'sms' || payload.channel === 'whatsapp' || payload.channel === 'other'
            ? payload.channel
            : 'imessage',
        receivedAtMs: nowMs,
      });
      return;
    }
    if (cardId === 'music_now_playing') {
      const title = typeof payload.title === 'string' ? payload.title.trim() : null;
      const artist = typeof payload.artist === 'string' ? payload.artist.trim() : null;
      const isPlaying = payload.isPlaying !== false && Boolean(title);
      this.engine.ingestSignal({
        id: `media_wh_${nowMs}`,
        source: 'media.now_playing',
        observedAtMs: nowMs,
        receivedAtMs: nowMs,
        rawConfidence: 0.96,
        deviceId: String(payload.source ?? 'webhook'),
        payload: {
          sourceDeviceId: String(payload.source ?? 'webhook'),
          sourceKind: 'external_speaker',
          isPlaying,
          playbackRate: isPlaying ? 1 : 0,
          mediaType: 'music',
          trackId: title ? `wh_${title}_${artist ?? ''}` : null,
          title,
          artist,
          durationSec: typeof payload.durationSec === 'number' ? payload.durationSec : 210,
          elapsedSec: typeof payload.elapsedSec === 'number' ? payload.elapsedSec : 0,
          provider: 'other',
          sourceLabel: typeof payload.source === 'string' ? payload.source : 'Media',
        },
      });
      this.engine.tick(nowMs);
      this.broadcastWorldState();
      return;
    }

    this.pinnedPreviewCard = null;
    this.activeContextEvents.set(cardId, {
      payload: { ...payload, receivedAtMs: typeof payload.receivedAtMs === 'number' ? payload.receivedAtMs : nowMs },
      expiresAtMs: nowMs + Math.max(10_000, ttlMs),
    });
    const deck = this.evaluateContextDeck(nowMs);
    if (deck.notifyCandidate) {
      this.enqueueWidgetNotification({
        id: deck.notifyCandidate.dedupeId,
        title: deck.notifyCandidate.title,
        description: deck.notifyCandidate.description,
      });
    }
    this.broadcastWorldState();
  }

  private resolveRequestPublicBase(req: http.IncomingMessage): string {
    if (this.publicBaseUrl) return this.publicBaseUrl;
    const xfProto = req.headers['x-forwarded-proto'];
    const proto = Array.isArray(xfProto) ? xfProto[0] : xfProto || 'http';
    const host = req.headers['x-forwarded-host'] || req.headers.host || `127.0.0.1:${this.boundPort}`;
    const hostStr = Array.isArray(host) ? host[0] : host;
    return `${proto}://${hostStr}`.replace(/\/+$/, '');
  }

  private async syncIcsCalendar(force: boolean): Promise<boolean> {
    const snap = await this.icsCalendarFeed.refreshIfStale(this.nowFn(), force);
    if (!snap) {
      this.oauthManager.markFeedSync('ics_calendar', this.icsCalendarFeed.getLastError());
      return false;
    }
    const nowMs = this.nowFn();
    this.engine.ingestSignal({
      id: `cal_ics_${nowMs}`,
      source: 'calendar.events',
      observedAtMs: nowMs,
      receivedAtMs: nowMs,
      rawConfidence: 0.98,
      deviceId: 'ics-feed',
      payload: { events: snap.events },
    });
    for (const inv of snap.pendingInvites.slice(0, 2)) {
      this.activeContextEvents.set('calendar_invite', {
        payload: {
          title: inv.title,
          organizer: inv.organizer,
          when: new Date(inv.startMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          receivedAtMs: nowMs,
        },
        expiresAtMs: nowMs + 60 * 60_000,
      });
    }
    for (const bday of snap.birthdays.slice(0, 1)) {
      this.activeContextEvents.set('birthday_reminder', {
        payload: {
          person: bday.person,
          detail: bday.turningAge ? `Turning ${bday.turningAge} today` : 'Birthday today',
          receivedAtMs: nowMs,
        },
        expiresAtMs: nowMs + 12 * 3_600_000,
      });
    }
    this.engine.tick(nowMs);
    this.oauthManager.markFeedSync('ics_calendar', null);
    this.broadcastWorldState();
    return true;
  }

  private async refreshTravelFx(force: boolean): Promise<boolean> {
    const snap = await this.travelFxFeed.refreshIfStale(this.nowFn(), force);
    if (!snap) return false;
    this.oauthManager.markFeedSync('travel_fx', null);
    this.broadcastWorldState();
    return true;
  }

  /** Evaluates all 50 ContextOS cards against live WorldState + classified intake events + passive feeds. */
  evaluateContextDeck(nowMs = this.nowFn()): UnifiedSelectionResult {
    const ws = this.engine.getWorldState();
    const suppressedIds = new Set<UnifiedContextCardId>();
    for (const [id, exp] of this.dismissedCards.entries()) {
      if (nowMs >= exp) {
        this.dismissedCards.delete(id);
      } else if (isValidUnifiedCardId(id)) {
        suppressedIds.add(id);
      }
    }
    const result = this.cardSelector.select({
      worldState: ws,
      signals: {
        activeMessage: this.getActiveIncomingMessage(nowMs),
        t3Summary: this.latestT3Summary,
        hasAlbumArtwork: this.artworkCache.hasLiveArtwork(),
      },
      events: this.getActiveContextEventsMap(nowMs),
      suppressedIds,
      nowMs,
    });

    if (this.pinnedPreviewCard && nowMs < this.pinnedPreviewCard.expiresAtMs) {
      const pinned = this.pinnedPreviewCard.card;
      const rest = result.rankedDeck.filter((c) => c.id !== pinned.id);
      return {
        ...result,
        winner: pinned,
        rankedDeck: [pinned, ...rest],
      };
    } else if (this.pinnedPreviewCard) {
      this.pinnedPreviewCard = null;
    }

    return result;
  }

  /** Builds the exact Even Hub 2.5.0 Widget `data.endpoint` JSON payload (Card + Expanded views). */
  buildWidgetData(nowMs = this.nowFn()): WidgetDataPayload {
    const ws = this.engine.getWorldState();
    const active = this.engine.getActiveCard();
    const deck = this.evaluateContextDeck(nowMs);
    const topNext = ws.place.predictedNextPlaces[0] ?? null;
    const nextPlaceStr = topNext
      ? sanitizeLvglText(
          topNext.etaSeconds !== null
            ? `${topNext.label} (${Math.max(1, Math.round(topNext.etaSeconds / 60))}m)`
            : topNext.label,
        )
      : null;

    // Extract active server_alert if firing so Smart Widget surfaces it immediately
    const srvEv = this.activeContextEvents.get('server_alert');
    const activeAlertSummary =
      srvEv && nowMs < srvEv.expiresAtMs && srvEv.payload.resolved !== true && srvEv.payload.active !== false
        ? {
            service: String(srvEv.payload.service ?? srvEv.payload.title ?? 'Homelab'),
            host: typeof srvEv.payload.host === 'string' ? srvEv.payload.host : undefined,
            metric: typeof srvEv.payload.metric === 'string' ? srvEv.payload.metric : undefined,
            severity: typeof srvEv.payload.severity === 'string' ? srvEv.payload.severity : 'high',
          }
        : null;

    const smartWidget = composeSmartWidget({
      nowMs,
      worldState: ws,
      deck,
      t3: this.t3Bridge.getLatest(),
      weather: this.weatherFeed.getLatest(),
      news: this.latestNewsFeed,
      social: this.latestSocialFeed,
      unifiedFeed: this.latestUniversalFeed,
      incomingMessages: this.incomingMessages.map((m) => ({
        sender: m.sender,
        body: m.body,
        repliedAtMs: m.repliedAtMs ?? undefined,
        receivedAtMs: m.receivedAtMs,
      })),
      activeAlertSummary,
    });

    // Preserve legacy P0_SAFETY_URGENT active card compatibility (e.g. direct engine.submitCandidate alerts)
    if (
      active &&
      active.card.tier === 'P0_SAFETY_URGENT' &&
      !this.pinnedPreviewCard &&
      deck.winner.tier !== 'P0_URGENT'
    ) {
      const spriteId: UnifiedContextCardId =
        active.card.family === 'weather_shift'
          ? 'rain_shift'
          : active.card.family === 'walk_nav'
            ? 'walk_route'
            : active.card.family === 'music'
              ? 'music_now_playing'
              : 'rain_shift';
      const art = this.artworkCache.getCardArtwork({
        cardId: spriteId,
        spriteRows: ALL_50_CARD_SPRITES[spriteId],
        accentStyle: 'urgent',
        preferLiveAlbumArt: false,
      });
      return {
        ...smartWidget,
        eyebrow: truncateUtf8Bytes(sanitizeLvglText(active.card.eyebrow.toUpperCase()), 32),
        summary: truncateUtf8Bytes(sanitizeLvglText(active.card.headline), 32),
        headline: truncateUtf8Bytes(sanitizeLvglText(active.card.headline), 128),
        detail: truncateUtf8Bytes(sanitizeLvglText(active.card.detail), 256),
        secondary: truncateUtf8Bytes(
          sanitizeLvglText(nextPlaceStr ? `Next: ${nextPlaceStr}` : ws.dominantSituation.replace(/_/g, ' ')),
          128,
        ),
        artwork: art.base64,
        artworkVersion: art.version,
        cardId: spriteId,
        cardDomain: 'core',
        cardTier: 'P0_URGENT',
        situation: ws.dominantSituation,
        nextPlace: nextPlaceStr ? truncateUtf8Bytes(nextPlaceStr, 64) : null,
        battery: ws.hardware.glassesBatteryPct,
        updatedAt: new Date(nowMs).toISOString(),
      };
    }

    const winner = deck.winner;
    const art = this.artworkCache.getCardArtwork({
      cardId: winner.id,
      spriteRows: winner.sprite,
      accentStyle: winner.accentStyle,
      preferLiveAlbumArt: winner.usesAlbumArt,
    });

    return {
      ...smartWidget,
      eyebrow: truncateUtf8Bytes(sanitizeLvglText(winner.widget.eyebrow), 32),
      summary: truncateUtf8Bytes(sanitizeLvglText(winner.widget.summary), 32),
      headline: truncateUtf8Bytes(sanitizeLvglText(winner.widget.headline), 128),
      detail: truncateUtf8Bytes(sanitizeLvglText(winner.widget.detail), 256),
      secondary: truncateUtf8Bytes(sanitizeLvglText(winner.widget.secondary), 128),
      artwork: art.base64,
      artworkVersion: art.version,
      cardId: winner.id,
      cardDomain: winner.domain,
      cardTier: winner.tier,
      situation: ws.dominantSituation,
      nextPlace: nextPlaceStr ? truncateUtf8Bytes(nextPlaceStr, 64) : null,
      battery: ws.hardware.glassesBatteryPct,
      updatedAt: new Date(nowMs).toISOString(),
    };
  }

  /**
   * Evaluates whether an external Even G2 app (e.g. t3-g2) should interrupt the wearer right now.
   * Shared ambient I(t) gatekeeper so multiple G2 apps never spam or double-ping during calls/driving/sleep.
   */
  evaluateInterruptPolicy(params: {
    category?: string;
    urgency?: 'critical' | 'high' | 'normal' | 'low';
  }): InterruptPolicyDecision {
    const ws = this.engine.getWorldState();
    const sit = ws.dominantSituation;
    const urgency = params.urgency ?? 'normal';
    const conf = Number(ws.situationConfidence.toFixed(2));
    const isCall = ws.etiquetteAndSafety.isOnPhoneCall || ws.continuity.desktopCallActive;
    const isConv = sit === 'IN_CONVERSATION' || ws.etiquetteAndSafety.isSpeakingOrInConversation;
    const isMeeting = sit === 'IN_MEETING' || ws.calendar.inActiveMeeting;
    const isDriving = sit === 'DRIVING' || ws.etiquetteAndSafety.isDrivingSafetyLock;
    const isSleeping = sit === 'SLEEPING';

    let interruptibility = 0.85;
    if (isSleeping) interruptibility = 0.05;
    else if (isDriving) interruptibility = 0.1;
    else if (isCall) interruptibility = 0.2;
    else if (isConv || isMeeting) interruptibility = 0.3;
    else if (sit === 'DEEP_WORK') interruptibility = 0.55;
    else if (ws.etiquetteAndSafety.isFocusModeActive) interruptibility = 0.45;

    if (urgency === 'critical') {
      return { allow: true, deferSec: 0, situation: sit, confidence: conf, interruptibility, reason: 'Critical urgency bypasses suppression' };
    }
    if (isSleeping) {
      return { allow: false, deferSec: 900, situation: sit, confidence: conf, interruptibility, reason: 'User is sleeping' };
    }
    if (isDriving) {
      return { allow: false, deferSec: 300, situation: sit, confidence: conf, interruptibility, reason: 'Driving safety lock active' };
    }
    if (isCall && urgency !== 'high') {
      return { allow: false, deferSec: 240, situation: sit, confidence: conf, interruptibility, reason: 'Active voice/video call' };
    }
    if ((isConv || isMeeting) && (urgency === 'low' || urgency === 'normal')) {
      return { allow: false, deferSec: 180, situation: sit, confidence: conf, interruptibility, reason: `Deferring ${urgency} alert during ${sit}` };
    }
    if (sit === 'DEEP_WORK' && urgency === 'low') {
      return { allow: false, deferSec: 120, situation: sit, confidence: conf, interruptibility, reason: 'Deferring low-urgency alert during DEEP_WORK' };
    }
    return { allow: true, deferSec: 0, situation: sit, confidence: conf, interruptibility, reason: `Allowed (${urgency}) in ${sit}` };
  }

  /** Evaluates an Even Hub 2.5.0 Widget `notify.endpoint` poll for a given recipient ID. */
  pollWidgetNotification(
    recipientId: string,
    receivedIds: string[] = [],
    pluginVersion: string | null = null,
    nowMs = this.nowFn(),
  ): WidgetNotifyResponse {
    const key = recipientId.trim() || 'default';
    let state = this.recipientStates.get(key);
    if (!state) {
      state = {
        ackedOrder: [],
        ackedSet: new Set<string>(),
        lastPolledAtMs: nowMs,
        pluginVersion,
      };
      this.recipientStates.set(key, state);
    }
    state.lastPolledAtMs = nowMs;
    if (pluginVersion) state.pluginVersion = pluginVersion;

    // Record all ACKed IDs (Even App sends up to 64 IDs; Relay remembers last 256 IDs per recipient)
    for (const rawId of receivedIds) {
      if (typeof rawId !== 'string' || rawId.length === 0) continue;
      if (!state.ackedSet.has(rawId)) {
        state.ackedSet.add(rawId);
        state.ackedOrder.push(rawId);
        while (state.ackedOrder.length > MAX_NOTIFY_DEDUP_IDS) {
          const evicted = state.ackedOrder.shift();
          if (evicted) state.ackedSet.delete(evicted);
        }
      }
    }

    // Return at most 1 un-ACKed notification per poll
    const next = this.widgetNotifications.find((item) => !state!.ackedSet.has(item.id));
    if (!next) {
      return { notification: { available: false } };
    }

    return {
      notification: {
        available: true,
        id: next.id,
        title: truncateChars(next.title, 100),
        description: truncateChars(next.description, 1000),
      },
    };
  }

  /** Routes an inbound ContinuityMessage through the engine and across WebSocket peers. */
  handleContinuityMessage(
    msg: ContinuityMessage,
    senderWs: WebSocket | null = null,
    nowMs = this.nowFn(),
  ): ContinuityMessage | null {
    // Associate desktop agent socket metadata on PRESENCE_HEARTBEAT
    if (msg.type === 'PRESENCE_HEARTBEAT' && senderWs) {
      const tracked = this.clients.get(senderWs);
      if (tracked) {
        tracked.info.role = 'desktop_agent';
        tracked.info.hostId = msg.hostId;
        tracked.info.hostName = msg.hostName;
        tracked.info.lastSeenMs = nowMs;
      }
    }

    if (msg.type === 'INCOMING_MESSAGE') {
      this.ingestIncomingMessage({
        id: msg.id,
        sender: msg.sender,
        handle: msg.handle,
        body: msg.body,
        channel: msg.channel,
        receivedAtMs: msg.receivedAtMs,
      });
      return null;
    }

    if (msg.type === 'MESSAGE_REPLY_CMD') {
      const target = this.incomingMessages.find((m) => m.id === msg.messageId);
      if (target) {
        target.repliedAtMs = nowMs;
        target.replyText = msg.replyText;
      }
      this.routeToHostOrPeers(msg, msg.targetHostId, senderWs);
      this.broadcastWorldState();
      return null;
    }

    if (msg.type === 'MESSAGE_REPLY_ACK') {
      this.broadcastJson(msg, senderWs);
      return null;
    }

    if (msg.type === 'MEDIA_CONTROL_CMD') {
      this.routeMediaControlCommand(msg, senderWs);
      return null;
    }

    if (msg.type === 'MIC_PCM_CHUNK') {
      const statusBefore = this.engine.micHandoff.getStatus();
      const sessionActive =
        (statusBefore.state === 'ARMING_BLE_MIC' || statusBefore.state === 'STREAMING_TRANSCRIPTION') &&
        statusBefore.sessionId === msg.sessionId;

      // Always ingest into engine so droppedOtherFrames / noisyWarning telemetry updates accurately (EC-56)
      this.engine.ingestContinuityMessage(msg, nowMs);

      // Coworker Speech Filter (EC-56): drop `speakerRole === 'other'` before forwarding to Desktop ASR!
      if (sessionActive && msg.speakerRole !== 'other') {
        this.routeToHostOrPeers(msg, statusBefore.targetHostId, senderWs);
      }
      return null;
    }

    if (msg.type === 'MIC_TRANSCRIPT_DELTA') {
      const statusBefore = this.engine.micHandoff.getStatus();
      this.engine.ingestContinuityMessage(msg, nowMs);
      if (statusBefore.sessionId === msg.sessionId) {
        this.broadcastJson(msg, senderWs);
      }
      return null;
    }

    if (msg.type === 'MIC_HANDOFF_REQ') {
      const reply = this.engine.ingestContinuityMessage(msg, nowMs);
      // Forward the request itself to non-sender peers (e.g. G2 plugin / Studio UI) if accepted
      if (reply?.type === 'MIC_HANDOFF_ACK') {
        this.broadcastJson(msg, senderWs);
      }
      this.broadcastWorldState();
      return reply;
    }

    if (msg.type === 'MIC_HANDOFF_COMMIT') {
      const resolved = this.engine.ingestContinuityMessage(msg, nowMs) ?? msg;
      // Broadcast resolved commit to peers (and sender if engine filled finalText from partialTranscript)
      const exclude = msg.finalText !== undefined ? senderWs : null;
      this.broadcastJson(resolved, exclude);
      this.broadcastWorldState();
      return resolved;
    }

    if (msg.type === 'MIC_HANDOFF_CANCEL') {
      this.engine.ingestContinuityMessage(msg, nowMs);
      this.broadcastJson(msg, senderWs);
      this.broadcastWorldState();
      return null;
    }

    // PRESENCE_HEARTBEAT & MEDIA_STATE
    const reply = this.engine.ingestContinuityMessage(msg, nowMs);
    if (msg.type === 'MEDIA_STATE') {
      this.spotifyPoller.setSignalGate('mac', Boolean(msg.isPlaying));
      const artKey = msg.trackId ?? `${msg.title ?? ''}_${msg.artist ?? ''}`;
      if (msg.artworkDataBase64) {
        const art = this.artworkCache.ingestBase64(artKey, msg.artworkDataBase64, msg.artworkMimeType);
        if (art) this.broadcastArtworkUpdated(art.version);
      } else if (msg.artworkUrl) {
        void this.artworkCache.ingestUrl(artKey, msg.artworkUrl).then((art) => {
          if (art) this.broadcastArtworkUpdated(art.version);
        });
      } else if (!msg.isPlaying && !msg.title) {
        this.artworkCache.clear();
      }
    }
    this.engine.tick(nowMs);
    this.broadcastWorldState();
    // Strip heavy artworkDataBase64 before echoing continuity message to other WS peers
    const wireMsg =
      msg.type === 'MEDIA_STATE' && msg.artworkDataBase64
        ? { ...msg, artworkDataBase64: undefined }
        : msg;
    this.broadcastJson(wireMsg, senderWs);
    return reply;
  }

  // ---------- Engine Callback Handlers ----------

  private handleEngineCardRender(card: ActiveCardView | null): void {
    const nowMs = this.nowFn();
    this.broadcastJson({
      type: 'card_render',
      card,
      timestampMs: nowMs,
    });
    if (card && card.state === 'PRESENTED') {
      this.enqueueWidgetNotification({
        id: card.decisionId,
        title: card.card.headline,
        description: `${card.card.eyebrow} - ${card.card.detail}`,
      });
    }
  }

  private handleEngineCardAction(action: CardAction, _card: ActiveCardView): void {
    // If media action has no desktop targetHostId and Spotify Connect poller is configured, execute it!
    if (
      !action.targetHostId &&
      this.spotifyPoller.isConfigured() &&
      (action.command === 'media_next' ||
        action.command === 'media_prev' ||
        action.command === 'media_play_pause')
    ) {
      const ws = this.engine.getWorldState();
      if (action.command === 'media_next') void this.spotifyPoller.next();
      else if (action.command === 'media_prev') void this.spotifyPoller.previous();
      else if (action.command === 'media_play_pause') {
        if (ws.media.isPlaying) void this.spotifyPoller.pause();
        else void this.spotifyPoller.play();
      }
      return;
    }

    if (action.command === 'start_mic_handoff') {
      const ws = this.engine.getWorldState();
      const targetHostId = action.targetHostId ?? ws.continuity.activeHostId ?? 'mac-primary';
      this.handleContinuityMessage({
        type: 'MIC_HANDOFF_REQ',
        sessionId: `mic_${this.nowFn().toString(36)}`,
        targetHostId,
        initiator: 'ring_gesture',
        targetSink: 'focused_cursor',
        autoEndpointSilenceMs: 2_200,
      });
    } else if (action.command === 'stop_mic_handoff') {
      const st = this.engine.micHandoff.getStatus();
      if (st.sessionId) {
        this.handleContinuityMessage({
          type: 'MIC_HANDOFF_COMMIT',
          sessionId: st.sessionId,
        });
      }
    }
  }

  private handleEngineMicControl(cmd: {
    openMic: boolean;
    status: ReturnType<ContextOSEngine['micHandoff']['getStatus']>;
  }): void {
    this.broadcastJson({
      type: 'mic_handoff_control',
      openMic: cmd.openMic,
      status: cmd.status,
      timestampMs: this.nowFn(),
    });
  }

  private handleEngineContinuityOutbound(msg: ContinuityMessage): void {
    if (msg.type === 'MEDIA_CONTROL_CMD') {
      this.routeMediaControlCommand(msg, null);
      return;
    }
    this.broadcastJson(msg);
  }

  private handleEngineDecisionLogged(trace: DecisionTrace): void {
    this.broadcastJson({
      type: 'decision_logged',
      trace,
      timestampMs: this.nowFn(),
    });
  }

  // ---------- WebSocket Lifecycle & Routing ----------

  private handleWsConnection(ws: WebSocket, req: http.IncomingMessage): void {
    const nowMs = this.nowFn();
    const url = new URL(req.url ?? '/ws', 'http://localhost');
    const roleHeader = typeof req.headers['x-contextos-client'] === 'string' ? req.headers['x-contextos-client'] : null;
    const role = normalizeClientRole(url.searchParams.get('role') ?? url.searchParams.get('client') ?? roleHeader);
    const hostId = url.searchParams.get('hostId');
    const hostName = url.searchParams.get('hostName');
    const clientId = url.searchParams.get('clientId') ?? `${role}_${++this.clientSeq}`;

    const tracked: TrackedSocket = {
      ws,
      info: {
        clientId,
        role,
        hostId,
        hostName,
        connectedAtMs: nowMs,
        lastSeenMs: nowMs,
      },
    };
    this.clients.set(ws, tracked);

    // Send initial state sync to the newly connected client
    const initialDeck = this.evaluateContextDeck(nowMs);
    this.sendJson(ws, {
      type: 'world_state',
      worldState: this.engine.getWorldState(),
      activeCard: this.engine.getActiveCard(),
      activeMessage: this.getActiveIncomingMessage(nowMs),
      t3Summary: this.latestT3Summary,
      contextDeck: {
        winner: initialDeck.winner,
        rankedDeck: initialDeck.rankedDeck.slice(0, 10),
      },
      timestampMs: nowMs,
    });

    ws.on('message', (raw) => {
      tracked.info.lastSeenMs = this.nowFn();
      const text = typeof raw === 'string' ? raw : raw.toString('utf8');
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        this.sendJson(ws, { type: 'error', error: 'Invalid JSON frame' });
        return;
      }
      this.handleWsMessage(ws, tracked, parsed);
    });

    ws.on('close', () => {
      this.clients.delete(ws);
    });

    ws.on('error', () => {
      this.clients.delete(ws);
    });
  }

  private handleWsMessage(ws: WebSocket, tracked: TrackedSocket, msg: unknown): void {
    if (typeof msg !== 'object' || msg === null) return;
    const obj = msg as Record<string, unknown>;
    const type = typeof obj.type === 'string' ? obj.type : '';
    const nowMs = this.nowFn();

    if (type === 'HELLO' || type === 'hello') {
      if (typeof obj.role === 'string') tracked.info.role = normalizeClientRole(obj.role);
      if (typeof obj.clientId === 'string' && obj.clientId.trim()) tracked.info.clientId = obj.clientId.trim();
      if (typeof obj.hostId === 'string') tracked.info.hostId = obj.hostId;
      if (typeof obj.hostName === 'string') tracked.info.hostName = obj.hostName;
      this.sendJson(ws, {
        type: 'hello_ack',
        clientId: tracked.info.clientId,
        role: tracked.info.role,
        serverTimeMs: nowMs,
      });
      return;
    }

    if (type === 'PING' || type === 'ping') {
      this.sendJson(ws, { type: 'pong', serverTimeMs: nowMs });
      return;
    }

    if (isContinuityMessage(obj)) {
      this.handleContinuityMessage(obj, ws, nowMs);
      return;
    }

    if (type === 'gesture' && obj.gesture && typeof obj.gesture === 'object') {
      const g = obj.gesture as Partial<HardwareGestureInput>;
      if (g.type) {
        const result = this.engine.handleHardwareGesture({
          type: g.type,
          source: g.source ?? 'ring',
          nowMs: g.nowMs ?? nowMs,
          menuItemId: g.menuItemId,
          selectedIndex: g.selectedIndex,
        });
        this.sendJson(ws, { type: 'gesture_result', result, activeCard: this.engine.getActiveCard() });
        this.broadcastWorldState();
      }
      return;
    }

    if (type === 'ingest' || type === 'signal') {
      const batch = Array.isArray(obj.signals)
        ? obj.signals
        : obj.signal
          ? [obj.signal]
          : [];
      this.ingestSignalBatch(batch, nowMs);
      return;
    }

    if (type === 'feedback' && typeof obj.decisionId === 'string') {
      this.engine.applyExplicitFeedback({
        decisionId: obj.decisionId,
        rating: (obj.rating as 'up' | 'down' | null | undefined) ?? undefined,
        isUndo: Boolean(obj.isUndo),
        pinNeverInCurrentSituation: Boolean(obj.pinNeverInCurrentSituation),
        nowMs,
        source: (obj.source as 'glasses_ring' | 'ios_timeline' | 'studio_ui' | undefined) ?? 'studio_ui',
      });
      this.persistState();
      this.broadcastWorldState();
    }
  }

  private routeMediaControlCommand(
    cmd: Extract<ContinuityMessage, { type: 'MEDIA_CONTROL_CMD' }>,
    senderWs: WebSocket | null,
  ): void {
    // Route to matching desktop agent host if connected
    let deliveredToHost = false;
    for (const [sock, tracked] of this.clients.entries()) {
      if (sock === senderWs) continue;
      if (
        (tracked.info.hostId && tracked.info.hostId === cmd.targetHostId) ||
        (tracked.info.role === 'desktop_agent' && !cmd.targetHostId)
      ) {
        this.sendJson(sock, cmd);
        deliveredToHost = true;
      }
    }

    // Also notify studio observers
    for (const [sock, tracked] of this.clients.entries()) {
      if (sock === senderWs) continue;
      if (tracked.info.role === 'studio_ui') {
        this.sendJson(sock, cmd);
      }
    }

    // Execute via Spotify Connect if targeted directly or no desktop host handled it
    if ((!deliveredToHost || cmd.targetHostId === 'spotify-connect-relay') && this.spotifyPoller.isConfigured()) {
      const ws = this.engine.getWorldState();
      if (cmd.action === 'next') void this.spotifyPoller.next();
      else if (cmd.action === 'previous') void this.spotifyPoller.previous();
      else if (cmd.action === 'play_pause') {
        if (ws.media.isPlaying) void this.spotifyPoller.pause();
        else void this.spotifyPoller.play();
      }
    }
  }

  private routeToHostOrPeers(
    payload: unknown,
    targetHostId: string | null,
    senderWs: WebSocket | null,
  ): void {
    const matched: WebSocket[] = [];
    if (targetHostId) {
      for (const [sock, tracked] of this.clients.entries()) {
        if (sock === senderWs) continue;
        if (tracked.info.hostId === targetHostId || tracked.info.role === 'studio_ui') {
          matched.push(sock);
        }
      }
    }
    if (matched.length > 0) {
      for (const sock of matched) this.sendJson(sock, payload);
      return;
    }
    // Fallback when clients did not declare hostId query/HELLO metadata
    this.broadcastJson(payload, senderWs);
  }

  private broadcastWorldState(): void {
    const nowMs = this.nowFn();
    const deck = this.evaluateContextDeck(nowMs);
    this.broadcastJson({
      type: 'world_state',
      worldState: this.engine.getWorldState(),
      activeCard: this.engine.getActiveCard(),
      activeMessage: this.getActiveIncomingMessage(nowMs),
      t3Summary: this.latestT3Summary,
      t3: this.t3Bridge.getLatest(),
      weather: this.weatherFeed.getLatest(),
      news: this.latestNewsFeed,
      social: this.latestSocialFeed,
      contextDeck: {
        winner: deck.winner,
        rankedDeck: deck.rankedDeck.slice(0, 10),
      },
      timestampMs: nowMs,
    });
  }

  private broadcastJson(payload: unknown, excludeWs: WebSocket | null = null): void {
    const serialized = JSON.stringify(payload);
    for (const sock of this.clients.keys()) {
      if (sock === excludeWs) continue;
      if (sock.readyState === WebSocket.OPEN) {
        sock.send(serialized);
      }
    }
  }

  private sendJson(ws: WebSocket, payload: unknown): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  // ---------- HTTP Routing ----------

  private async handleHttpRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    this.setCorsHeaders(res);

    const method = (req.method ?? 'GET').toUpperCase();
    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', 'http://localhost');
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    if (!this.checkPeerIp(req)) {
      this.respondJson(res, 403, { error: 'Forbidden peer IP' });
      return;
    }

    // 1-Tap Mobile Safari Connect Portal (GET /connect) + OAuth Redirects
    if (method === 'GET' && pathname === '/connect') {
      const publicBase = this.resolveRequestPublicBase(req);
      const deck = this.evaluateContextDeck(this.nowFn());
      const connectedProvider = url.searchParams.get('connected');
      const errMsg = url.searchParams.get('error');
      const t3Snap = this.t3Bridge.getLatest();
      const socialCfg = this.socialFeed.getConfig();
      const html = renderConnectPortalHtml({
        publicBaseUrl: publicBase,
        connectors: this.oauthManager.getStatuses(publicBase),
        icsUrl: this.connectorStore.getIcsCalendarUrl(),
        fxPair: this.connectorStore.getTravelFxPair(),
        desktopHostName: this.engine.getWorldState().continuity.activeHostName,
        activeCardTitle: `${deck.winner.title} (${deck.winner.widget.eyebrow})`,
        t3Status: {
          connected: t3Snap.connected,
          serverLabel: t3Snap.serverLabel,
          ask: t3Snap.counts.ask,
          run: t3Snap.counts.run,
          origin: t3Snap.origin,
        },
        socialConfig: {
          ...socialCfg,
          mode: this.latestSocialFeed?.mode ?? 'pulse',
          count: this.latestSocialFeed?.items.length ?? 0,
        },
        universalFeed: {
          config: this.universalFeed.getConfig(),
          snapshot: this.latestUniversalFeed,
          presets: FEED_PRESETS,
        },
        bannerMessage: connectedProvider ? `Connected ${connectedProvider} successfully — syncing to your G2 Dashboard now.` : null,
        bannerError: errMsg,
      });
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': Buffer.byteLength(html, 'utf8'),
        'Cache-Control': 'no-store',
      });
      res.end(html);
      return;
    }

    const oauthStartMatch = method === 'GET' ? pathname.match(/^\/api\/oauth\/(google|spotify|github|slack)\/start$/) : null;
    if (oauthStartMatch) {
      const provider = oauthStartMatch[1] as OAuthProviderKey;
      try {
        const { url: authUrl } = this.oauthManager.buildAuthorizeUrl(provider, this.resolveRequestPublicBase(req));
        res.writeHead(302, { Location: authUrl, 'Cache-Control': 'no-store' });
        res.end();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'OAuth not configured';
        res.writeHead(302, { Location: `/connect?error=${encodeURIComponent(msg)}` });
        res.end();
      }
      return;
    }

    const oauthCallbackMatch = method === 'GET' ? pathname.match(/^\/api\/oauth\/(google|spotify|github|slack)\/callback$/) : null;
    if (oauthCallbackMatch) {
      const provider = oauthCallbackMatch[1] as OAuthProviderKey;
      const code = url.searchParams.get('code') ?? '';
      const state = url.searchParams.get('state') ?? '';
      const oauthErr = url.searchParams.get('error');
      if (oauthErr) {
        res.writeHead(302, { Location: `/connect?error=${encodeURIComponent(`${provider}: ${oauthErr}`)}` });
        res.end();
        return;
      }
      try {
        await this.oauthManager.handleCallback(provider, code, state);
        res.writeHead(302, { Location: `/connect?connected=${encodeURIComponent(provider)}` });
        res.end();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'OAuth exchange failed';
        res.writeHead(302, { Location: `/connect?error=${encodeURIComponent(msg)}` });
        res.end();
      }
      return;
    }

    // Public health check
    if (method === 'GET' && (pathname === '/health' || pathname === '/api/health')) {
      const ws = this.engine.getWorldState();
      this.respondJson(res, 200, {
        ok: true,
        uptimeMs: Math.max(0, this.nowFn() - this.startedAtMs),
        port: this.boundPort,
        situation: ws.dominantSituation,
        activeCard: Boolean(this.engine.getActiveCard()),
        hasLiveArtwork: this.artworkCache.hasLiveArtwork(),
        artworkVersion: this.artworkCache.getCurrent().version,
        clients: this.getConnectedClientsSummary(),
        spotify: this.spotifyPoller.getStatus(),
      });
      return;
    }

    // Shared localhost I(t) interruptibility policy endpoint (for t3-g2 & other Even G2 apps)
    if (method === 'GET' && pathname === '/api/policy/interrupt') {
      const isLoopback = isLoopbackIp(req.socket.remoteAddress);
      if (!isLoopback && !this.checkAuth(req, false)) {
        this.respondJson(res, 401, { error: 'Unauthorized' });
        return;
      }
      const rawUrgency = (url.searchParams.get('urgency') ?? 'normal').toLowerCase();
      const urgency =
        rawUrgency === 'critical' || rawUrgency === 'high' || rawUrgency === 'low' ? rawUrgency : 'normal';
      const decision = this.evaluateInterruptPolicy({
        category: url.searchParams.get('category') ?? 'agent_alert',
        urgency,
      });
      res.setHeader('Cache-Control', 'no-store');
      this.respondJson(res, 200, decision);
      return;
    }

    // Live album artwork OR bespoke 50-card pixel-art bytes endpoint (supports GET & HEAD)
    if ((method === 'GET' || method === 'HEAD') && pathname === '/api/media/artwork') {
      const requestedCardId = url.searchParams.get('cardId')?.trim();
      const art =
        requestedCardId && isValidUnifiedCardId(requestedCardId)
          ? this.artworkCache.getCardArtwork({
              cardId: requestedCardId,
              spriteRows: ALL_50_CARD_SPRITES[requestedCardId],
              accentStyle: 'active',
              preferLiveAlbumArt: false,
            })
          : this.artworkCache.getCurrent();
      res.writeHead(200, {
        'Content-Type': art.mimeType,
        'Content-Length': art.buffer.length,
        'Cache-Control': 'no-store',
        'X-Artwork-Version': art.version,
        'X-Artwork-Fallback': art.isFallback ? '1' : '0',
      });
      res.end(method === 'HEAD' ? undefined : art.buffer);
      return;
    }

    const isMutation = method !== 'GET' && method !== 'HEAD' && pathname !== '/api/widget/notify';
    if (!this.checkAuth(req, isMutation)) {
      this.respondJson(res, 401, { error: 'Unauthorized' });
      return;
    }

    try {
      // GET /api/connectors — 1-Tap OAuth & Ambient Connector statuses
      if (method === 'GET' && pathname === '/api/connectors') {
        const publicBase = this.resolveRequestPublicBase(req);
        this.respondJson(res, 200, {
          publicBaseUrl: publicBase,
          connectPortalUrl: `${publicBase}/connect`,
          connectors: this.oauthManager.getStatuses(publicBase),
          icsUrl: this.connectorStore.getIcsCalendarUrl(),
          fxPair: this.connectorStore.getTravelFxPair(),
          integrationsCount: INTEGRATION_CATALOG.length,
        });
        return;
      }

      // GET /api/integrations — Complete 42-service HomeLab & Consumer integration pool
      if (method === 'GET' && pathname === '/api/integrations') {
        const publicBase = this.resolveRequestPublicBase(req);
        this.respondJson(res, 200, {
          total: INTEGRATION_CATALOG.length,
          publicBaseUrl: publicBase,
          integrations: INTEGRATION_CATALOG.map((item) => ({
            ...item,
            webhookUrl: item.webhookPath ? `${publicBase}${item.webhookPath}` : null,
          })),
        });
        return;
      }

      // POST /api/connectors/config — Save OAuth Client ID (+ optional Secret) for 1-Tap Connect
      if (method === 'POST' && pathname === '/api/connectors/config') {
        const body = (await this.readJsonBody(req)) as {
          provider?: string;
          clientId?: string;
          clientSecret?: string;
        } | null;
        const p = body?.provider;
        if (p !== 'google' && p !== 'spotify' && p !== 'github' && p !== 'slack') {
          this.respondJson(res, 400, { error: 'provider must be google, spotify, github, or slack' });
          return;
        }
        if (!body?.clientId?.trim()) {
          this.respondJson(res, 400, { error: 'clientId is required' });
          return;
        }
        this.connectorStore.setOAuthApp(p, {
          clientId: body.clientId.trim(),
          clientSecret: body.clientSecret?.trim(),
        });
        const publicBase = this.resolveRequestPublicBase(req);
        this.respondJson(res, 200, {
          ok: true,
          provider: p,
          connectUrl: `${publicBase}/api/oauth/${p}/start`,
        });
        return;
      }

      // POST /api/connectors/token — Save direct token (GitHub PAT / Slack / Spotify)
      if (method === 'POST' && pathname === '/api/connectors/token') {
        const body = (await this.readJsonBody(req)) as {
          provider?: string;
          accessToken?: string;
          accountLabel?: string;
        } | null;
        const p = body?.provider;
        if (p !== 'google' && p !== 'spotify' && p !== 'github' && p !== 'slack') {
          this.respondJson(res, 400, { error: 'Invalid provider' });
          return;
        }
        if (!body?.accessToken?.trim()) {
          this.respondJson(res, 400, { error: 'accessToken is required' });
          return;
        }
        this.oauthManager.saveDirectToken(p, body.accessToken.trim(), body.accountLabel);
        this.respondJson(res, 200, { ok: true, provider: p });
        return;
      }

      // POST /api/connectors/disconnect
      if (method === 'POST' && pathname === '/api/connectors/disconnect') {
        const body = (await this.readJsonBody(req)) as { provider?: string } | null;
        const valid = new Set<ConnectorProviderId>([
          'google',
          'spotify',
          'github',
          'slack',
          'ics_calendar',
          'travel_fx',
        ]);
        if (!body?.provider || !valid.has(body.provider as ConnectorProviderId)) {
          this.respondJson(res, 400, { error: 'Invalid provider' });
          return;
        }
        this.connectorStore.disconnect(body.provider as ConnectorProviderId);
        if (body.provider === 'ics_calendar') this.icsCalendarFeed.setUrl(null);
        this.respondJson(res, 200, { ok: true, disconnected: body.provider });
        return;
      }

      // POST /api/connectors/ics — Save & immediately sync iCloud/Google/Outlook .ics feed
      if (method === 'POST' && pathname === '/api/connectors/ics') {
        const body = (await this.readJsonBody(req)) as { url?: string } | null;
        const rawUrl = typeof body?.url === 'string' ? body.url.trim() : '';
        if (!rawUrl) {
          this.connectorStore.setIcsCalendarUrl(null);
          this.icsCalendarFeed.setUrl(null);
          this.respondJson(res, 200, { ok: true, cleared: true });
          return;
        }
        if (!this.icsCalendarFeed.setUrl(rawUrl)) {
          this.respondJson(res, 400, { error: this.icsCalendarFeed.getLastError() ?? 'Invalid ICS URL' });
          return;
        }
        this.connectorStore.setIcsCalendarUrl(rawUrl);
        const synced = await this.syncIcsCalendar(true);
        this.respondJson(res, 200, {
          ok: true,
          synced,
          eventsCount: this.icsCalendarFeed.getLatest()?.events.length ?? 0,
        });
        return;
      }

      // POST /api/connectors/fx — Set Travel FX currency pair & fetch live ECB rate
      if (method === 'POST' && pathname === '/api/connectors/fx') {
        const body = (await this.readJsonBody(req)) as { base?: string; quote?: string; clear?: boolean } | null;
        if (body?.clear) {
          this.connectorStore.setTravelFxPair(null);
          this.respondJson(res, 200, { ok: true, cleared: true });
          return;
        }
        const base = (body?.base ?? '').trim().toUpperCase();
        const quote = (body?.quote ?? '').trim().toUpperCase();
        if (!this.travelFxFeed.setPair(base, quote)) {
          this.respondJson(res, 400, { error: 'base and quote must be 3-letter ISO currency codes (e.g. AUD, JPY)' });
          return;
        }
        this.connectorStore.setTravelFxPair({ base, quote });
        await this.refreshTravelFx(true);
        this.respondJson(res, 200, { ok: true, pair: { base, quote }, latest: this.travelFxFeed.getLatest() });
        return;
      }

      // POST /api/webhooks/:provider — Native webhook ingress for all 37+ HomeLab & Consumer services!
      if (
        method === 'POST' &&
        pathname.startsWith('/api/webhooks/') &&
        pathname !== '/api/webhooks/shortcut' &&
        pathname !== '/api/webhooks/x' &&
        pathname !== '/api/webhooks/twitter'
      ) {
        const rawProvider = decodeURIComponent(pathname.slice('/api/webhooks/'.length)).trim();
        const canonical = resolveWebhookProvider(rawProvider);
        const body = await this.readJsonBody(req);
        const nowMs = this.nowFn();
        const result = normalizeIntegrationWebhook(canonical, body, req.headers, nowMs);
        if (result.challengeResponse !== undefined) {
          this.respondJson(res, 200, result.challengeResponse);
          return;
        }
        for (const ev of result.events) {
          this.ingestNormalizedCardEvent(ev.cardId, ev.payload, ev.ttlMs, nowMs);
        }
        const deck = this.evaluateContextDeck(nowMs);
        this.respondJson(res, 200, {
          ok: true,
          provider: canonical,
          eventsCount: result.events.length,
          winner: deck.winner,
          widget: this.buildWidgetData(nowMs),
        });
        return;
      }

      // GET /api/news — live glanceable headlines (customizable RSS/Atom/JSON/Topics, 5m refresh)
      if (method === 'GET' && pathname === '/api/news') {
        const force = url.searchParams.get('refresh') === '1';
        await this.refreshUniversalFeed(force);
        if (this.latestNewsFeed && this.latestNewsFeed.items.length > 0) {
          this.respondJson(res, 200, this.latestNewsFeed);
          return;
        }
        const feed: NewsFeedSnapshot = await this.newsFeed.getHeadlines(force, this.nowFn());
        this.latestNewsFeed = feed;
        this.respondJson(res, 200, feed);
        return;
      }

      // GET /api/social — live X / Twitter / Bluesky / Mastodon / RSS social feed (5m refresh)
      if (method === 'GET' && pathname === '/api/social') {
        const force = url.searchParams.get('refresh') === '1';
        await this.refreshUniversalFeed(force);
        if (this.latestSocialFeed && this.latestSocialFeed.items.length > 0) {
          this.respondJson(res, 200, this.latestSocialFeed);
          return;
        }
        const feed: SocialFeedSnapshot = await this.socialFeed.getPosts(force, this.nowFn());
        this.latestSocialFeed = feed;
        this.respondJson(res, 200, feed);
        return;
      }

      // ── Universal Plug-Anything Feed Engine API (/api/feeds/*) ──
      if (method === 'GET' && pathname === '/api/feeds') {
        const force = url.searchParams.get('refresh') === '1';
        const snap = await this.refreshUniversalFeed(force);
        this.respondJson(res, 200, {
          ok: true,
          config: this.universalFeed.getConfig(),
          presets: FEED_PRESETS,
          snapshot: snap,
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/feeds/add') {
        const body = (await this.readJsonBody(req)) as { input?: unknown; label?: unknown; category?: unknown } | null;
        const rawInput = typeof body?.input === 'string' ? body.input.trim() : '';
        if (!rawInput) {
          this.respondJson(res, 400, { ok: false, error: 'input URL, @handle, or topic is required' });
          return;
        }
        try {
          const built = await smartBuildFeedSource(
            rawInput,
            typeof body?.label === 'string' ? body.label : undefined,
          );
          if (body?.category === 'news' || body?.category === 'social' || body?.category === 'tech' || body?.category === 'custom') {
            built.category = body.category;
          }
          const saved = this.universalFeed.upsertSource(built);
          this.connectorStore.setUniversalFeedConfig(this.universalFeed.getFullConfigForPersistence());
          const snap = await this.refreshUniversalFeed(true);
          const healthEntry = snap?.health.find((h) => h.sourceId === saved.id) ?? null;
          this.respondJson(res, 200, {
            ok: true,
            source: saved,
            health: healthEntry,
            config: this.universalFeed.getConfig(),
            widget: this.buildWidgetData(this.nowFn()),
          });
        } catch (err) {
          this.respondJson(res, 400, {
            ok: false,
            error: err instanceof Error ? err.message : 'Could not add feed source',
          });
        }
        return;
      }

      if (method === 'POST' && pathname === '/api/feeds/toggle') {
        const body = (await this.readJsonBody(req)) as { id?: unknown; enabled?: unknown } | null;
        const id = typeof body?.id === 'string' ? body.id.trim() : '';
        const toggled = this.universalFeed.toggleSource(id, typeof body?.enabled === 'boolean' ? body.enabled : undefined);
        if (!toggled) {
          this.respondJson(res, 404, { ok: false, error: 'Feed source not found' });
          return;
        }
        this.connectorStore.setUniversalFeedConfig(this.universalFeed.getFullConfigForPersistence());
        await this.refreshUniversalFeed(true);
        this.respondJson(res, 200, {
          ok: true,
          source: toggled,
          config: this.universalFeed.getConfig(),
          widget: this.buildWidgetData(this.nowFn()),
        });
        return;
      }

      const feedDeleteMatch = method === 'DELETE' ? pathname.match(/^\/api\/feeds\/([^/]+)$/) : null;
      if (feedDeleteMatch) {
        const id = decodeURIComponent(feedDeleteMatch[1]!);
        const removed = this.universalFeed.removeSource(id);
        if (!removed) {
          this.respondJson(res, 404, { ok: false, error: 'Feed source not found' });
          return;
        }
        this.connectorStore.setUniversalFeedConfig(this.universalFeed.getFullConfigForPersistence());
        await this.refreshUniversalFeed(true);
        this.respondJson(res, 200, {
          ok: true,
          config: this.universalFeed.getConfig(),
          widget: this.buildWidgetData(this.nowFn()),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/feeds/settings') {
        const body = (await this.readJsonBody(req)) as Record<string, unknown> | null;
        if (!body || typeof body !== 'object') {
          this.respondJson(res, 400, { ok: false, error: 'JSON object body required' });
          return;
        }
        const patch: {
          refreshMinutes?: number;
          rotationMinutes?: number;
          xBearerToken?: string;
          rssHubBaseUrl?: string;
        } = {};
        if (typeof body.refreshMinutes === 'number' || typeof body.refreshMinutes === 'string') {
          const n = Number(body.refreshMinutes);
          if (Number.isFinite(n)) patch.refreshMinutes = n;
        }
        if (typeof body.rotationMinutes === 'number' || typeof body.rotationMinutes === 'string') {
          const n = Number(body.rotationMinutes);
          if (Number.isFinite(n)) patch.rotationMinutes = n;
        }
        if (typeof body.xBearerToken === 'string' && body.xBearerToken.trim()) {
          patch.xBearerToken = body.xBearerToken.trim();
        }
        if (typeof body.rssHubBaseUrl === 'string') {
          patch.rssHubBaseUrl = body.rssHubBaseUrl.trim();
        }
        this.universalFeed.setConfig(patch);
        this.connectorStore.setUniversalFeedConfig(this.universalFeed.getFullConfigForPersistence());
        await this.refreshUniversalFeed(true);
        this.respondJson(res, 200, {
          ok: true,
          config: this.universalFeed.getConfig(),
          widget: this.buildWidgetData(this.nowFn()),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/feeds/preset') {
        const body = (await this.readJsonBody(req)) as { presetId?: unknown } | null;
        const presetId = typeof body?.presetId === 'string' ? body.presetId.trim() : '';
        const added = this.universalFeed.applyPreset(presetId);
        if (added.length === 0) {
          this.respondJson(res, 404, { ok: false, error: 'Unknown presetId' });
          return;
        }
        this.connectorStore.setUniversalFeedConfig(this.universalFeed.getFullConfigForPersistence());
        await this.refreshUniversalFeed(true);
        this.respondJson(res, 200, {
          ok: true,
          addedCount: added.length,
          config: this.universalFeed.getConfig(),
          widget: this.buildWidgetData(this.nowFn()),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/feeds/opml') {
        const body = (await this.readJsonBody(req)) as { opml?: unknown } | null;
        const opml = typeof body?.opml === 'string' ? body.opml : '';
        const parsed = parseOpmlFeeds(opml);
        if (parsed.length === 0) {
          this.respondJson(res, 400, { ok: false, error: 'No <outline xmlUrl="..."/> feeds found in OPML' });
          return;
        }
        for (const src of parsed.slice(0, 25)) {
          this.universalFeed.upsertSource(src);
        }
        this.connectorStore.setUniversalFeedConfig(this.universalFeed.getFullConfigForPersistence());
        await this.refreshUniversalFeed(true);
        this.respondJson(res, 200, {
          ok: true,
          importedCount: Math.min(25, parsed.length),
          config: this.universalFeed.getConfig(),
          widget: this.buildWidgetData(this.nowFn()),
        });
        return;
      }

      // POST /api/webhooks/feed — Push ANY custom news/RSS/social item via n8n, IFTTT, Zapier, or Shortcuts
      if (method === 'POST' && pathname === '/api/webhooks/feed') {
        const body = (await this.readJsonBody(req)) as Record<string, unknown> | null;
        const title = String(body?.title ?? body?.text ?? body?.body ?? '').trim();
        if (!title) {
          this.respondJson(res, 400, { ok: false, error: 'title or text field required' });
          return;
        }
        const item = this.universalFeed.ingestWebhookItem(
          {
            source: typeof body?.source === 'string' ? body.source : 'Feed',
            handle: typeof body?.handle === 'string' ? body.handle : undefined,
            author: typeof body?.author === 'string' ? body.author : undefined,
            title,
            summary: typeof body?.summary === 'string' ? body.summary : typeof body?.body === 'string' ? body.body : title,
            url: typeof body?.url === 'string' ? body.url : undefined,
            category: body?.category === 'social' || body?.category === 'tech' || body?.category === 'news' ? body.category : 'custom',
            isX: body?.platform === 'x',
          },
          this.nowFn(),
        );
        const latest = this.universalFeed.getLatest();
        if (latest) this.syncFeedsFromUniversal(latest);
        this.broadcastWorldState();
        this.respondJson(res, 200, { ok: true, item, widget: this.buildWidgetData(this.nowFn()) });
        return;
      }

      // GET / POST /api/feeds/social — Legacy X / Twitter / RSS / Bluesky config endpoint (synced with UniversalFeedService!)
      if (method === 'GET' && pathname === '/api/feeds/social') {
        this.respondJson(res, 200, {
          ok: true,
          config: this.socialFeed.getConfig(),
          latest: this.latestSocialFeed,
        });
        return;
      }
      if (method === 'POST' && pathname === '/api/feeds/social') {
        const body = (await this.readJsonBody(req)) as Record<string, unknown> | null;
        if (!body || typeof body !== 'object') {
          this.respondJson(res, 400, { error: 'JSON object body required' });
          return;
        }
        const parseList = (v: unknown): string[] =>
          Array.isArray(v)
            ? v.map((x) => String(x).trim()).filter(Boolean)
            : typeof v === 'string'
              ? v.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean)
              : [];
        const existing = this.connectorStore.getSocialFeedConfig();
        const xBearerToken =
          typeof body.xBearerToken === 'string'
            ? body.xBearerToken.trim() || undefined
            : existing?.xBearerToken;
        const xHandles = body.xHandles !== undefined ? parseList(body.xHandles) : (existing?.xHandles ?? []);
        const rssUrls = body.rssUrls !== undefined ? parseList(body.rssUrls) : (existing?.rssUrls ?? []);
        const bskyHandles = body.bskyHandles !== undefined ? parseList(body.bskyHandles) : (existing?.bskyHandles ?? []);
        const nextCfg = { ...(xBearerToken ? { xBearerToken } : {}), xHandles, rssUrls, bskyHandles };
        this.connectorStore.setSocialFeedConfig(nextCfg);
        this.socialFeed.setConfig(nextCfg);
        if (xBearerToken) this.universalFeed.setConfig({ xBearerToken });
        for (const h of xHandles) {
          this.universalFeed.upsertSource({ id: `x_${h.replace(/^@+/, '').toLowerCase()}`, kind: 'x_handle', label: `@${h.replace(/^@+/, '').slice(0, 12)}`, target: h.replace(/^@+/, ''), category: 'social', enabled: true });
        }
        for (const u of rssUrls) {
          if (/^https?:\/\//i.test(u)) {
            this.universalFeed.upsertSource({ id: `rss_${u.slice(-18).replace(/\W+/g, '_')}`, kind: 'rss', label: 'RSS', target: u, category: 'social', enabled: true });
          }
        }
        for (const b of bskyHandles) {
          this.universalFeed.upsertSource({ id: `bsky_${b.toLowerCase()}`, kind: 'bluesky', label: `@${b.split('.')[0]}`, target: b, category: 'social', enabled: true });
        }
        this.connectorStore.setUniversalFeedConfig(this.universalFeed.getFullConfigForPersistence());
        await this.refreshUniversalFeed(true);
        const snap = await this.socialFeed.getPosts(true, this.nowFn());
        if (!this.latestSocialFeed || this.latestSocialFeed.items.length === 0) {
          this.latestSocialFeed = snap;
        }
        this.broadcastWorldState();
        this.respondJson(res, 200, {
          ok: true,
          config: this.socialFeed.getConfig(),
          postsCount: this.latestSocialFeed.items.length,
          mode: this.latestSocialFeed.mode,
          widget: this.buildWidgetData(this.nowFn()),
        });
        return;
      }

      // POST /api/webhooks/x (or /api/webhooks/twitter) — Push live tweets via IFTTT / Zapier / n8n / Shortcuts
      if (method === 'POST' && (pathname === '/api/webhooks/x' || pathname === '/api/webhooks/twitter')) {
        const body = (await this.readJsonBody(req)) as Record<string, unknown> | null;
        const text = String(body?.text ?? body?.body ?? body?.tweet ?? body?.title ?? '').trim();
        if (!text) {
          this.respondJson(res, 400, { error: 'text field required' });
          return;
        }
        const post = this.socialFeed.ingestPost(
          {
            author: typeof body?.author === 'string' ? body.author : undefined,
            handle: typeof body?.handle === 'string' ? body.handle : typeof body?.username === 'string' ? body.username : undefined,
            text,
            platform: 'x',
          },
          this.nowFn(),
        );
        this.universalFeed.ingestWebhookItem(
          {
            source: 'X',
            handle: post.handle,
            author: post.author,
            title: post.text,
            summary: post.text,
            category: 'social',
            isX: true,
          },
          this.nowFn(),
        );
        const latestU = this.universalFeed.getLatest();
        if (latestU) this.syncFeedsFromUniversal(latestU);
        else this.latestSocialFeed = this.socialFeed.getLatest();
        this.broadcastWorldState();
        this.respondJson(res, 200, { ok: true, post, widget: this.buildWidgetData(this.nowFn()) });
        return;
      }

      // ── Integrated T3 Code API (Threads, Reader, Approve/Answer, Steer, Stop, Settle, Pair) ──
      if (method === 'GET' && pathname === '/api/t3/threads') {
        const force = url.searchParams.get('refresh') === '1';
        const snap = await this.t3Bridge.refresh(force);
        this.respondJson(res, 200, snap);
        return;
      }
      if (method === 'POST' && pathname === '/api/t3/pair') {
        const body = (await this.readJsonBody(req)) as { origin?: unknown; code?: unknown } | null;
        const origin = typeof body?.origin === 'string' ? body.origin.trim() : '';
        const code = typeof body?.code === 'string' ? body.code.trim() : '';
        try {
          const snap = await this.t3Bridge.pairWithCode(origin, code);
          await this.pollT3Bridge();
          this.respondJson(res, 200, { ok: true, t3: snap });
        } catch (err) {
          this.respondJson(res, 400, { ok: false, error: err instanceof Error ? err.message : 'Pairing failed' });
        }
        return;
      }
      if (method === 'DELETE' && pathname === '/api/t3/pair') {
        this.t3Bridge.disconnect();
        this.broadcastWorldState();
        this.respondJson(res, 200, { ok: true });
        return;
      }
      const t3ThreadMatch = pathname.match(/^\/api\/t3\/threads\/([^/]+)(?:\/(respond|message|stop|settle))?$/);
      if (t3ThreadMatch) {
        const threadId = decodeURIComponent(t3ThreadMatch[1]!);
        const action = t3ThreadMatch[2];
        try {
          if (method === 'GET' && !action) {
            const detail = await this.t3Bridge.getThreadDetail(threadId);
            this.respondJson(res, 200, detail);
            return;
          }
          if (method === 'POST' && action === 'respond') {
            const body = (await this.readJsonBody(req)) as {
              requestId?: unknown;
              decision?: unknown;
              answers?: unknown;
            } | null;
            const requestId = String(body?.requestId ?? '').trim();
            if (!requestId) {
              this.respondJson(res, 400, { error: 'requestId required' });
              return;
            }
            if (body?.answers && typeof body.answers === 'object') {
              await this.t3Bridge.respondToRequest(threadId, requestId, {
                answers: body.answers as Record<string, string | string[]>,
              });
            } else {
              const decision = String(body?.decision ?? 'accept').trim();
              await this.t3Bridge.respondToRequest(threadId, requestId, { decision });
            }
            await this.pollT3Bridge();
            this.respondJson(res, 200, { ok: true, threadId, requestId });
            return;
          }
          if (method === 'POST' && action === 'message') {
            const body = (await this.readJsonBody(req)) as { text?: unknown } | null;
            const text = typeof body?.text === 'string' ? body.text.trim() : '';
            if (!text) {
              this.respondJson(res, 400, { error: 'text required' });
              return;
            }
            await this.t3Bridge.sendMessage(threadId, text);
            await this.pollT3Bridge();
            this.respondJson(res, 200, { ok: true, threadId });
            return;
          }
          if (method === 'POST' && action === 'stop') {
            await this.t3Bridge.stopThread(threadId);
            await this.pollT3Bridge();
            this.respondJson(res, 200, { ok: true, threadId });
            return;
          }
          if (method === 'POST' && action === 'settle') {
            await this.t3Bridge.settleThread(threadId);
            await this.pollT3Bridge();
            this.respondJson(res, 200, { ok: true, threadId });
            return;
          }
        } catch (err) {
          this.respondJson(res, 502, { ok: false, error: err instanceof Error ? err.message : 'T3 action failed' });
          return;
        }
      }

      // GET /api/context/cards — Full 50-card catalog metadata + live ranked context deck
      if (method === 'GET' && pathname === '/api/context/cards') {
        const nowMs = this.nowFn();
        const deck = this.evaluateContextDeck(nowMs);
        this.respondJson(res, 200, {
          total: ALL_50_CARD_META.length,
          winner: deck.winner,
          rankedDeck: deck.rankedDeck,
          interruptibility: deck.interruptibility,
          activeEventIds: [...this.activeContextEvents.keys()],
          catalog: ALL_50_CARD_META.map((m) => ({
            id: m.id,
            domain: m.domain,
            name: m.name,
            description: m.description,
            tier: m.tier,
            accentStyle: m.accentStyle,
            notifyUrgency: m.notifyUrgency,
            intakeKeywords: m.intakeKeywords,
          })),
        });
        return;
      }

      // POST /api/context/intake — Universal zero-config event intake classifier across all 50 cards
      if (method === 'POST' && pathname === '/api/context/intake') {
        const raw = (await this.readJsonBody(req)) as RawContextIntake | null;
        if (!raw || typeof raw !== 'object') {
          this.respondJson(res, 400, { error: 'JSON object body required' });
          return;
        }
        const nowMs = this.nowFn();
        const classified = classifyContextIntake(raw, nowMs);

        if (classified.cardId === 'incoming_text') {
          const p = classified.payload;
          this.ingestIncomingMessage({
            sender: String(p.sender ?? 'Text'),
            handle: String(p.handle ?? p.sender ?? 'unknown'),
            body: String(p.body ?? p.title ?? ''),
            channel:
              p.channel === 'sms' || p.channel === 'whatsapp' || p.channel === 'other'
                ? p.channel
                : 'imessage',
            receivedAtMs: nowMs,
          });
        } else {
          this.pinnedPreviewCard = null;
          this.activeContextEvents.set(classified.cardId, {
            payload: classified.payload,
            expiresAtMs: nowMs + classified.ttlMs,
          });
        }

        const deck = this.evaluateContextDeck(nowMs);
        if (deck.notifyCandidate) {
          this.enqueueWidgetNotification({
            id: deck.notifyCandidate.dedupeId,
            title: deck.notifyCandidate.title,
            description: deck.notifyCandidate.description,
          });
        }
        this.broadcastWorldState();
        this.respondJson(res, 200, {
          ok: true,
          classified,
          winner: deck.winner,
          notifyQueued: Boolean(deck.notifyCandidate),
          widget: this.buildWidgetData(nowMs),
        });
        return;
      }

      // POST /api/context/dismiss — Dismiss / snooze a card (or clear all dismissals)
      if (method === 'POST' && pathname === '/api/context/dismiss') {
        const body = (await this.readJsonBody(req)) as {
          cardId?: unknown;
          snoozeMin?: unknown;
          clear?: unknown;
        } | null;
        const nowMs = this.nowFn();
        if (body?.clear === true) {
          this.dismissedCards.clear();
          this.pinnedPreviewCard = null;
          this.broadcastWorldState();
          this.respondJson(res, 200, { ok: true, cleared: true, widget: this.buildWidgetData(nowMs) });
          return;
        }
        const cardId = typeof body?.cardId === 'string' ? body.cardId.trim() : '';
        if (!cardId || !isValidUnifiedCardId(cardId)) {
          this.respondJson(res, 400, { error: 'Valid cardId required' });
          return;
        }
        const mins =
          typeof body?.snoozeMin === 'number' && Number.isFinite(body.snoozeMin)
            ? Math.max(1, Math.min(720, body.snoozeMin))
            : 60;
        this.dismissedCards.set(cardId, nowMs + mins * 60_000);
        this.activeContextEvents.delete(cardId);
        if (this.pinnedPreviewCard?.card.id === cardId) {
          this.pinnedPreviewCard = null;
        }
        this.broadcastWorldState();
        this.respondJson(res, 200, { ok: true, dismissed: cardId, snoozeMin: mins, widget: this.buildWidgetData(nowMs) });
        return;
      }

      // POST /api/context/news/next — Advance live news brief story index
      if (method === 'POST' && pathname === '/api/context/news/next') {
        const body = (await this.readJsonBody(req)) as { delta?: unknown } | null;
        const delta = body?.delta === -1 ? -1 : 1;
        const count = Math.max(1, Math.min(8, this.latestNewsFeed?.items.length ?? 1));
        this.newsStoryIndex = (this.newsStoryIndex + delta + count) % count;
        this.broadcastWorldState();
        this.respondJson(res, 200, { ok: true, storyIndex: this.newsStoryIndex, widget: this.buildWidgetData(this.nowFn()) });
        return;
      }

      // POST /api/context/preview — Pin any of the 50 cards on live Dashboard Widget & G2 lens (or clear)
      if (method === 'POST' && pathname === '/api/context/preview') {
        const body = (await this.readJsonBody(req)) as {
          cardId?: unknown;
          clear?: unknown;
          durationSec?: unknown;
          notify?: unknown;
        } | null;
        const nowMs = this.nowFn();
        if (body?.clear === true) {
          this.pinnedPreviewCard = null;
          this.broadcastWorldState();
          this.respondJson(res, 200, { ok: true, cleared: true, widget: this.buildWidgetData(nowMs) });
          return;
        }
        const cardId = typeof body?.cardId === 'string' ? body.cardId.trim() : '';
        if (!cardId || !isValidUnifiedCardId(cardId)) {
          this.respondJson(res, 400, {
            error: `Invalid cardId "${cardId}". Fetch GET /api/context/cards for all 50 valid IDs.`,
          });
          return;
        }
        const sample = this.cardSelector.buildSampleCard(cardId, nowMs);
        const durationSec =
          typeof body?.durationSec === 'number' && Number.isFinite(body.durationSec)
            ? Math.max(5, Math.min(600, body.durationSec))
            : 90;
        this.pinnedPreviewCard = { card: sample, expiresAtMs: nowMs + durationSec * 1_000 };
        if (body?.notify === true) {
          this.enqueueWidgetNotification({
            id: `preview_${cardId}_${nowMs}`,
            title: sample.behavior.notifyTitle,
            description: sample.behavior.notifyDescription,
          });
        }
        this.broadcastWorldState();
        this.respondJson(res, 200, {
          ok: true,
          card: sample,
          widget: this.buildWidgetData(nowMs),
        });
        return;
      }

      // GET /api/snapshot
      if (method === 'GET' && pathname === '/api/snapshot') {
        const nowMs = this.nowFn();
        const snapshot: DayMapSnapshot = this.engine.getDayMapSnapshot(nowMs);
        const deck = this.evaluateContextDeck(nowMs);
        this.respondJson(res, 200, {
          ...snapshot,
          activeMessage: this.getActiveIncomingMessage(nowMs),
          recentMessages: this.incomingMessages.slice(0, 10),
          t3Summary: this.latestT3Summary,
          t3: this.t3Bridge.getLatest(),
          weather: this.weatherFeed.getLatest(),
          news: this.latestNewsFeed,
          social: this.latestSocialFeed,
          contextDeck: {
            winner: deck.winner,
            rankedDeck: deck.rankedDeck.slice(0, 10),
          },
          clients: this.getConnectedClientsSummary(),
          spotify: this.spotifyPoller.getStatus(),
        });
        return;
      }

      // GET /api/messages — recent incoming texts + active unread text
      if (method === 'GET' && pathname === '/api/messages') {
        const nowMs = this.nowFn();
        this.respondJson(res, 200, {
          activeMessage: this.getActiveIncomingMessage(nowMs),
          messages: this.incomingMessages.slice(0, 20),
        });
        return;
      }

      // POST /api/message — Universal incoming text webhook (iOS Shortcut "When I get a Message" / Mac Messages / test)
      if (method === 'POST' && pathname === '/api/message') {
        const body = (await this.readJsonBody(req)) as Record<string, unknown> | null;
        const sender = typeof body?.sender === 'string' ? body.sender.trim() : '';
        const handle = typeof body?.handle === 'string' ? body.handle.trim() : sender;
        const text = typeof body?.body === 'string' ? body.body.trim() : typeof body?.text === 'string' ? body.text.trim() : '';
        if (!text) {
          this.respondJson(res, 400, { error: 'body (message text) is required' });
          return;
        }
        const rawCh = typeof body?.channel === 'string' ? body.channel.toLowerCase() : 'imessage';
        const channel =
          rawCh === 'sms' || rawCh === 'whatsapp' || rawCh === 'other' ? rawCh : 'imessage';
        const msg = this.ingestIncomingMessage({
          id: typeof body?.id === 'string' ? body.id : undefined,
          sender: sender || handle || 'Message',
          handle: handle || sender || 'unknown',
          body: text,
          channel,
          receivedAtMs: typeof body?.receivedAtMs === 'number' ? body.receivedAtMs : this.nowFn(),
        });
        this.respondJson(res, 200, { ok: true, message: msg, widget: this.buildWidgetData(this.nowFn()) });
        return;
      }

      // POST /api/message/reply — Send hands-free reply via connected DesktopAgent (Messages.app)
      if (method === 'POST' && pathname === '/api/message/reply') {
        const body = (await this.readJsonBody(req)) as Record<string, unknown> | null;
        const nowMs = this.nowFn();
        const messageId = typeof body?.messageId === 'string' ? body.messageId.trim() : '';
        const replyText = typeof body?.replyText === 'string' ? body.replyText.trim() : '';
        if (!replyText) {
          this.respondJson(res, 400, { error: 'replyText is required' });
          return;
        }
        const target =
          (messageId ? this.incomingMessages.find((m) => m.id === messageId) : null) ??
          this.getActiveIncomingMessage(nowMs);
        const handle = (typeof body?.handle === 'string' && body.handle.trim()) || target?.handle || '';
        const sender = (typeof body?.sender === 'string' && body.sender.trim()) || target?.sender || handle;
        const channel = target?.channel ?? 'imessage';
        const targetHostId =
          (typeof body?.targetHostId === 'string' && body.targetHostId.trim()) ||
          this.engine.getWorldState().continuity.activeHostId ||
          '';

        const cmd: Extract<ContinuityMessage, { type: 'MESSAGE_REPLY_CMD' }> = {
          type: 'MESSAGE_REPLY_CMD',
          requestId: `reply_${nowMs.toString(36)}`,
          messageId: target?.id ?? messageId ?? `ad_hoc_${nowMs}`,
          targetHostId,
          handle,
          sender,
          channel,
          replyText,
        };
        this.handleContinuityMessage(cmd, null, nowMs);
        this.respondJson(res, 200, { ok: true, dispatched: cmd });
        return;
      }

      // POST /api/message/dismiss — Dismiss active unread text card
      if (method === 'POST' && pathname === '/api/message/dismiss') {
        const body = (await this.readJsonBody(req)) as { messageId?: unknown } | null;
        const id = typeof body?.messageId === 'string' ? body.messageId : null;
        for (const m of this.incomingMessages) {
          if (!id || m.id === id) {
            m.dismissed = true;
          }
        }
        this.broadcastWorldState();
        this.respondJson(res, 200, { ok: true });
        return;
      }

      // POST /api/calendar — Universal calendar push endpoint (Shortcuts / Google / iCloud / Mac)
      if (method === 'POST' && pathname === '/api/calendar') {
        const body = (await this.readJsonBody(req)) as { events?: unknown } | null;
        const events = Array.isArray(body?.events) ? body.events : [];
        const nowMs = this.nowFn();
        this.engine.ingestSignal({
          id: `cal_http_${nowMs}`,
          source: 'calendar.events',
          observedAtMs: nowMs,
          receivedAtMs: nowMs,
          rawConfidence: 0.98,
          deviceId: 'calendar-http',
          payload: { events },
        });
        this.engine.tick(nowMs);
        this.broadcastWorldState();
        this.respondJson(res, 200, { ok: true, count: events.length, widget: this.buildWidgetData(nowMs) });
        return;
      }

      // GET /api/widget/data (Even Hub 2.5.0 Widget data.endpoint)
      if (method === 'GET' && pathname === '/api/widget/data') {
        const data = this.buildWidgetData(this.nowFn());
        const ver = req.headers['x-evenhub-plugin-version'];
        const rec = req.headers['x-evenhub-recipient-id'];
        if (ver || rec) {
          console.log(
            `[ContextOS Widget] GET /api/widget/data v=${Array.isArray(ver) ? ver[0] : (ver ?? '-')} recipient=${typeof rec === 'string' ? rec.slice(0, 8) : '-'}`,
          );
        }
        res.setHeader('Cache-Control', 'no-store');
        this.respondJson(res, 200, data);
        return;
      }

      // POST /api/widget/notify (Even Hub 2.5.0 Widget notify.endpoint)
      if (method === 'POST' && pathname === '/api/widget/notify') {
        const body = (await this.readJsonBody(req)) as { receivedIds?: unknown } | null;
        const recipientHeader = req.headers['x-evenhub-recipient-id'];
        const versionHeader = req.headers['x-evenhub-plugin-version'];
        const recipientId = Array.isArray(recipientHeader)
          ? recipientHeader[0] ?? 'default'
          : recipientHeader ?? 'default';
        const pluginVersion = Array.isArray(versionHeader)
          ? versionHeader[0] ?? null
          : versionHeader ?? null;
        const receivedIds = Array.isArray(body?.receivedIds)
          ? body.receivedIds.filter((x): x is string => typeof x === 'string')
          : [];
        const reply = this.pollWidgetNotification(recipientId, receivedIds, pluginVersion, this.nowFn());
        res.setHeader('Cache-Control', 'no-store');
        this.respondJson(res, 200, reply);
        return;
      }

      // POST /api/media — Direct Now Playing webhook (iOS Shortcuts / YouTube Music / Browser extension)
      if (method === 'POST' && pathname === '/api/media') {
        const body = (await this.readJsonBody(req)) as Record<string, unknown> | null;
        const nowMs = this.nowFn();
        const title = typeof body?.title === 'string' && body.title.trim() ? body.title.trim() : null;
        const artist = typeof body?.artist === 'string' && body.artist.trim() ? body.artist.trim() : null;
        const sourceLabel =
          typeof body?.source === 'string' && body.source.trim()
            ? body.source.trim()
            : typeof body?.sourceLabel === 'string' && body.sourceLabel.trim()
              ? body.sourceLabel.trim()
              : null;
        const isPlaying = body?.isPlaying !== false && Boolean(title);
        const durationSec = typeof body?.durationSec === 'number' ? Math.max(0, Math.round(body.durationSec)) : 210;
        const elapsedSec = typeof body?.elapsedSec === 'number' ? Math.max(0, Math.round(body.elapsedSec)) : 0;
        const sourceKind =
          body?.sourceKind === 'mac' || body?.sourceKind === 'pc' || body?.sourceKind === 'external_speaker'
            ? body.sourceKind
            : 'iphone';
        const artworkUrl =
          typeof body?.artworkUrl === 'string' && body.artworkUrl.trim() ? body.artworkUrl.trim() : null;
        const artworkBase64 =
          typeof body?.artworkBase64 === 'string' && body.artworkBase64.trim()
            ? body.artworkBase64.trim()
            : typeof body?.artwork === 'string' && body.artwork.trim()
              ? body.artwork.trim()
              : null;
        const artKey = title ? `hook_${title}_${artist ?? ''}` : 'empty';

        if (artworkBase64) {
          const art = this.artworkCache.ingestBase64(artKey, artworkBase64);
          if (art) this.broadcastArtworkUpdated(art.version);
        } else if (artworkUrl) {
          const art = await this.artworkCache.ingestUrl(artKey, artworkUrl);
          if (art) this.broadcastArtworkUpdated(art.version);
        } else if (!isPlaying && !title) {
          this.artworkCache.clear();
        }

        this.engine.ingestSignal({
          id: `media_hook_${nowMs}`,
          source: 'media.now_playing',
          observedAtMs: nowMs,
          receivedAtMs: nowMs,
          rawConfidence: 0.99,
          deviceId: sourceKind,
          payload: {
            sourceDeviceId: sourceKind,
            sourceKind,
            isPlaying,
            playbackRate: isPlaying ? 1 : 0,
            mediaType: 'music',
            trackId: title ? `hook_${title}_${artist ?? ''}` : null,
            title,
            artist,
            durationSec,
            elapsedSec,
            provider: 'other',
            sourceLabel,
            artworkUrl,
          },
        });
        this.engine.tick(nowMs);
        this.broadcastWorldState();
        if (isPlaying && title) {
          this.enqueueWidgetNotification({
            id: `track_${nowMs}`,
            title: title,
            description: artist ? `${artist}${sourceLabel ? ` - ${sourceLabel}` : ''}` : sourceLabel || 'Now Playing',
          });
        }
        this.respondJson(res, 200, { ok: true, widget: this.buildWidgetData(nowMs) });
        return;
      }

      // POST /api/media/control — Execute Skip / Prev / Play-Pause on active Desktop Agent
      if (method === 'POST' && pathname === '/api/media/control') {
        const body = (await this.readJsonBody(req)) as { action?: unknown; targetHostId?: unknown } | null;
        const action =
          body?.action === 'next' || body?.action === 'previous' || body?.action === 'play_pause'
            ? body.action
            : 'play_pause';
        const targetHostId =
          typeof body?.targetHostId === 'string' && body.targetHostId.trim()
            ? body.targetHostId.trim()
            : this.engine.getWorldState().continuity.activeHostId ?? 'macbook-pro';
        this.handleContinuityMessage({
          type: 'MEDIA_CONTROL_CMD',
          action,
          targetHostId,
          requestId: `http_media_${this.nowFn().toString(36)}`,
        });
        this.respondJson(res, 200, { ok: true, action, targetHostId });
        return;
      }

      // POST /api/ingest (Single or batched SignalEnvelope[], plus iOS Companion payloads)
      if (method === 'POST' && pathname === '/api/ingest') {
        const body = await this.readJsonBody(req);
        const nowMs = this.nowFn();
        const result = this.handleIngestBody(body, nowMs);
        this.respondJson(res, 200, result);
        return;
      }

      // POST /api/continuity
      if (method === 'POST' && pathname === '/api/continuity') {
        const body = await this.readJsonBody(req);
        if (!isContinuityMessage(body)) {
          this.respondJson(res, 400, { error: 'Invalid ContinuityMessage payload' });
          return;
        }
        const reply = this.handleContinuityMessage(body, null, this.nowFn());
        this.respondJson(res, 200, {
          ok: true,
          reply,
          worldState: this.engine.getWorldState(),
          micHandoff: this.engine.micHandoff.getStatus(),
        });
        return;
      }

      // POST /api/gesture
      if (method === 'POST' && pathname === '/api/gesture') {
        const body = (await this.readJsonBody(req)) as Partial<HardwareGestureInput> | null;
        const validTypes = new Set(['CLICK', 'DOUBLE_CLICK', 'SCROLL_UP', 'SCROLL_DOWN', 'LONG_PRESS', 'MENU_ITEM']);
        if (!body?.type || !validTypes.has(body.type)) {
          this.respondJson(res, 400, { error: 'Invalid gesture type' });
          return;
        }
        const nowMs = body.nowMs ?? this.nowFn();
        const resGesture = this.engine.handleHardwareGesture({
          type: body.type,
          source: body.source ?? 'ring',
          nowMs,
          menuItemId: body.menuItemId,
          selectedIndex: body.selectedIndex,
        });
        this.persistState();
        this.broadcastWorldState();
        this.respondJson(res, 200, {
          ...resGesture,
          activeCard: this.engine.getActiveCard(),
        });
        return;
      }

      // POST /api/feedback
      if (method === 'POST' && pathname === '/api/feedback') {
        const body = (await this.readJsonBody(req)) as {
          decisionId?: string;
          rating?: 'up' | 'down' | null;
          isUndo?: boolean;
          pinNeverInCurrentSituation?: boolean;
          nowMs?: number;
          source?: 'glasses_ring' | 'ios_timeline' | 'studio_ui';
        } | null;

        if (!body?.decisionId || typeof body.decisionId !== 'string') {
          this.respondJson(res, 400, { error: 'decisionId is required' });
          return;
        }

        const feedbackRes = this.engine.applyExplicitFeedback({
          decisionId: body.decisionId,
          rating: body.rating,
          isUndo: body.isUndo,
          pinNeverInCurrentSituation: body.pinNeverInCurrentSituation,
          nowMs: body.nowMs ?? this.nowFn(),
          source: body.source ?? 'ios_timeline',
        });
        this.persistState();
        this.broadcastWorldState();
        const decision = this.engine.getDecisions().find((d) => d.decisionId === body.decisionId) ?? null;
        this.respondJson(res, 200, { ...feedbackRes, decision });
        return;
      }

      // GET /api/rules
      if (method === 'GET' && pathname === '/api/rules') {
        this.respondJson(res, 200, { rules: this.engine.rules.rules });
        return;
      }

      // POST /api/rules
      if (method === 'POST' && pathname === '/api/rules') {
        const body = (await this.readJsonBody(req)) as Partial<PolicyRule> | null;
        if (!body || (body.effect !== 'NEVER' && body.effect !== 'ALWAYS') || !body.family) {
          this.respondJson(res, 400, { error: 'effect (NEVER|ALWAYS) and family are required' });
          return;
        }
        const nowMs = this.nowFn();
        const rule = this.engine.rules.addRule({
          ...(typeof body.id === 'string' && body.id.trim() ? { id: body.id.trim() } : {}),
          createdAtMs: body.createdAtMs ?? nowMs,
          effect: body.effect,
          family: body.family as CardFamily | 'ALL',
          situation: body.situation ?? 'ANY',
          placeCategory: body.placeCategory ?? 'ANY',
          dayType: body.dayType ?? 'ANY',
          focusModeName: body.focusModeName ?? null,
          label: body.label ?? `${body.effect} ${body.family}`,
          enabled: body.enabled ?? true,
        });
        this.persistState();
        this.broadcastWorldState();
        this.respondJson(res, 201, { rule, rules: this.engine.rules.rules });
        return;
      }

      // DELETE /api/rules/:id
      if (method === 'DELETE' && pathname.startsWith('/api/rules/')) {
        const ruleId = decodeURIComponent(pathname.slice('/api/rules/'.length));
        const removed = this.engine.rules.removeRule(ruleId);
        if (!removed) {
          this.respondJson(res, 404, { deleted: false, id: ruleId, error: 'Rule not found' });
          return;
        }
        this.persistState();
        this.broadcastWorldState();
        this.respondJson(res, 200, { deleted: true, id: ruleId, rules: this.engine.rules.rules });
        return;
      }

      // POST /api/webhooks/shortcut (and alias POST /api/shortcuts)
      if (method === 'POST' && (pathname === '/api/webhooks/shortcut' || pathname === '/api/shortcuts')) {
        const body = (await this.readJsonBody(req)) as ShortcutWebhookPayload | null;
        const validEvents = new Set<ShortcutEventType>([
          'app_open',
          'wifi_join',
          'wifi_leave',
          'focus_change',
          'workout_start',
          'mic_handoff',
        ]);
        if (!body?.event || !validEvents.has(body.event)) {
          this.respondJson(res, 400, {
            error: 'Invalid shortcut event. Expected one of: app_open, wifi_join, wifi_leave, focus_change, workout_start, mic_handoff',
          });
          return;
        }
        const nowMs = body.nowMs ?? this.nowFn();
        const converted = shortcutToSignals(body, nowMs);

        if (converted.spotifyTriggered) {
          this.spotifyPoller.setSignalGate('shortcut', true);
          this.spotifyPoller.triggerImmediatePoll('immediate');
        }

        let continuityReply: ContinuityMessage | null = null;
        if (body.event === 'mic_handoff') {
          const ws = this.engine.getWorldState();
          const targetHostId = converted.micHandoffHostId ?? ws.continuity.activeHostId ?? 'mac-primary';
          continuityReply = this.handleContinuityMessage(
            {
              type: 'MIC_HANDOFF_REQ',
              sessionId: `mic_sc_${nowMs.toString(36)}`,
              targetHostId,
              initiator: 'desktop_button',
              targetSink: 'focused_cursor',
              autoEndpointSilenceMs: 2_200,
            },
            null,
            nowMs,
          );
        } else {
          for (const sig of converted.signals) {
            this.engine.ingestSignal(sig);
          }
          this.engine.tick(nowMs);
          this.broadcastWorldState();
        }

        this.respondJson(res, 200, {
          ok: true,
          event: body.event,
          value: body.value ?? '',
          signals: converted.signals,
          continuityReply,
          worldState: this.engine.getWorldState(),
          activeCard: this.engine.getActiveCard(),
        });
        return;
      }

      // Spotify poller runtime control endpoints
      if (method === 'GET' && pathname === '/api/spotify/status') {
        const status: SpotifyPollerStatus = this.spotifyPoller.getStatus();
        this.respondJson(res, 200, status);
        return;
      }

      if (method === 'POST' && pathname === '/api/spotify/tokens') {
        const body = (await this.readJsonBody(req)) as Partial<SpotifyTokenBundle> | null;
        if (!body?.accessToken && !body?.refreshToken) {
          this.respondJson(res, 400, { error: 'accessToken or refreshToken required' });
          return;
        }
        this.spotifyPoller.setTokens(body);
        this.respondJson(res, 200, { ok: true, status: this.spotifyPoller.getStatus() });
        return;
      }

      if (method === 'POST' && pathname === '/api/spotify/command') {
        const body = (await this.readJsonBody(req)) as {
          action?: 'play' | 'pause' | 'next' | 'previous';
          deviceId?: string;
        } | null;
        if (!body?.action || !['play', 'pause', 'next', 'previous'].includes(body.action)) {
          this.respondJson(res, 400, { error: 'action must be play, pause, next, or previous' });
          return;
        }
        const cmdRes = await this.spotifyPoller[body.action](body.deviceId);
        this.respondJson(res, cmdRes.ok ? 200 : cmdRes.status || 502, cmdRes);
        return;
      }

      this.respondJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Internal server error';
      const status = msg.includes('JSON') || msg.includes('too large') ? 400 : 500;
      this.respondJson(res, status, { error: msg });
    }
  }

  private handleIngestBody(
    body: unknown,
    nowMs: number,
  ): {
    accepted: number;
    rejected: number;
    worldState: WorldState;
    activeCard: ActiveCardView | null;
  } {
    // 1. Direct ContinuityMessage sent to /api/ingest (iOS Companion HTTP fallback)
    if (isContinuityMessage(body)) {
      this.handleContinuityMessage(body, null, nowMs);
      return {
        accepted: 1,
        rejected: 0,
        worldState: this.engine.getWorldState(),
        activeCard: this.engine.getActiveCard(),
      };
    }

    // 2. iOS Companion typed envelope wrappers (`kind: 'signal' | 'card_presented' | 'clear_hud' | 'feedback'`)
    if (typeof body === 'object' && body !== null && 'kind' in body) {
      const wrapped = body as Record<string, unknown>;
      if (wrapped.kind === 'signal' && wrapped.signal) {
        return this.ingestSignalBatch([wrapped.signal], nowMs);
      }
      if (wrapped.kind === 'card_presented' && wrapped.card && typeof wrapped.card === 'object') {
        const card = wrapped.card as { id?: string; headline?: string; eyebrow?: string; detail?: string };
        this.enqueueWidgetNotification({
          id: card.id,
          title: card.headline ?? 'ContextOS',
          description: `${card.eyebrow ?? ''} ${card.detail ?? ''}`.trim(),
        });
        this.broadcastJson({ type: 'ios_card_presented', ...wrapped, timestampMs: nowMs });
        return {
          accepted: 1,
          rejected: 0,
          worldState: this.engine.getWorldState(),
          activeCard: this.engine.getActiveCard(),
        };
      }
      if (wrapped.kind === 'clear_hud') {
        this.broadcastJson({ type: 'card_render', card: null, timestampMs: nowMs });
        return {
          accepted: 1,
          rejected: 0,
          worldState: this.engine.getWorldState(),
          activeCard: this.engine.getActiveCard(),
        };
      }
      if (wrapped.kind === 'feedback' && wrapped.feedback && typeof wrapped.feedback === 'object') {
        const fb = wrapped.feedback as { decisionId?: string; outcome?: string; isUndo?: boolean };
        if (fb.decisionId) {
          const rating =
            fb.outcome === 'EXPLICIT_THUMBS_UP' || fb.outcome === 'ACTION_AND_THUMBS_UP'
              ? 'up'
              : fb.outcome === 'EXPLICIT_THUMBS_DOWN'
                ? 'down'
                : undefined;
          this.engine.applyExplicitFeedback({
            decisionId: fb.decisionId,
            rating,
            isUndo: Boolean(fb.isUndo),
            nowMs,
            source: 'ios_timeline',
          });
          this.persistState();
          this.broadcastWorldState();
        }
        return {
          accepted: 1,
          rejected: 0,
          worldState: this.engine.getWorldState(),
          activeCard: this.engine.getActiveCard(),
        };
      }
    }

    // 3. Single SignalEnvelope, SignalEnvelope[], or { signals: SignalEnvelope[] }
    let items: unknown[];
    if (Array.isArray(body)) {
      items = body;
    } else if (typeof body === 'object' && body !== null && Array.isArray((body as { signals?: unknown }).signals)) {
      items = (body as { signals: unknown[] }).signals;
    } else if (typeof body === 'object' && body !== null && 'source' in body) {
      items = [body];
    } else {
      throw new Error('Invalid JSON signal envelope payload');
    }

    return this.ingestSignalBatch(items, nowMs);
  }

  private ingestSignalBatch(
    items: unknown[],
    nowMs: number,
  ): {
    accepted: number;
    rejected: number;
    worldState: WorldState;
    activeCard: ActiveCardView | null;
  } {
    let accepted = 0;
    let rejected = 0;
    let latestTickMs = nowMs;

    for (let i = 0; i < items.length; i++) {
      const raw = items[i];
      if (typeof raw !== 'object' || raw === null || typeof (raw as { source?: unknown }).source !== 'string') {
        rejected += 1;
        continue;
      }
      const r = raw as Partial<SignalEnvelope>;
      const observedAtMs = typeof r.observedAtMs === 'number' ? r.observedAtMs : nowMs;
      const receivedAtMs = typeof r.receivedAtMs === 'number' ? r.receivedAtMs : nowMs;
      const env: SignalEnvelope = {
        id: typeof r.id === 'string' && r.id ? r.id : `sig_${receivedAtMs}_${i}`,
        source: r.source as SignalSource,
        observedAtMs,
        receivedAtMs,
        rawConfidence: typeof r.rawConfidence === 'number' ? r.rawConfidence : 0.9,
        deviceId: r.deviceId,
        payload: (r.payload as Record<string, unknown>) ?? {},
      };

      // Update Spotify audio signal gate automatically on audio.route updates
      if (env.source === 'audio.route') {
        const audio = env.payload as { isOtherAudioPlaying?: boolean; outputPort?: string };
        if (typeof audio.isOtherAudioPlaying === 'boolean') {
          this.spotifyPoller.setSignalGate('audio', audio.isOtherAudioPlaying);
        }
      }

      // Auto-fetch live Open-Meteo weather whenever phone GPS arrives
      if (env.source === 'loc.gps') {
        const gps = env.payload as { lat?: unknown; lon?: unknown };
        if (typeof gps.lat === 'number' && typeof gps.lon === 'number') {
          void this.refreshWeatherForCoords(gps.lat, gps.lon, false);
        }
      }

      const res = this.engine.ingestSignal(env);
      if (res.accepted) {
        accepted += 1;
        if (receivedAtMs > latestTickMs) latestTickMs = receivedAtMs;
      } else {
        rejected += 1;
      }
    }

    this.engine.tick(latestTickMs);
    this.persistState();
    this.broadcastWorldState();

    return {
      accepted,
      rejected,
      worldState: this.engine.getWorldState(),
      activeCard: this.engine.getActiveCard(),
    };
  }

  // ---------- Persistence ----------

  private loadPersistedState(): void {
    if (!this.statePath) return;
    try {
      if (!fs.existsSync(this.statePath)) return;
      const raw = fs.readFileSync(this.statePath, 'utf8');
      const parsed = JSON.parse(raw) as ReturnType<ContextOSEngine['serializeState']>;
      if (parsed && parsed.version === 1) {
        this.engine.hydrateState(parsed, this.nowFn());
      }
    } catch {
      // Corrupt or unreadable state file: boot clean without crashing
    }
  }

  public persistState(): void {
    if (!this.statePath) return;
    try {
      const dir = path.dirname(this.statePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.statePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.engine.serializeState(), null, 2), 'utf8');
      fs.renameSync(tmp, this.statePath);
    } catch {
      // Non-fatal persistence error
    }
  }

  // ---------- HTTP Helpers ----------

  private broadcastArtworkUpdated(version: string): void {
    this.broadcastJson({
      type: 'artwork_updated',
      version,
      timestampMs: this.nowFn(),
    });
  }

  private async refreshWeatherForCoords(lat: number, lon: number, force: boolean): Promise<void> {
    const snap = await this.weatherFeed.refreshIfStale(lat, lon, this.nowFn(), force);
    if (!snap) return;
    const nowMs = this.nowFn();
    this.engine.ingestSignal({
      id: `weather_om_${nowMs}`,
      source: 'env.weather',
      observedAtMs: nowMs,
      receivedAtMs: nowMs,
      rawConfidence: 0.95,
      deviceId: 'open-meteo',
      payload: snap.payload as unknown as Record<string, unknown>,
    });
    this.engine.tick(nowMs);
    this.broadcastWorldState();
  }

  private async pollT3Summary(): Promise<void> {
    if (!this.t3SummaryUrl) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1_500);
    try {
      const res = await fetch(this.t3SummaryUrl, { signal: controller.signal });
      if (!res.ok) return;
      const d = (await res.json()) as Partial<ExternalT3Summary>;
      if (typeof d.line === 'string') {
        this.latestT3Summary = {
          ask: typeof d.ask === 'number' ? d.ask : 0,
          run: typeof d.run === 'number' ? d.run : 0,
          fresh: typeof d.fresh === 'number' ? d.fresh : 0,
          failed: typeof d.failed === 'number' ? d.failed : 0,
          line: d.line,
          needs: Array.isArray(d.needs) ? d.needs.slice(0, 3) : [],
          asOf: typeof d.asOf === 'string' ? d.asOf : new Date(this.nowFn()).toISOString(),
        };
      }
    } catch {
      // Optional local integration — fail silently if t3-g2 adapter isn't running
    } finally {
      clearTimeout(timer);
    }
  }

  private checkPeerIp(req: http.IncomingMessage): boolean {
    if (!this.allowedIps) return true;
    const remote = normalizeIp(req.socket.remoteAddress);
    if (!remote) return false;
    return this.allowedIps.has(remote);
  }

  private checkAuth(req: http.IncomingMessage, isMutation = false): boolean {
    const requiredToken = this.authToken ?? (isMutation ? this.controlToken : undefined);
    if (!requiredToken) return true;
    // Allow loopback clients (e.g. local DesktopAgent) when only controlToken is set
    if (!this.authToken && this.controlToken && isLoopbackIp(req.socket.remoteAddress)) {
      return true;
    }
    const header = req.headers.authorization;
    if (header === `Bearer ${requiredToken}`) return true;
    const url = new URL(req.url ?? '/', 'http://localhost');
    return url.searchParams.get('token') === requiredToken;
  }

  private setCorsHeaders(res: http.ServerResponse): void {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-ContextOS-Client, X-EvenHub-Recipient-Id, X-EvenHub-Plugin-Version',
    );
    res.setHeader('Access-Control-Max-Age', '86400');
  }

  private respondJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
    const json = JSON.stringify(body);
    res.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(json, 'utf8'),
    });
    res.end(json);
  }

  private readJsonBody(req: http.IncomingMessage): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let total = 0;
      req.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > MAX_HTTP_BODY_BYTES) {
          reject(new Error('Request body too large'));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (chunks.length === 0) {
          resolve({});
          return;
        }
        const text = Buffer.concat(chunks).toString('utf8').trim();
        if (!text) {
          resolve({});
          return;
        }
        try {
          resolve(JSON.parse(text));
        } catch {
          reject(new Error('Invalid JSON body'));
        }
      });
      req.on('error', reject);
    });
  }
}
