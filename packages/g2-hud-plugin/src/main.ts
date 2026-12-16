/**
 * Even ContextOS v1.1 — Seamless Native Even OS Companion & Action Remote.
 *
 * Designed to live INSIDE Even's built-in ecosystem (NOT replace it!):
 *  - Even's OWN built-in Dashboard + Look-Up shows our ContextOS Widget (`widget/manifest.json`)
 *    with live YouTube Music Now Playing & active Context pulled from your ContextOS Relay.
 *  - Bind Even App -> Gestures -> Long-Press R1 Ring -> ContextOS for instant hands-free controls:
 *      • Slide 1 (Music Remote): Tap = Skip · Hold = Pause/Play · Scroll Up = Prev · Scroll Down = Voice
 *      • Slide 2 (Voice to Mac): Tap = Start G2 4-Mic Dictation -> Mac cursor · Scroll Up = Music
 *      • Double Tap = Exits cleanly right back to Even's built-in OS!
 */

import {
  OsEventTypeList,
  waitForEvenAppBridge,
  type EvenAppBridge,
  type LaunchSource,
} from '@evenrealities/even_hub_sdk';
import {
  ALL_50_CARD_SPRITES,
  type ActiveCardView,
  type CardCandidate,
  type DayMapSnapshot,
  type IncomingMessageItem,
  type MicHandoffStatus,
  type UnifiedContextCardId,
  type UnifiedEvaluatedCard,
} from '@contextos/core';
import {
  buildHeaderLine,
  buildHeroGraphicTile,
  buildHomeBentoTiles,
  buildTextProgressBar,
  type NativeHybridListRow,
  type NativeHybridPageSpec,
} from './evenNativeHud.js';
import { formatListItem } from './lvglFormat.js';
import { G2GestureGuard, type NormalizedG2Event } from './gestureGuard.js';
import { G2GlassesSensors, type GlassesTelemetrySnapshot } from './glassesSensors.js';
import {
  CONTEXTOS_MENU_IDS,
  G2HudRenderer,
  type HudPreviewState,
} from './hudRenderer.js';
import {
  ContextOSRuntimeTransport,
  type T3ThreadDetailView,
  type TransportStatusSnapshot,
} from './relayTransport.js';

const DEMO_TRACKS: Array<{ title: string; artist: string; durationSec: number }> = [
  { title: 'Midnight City', artist: 'M83', durationSec: 243 },
  { title: 'Resonance', artist: 'HOME', durationSec: 212 },
  { title: 'Nightcall', artist: 'Kavinsky', durationSec: 258 },
  { title: 'Instant Crush', artist: 'Daft Punk', durationSec: 337 },
];

class ContextOSPluginApp {
  private bridge: EvenAppBridge | null = null;
  private launchSource: LaunchSource | 'browser' = 'browser';

  private readonly gestureGuard = new G2GestureGuard();
  private readonly hud: G2HudRenderer;
  private readonly sensors: G2GlassesSensors;
  private readonly transport: ContextOSRuntimeTransport;

  private activeView: 'deck' | 'news' | 'social' | 't3_list' | 't3_thread' | 't3_actions' | 'detail' = 'deck';
  private detailKind: 'music' | 'message' | 'weather' | 'card' = 'music';
  private detailCardId: UnifiedContextCardId | null = null;
  private deckRows: NativeHybridListRow[] = [];
  private deckSelectedIndex = 0;
  private detailRows: NativeHybridListRow[] = [];
  private detailSelectedIndex = 0;
  private t3Rows: NativeHybridListRow[] = [];
  private t3SelectedIndex = 0;
  private t3ActionRows: NativeHybridListRow[] = [];
  private t3ActionSelectedIndex = 0;
  private activeT3ThreadId: string | null = null;
  private activeT3Detail: T3ThreadDetailView | null = null;
  private newsIndex = 0;
  private socialIndex = 0;
  private replyTargetMessage: IncomingMessageItem | null = null;
  private feedbackBanner: string | null = null;
  private feedbackTimer: ReturnType<typeof setTimeout> | null = null;
  private currentArtworkKey = '';
  private currentArtworkImg: HTMLImageElement | null = null;
  private setupOpen = false;
  private connectionsOpen = false;
  private deckGalleryOpen = false;
  private advancedOpen = false;
  private demoTrackIndex = 0;

  private dictationTimer: ReturnType<typeof setInterval> | null = null;
  private simDictationTimer: ReturnType<typeof setInterval> | null = null;
  private latestSnapshot: DayMapSnapshot;
  private latestPreview: HudPreviewState;
  private latestTelemetry: GlassesTelemetrySnapshot;
  private latestTransportStatus: TransportStatusSnapshot;
  private logs: string[] = [];

  private uiDirty = false;
  private uiRenderScheduled = false;

  constructor() {
    this.hud = new G2HudRenderer({
      onFrameCommit: (ts) => {
        this.gestureGuard.markTextUpgrade(ts);
      },
      onPreviewUpdate: (preview) => {
        this.latestPreview = preview;
        this.scheduleUiRender();
      },
      onLog: (msg) => this.pushLog(msg),
    });

    this.transport = new ContextOSRuntimeTransport({
      onCardRender: (card) => this.handleEngineCardRender(card),
      onCardAction: (action, card) => {
        this.pushLog(`[Action] ${action.command} (${card.card.headline})`);
      },
      onMicHandoffControl: (cmd) => void this.handleMicHandoffControl(cmd),
      onSnapshotUpdated: (snapshot) => {
        this.latestSnapshot = snapshot;
        this.syncArtworkForSnapshot(snapshot);
        if (this.hud.getMode() === 'hybrid' || this.hud.getMode() === 'remote') {
          void this.renderCurrentScreen();
        }
        this.scheduleUiRender();
      },
      onArtworkUpdated: (version) => {
        this.loadArtworkImage(`v:${version}`);
      },
      onIncomingMessage: (message) => {
        this.pushLog(`[Text] ${message.sender}: ${message.body}`);
        this.activeView = 'detail';
        this.detailKind = 'message';
        this.detailSelectedIndex = 0;
        if (this.hud.getMode() !== 'dictation') {
          void this.renderCurrentScreen();
        }
        this.scheduleUiRender();
      },
      onMessageReplyAck: (ack) => {
        this.flashFeedback(ack.ok ? '✓ REPLY SENT' : 'REPLY QUEUED');
      },
      onStatusChanged: (status) => {
        this.latestTransportStatus = status;
        void this.syncStandaloneLocation();
        this.scheduleUiRender();
      },
      onLog: (msg) => this.pushLog(msg),
    });

    this.sensors = new G2GlassesSensors({
      onSignal: (sig) => this.transport.sendSignal(sig),
      onMicPcmChunk: (chunk) => {
        this.transport.sendContinuity(chunk);
      },
      onTelemetryChange: (snap) => {
        this.latestTelemetry = snap;
        this.scheduleUiRender();
      },
      onLog: (msg) => this.pushLog(msg),
    });

    // Leave Look-Up entirely to Even's built-in OS — never hijack or conflict with it!
    this.sensors.setLookUpConfig({ enabled: false });

    this.latestSnapshot = this.transport.getSnapshot();
    this.latestPreview = this.hud.getPreviewState();
    this.latestTelemetry = this.sensors.getSnapshot();
    this.latestTransportStatus = this.transport.getStatus();
  }

  async boot(): Promise<void> {
    this.pushLog('Booting ContextOS v2.3.0 (Even 2.5.0 Spec-Compliant 84x84 Icon Widget, Full-Width RSS/X Feeds & T3)...');
    this.renderUi();

    this.bridge = await this.detectEvenBridge(1_400);

    if (this.bridge) {
      this.pushLog('Even App bridge ready');
      this.bridge.onLaunchSource((src) => {
        this.launchSource = src;
        this.scheduleUiRender();
      });

      this.bridge.onEvenHubEvent((rawEvent) => {
        const normalized = this.gestureGuard.normalize(rawEvent, Date.now());
        if (normalized) {
          this.handleNormalizedEvent(normalized);
        }
      });
    }

    this.hud.attachBridge(this.bridge);
    await this.hud.initStartupPage();
    await this.transport.init(this.bridge);
    await this.sensors.attach(this.bridge);
    await this.syncStandaloneLocation();

    this.activeView = 'deck';
    await this.renderCurrentScreen();

    window.addEventListener('beforeunload', () => {
      void this.dispose();
    });

    this.scheduleUiRender();
  }

  private async detectEvenBridge(timeoutMs: number): Promise<EvenAppBridge | null> {
    const win = window as unknown as {
      flutter_inappwebview?: { callHandler?: unknown };
    };
    if (!win.flutter_inappwebview?.callHandler) return null;

    return new Promise<EvenAppBridge | null>((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(null);
        }
      }, timeoutMs);

      waitForEvenAppBridge()
        .then((bridge) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(bridge);
          }
        })
        .catch(() => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(null);
          }
        });
    });
  }

  private async syncStandaloneLocation(): Promise<void> {
    const shouldRunFallbackGps = this.transport.getActiveRuntime() === 'standalone' && this.bridge !== null;
    await this.sensors.setStandaloneLocationEnabled(shouldRunFallbackGps);
  }

  private syncArtworkForSnapshot(snapshot: DayMapSnapshot): void {
    const m = snapshot.worldState.media;
    if (!m.title) {
      if (this.currentArtworkKey !== '') {
        this.currentArtworkKey = '';
        this.currentArtworkImg = null;
      }
      return;
    }
    const key = `${m.trackId ?? ''}|${m.title}|${m.artist ?? ''}|${m.artworkUrl ?? ''}`;
    if (key !== this.currentArtworkKey) {
      this.loadArtworkImage(key);
    }
  }

  private loadArtworkImage(key: string): void {
    this.currentArtworkKey = key;
    if (typeof Image === 'undefined') return;
    const url = this.transport.getArtworkUrl(encodeURIComponent(key.slice(0, 48)));
    if (!url) {
      this.currentArtworkImg = null;
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (this.currentArtworkKey !== key) return;
      this.currentArtworkImg = img;
      if (this.hud.getMode() === 'hybrid' || this.hud.getMode() === 'remote') {
        void this.renderCurrentScreen();
      }
      this.scheduleUiRender();
    };
    img.onerror = () => {
      if (this.currentArtworkKey !== key) return;
      this.currentArtworkImg = null;
    };
    img.src = url;
  }

  /** Matches a real G2 hardware list tap reliably by formatted itemName first, then index (matching t3-g2). */
  private resolveTappedRow(
    rows: NativeHybridListRow[],
    selectedIndex: number | undefined,
    selectedName: string | undefined,
    fallbackIndex: number,
  ): NativeHybridListRow | undefined {
    const cleanName = selectedName?.trim();
    if (cleanName) {
      const byExact = rows.find((r) => formatListItem(r.label).trim() === cleanName || r.label.trim() === cleanName);
      if (byExact) return byExact;
      const byPrefix = rows.find(
        (r) => cleanName.length >= 6 && (r.label.startsWith(cleanName.slice(0, 14)) || cleanName.startsWith(r.label.slice(0, 14))),
      );
      if (byPrefix) return byPrefix;
    }
    const idx = selectedIndex ?? fallbackIndex;
    return rows[idx] ?? rows[0];
  }

  private buildDeckRows(): NativeHybridListRow[] {
    const snap = this.transport.getSnapshot();
    const ws = snap.worldState;
    const deck = this.transport.getContextDeck();
    const msg = this.transport.getActiveMessage();
    const news = this.transport.getNewsFeed().items;
    const social = this.transport.getSocialFeed().items;
    const t3 = this.transport.getT3Snapshot();
    const wf = this.transport.getWeatherFeed();
    const rows: NativeHybridListRow[] = [];
    const seen = new Set<string>();

    // 1. Incoming unread text (immediate action)
    if (msg) {
      rows.push({ key: 'msg', label: `★ Text · ${msg.sender}: ${msg.body}` });
      seen.add('incoming_text');
    }

    // 2. T3 threads actively waiting or running (REAL thread titles, tap opens 60Hz transcript!)
    const askingT3 = t3.threads.filter((th) => th.status === 'ask' || th.status === 'failed');
    for (const th of askingT3.slice(0, 2)) {
      rows.push({
        key: `t3_thread:${th.id}`,
        label: `${th.status === 'failed' ? '×' : '★'} ${th.title} · ${th.wants}`,
      });
    }
    const runningT3 = t3.threads.filter((th) => th.status === 'run');
    if (runningT3.length > 0 && askingT3.length === 0) {
      const topRun = runningT3[0]!;
      rows.push({
        key: `t3_thread:${topRun.id}`,
        label: `▶ ${topRun.title} · ${topRun.elapsedLabel || 'active'}`,
      });
    }

    // 3. Even News / Custom RSS bottom feed headlines (5-min live rotation, crisp tight tag -> full line width!)
    const rotTick = Math.floor(Date.now() / (5 * 60_000));
    const story0 = news[(this.newsIndex + rotTick) % Math.max(1, news.length)];
    const storyTag = story0
      ? (story0.source === 'ABC AU' ? 'ABC' : story0.source === 'BBC World' ? 'BBC' : story0.source).slice(0, 10)
      : 'News';
    rows.push({
      key: 'news',
      label: story0 ? `${storyTag} · ${story0.title}` : 'Feed · Add RSS & News in /connect',
    });

    // 4. Now Playing Music Remote (when playing or always 1 tap away)
    if (ws.media.title) {
      const cleanArtist = (ws.media.artist ?? '').replace(/\s*-\s*Topic$/i, '').trim();
      rows.push({
        key: 'music',
        label: `♪ ${ws.media.isPlaying ? '' : 'Paused: '}${ws.media.title}${cleanArtist ? ` - ${cleanArtist}` : ''}`,
      });
    }

    // 5. Live X / Twitter & Social Feed (5-min rotation, tap opens 60Hz X Reader!)
    const post0 = social[(this.socialIndex + rotTick) % Math.max(1, social.length)];
    const socialBadge =
      post0?.platform === 'x'
        ? `X ${post0.handle}`
        : post0?.platform === 'bluesky'
          ? `BSKY ${post0.handle}`
          : post0?.handle || 'Social';
    rows.push({
      key: 'social',
      label: post0 ? `${socialBadge} · ${post0.text}` : 'X Feed · Hook up X / RSS in /connect',
    });

    // 6. All T3 Threads + Recently Completed + AI Usage
    const doneCount = t3.counts.done ?? (t3.recentlyCompleted?.length ?? 0);
    const t3Detail = t3.connected
      ? `${t3.counts.run} active · ${doneCount} done`
      : 'Connect T3';
    rows.push({ key: 't3_list', label: `▶ T3 Threads · ${t3Detail}` });

    // 7. Navigate & Weather (live rain ETA / directions / voice nav — NEVER a dead row!)
    const wPayload = wf?.payload;
    const navLabel =
      wPayload && wPayload.rainStartsInMin !== null && wPayload.rainStartsInMin <= 60
        ? `Navigate & Rain · Rain in ${wPayload.rainStartsInMin}m (${Math.round(wPayload.tempC)}°)`
        : wPayload
          ? `Navigate & Weather · ${Math.round(wPayload.tempC)}° ${wPayload.condition}`
          : 'Navigate & Weather · Directions';
    rows.push({ key: 'weather', label: navLabel });

    // 8. Urgent HomeLab / context alerts if firing
    for (const c of deck.rankedDeck) {
      if (c.tier !== 'P0_URGENT' || seen.has(c.id)) continue;
      rows.push({ key: `card:${c.id}`, label: `! ${c.widget.eyebrow} · ${c.overlay.headline}` });
      seen.add(c.id);
    }

    // 9. Music fallback if nothing currently playing + Voice dictation
    if (!ws.media.title) {
      rows.push({ key: 'music', label: '♪ Music Remote · Play / Skip' });
    }
    rows.push({
      key: 'voice',
      label: `Voice · Dictate to ${ws.continuity.activeHostName ?? 'MacBook Pro'}`,
    });

    return rows.slice(0, 10);
  }

  private buildDeckPageSpec(): NativeHybridPageSpec {
    const snap = this.transport.getSnapshot();
    const ws = snap.worldState;
    const deck = this.transport.getContextDeck();
    const t3 = this.transport.getT3Snapshot();
    const wf = this.transport.getWeatherFeed();
    const rows = this.buildDeckRows();
    this.deckRows = rows;
    if (this.deckSelectedIndex >= rows.length) this.deckSelectedIndex = 0;

    const wPayload = wf?.payload;
    const tempVal = wPayload?.tempC ?? ws.weather.tempC;
    const condVal = wPayload?.condition ?? ws.weather.condition ?? 'Clear';
    const rainIn = wPayload?.rainStartsInMin ?? ws.weather.rainStartsInMin ?? null;
    const isRainingNow = Boolean(wPayload && wPayload.precipMmPerHr >= 0.3);
    const rainSoon = !isRainingNow && rainIn !== null && rainIn > 0 && rainIn <= 60;
    const hour = new Date().getHours();
    const isNight = hour >= 19 || hour < 6;

    const headParts: string[] = [];
    if (t3.counts.ask > 0) headParts.push(`★ ${t3.counts.ask} need you`);
    if (t3.counts.run > 0) headParts.push(`▶ ${t3.counts.run} active`);
    if (ws.media.isPlaying && ws.media.title) headParts.push(`♪ ${ws.media.title.slice(0, 14)}`);
    else if (rainSoon) headParts.push(`Rain ${rainIn}m`);
    else if (tempVal !== null) headParts.push(`${Math.round(tempVal)}° ${condVal}`);
    const headerLeft = this.feedbackBanner ?? (headParts.join(' · ') || 'ContextOS');

    const topThread =
      t3.threads.find((th) => th.status === 'ask' || th.status === 'failed') ??
      t3.threads.find((th) => th.status === 'run') ??
      t3.threads[0];
    const recentDone = (t3.recentlyCompleted ?? t3.threads.filter((th) => th.status === 'done'))[0];
    const urgentCard = deck.rankedDeck.find((c) => c.tier === 'P0_URGENT' && c.id !== 'rain_shift');
    const musicProgress =
      ws.media.durationSec > 0 ? Math.max(0.05, Math.min(1, ws.media.elapsedSec / ws.media.durationSec)) : 0.42;
    const nextPlace = ws.place.predictedNextPlaces[0];

    const bentoTiles = buildHomeBentoTiles({
      askCount: t3.counts.ask,
      runCount: t3.counts.run,
      doneCount: t3.counts.done ?? (t3.recentlyCompleted?.length ?? 0),
      topThreadName: topThread ? `${topThread.title}` : '',
      recentDoneName: recentDone ? recentDone.title : '',
      musicPlaying: Boolean(ws.media.isPlaying && ws.media.title),
      musicTitle: ws.media.title ?? '',
      musicArtist: (ws.media.artist ?? '').replace(/\s*-\s*Topic$/i, '').trim(),
      musicProgress,
      artworkImage: this.currentArtworkImg,
      usageMeters: t3.usage.map((m) => ({ provider: m.provider, usedPercent: m.usedPercent })),
      tempC: tempVal,
      condition: condVal,
      rainInMin: rainIn,
      rainProbPct: wf?.precipProbNextHrPct ?? null,
      isRainingNow,
      isNight,
      walking: ws.motion.outdoorWalkActive,
      navDestination: nextPlace?.label ?? 'Directions',
      urgentAlertTitle: urgentCard ? urgentCard.overlay.headline : null,
    });

    // Stable layoutKey keyed by row KEYS (never minute tickers!) so 10s polls NEVER reset R1 scroll!
    const keySig = rows.map((r) => r.key).join(',');
    return {
      layoutKey: `home_bento:${keySig}`,
      headerText: buildHeaderLine(headerLeft, `Home  ${new Date().toTimeString().slice(0, 5)}`),
      footerText: 'scroll: browse · tap: open · 2x tap: exit',
      images: bentoTiles,
      textBoxes: [],
      list: {
        id: 4,
        name: 'deck_list',
        x: 16,
        y: 136,
        w: 544,
        h: 120,
        rows,
        selectedIndex: this.deckSelectedIndex,
      },
    };
  }

  private buildSocialPageSpec(): NativeHybridPageSpec {
    const feed = this.transport.getSocialFeed();
    const items = feed.items;
    const total = Math.max(1, items.length);
    const idx = ((this.socialIndex % total) + total) % total;
    const post = items[idx] ?? {
      id: 'empty',
      platform: 'x' as const,
      author: 'ContextOS',
      handle: '@contextos',
      text: `Add your X / Twitter handles, Bearer Token, or RSS feed at ${this.transport.getSettings().relayUrl.replace(/\/+$/, '') || 'https://your-relay.example.com'}/connect for live 5-minute updates.`,
      publishedAtMs: Date.now(),
    };

    const badge = post.platform === 'x' ? 'X FEED' : post.platform === 'bluesky' ? 'BLUESKY' : 'SOCIAL';
    const tile = buildHeroGraphicTile({
      id: 3,
      name: 'social_img',
      x: 372,
      y: 36,
      w: 188,
      h: 100,
      sprite: ALL_50_CARD_SPRITES.slack_dm_mention,
      badge,
      metric: `${idx + 1} / ${total}`,
      sublabel: post.handle.slice(0, 12),
      progressRatio: (idx + 1) / total,
    });

    const postBody = `${post.handle} (${post.author})\n\n${post.text}`;
    const metaBody = `${badge}\n${post.handle.slice(0, 14)}\n\ntap: next post\n2x tap: home`;

    return {
      layoutKey: `social:${idx}:${post.id}`,
      headerText: buildHeaderLine(this.feedbackBanner ?? `${badge} ${idx + 1}/${total} · ${post.handle}`),
      images: [tile],
      textBoxes: [
        {
          id: 2,
          name: 'article',
          x: 16,
          y: 36,
          w: 344,
          h: 244,
          content: postBody,
          borderWidth: 1,
          borderRadius: 6,
          paddingLength: 10,
          textColor: 4,
          isEventCapture: 1,
        },
        {
          id: 4,
          name: 'social_meta',
          x: 372,
          y: 144,
          w: 188,
          h: 136,
          content: metaBody,
          borderWidth: 1,
          borderRadius: 6,
          paddingLength: 8,
          textColor: 3,
          isEventCapture: 0,
        },
      ],
    };
  }

  private buildT3ListPageSpec(): NativeHybridPageSpec {
    const t3 = this.transport.getT3Snapshot();
    const rows: NativeHybridListRow[] = [];
    for (const th of t3.threads.slice(0, 10)) {
      const mark =
        th.status === 'ask'
          ? '★'
          : th.status === 'failed'
            ? '×'
            : th.status === 'run'
              ? '▶'
              : th.status === 'done'
                ? '√'
                : '·';
      const tail =
        th.status === 'ask'
          ? th.wants
          : th.status === 'done'
            ? `done ${th.elapsedLabel}`
            : th.elapsedLabel || th.status;
      rows.push({ key: `t3_open:${th.id}`, label: `${mark} ${th.title} · ${tail}` });
    }
    if (rows.length === 0) {
      rows.push({ key: 't3_refresh', label: t3.connected ? 'No active T3 threads (Tap refresh)' : 'T3 not connected (Tap refresh)' });
    }
    rows.push({ key: 'back', label: '← Back to Home' });
    this.t3Rows = rows;
    if (this.t3SelectedIndex >= rows.length) this.t3SelectedIndex = 0;

    const doneCount = t3.counts.done ?? (t3.recentlyCompleted?.length ?? 0);
    const tile = buildHeroGraphicTile({
      id: 2,
      name: 't3_img',
      x: 16,
      y: 36,
      w: 200,
      h: 100,
      sprite: ALL_50_CARD_SPRITES.t3_agent_needs_you,
      badge: t3.counts.ask > 0 ? 'T3 ASK' : 'T3 CODE',
      metric: t3.counts.ask > 0 ? `${t3.counts.ask} ASK` : `${t3.counts.run} ACTIVE`,
      sublabel: `${doneCount} done · ${t3.counts.total} total`,
      urgent: t3.counts.ask > 0 || t3.counts.failed > 0,
    });

    const meterLines =
      t3.usage.length > 0
        ? t3.usage.slice(0, 3).map((m) => `${m.provider.slice(0, 6)} ${m.tag} ${m.usedPercent}%${m.reset ? ` (${m.reset})` : ''}`)
        : [`${t3.serverLabel}`, `${t3.counts.ask} ask · ${t3.counts.run} active · ${doneCount} done`, 'Tap any thread to read/steer'];

    return {
      layoutKey: `t3_list:${rows.map((r) => r.key).join(',')}`,
      headerText: buildHeaderLine(this.feedbackBanner ?? `T3 CODE · ${t3.counts.ask}★ ${t3.counts.run}▶ ${doneCount}√`),
      images: [tile],
      textBoxes: [
        {
          id: 3,
          name: 't3_meters',
          x: 228,
          y: 36,
          w: 332,
          h: 100,
          content: meterLines.join('\n'),
          borderWidth: 1,
          borderRadius: 6,
          paddingLength: 8,
          textColor: 4,
          isEventCapture: 0,
        },
      ],
      list: {
        id: 4,
        name: 't3_list',
        x: 16,
        y: 144,
        w: 544,
        h: 136,
        rows,
        selectedIndex: this.t3SelectedIndex,
      },
    };
  }

  private buildT3ThreadPageSpec(): NativeHybridPageSpec {
    const detail = this.activeT3Detail;
    const t3 = this.transport.getT3Snapshot();
    const fallback = t3.threads.find((th) => th.id === this.activeT3ThreadId) ?? t3.threads[0];
    const title = detail?.thread.title ?? fallback?.title ?? 'T3 Thread';
    const status = detail?.thread.status ?? fallback?.status ?? 'idle';
    const model = detail?.thread.modelLabel || fallback?.modelLabel || 'Agent';
    const body = detail?.readerText ?? 'Loading live T3 transcript...';

    const tile = buildHeroGraphicTile({
      id: 3,
      name: 't3_th_img',
      x: 372,
      y: 36,
      w: 188,
      h: 100,
      sprite: ALL_50_CARD_SPRITES.t3_agent_needs_you,
      badge: detail?.pending ? 'NEEDS YOU' : status.toUpperCase(),
      metric: model.slice(0, 8),
      sublabel: (detail?.thread.elapsedLabel || fallback?.elapsedLabel || 'live').slice(0, 12),
      urgent: Boolean(detail?.pending) || status === 'failed',
    });

    const meta = [
      detail?.pending ? `★ ${detail.pending.what}` : detail?.activeStep ?? `${status.toUpperCase()}`,
      detail?.thread.project || fallback?.project || 'T3 Code',
      '',
      'tap: actions',
      '2x tap: threads',
    ].join('\n');

    return {
      layoutKey: `t3_thread:${this.activeT3ThreadId}:${detail ? detail.readerText.length : 0}:${detail?.pending?.requestId ?? ''}`,
      headerText: buildHeaderLine(this.feedbackBanner ?? `T3 · ${title.slice(0, 26)}`),
      images: [tile],
      textBoxes: [
        {
          id: 2,
          name: 'article',
          x: 16,
          y: 36,
          w: 344,
          h: 244,
          content: `${title}\n\n${body}`,
          borderWidth: 1,
          borderRadius: 6,
          paddingLength: 10,
          textColor: 4,
          isEventCapture: 1,
        },
        {
          id: 4,
          name: 't3_meta',
          x: 372,
          y: 144,
          w: 188,
          h: 136,
          content: meta,
          borderWidth: 1,
          borderRadius: 6,
          paddingLength: 8,
          textColor: 3,
          isEventCapture: 0,
        },
      ],
    };
  }

  private buildT3ActionsPageSpec(): NativeHybridPageSpec {
    const detail = this.activeT3Detail;
    const title = detail?.thread.title ?? 'T3 Thread';
    const rows: NativeHybridListRow[] = [];

    if (detail?.pending) {
      for (const opt of detail.pending.options.slice(0, 4)) {
        const key =
          detail.pending.kind === 'question' && opt.questionId
            ? `t3_answer:${detail.pending.requestId}:${opt.questionId}:${opt.decision}`
            : `t3_decide:${detail.pending.requestId}:${opt.decision}`;
        rows.push({ key, label: `★ ${opt.label}` });
      }
    }

    rows.push({ key: 't3_steer:Proceed and ship it.', label: '→ Steer: "Proceed and ship it"' });
    rows.push({ key: 't3_steer:Summarize current status briefly.', label: '→ Steer: "Summarize status"' });
    rows.push({ key: 't3_reload', label: '◆ Refresh Transcript' });
    if (detail?.thread.status === 'run') {
      rows.push({ key: 't3_stop', label: '■ Stop Active Run' });
    }
    rows.push({ key: 't3_settle', label: '√ Settle Thread' });
    rows.push({ key: 't3_back_thread', label: '← Back to Transcript' });

    this.t3ActionRows = rows;
    if (this.t3ActionSelectedIndex >= rows.length) this.t3ActionSelectedIndex = 0;

    const tile = buildHeroGraphicTile({
      id: 2,
      name: 't3_act_img',
      x: 16,
      y: 36,
      w: 100,
      h: 100,
      sprite: ALL_50_CARD_SPRITES.t3_agent_needs_you,
      badge: detail?.pending ? 'ASK' : 'ACT',
      metric: '',
      urgent: Boolean(detail?.pending),
    });

    const summaryText = detail?.pending
      ? `${detail.pending.what}\n${detail.pending.detail || title}`
      : `${title}\n${detail?.activeStep || 'Select an action or steer reply'}`;

    return {
      layoutKey: `t3_actions:${this.activeT3ThreadId}:${rows.length}`,
      headerText: buildHeaderLine(this.feedbackBanner ?? `ACTIONS · ${title.slice(0, 22)}`),
      images: [tile],
      textBoxes: [
        {
          id: 3,
          name: 'card_txt',
          x: 128,
          y: 36,
          w: 432,
          h: 100,
          content: summaryText,
          borderWidth: 1,
          borderRadius: 6,
          paddingLength: 8,
          textColor: 4,
          isEventCapture: 0,
        },
      ],
      list: {
        id: 4,
        name: 'act_list',
        x: 16,
        y: 144,
        w: 544,
        h: 136,
        rows,
        selectedIndex: this.t3ActionSelectedIndex,
      },
    };
  }

  private async openT3Thread(threadId: string): Promise<void> {
    this.activeT3ThreadId = threadId;
    this.activeT3Detail = null;
    this.activeView = 't3_thread';
    await this.renderCurrentScreen(true);
    const detail = await this.transport.fetchT3ThreadDetail(threadId);
    if (this.activeT3ThreadId === threadId && detail) {
      this.activeT3Detail = detail;
      if (this.activeView === 't3_thread' || this.activeView === 't3_actions') {
        await this.renderCurrentScreen(true);
      }
    }
  }

  private buildNewsPageSpec(): NativeHybridPageSpec {
    const items = this.transport.getNewsFeed().items;
    const total = Math.max(1, items.length);
    const idx = ((this.newsIndex % total) + total) % total;
    const story = items[idx] ?? {
      id: 'empty',
      title: 'Live News Ready',
      summary: 'Connect to ContextOS Relay for live Reuters, BBC, ABC AU & Hacker News briefs.',
      source: 'ContextOS',
      category: 'NEWS',
    };

    const newsTile = buildHeroGraphicTile({
      id: 3,
      name: 'news_img',
      x: 372,
      y: 36,
      w: 188,
      h: 100,
      sprite: ALL_50_CARD_SPRITES.breaking_news_brief,
      badge: 'NEWS',
      metric: `${idx + 1} / ${total}`,
      sublabel: story.source.slice(0, 12),
      progressRatio: (idx + 1) / total,
    });

    const articleBody = `${story.title}\n\n${story.summary}\n\nSource: ${story.source}`;
    const metaBody = `${story.source}\n${(story.category ?? 'WORLD').toUpperCase()}\n\ntap: next story\n2x tap: back`;

    return {
      layoutKey: `news:${idx}:${story.id}`,
      headerText: buildHeaderLine(this.feedbackBanner ?? `NEWS ${idx + 1}/${total} · ${story.source}`),
      images: [newsTile],
      textBoxes: [
        {
          id: 2,
          name: 'article',
          x: 16,
          y: 36,
          w: 344,
          h: 244,
          content: articleBody,
          borderWidth: 1,
          borderRadius: 6,
          paddingLength: 10,
          textColor: 4,
          isEventCapture: 1,
        },
        {
          id: 4,
          name: 'news_meta',
          x: 372,
          y: 144,
          w: 188,
          h: 136,
          content: metaBody,
          borderWidth: 1,
          borderRadius: 6,
          paddingLength: 8,
          textColor: 3,
          isEventCapture: 0,
        },
      ],
    };
  }

  private buildDetailPageSpec(): NativeHybridPageSpec {
    const snap = this.transport.getSnapshot();
    const ws = snap.worldState;

    if (this.detailKind === 'message') {
      const msg = this.transport.getActiveMessage();
      if (!msg) {
        this.activeView = 'deck';
        return this.buildDeckPageSpec();
      }
      const replies = msg.quickReplies.length > 0 ? msg.quickReplies : ['Sounds good!', 'On my way!', 'Call you soon'];
      const rows: NativeHybridListRow[] = [
        { key: 'voice_reply', label: '◆ Voice Reply (G2 4-Mic)' },
        ...replies.slice(0, 3).map((r, i) => ({ key: `qr:${i}`, label: `→ "${r}"` })),
        { key: 'dismiss_msg', label: '× Dismiss Text' },
        { key: 'back', label: '← Back to Deck' },
      ];
      this.detailRows = rows;
      if (this.detailSelectedIndex >= rows.length) this.detailSelectedIndex = 0;

      const tile = buildHeroGraphicTile({
        id: 2,
        name: 'card_img',
        x: 16,
        y: 36,
        w: 100,
        h: 100,
        sprite: ALL_50_CARD_SPRITES.incoming_text,
        badge: 'TEXT',
        metric: '',
        urgent: true,
      });

      return {
        layoutKey: `detail:msg:${msg.id}:${rows.length}`,
        headerText: buildHeaderLine(this.feedbackBanner ?? `TEXT · ${msg.sender}`),
        images: [tile],
        textBoxes: [
          {
            id: 3,
            name: 'card_txt',
            x: 128,
            y: 36,
            w: 432,
            h: 100,
            content: `${msg.sender}\n${msg.body}`,
            borderWidth: 1,
            borderRadius: 6,
            paddingLength: 8,
            textColor: 4,
            isEventCapture: 0,
          },
        ],
        list: {
          id: 4,
          name: 'act_list',
          x: 16,
          y: 144,
          w: 544,
          h: 136,
          rows,
          selectedIndex: this.detailSelectedIndex,
        },
      };
    }

    if (this.detailKind === 'weather') {
      const wf = this.transport.getWeatherFeed();
      const wPayload = wf?.payload;
      const tempVal = wPayload?.tempC ?? ws.weather.tempC;
      const condVal = wPayload?.condition ?? ws.weather.condition ?? 'Clear';
      const rainIn = wPayload?.rainStartsInMin ?? ws.weather.rainStartsInMin ?? null;
      const nextPlace = ws.place.predictedNextPlaces[0];
      const rows: NativeHybridListRow[] = [
        { key: 'nav_voice', label: '↗ Voice Directions / Ask Mac' },
        { key: 'nav_refresh', label: '◆ Refresh Weather & Feeds' },
        { key: 'back', label: '← Back to Home' },
      ];
      this.detailRows = rows;
      if (this.detailSelectedIndex >= rows.length) this.detailSelectedIndex = 0;

      const tile = buildHeroGraphicTile({
        id: 2,
        name: 'card_img',
        x: 16,
        y: 36,
        w: 100,
        h: 100,
        sprite: rainIn !== null && rainIn <= 60 ? ALL_50_CARD_SPRITES.rain_shift : ALL_50_CARD_SPRITES.walk_route,
        badge: 'NAV',
        metric: '',
        urgent: rainIn !== null && rainIn <= 60,
      });

      const rainLine =
        wPayload && wPayload.precipMmPerHr >= 0.3
          ? `Raining now (${wPayload.precipMmPerHr.toFixed(1)}mm/h)`
          : rainIn !== null && rainIn <= 60
            ? `Rain expected in ${rainIn}m (${wf?.precipProbNextHrPct ?? 70}%)`
            : 'No rain expected in next hour';
      const navLine = nextPlace
        ? `Next: ${nextPlace.label}${nextPlace.etaSeconds ? ` (${Math.max(1, Math.round(nextPlace.etaSeconds / 60))}m)` : ''}`
        : wf?.sunsetInMin && wf.sunsetInMin > 0
          ? `Sunset in ${wf.sunsetInMin}m · UV ${wf.uvIndex ?? 0}`
          : 'GPS & local forecast live';

      return {
        layoutKey: 'detail:weather',
        headerText: buildHeaderLine(this.feedbackBanner ?? `NAVIGATE & WEATHER`),
        images: [tile],
        textBoxes: [
          {
            id: 3,
            name: 'card_txt',
            x: 128,
            y: 36,
            w: 432,
            h: 100,
            content: `${tempVal !== null ? `${Math.round(tempVal)}° ${condVal}` : condVal}\n${rainLine}\n${navLine}`,
            borderWidth: 1,
            borderRadius: 6,
            paddingLength: 8,
            textColor: 4,
            isEventCapture: 0,
          },
        ],
        list: {
          id: 4,
          name: 'act_list',
          x: 16,
          y: 144,
          w: 544,
          h: 136,
          rows,
          selectedIndex: this.detailSelectedIndex,
        },
      };
    }

    if (this.detailKind === 'music') {
      const m = ws.media;
      const ratio = m.durationSec > 0 ? Math.max(0.05, Math.min(1, m.elapsedSec / m.durationSec)) : m.isPlaying ? 0.42 : 0;
      const rows: NativeHybridListRow[] = [
        { key: 'media_next', label: '▶ Skip to Next Track' },
        { key: 'media_play_pause', label: m.isPlaying ? '■ Pause Playback' : '▶ Resume Playback' },
        { key: 'media_prev', label: '◄ Previous Track' },
        { key: 'back', label: '← Back to Deck' },
      ];
      this.detailRows = rows;
      if (this.detailSelectedIndex >= rows.length) this.detailSelectedIndex = 0;

      const tile = buildHeroGraphicTile({
        id: 2,
        name: 'card_img',
        x: 16,
        y: 36,
        w: 100,
        h: 100,
        sprite: ALL_50_CARD_SPRITES.music_now_playing,
        badge: 'MUSIC',
        metric: '',
        artworkImage: this.currentArtworkImg,
      });

      const artistLine = m.artist ? `${m.artist}${m.sourceLabel ? ` · ${m.sourceLabel}` : ''}` : m.sourceLabel || 'Play on Mac or iPhone';
      return {
        layoutKey: `detail:music:${m.isPlaying ? 1 : 0}`,
        headerText: buildHeaderLine(this.feedbackBanner ?? (m.isPlaying ? 'NOW PLAYING' : 'PAUSED')),
        images: [tile],
        textBoxes: [
          {
            id: 3,
            name: 'card_txt',
            x: 128,
            y: 36,
            w: 432,
            h: 100,
            content: `${m.title ?? 'Now Playing'}\n${artistLine}\n${buildTextProgressBar(ratio, 20)}`,
            borderWidth: 1,
            borderRadius: 6,
            paddingLength: 8,
            textColor: 4,
            isEventCapture: 0,
          },
        ],
        list: {
          id: 4,
          name: 'act_list',
          x: 16,
          y: 144,
          w: 544,
          h: 136,
          rows,
          selectedIndex: this.detailSelectedIndex,
        },
      };
    }

    // Generic 50-Card Detail View
    const deck = this.transport.getContextDeck();
    const card: UnifiedEvaluatedCard =
      deck.rankedDeck.find((c) => c.id === this.detailCardId) ?? deck.winner;

    const rows: NativeHybridListRow[] = [
      { key: 'card_primary', label: `★ ${card.overlay.tapLabel}` },
      { key: 'card_dismiss', label: '× Dismiss / Mute 1h' },
      { key: 'back', label: '← Back to Deck' },
    ];
    this.detailRows = rows;
    if (this.detailSelectedIndex >= rows.length) this.detailSelectedIndex = 0;

    const tile = buildHeroGraphicTile({
      id: 2,
      name: 'card_img',
      x: 16,
      y: 36,
      w: 100,
      h: 100,
      sprite: card.sprite,
      badge: card.tier.split('_')[0] ?? 'CARD',
      metric: '',
      urgent: card.accentStyle === 'urgent',
    });

    return {
      layoutKey: `detail:card:${card.id}`,
      headerText: buildHeaderLine(this.feedbackBanner ?? card.overlay.eyebrow),
      images: [tile],
      textBoxes: [
        {
          id: 3,
          name: 'card_txt',
          x: 128,
          y: 36,
          w: 432,
          h: 100,
          content: `${card.overlay.headline}\n${card.overlay.detail}${card.overlay.bodyLines[0] ? `\n${card.overlay.bodyLines[0]}` : ''}`,
          borderWidth: 1,
          borderRadius: 6,
          paddingLength: 8,
          textColor: 4,
          isEventCapture: 0,
        },
      ],
      list: {
        id: 4,
        name: 'act_list',
        x: 16,
        y: 144,
        w: 544,
        h: 136,
        rows,
        selectedIndex: this.detailSelectedIndex,
      },
    };
  }

  private async renderCurrentScreen(forceRebuild = false): Promise<void> {
    if (this.hud.getMode() === 'dictation') return;
    const spec =
      this.activeView === 'news'
        ? this.buildNewsPageSpec()
        : this.activeView === 'social'
          ? this.buildSocialPageSpec()
          : this.activeView === 't3_list'
            ? this.buildT3ListPageSpec()
            : this.activeView === 't3_thread'
              ? this.buildT3ThreadPageSpec()
              : this.activeView === 't3_actions'
                ? this.buildT3ActionsPageSpec()
                : this.activeView === 'detail'
                  ? this.buildDetailPageSpec()
                  : this.buildDeckPageSpec();
    await this.hud.renderHybridPage(spec, forceRebuild);
  }

  private flashFeedback(label: string): void {
    this.feedbackBanner = label;
    if (this.feedbackTimer) clearTimeout(this.feedbackTimer);
    void this.renderCurrentScreen();
    this.feedbackTimer = setTimeout(() => {
      this.feedbackTimer = null;
      this.feedbackBanner = null;
      if (this.hud.getMode() === 'hybrid') {
        void this.renderCurrentScreen();
      }
    }, 1_200);
  }

  // ---------- Unified G2 Input Routing ----------

  private handleNormalizedEvent(ev: NormalizedG2Event): void {
    if (ev.kind === 'imu') {
      this.sensors.handleImuSample(ev.x, ev.y, ev.z, ev.timestampMs);
      return;
    }

    if (ev.kind === 'audio') {
      this.sensors.handleAudioEvent(ev.event, ev.timestampMs);
      return;
    }

    if (ev.kind === 'lifecycle') {
      this.hud.handleLifecycleEvent(ev.event, ev.timestampMs);
      const nativeG2AppActive = ev.event !== 'FOREGROUND_ENTER';
      const reasonMap = {
        FOREGROUND_ENTER: 'foreground_enter',
        FOREGROUND_EXIT: 'foreground_exit',
        ABNORMAL_EXIT: 'abnormal_exit',
        SYSTEM_EXIT: 'system_exit',
      } as const;

      this.transport.sendSignal({
        id: `g2_fg_${ev.timestampMs}`,
        source: 'glasses.foreground',
        deviceId: 'even_g2',
        observedAtMs: ev.timestampMs,
        receivedAtMs: ev.timestampMs,
        rawConfidence: 1.0,
        payload: { nativeG2AppActive, reason: reasonMap[ev.event] },
      });

      if (ev.event === 'FOREGROUND_ENTER') {
        void this.transport.recoverFromForeground();
      } else if (ev.event === 'ABNORMAL_EXIT' || ev.event === 'SYSTEM_EXIT') {
        void this.stopDictation(true, ev.event);
      }
      return;
    }

    if (ev.kind === 'menu') {
      this.handleContextualMenuClick(ev.itemID, ev.timestampMs);
      return;
    }

    if (ev.kind === 'gesture') {
      this.handleGesture(ev);
    }
  }

  private handleGesture(ev: Extract<NormalizedG2Event, { kind: 'gesture' }>): void {
    if (ev.gesture === 'LONG_PRESS_RELEASE') return;
    const mode = this.hud.getMode();

    // 1. Live Dictation Pill: Tap = Send, 2xTap = Cancel back to Remote
    if (mode === 'dictation') {
      if (ev.gesture === 'CLICK') {
        void this.commitDictation();
      } else if (ev.gesture === 'DOUBLE_CLICK') {
        void this.stopDictation(true, 'USER_DOUBLE_TAP_CANCEL');
      }
      return;
    }

    // 2. Floating 3s Proactive Card
    const activeCard = this.transport.getActiveCard();
    if (activeCard && mode === 'card') {
      this.transport.sendGesture({
        type: ev.gesture,
        source: ev.source,
        nowMs: ev.timestampMs,
        selectedIndex: ev.selectedIndex,
      });
      return;
    }

    // 3. Even-OS Native Hybrid Screens (`deck` | `news` | `social` | `t3_list` | `t3_thread` | `t3_actions` | `detail`)
    if (mode === 'hybrid' || mode === 'remote') {
      if (ev.gesture === 'DOUBLE_CLICK') {
        if (this.activeView === 't3_actions') {
          this.activeView = 't3_thread';
          void this.renderCurrentScreen(true);
          return;
        }
        if (this.activeView === 't3_thread') {
          this.activeView = 't3_list';
          void this.renderCurrentScreen(true);
          return;
        }
        if (this.activeView !== 'deck') {
          this.activeView = 'deck';
          void this.renderCurrentScreen(true);
          return;
        }
        void this.hud.requestExitConfirmation();
        return;
      }

      if (this.activeView === 'news') {
        if (ev.gesture === 'CLICK' || ev.gesture === 'LONG_PRESS') {
          const total = Math.max(1, this.transport.getNewsFeed().items.length);
          this.newsIndex = (this.newsIndex + 1) % total;
          void this.transport.advanceNewsStory(1);
          void this.renderCurrentScreen(true);
          return;
        }
        return;
      }

      if (this.activeView === 'social') {
        if (ev.gesture === 'CLICK' || ev.gesture === 'LONG_PRESS') {
          const total = Math.max(1, this.transport.getSocialFeed().items.length);
          this.socialIndex = (this.socialIndex + 1) % total;
          void this.renderCurrentScreen(true);
          return;
        }
        return;
      }

      if (this.activeView === 't3_thread') {
        if (ev.gesture === 'CLICK' || ev.gesture === 'LONG_PRESS') {
          this.activeView = 't3_actions';
          this.t3ActionSelectedIndex = 0;
          void this.renderCurrentScreen(true);
          return;
        }
        // Native 60Hz firmware scrollbar handles SCROLL_UP / SCROLL_DOWN inside transcript!
        return;
      }

      if (this.activeView === 't3_list') {
        if (ev.gesture === 'SCROLL_DOWN') {
          this.t3SelectedIndex = Math.min(Math.max(0, this.t3Rows.length - 1), this.t3SelectedIndex + 1);
          this.scheduleUiRender();
          return;
        }
        if (ev.gesture === 'SCROLL_UP') {
          this.t3SelectedIndex = Math.max(0, this.t3SelectedIndex - 1);
          this.scheduleUiRender();
          return;
        }
        if (ev.gesture === 'CLICK' || ev.gesture === 'LONG_PRESS') {
          const row = this.resolveTappedRow(this.t3Rows, ev.selectedIndex, ev.selectedName, this.t3SelectedIndex);
          if (!row) return;
          if (row.key === 'back') {
            this.activeView = 'deck';
            void this.renderCurrentScreen(true);
            return;
          }
          if (row.key === 't3_refresh') {
            void this.transport.refreshT3(true).then(() => void this.renderCurrentScreen(true));
            this.flashFeedback('✓ REFRESHING T3');
            return;
          }
          if (row.key.startsWith('t3_open:')) {
            void this.openT3Thread(row.key.slice(8));
            return;
          }
        }
        return;
      }

      if (this.activeView === 't3_actions') {
        if (ev.gesture === 'SCROLL_DOWN') {
          this.t3ActionSelectedIndex = Math.min(Math.max(0, this.t3ActionRows.length - 1), this.t3ActionSelectedIndex + 1);
          this.scheduleUiRender();
          return;
        }
        if (ev.gesture === 'SCROLL_UP') {
          this.t3ActionSelectedIndex = Math.max(0, this.t3ActionSelectedIndex - 1);
          this.scheduleUiRender();
          return;
        }
        if (ev.gesture === 'CLICK' || ev.gesture === 'LONG_PRESS') {
          const row = this.resolveTappedRow(this.t3ActionRows, ev.selectedIndex, ev.selectedName, this.t3ActionSelectedIndex);
          const tid = this.activeT3ThreadId;
          if (!row || !tid) return;
          if (row.key === 't3_back_thread') {
            this.activeView = 't3_thread';
            void this.renderCurrentScreen(true);
            return;
          }
          if (row.key === 't3_reload') {
            void this.openT3Thread(tid);
            return;
          }
          if (row.key.startsWith('t3_decide:')) {
            const [, reqId, ...rest] = row.key.split(':');
            const decision = rest.join(':');
            void this.transport.respondT3Request(tid, reqId!, { decision }).then((ok) => {
              this.flashFeedback(ok ? `✓ ${decision.toUpperCase()}` : '× FAILED');
              void this.openT3Thread(tid);
            });
            return;
          }
          if (row.key.startsWith('t3_answer:')) {
            const [, reqId, qId, ...rest] = row.key.split(':');
            const ans = rest.join(':');
            void this.transport.respondT3Request(tid, reqId!, { answers: { [qId!]: ans } }).then((ok) => {
              this.flashFeedback(ok ? '✓ ANSWER SENT' : '× FAILED');
              void this.openT3Thread(tid);
            });
            return;
          }
          if (row.key.startsWith('t3_steer:')) {
            const text = row.key.slice(9);
            void this.transport.sendT3Message(tid, text).then((ok) => {
              this.flashFeedback(ok ? '✓ STEER SENT' : '× FAILED');
              void this.openT3Thread(tid);
            });
            return;
          }
          if (row.key === 't3_stop') {
            void this.transport.stopT3Thread(tid).then((ok) => {
              this.flashFeedback(ok ? '■ STOPPED' : '× FAILED');
              this.activeView = 't3_list';
              void this.renderCurrentScreen(true);
            });
            return;
          }
          if (row.key === 't3_settle') {
            void this.transport.settleT3Thread(tid).then((ok) => {
              this.flashFeedback(ok ? '✓ SETTLED' : '× FAILED');
              this.activeView = 't3_list';
              void this.renderCurrentScreen(true);
            });
            return;
          }
        }
        return;
      }

      if (this.activeView === 'deck') {
        if (ev.gesture === 'SCROLL_DOWN') {
          this.deckSelectedIndex = Math.min(Math.max(0, this.deckRows.length - 1), this.deckSelectedIndex + 1);
          this.scheduleUiRender();
          return;
        }
        if (ev.gesture === 'SCROLL_UP') {
          this.deckSelectedIndex = Math.max(0, this.deckSelectedIndex - 1);
          this.scheduleUiRender();
          return;
        }
        if (ev.gesture === 'CLICK' || ev.gesture === 'LONG_PRESS') {
          const row = this.resolveTappedRow(this.deckRows, ev.selectedIndex, ev.selectedName, this.deckSelectedIndex);
          if (!row) return;
          if (row.key === 't3_list') {
            this.activeView = 't3_list';
            this.t3SelectedIndex = 0;
            void this.transport.refreshT3(true);
            void this.renderCurrentScreen(true);
            return;
          }
          if (row.key.startsWith('t3_thread:')) {
            void this.openT3Thread(row.key.slice(10));
            return;
          }
          if (row.key === 'news') {
            this.activeView = 'news';
            void this.transport.refreshNews(false);
            void this.renderCurrentScreen(true);
            return;
          }
          if (row.key === 'social') {
            this.activeView = 'social';
            void this.transport.refreshSocial(false);
            void this.renderCurrentScreen(true);
            return;
          }
          if (row.key === 'music') {
            this.activeView = 'detail';
            this.detailKind = 'music';
            this.detailSelectedIndex = 0;
            void this.renderCurrentScreen(true);
            return;
          }
          if (row.key === 'msg') {
            this.activeView = 'detail';
            this.detailKind = 'message';
            this.detailSelectedIndex = 0;
            void this.renderCurrentScreen(true);
            return;
          }
          if (row.key === 'voice') {
            this.replyTargetMessage = null;
            void this.startDictation();
            return;
          }
          if (row.key === 'weather') {
            this.activeView = 'detail';
            this.detailKind = 'weather';
            this.detailSelectedIndex = 0;
            void this.renderCurrentScreen(true);
            return;
          }
          if (row.key.startsWith('card:')) {
            this.detailCardId = row.key.slice(5) as UnifiedContextCardId;
            this.activeView = 'detail';
            this.detailKind = 'card';
            this.detailSelectedIndex = 0;
            void this.renderCurrentScreen(true);
            return;
          }
        }
        return;
      }

      // `detail` screen (Music Remote / Text Quick Reply / Any 50-Card Action List)
      if (this.activeView === 'detail') {
        if (ev.gesture === 'SCROLL_DOWN') {
          this.detailSelectedIndex = Math.min(Math.max(0, this.detailRows.length - 1), this.detailSelectedIndex + 1);
          this.scheduleUiRender();
          return;
        }
        if (ev.gesture === 'SCROLL_UP') {
          this.detailSelectedIndex = Math.max(0, this.detailSelectedIndex - 1);
          this.scheduleUiRender();
          return;
        }
        if (ev.gesture === 'CLICK' || ev.gesture === 'LONG_PRESS') {
          const row = this.resolveTappedRow(this.detailRows, ev.selectedIndex, ev.selectedName, this.detailSelectedIndex);
          if (!row) return;

          if (row.key === 'back') {
            this.activeView = 'deck';
            void this.renderCurrentScreen(true);
            return;
          }
          if (row.key === 'nav_voice') {
            this.replyTargetMessage = null;
            void this.startDictation();
            return;
          }
          if (row.key === 'nav_refresh') {
            void Promise.all([
              this.transport.refreshNews(true),
              this.transport.refreshSocial(true),
              this.transport.refreshT3(true),
            ]).then(() => void this.renderCurrentScreen(true));
            this.flashFeedback('✓ REFRESHING');
            return;
          }
          if (row.key === 'media_next') {
            this.dispatchMediaCommand('next');
            this.flashFeedback('✓ SKIPPED');
            return;
          }
          if (row.key === 'media_play_pause') {
            const playing = this.transport.getSnapshot().worldState.media.isPlaying;
            this.dispatchMediaCommand('play_pause');
            this.flashFeedback(playing ? '✓ PAUSED' : '✓ PLAYING');
            return;
          }
          if (row.key === 'media_prev') {
            this.dispatchMediaCommand('previous');
            this.flashFeedback('✓ PREVIOUS');
            return;
          }
          if (row.key === 'voice_reply') {
            this.replyTargetMessage = this.transport.getActiveMessage();
            void this.startDictation();
            return;
          }
          if (row.key.startsWith('qr:')) {
            const msg = this.transport.getActiveMessage();
            const qIdx = Number(row.key.slice(3)) || 0;
            const replies = msg?.quickReplies ?? ['Sounds good!'];
            if (msg) {
              this.transport.sendMessageReply(msg, replies[qIdx] ?? replies[0]!);
              this.activeView = 'deck';
              this.flashFeedback(`✓ SENT TO ${msg.sender.slice(0, 12).toUpperCase()}`);
            }
            return;
          }
          if (row.key === 'dismiss_msg') {
            const msg = this.transport.getActiveMessage();
            this.transport.dismissIncomingMessage(msg?.id);
            this.activeView = 'deck';
            this.flashFeedback('✓ DISMISSED');
            return;
          }
          if (row.key === 'card_primary') {
            const deck = this.transport.getContextDeck();
            const card = deck.rankedDeck.find((c) => c.id === this.detailCardId) ?? deck.winner;
            if (card.behavior.tapCommand === 'start_voice_cursor' || card.behavior.tapCommand === 'voice_reply') {
              this.replyTargetMessage = null;
              void this.startDictation();
            } else if (card.behavior.tapCommand === 'media_next') {
              this.dispatchMediaCommand('next');
              this.flashFeedback('✓ SKIPPED');
            } else {
              void this.transport.dismissContextCard(card.id, 30);
              this.activeView = 'deck';
              this.flashFeedback(`✓ ${card.overlay.tapLabel}`);
            }
            return;
          }
          if (row.key === 'card_dismiss') {
            const targetId = this.detailCardId ?? this.transport.getContextDeck().winner.id;
            void this.transport.dismissContextCard(targetId, 60);
            this.activeView = 'deck';
            this.flashFeedback('✓ MUTED 1H');
            return;
          }
        }
        return;
      }
      return;
    }

    // 4. Standby fallback -> summon Hybrid Deck on tap/scroll, Exit on 2xTap
    if (ev.gesture === 'DOUBLE_CLICK') {
      void this.hud.requestExitConfirmation();
    } else {
      this.activeView = 'deck';
      void this.renderCurrentScreen(true);
    }
  }

  private handleContextualMenuClick(itemID: number, nowMs: number): void {
    const activeCard = this.transport.getActiveCard();
    const targetDecisionId =
      activeCard?.decisionId ??
      this.latestSnapshot.decisions.find((d) => d.decision === 'PRESENTED')?.decisionId ??
      null;

    switch (itemID) {
      case CONTEXTOS_MENU_IDS.NOW_PLAYING:
        this.activeView = 'detail';
        this.detailKind = 'music';
        this.detailSelectedIndex = 0;
        void this.renderCurrentScreen(true);
        break;
      case CONTEXTOS_MENU_IDS.DICTATE_TO_MAC:
        void this.toggleDictation();
        break;
      case CONTEXTOS_MENU_IDS.HELPFUL:
        if (activeCard) {
          this.transport.sendGesture({ type: 'MENU_ITEM', source: 'ring', nowMs, menuItemId: 1 });
        } else if (targetDecisionId) {
          this.transport.sendFeedback({ decisionId: targetDecisionId, rating: 'up', source: 'glasses_ring' });
        }
        break;
      case CONTEXTOS_MENU_IDS.LESS_LIKE_THIS:
        if (activeCard) {
          this.transport.sendGesture({ type: 'MENU_ITEM', source: 'ring', nowMs, menuItemId: 2 });
        } else if (targetDecisionId) {
          this.transport.sendFeedback({ decisionId: targetDecisionId, rating: 'down', source: 'glasses_ring' });
        }
        break;
      case CONTEXTOS_MENU_IDS.EXIT_CONTEXTOS:
        void this.hud.requestExitConfirmation();
        break;
      default:
        break;
    }
  }

  // ---------- Media, Dictation & Proactive Cards ----------

  private dispatchMediaCommand(action: 'next' | 'previous' | 'play_pause'): void {
    const snap = this.transport.getSnapshot();
    const targetHostId = snap.worldState.continuity.activeHostId ?? 'macbook-pro';
    this.transport.sendContinuity({
      type: 'MEDIA_CONTROL_CMD',
      action,
      targetHostId,
      requestId: `media_${Date.now().toString(36)}`,
    });
    this.pushLog(`[YT Music] ${action}`);

    if (this.transport.getActiveRuntime() === 'standalone') {
      const cur = snap.worldState.media;
      let isPlaying = cur.isPlaying;
      if (action === 'next') {
        this.demoTrackIndex = (this.demoTrackIndex + 1) % DEMO_TRACKS.length;
        isPlaying = true;
      } else if (action === 'previous') {
        this.demoTrackIndex = (this.demoTrackIndex - 1 + DEMO_TRACKS.length) % DEMO_TRACKS.length;
        isPlaying = true;
      } else {
        isPlaying = !cur.isPlaying;
      }
      const track = DEMO_TRACKS[this.demoTrackIndex]!;
      const nowMs = Date.now();
      this.transport.sendSignal({
        id: `media_local_${nowMs}`,
        source: 'media.now_playing',
        observedAtMs: nowMs,
        receivedAtMs: nowMs,
        rawConfidence: 0.99,
        payload: {
          sourceDeviceId: 'iphone',
          sourceKind: 'iphone',
          isPlaying,
          playbackRate: isPlaying ? 1 : 0,
          mediaType: 'music',
          trackId: `ytm_${this.demoTrackIndex}`,
          title: track.title,
          artist: track.artist,
          durationSec: track.durationSec,
          elapsedSec: 42,
          provider: 'other',
        },
      });
    }
  }

  private handleEngineCardRender(card: ActiveCardView | null): void {
    if (this.hud.getMode() === 'dictation' && card !== null) return;
    if (card === null) {
      if (this.hud.getMode() === 'card') {
        void this.renderCurrentScreen(true);
      }
      return;
    }
    this.hud.renderCard(card);
  }

  private async handleMicHandoffControl(cmd: { openMic: boolean; status: MicHandoffStatus }): Promise<void> {
    if (cmd.openMic && cmd.status.sessionId) {
      const armed = await this.sensors.startDictationMic(cmd.status.sessionId);
      if (!armed) {
        this.transport.sendContinuity({
          type: 'MIC_HANDOFF_CANCEL',
          sessionId: cmd.status.sessionId,
          reason: 'MIC_ARM_FAILED',
        });
        this.clearDictationTimers();
        void this.renderCurrentScreen(true);
        return;
      }
      this.renderCurrentDictationPill(cmd.status);
      this.startDictationRefreshLoop();
    } else {
      await this.sensors.stopDictationMic();
      this.clearDictationTimers();
      if (this.hud.getMode() === 'dictation') {
        void this.renderCurrentScreen(true);
      }
    }
    this.scheduleUiRender();
  }

  async toggleDictation(): Promise<void> {
    const st = this.transport.getMicStatus();
    if (st.state !== 'IDLE' && st.sessionId) {
      await this.commitDictation();
    } else {
      await this.startDictation();
    }
  }

  async startDictation(): Promise<void> {
    const snap = this.transport.getSnapshot();
    const targetHostId = snap.worldState.continuity.activeHostId ?? 'macbook-pro';
    const sessionId = `mic_${Date.now().toString(36)}`;

    const reply = this.transport.sendContinuity({
      type: 'MIC_HANDOFF_REQ',
      sessionId,
      targetHostId,
      initiator: 'ring_gesture',
      targetSink: 'focused_cursor',
      autoEndpointSilenceMs: 0,
    });
    if (reply && reply.type === 'MIC_HANDOFF_NACK') {
      this.pushLog(`Mic refused: ${reply.reason}`);
      return;
    }
    if (!this.bridge && this.transport.getActiveRuntime() === 'standalone') {
      this.startSimulatedDictationStream(sessionId);
    }
  }

  async commitDictation(): Promise<void> {
    const st = this.transport.getMicStatus();
    const replyTarget = this.replyTargetMessage;
    const spokenText = (st.partialTranscript || '').trim() || (replyTarget ? 'Sounds good, talk soon!' : 'Sent from Even G2');
    try {
      if (st.sessionId) {
        this.transport.sendContinuity({
          type: 'MIC_HANDOFF_COMMIT',
          sessionId: st.sessionId,
          finalText: spokenText,
        });
      }
      if (replyTarget) {
        this.transport.sendMessageReply(replyTarget, spokenText);
        this.replyTargetMessage = null;
        this.flashFeedback(`✓ SENT TO ${replyTarget.sender.slice(0, 12).toUpperCase()}`);
      }
    } finally {
      this.clearDictationTimers();
      await this.sensors.stopDictationMic();
      if (this.hud.getMode() === 'dictation') {
        this.activeView = 'deck';
        void this.renderCurrentScreen(true);
      }
      this.scheduleUiRender();
    }
  }

  async stopDictation(cancel: boolean, reason = 'USER_CANCELED'): Promise<void> {
    const st = this.transport.getMicStatus();
    this.replyTargetMessage = null;
    try {
      if (cancel && st.sessionId) {
        this.transport.sendContinuity({
          type: 'MIC_HANDOFF_CANCEL',
          sessionId: st.sessionId,
          reason,
        });
      }
    } finally {
      this.clearDictationTimers();
      await this.sensors.stopDictationMic();
      if (this.hud.getMode() === 'dictation') {
        void this.renderCurrentScreen(true);
      }
      this.scheduleUiRender();
    }
  }

  private renderCurrentDictationPill(status: MicHandoffStatus): void {
    const elapsedSec = status.startedAtMs ? Math.max(0, Math.floor((Date.now() - status.startedAtMs) / 1000)) : 0;
    this.hud.renderDictationPill({
      hostName: status.targetHostName ?? status.targetHostId ?? 'MacBook Pro',
      targetLabel: this.replyTargetMessage ? `REPLY → ${this.replyTargetMessage.sender}` : null,
      elapsedSec,
      partialTranscript: status.partialTranscript,
      state: status.state,
      noisyWarning: status.noisyWarning,
    });
  }

  private startDictationRefreshLoop(): void {
    this.clearDictationTimers();
    this.dictationTimer = setInterval(() => {
      const st = this.transport.getMicStatus();
      if (st.state === 'IDLE') {
        this.clearDictationTimers();
        if (this.hud.getMode() === 'dictation') {
          void this.renderCurrentScreen(true);
        }
        return;
      }
      this.renderCurrentDictationPill(st);
    }, 650);
  }

  private startSimulatedDictationStream(sessionId: string): void {
    const words = ['Meet', 'at', 'the', 'coffee', 'shop', 'in', 'ten', 'minutes'];
    let idx = 0;
    this.simDictationTimer = setInterval(() => {
      const st = this.transport.getMicStatus();
      if (st.state === 'IDLE' || st.sessionId !== sessionId) {
        if (this.simDictationTimer) clearInterval(this.simDictationTimer);
        this.simDictationTimer = null;
        return;
      }
      if (idx < words.length) {
        idx += 1;
        this.transport.sendContinuity({
          type: 'MIC_TRANSCRIPT_DELTA',
          sessionId,
          partialText: words.slice(0, idx).join(' '),
          isFinal: false,
        });
      }
    }, 700);
  }

  private clearDictationTimers(): void {
    if (this.dictationTimer) {
      clearInterval(this.dictationTimer);
      this.dictationTimer = null;
    }
    if (this.simDictationTimer) {
      clearInterval(this.simDictationTimer);
      this.simDictationTimer = null;
    }
  }

  private triggerTestCard(kind: 'music' | 'walk_nav' | 'weather_shift'): void {
    const nowMs = Date.now();
    const track = DEMO_TRACKS[this.demoTrackIndex]!;
    const candidates: Record<typeof kind, CardCandidate> = {
      music: {
        id: `test_music_${nowMs}`,
        dedupeKey: `test_music_${nowMs}`,
        family: 'music',
        tier: 'P1_TIMELY_ACTION',
        createdAtMs: nowMs,
        expiresAtMs: nowMs + 15_000,
        eyebrow: 'NOW PLAYING · YT MUSIC',
        headline: track.title,
        detail: `${track.artist} · 4:03`,
        actions: [{ id: 'next', label: 'Skip', command: 'media_next' }],
        triggerConfidence: 0.96,
        domainSignal: 0.92,
      },
      walk_nav: {
        id: `test_walk_${nowMs}`,
        dedupeKey: `test_walk_${nowMs}`,
        family: 'walk_nav',
        tier: 'P1_TIMELY_ACTION',
        createdAtMs: nowMs,
        expiresAtMs: nowMs + 20_000,
        eyebrow: 'ROUTE · 8 MIN WALK',
        headline: 'Main Office',
        detail: '650m · Clear route',
        actions: [{ id: 'nav', label: 'Go', command: 'start_walk_nav' }],
        triggerConfidence: 0.91,
        domainSignal: 0.88,
      },
      weather_shift: {
        id: `test_weather_${nowMs}`,
        dedupeKey: `test_weather_${nowMs}`,
        family: 'weather_shift',
        tier: 'P0_SAFETY_URGENT',
        createdAtMs: nowMs,
        expiresAtMs: nowMs + 20_000,
        eyebrow: 'WEATHER SHIFT',
        headline: 'Rain in 12 min',
        detail: '4.2 mm/h nearby',
        actions: [{ id: 'dismiss', label: 'Got it', command: 'dismiss' }],
        triggerConfidence: 0.98,
        domainSignal: 0.95,
      },
    };
    const candidate = candidates[kind];
    this.transport.localEngine.rules.addRule({
      effect: 'ALWAYS',
      family: candidate.family,
      situation: 'ANY',
      label: `Test override (${candidate.family})`,
      enabled: true,
      createdAtMs: nowMs,
    });
    this.transport.submitLocalTestCard(candidate);
    const temp = this.transport.localEngine.rules.rules.find((r) => r.label.startsWith('Test override'));
    if (temp) this.transport.localEngine.rules.removeRule(temp.id);
    if (this.transport.getActiveRuntime() === 'relay') {
      const active = this.transport.localEngine.getActiveCard();
      if (active) this.hud.renderCard(active);
    }
  }

  private simulateHardwareEvent(type: 'CLICK' | 'DOUBLE_CLICK' | 'SCROLL_UP' | 'SCROLL_DOWN' | 'LONG_PRESS'): void {
    const map: Record<typeof type, OsEventTypeList> = {
      CLICK: OsEventTypeList.CLICK_EVENT,
      DOUBLE_CLICK: OsEventTypeList.DOUBLE_CLICK_EVENT,
      SCROLL_UP: OsEventTypeList.SCROLL_TOP_EVENT,
      SCROLL_DOWN: OsEventTypeList.SCROLL_BOTTOM_EVENT,
      LONG_PRESS: OsEventTypeList.LONG_PRESS_EVENT,
    };
    const raw =
      type === 'SCROLL_UP' || type === 'SCROLL_DOWN'
        ? { textEvent: { eventType: map[type] } }
        : { sysEvent: { eventType: map[type] } };
    const normalized = this.gestureGuard.normalize(raw as Parameters<G2GestureGuard['normalize']>[0], Date.now());
    if (normalized) this.handleNormalizedEvent(normalized);
  }

  // ---------- Clean Minimalist iPhone Companion UI ----------

  private scheduleUiRender(): void {
    this.uiDirty = true;
    if (this.uiRenderScheduled) return;
    this.uiRenderScheduled = true;
    requestAnimationFrame(() => {
      this.uiRenderScheduled = false;
      if (this.uiDirty) {
        this.uiDirty = false;
        this.renderUi();
      }
    });
  }

  private renderUi(): void {
    const root = document.getElementById('app');
    if (!root) return;

    const activeEl = document.activeElement as HTMLInputElement | null;
    const preserveId =
      activeEl &&
      (activeEl.id === 'relayUrlInput' || activeEl.id === 'pairCodeInput' || activeEl.id === 'icsFeedInput')
        ? activeEl.id
        : null;
    const preserveVal = preserveId ? activeEl?.value ?? '' : '';
    const selStart = preserveId ? activeEl?.selectionStart ?? null : null;

    const preview = this.latestPreview;
    const snap = this.latestSnapshot;
    const ws = snap.worldState;
    const st = this.latestTransportStatus;
    const tel = this.latestTelemetry;
    const settings = this.transport.getSettings();

    const statusLabel =
      st.connectionState === 'connected'
        ? `Live · G2 ${tel.batteryLevel}%`
        : preview.bridgeAttached
          ? `G2 ${tel.batteryLevel}%`
          : 'Preview';

    const trackTitle = ws.media.title ?? 'YouTube Music';
    const trackSub = ws.media.isPlaying
      ? `${ws.media.artist ?? 'Playing'} · Synced to Even Dashboard`
      : ws.media.title
        ? `${ws.media.artist ?? ''} · Paused`
        : 'Start playing on Mac or iPhone';

    root.innerHTML = `
      <header class="topbar">
        <div class="wordmark">
          <span class="wordmark-dot"></span>
          <span class="wordmark-title">ContextOS</span>
        </div>
        <span class="status-chip ${st.connectionState === 'connected' || preview.bridgeAttached ? 'live' : ''}">${escapeHtml(statusLabel)}</span>
      </header>

      <div class="lens-shell">
        <canvas id="lensMirror" class="lens-canvas" width="576" height="288"></canvas>
      </div>

      <div class="hint-strip">
        <span>Tap · Primary</span>
        <span>Hold · Quick / Pause</span>
        <span>Scroll ↓ · Context</span>
        <span>2×Tap · Even OS</span>
      </div>

      ${(() => {
        const msg = this.transport.getActiveMessage();
        if (!msg) return '';
        return `
      <section class="panel" style="border-color: rgba(77, 255, 155, 0.35);">
        <div class="panel-row">
          <div style="min-width: 0;">
            <div class="row-title">Text · ${escapeHtml(msg.sender)}</div>
            <div class="row-sub" style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(msg.body)}</div>
          </div>
          <div class="row-actions">
            <button class="btn accent" id="quickReplySendBtn">${escapeHtml(msg.quickReplies[0] ?? 'Reply')}</button>
            <button class="btn ghost" id="dismissMsgBtn">✕</button>
          </div>
        </div>
      </section>`;
      })()}

      <section class="panel">
        <div class="panel-row">
          <div style="min-width: 0;">
            <div class="row-title" style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(trackTitle)}</div>
            <div class="row-sub">${escapeHtml(trackSub)}</div>
          </div>
          <div class="row-actions">
            <button class="btn icon-pill" id="prevBtn">⏮</button>
            <button class="btn icon-pill ${ws.media.isPlaying ? 'active' : ''}" id="playPauseBtn">${ws.media.isPlaying ? '⏸' : '▶'}</button>
            <button class="btn icon-pill" id="nextBtn">⏭</button>
          </div>
        </div>
      </section>

      <details class="advanced" id="connectionsDetails" ${this.connectionsOpen ? 'open' : ''}>
        <summary>1-Tap Connections (Google · Spotify · Calendar · GitHub)</summary>
        <div class="adv-body">
          ${(() => {
            const conn = this.transport.getConnectors();
            const oauthItems = conn.items.filter((c) => c.category === 'oauth');
            const desktopOnline = Boolean(ws.continuity.activeHostName && ws.continuity.atDeskActive);
            const rows = oauthItems
              .map(
                (c) => `
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.06);">
                <div style="min-width:0;">
                  <div class="row-title" style="font-size:13px;">${escapeHtml(c.name)}</div>
                  <div class="row-sub" style="font-size:11px;">${escapeHtml(c.accountLabel ?? c.description)}</div>
                </div>
                ${
                  c.connected
                    ? `<button class="btn ghost" style="font-size:11px;padding:5px 9px;" data-disconnect-provider="${escapeAttr(c.id)}">Connected ✕</button>`
                    : conn.portalUrl
                      ? `<a class="btn accent" style="font-size:11px;padding:5px 9px;text-decoration:none;" href="${escapeAttr(c.connectUrl ?? conn.portalUrl)}" target="_blank" rel="noopener">Connect</a>`
                      : `<span class="row-sub" style="font-size:11px;">Offline</span>`
                }
              </div>`,
              )
              .join('');
            return `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <div>
                <div class="row-title" style="font-size:13px;">Zero-Setup Ambient · 18 Cards</div>
                <div class="row-sub" style="font-size:11px;">Weather, Rain, UV, Sunset, Travel FX, News, Battery &amp; Focus</div>
              </div>
              <span class="status-chip live">Auto On</span>
            </div>
            ${rows}
            ${
              conn.portalUrl
                ? `<a class="btn accent" style="width:100%;text-align:center;text-decoration:none;" href="${escapeAttr(conn.portalUrl)}" target="_blank" rel="noopener">Open 1-Tap Connect Portal in Safari ↗</a>`
                : ''
            }
            <div>
              <div class="adv-label">Instant Calendar Feed (.ics — iCloud / Google / Outlook)</div>
              <div style="display:flex;gap:6px;">
                <input id="icsFeedInput" type="url" placeholder="https://.../basic.ics" value="${escapeAttr(conn.icsUrl ?? '')}" />
                <button class="btn ghost" id="saveIcsBtn">Save</button>
              </div>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding-top:4px;">
              <div>
                <div class="row-title" style="font-size:12.5px;">Mac Desktop Agent (Optional)</div>
                <div class="row-sub" style="font-size:11px;">${escapeHtml(
                  desktopOnline
                    ? `Online: ${ws.continuity.activeHostName} (YT Music art, Voice-to-Cursor)`
                    : 'Not required — optional for local Mac YT Music & dictation',
                )}</div>
              </div>
              <span class="status-chip ${desktopOnline ? 'live' : ''}">${desktopOnline ? 'Online' : 'Optional'}</span>
            </div>`;
          })()}
        </div>
      </details>

      <details class="advanced" id="deckGalleryDetails" ${this.deckGalleryOpen ? 'open' : ''}>
        <summary>50-Card Context Deck (Tap to Push to G2 &amp; Widget)</summary>
        <div class="adv-body">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <span class="row-sub">Active: <strong>${escapeHtml(this.transport.getContextDeck().winner.title)}</strong></span>
            <button class="btn ghost" id="clearPreviewBtn">Live Auto</button>
          </div>
          ${(() => {
            const groups: Array<{ key: string; label: string }> = [
              { key: 'core', label: 'Core Essentials (20)' },
              { key: 'comms_social', label: 'Comms & Social (10)' },
              { key: 'home_health_prod', label: 'Home, Health & Dev (10)' },
              { key: 'mobility_world', label: 'Mobility, Travel & World (10)' },
            ];
            const catalog = this.transport.getAllCardCatalog();
            const activeId = this.transport.getContextDeck().winner.id;
            return groups
              .map((g) => {
                const items = catalog.filter((c) => c.domain === g.key);
                const btns = items
                  .map(
                    (c) =>
                      `<button class="btn ${c.id === activeId ? 'accent' : 'ghost'}" style="font-size:11px;padding:6px 8px;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" data-preview-card="${escapeAttr(c.id)}">${escapeHtml(c.name)}</button>`,
                  )
                  .join('');
                return `<div><div class="adv-label">${escapeHtml(g.label)}</div><div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">${btns}</div></div>`;
              })
              .join('');
          })()}
        </div>
      </details>

      <details class="advanced" id="setupDetails" ${this.setupOpen ? 'open' : ''}>
        <summary>Even Dashboard &amp; Universal Intake Webhook</summary>
        <div class="adv-body">
          <div class="row-sub" style="color: var(--text);">1. Built-In Even Dashboard Widget</div>
          <div class="row-sub">Even App → Dashboard → Add Widget → <strong>ContextOS</strong> (displays the winning card out of all 50 with bespoke 96×96 pixel art or live album cover).</div>
          <div class="row-sub" style="color: var(--text);">2. Universal 50-Card Intake (iPhone Shortcut / Home Assistant / Webhook)</div>
          <div class="row-sub">POST any event to auto-classify across all 50 cards &amp; gate notifications with I(t):</div>
          <div class="mono-box">POST ${escapeHtml(settings.relayUrl.replace(/\/+$/, '') || 'https://your-relay.example.com')}/api/context/intake
{"app": "UniFi Protect", "title": "Front Door", "body": "Person detected"}</div>
        </div>
      </details>

      <details class="advanced" id="advancedDetails" ${this.advancedOpen ? 'open' : ''}>
        <summary>Settings &amp; Tools</summary>
        <div class="adv-body">
          <div>
            <div class="adv-label">Test Context Cards on G2</div>
            <div class="adv-grid-3">
              <button class="btn accent" id="simTextBtn">Test Text</button>
              <button class="btn ghost" data-gesture="CLICK">Tap</button>
              <button class="btn ghost" data-gesture="LONG_PRESS">Hold</button>
              <button class="btn ghost" data-gesture="SCROLL_DOWN">Next</button>
              <button class="btn ghost" data-test-card="walk_nav">3s Route</button>
              <button class="btn ghost" data-test-card="weather_shift">3s Rain</button>
            </div>
          </div>

          <div>
            <div class="adv-label">Relay Endpoint (${escapeHtml(st.connectionState)})</div>
            <div style="display: flex; flex-direction: column; gap: 8px;">
              <input id="relayUrlInput" type="url" placeholder="https://your-relay.example.com" value="${escapeAttr(settings.relayUrl)}" />
              <input id="pairCodeInput" type="text" placeholder="Optional pair token" value="${escapeAttr(settings.pairCode)}" />
              <button class="btn accent" id="saveSettingsBtn">Save</button>
            </div>
          </div>

          <div class="mono-box">${escapeHtml(this.logs.slice(0, 10).join('\n') || 'Ready.')}</div>
        </div>
      </details>
    `;

    const mirror = document.getElementById('lensMirror') as HTMLCanvasElement | null;
    if (mirror) {
      this.hud.paintMirror(mirror);
    }

    this.bindUiHandlers(root);

    if (preserveId) {
      const el = document.getElementById(preserveId) as HTMLInputElement | null;
      if (el) {
        el.value = preserveVal;
        el.focus();
        if (selStart !== null) el.setSelectionRange(selStart, selStart);
      }
    }
  }

  private bindUiHandlers(root: HTMLElement): void {
    root.querySelector<HTMLButtonElement>('#quickReplySendBtn')?.addEventListener('click', () => {
      const msg = this.transport.getActiveMessage();
      if (msg) {
        this.transport.sendMessageReply(msg, msg.quickReplies[0] ?? 'Sounds good!');
        this.flashFeedback(`✓ SENT TO ${msg.sender.slice(0, 12).toUpperCase()}`);
      }
    });
    root.querySelector<HTMLButtonElement>('#dismissMsgBtn')?.addEventListener('click', () => {
      const msg = this.transport.getActiveMessage();
      this.transport.dismissIncomingMessage(msg?.id);
    });
    root.querySelector<HTMLButtonElement>('#simTextBtn')?.addEventListener('click', () => {
      this.transport.simulateIncomingMessage('Sarah', 'Hey, are you free for coffee in 10 mins?');
    });

    root.querySelector<HTMLButtonElement>('#prevBtn')?.addEventListener('click', () => {
      this.dispatchMediaCommand('previous');
      this.flashFeedback('✓ PREVIOUS');
    });
    root.querySelector<HTMLButtonElement>('#playPauseBtn')?.addEventListener('click', () => {
      const playing = this.transport.getSnapshot().worldState.media.isPlaying;
      this.dispatchMediaCommand('play_pause');
      this.flashFeedback(playing ? '✓ PAUSED' : '✓ PLAYING');
    });
    root.querySelector<HTMLButtonElement>('#nextBtn')?.addEventListener('click', () => {
      this.dispatchMediaCommand('next');
      this.flashFeedback('✓ SKIPPED');
    });

    root.querySelector<HTMLDetailsElement>('#connectionsDetails')?.addEventListener('toggle', (ev) => {
      this.connectionsOpen = (ev.target as HTMLDetailsElement).open;
      if (this.connectionsOpen) void this.transport.refreshConnectors();
    });
    root.querySelector<HTMLButtonElement>('#saveIcsBtn')?.addEventListener('click', () => {
      const val = (document.getElementById('icsFeedInput') as HTMLInputElement | null)?.value ?? '';
      void this.transport.saveIcsCalendarUrl(val).then((ok) => {
        this.flashFeedback(ok ? '✓ CALENDAR SYNCED' : 'SAVE FAILED');
      });
    });
    root.querySelectorAll<HTMLButtonElement>('[data-disconnect-provider]').forEach((btn) => {
      btn.onclick = () => {
        const prov = btn.dataset.disconnectProvider;
        if (!prov) return;
        void this.transport.disconnectConnector(prov).then(() => {
          this.flashFeedback('✓ DISCONNECTED');
        });
      };
    });

    root.querySelector<HTMLDetailsElement>('#deckGalleryDetails')?.addEventListener('toggle', (ev) => {
      this.deckGalleryOpen = (ev.target as HTMLDetailsElement).open;
    });
    root.querySelector<HTMLButtonElement>('#clearPreviewBtn')?.addEventListener('click', () => {
      this.transport.clearContextPreview();
      this.activeView = 'deck';
      this.flashFeedback('✓ AUTO CONTEXT');
    });
    root.querySelectorAll<HTMLButtonElement>('[data-preview-card]').forEach((btn) => {
      btn.onclick = () => {
        const cardId = btn.dataset.previewCard as UnifiedContextCardId | undefined;
        if (!cardId) return;
        void this.transport.previewContextCard(cardId).then((card) => {
          if (card.id === 'breaking_news_brief') {
            this.activeView = 'news';
          } else {
            this.activeView = 'detail';
            this.detailKind = card.id === 'music_now_playing' ? 'music' : 'card';
            this.detailCardId = card.id;
            this.detailSelectedIndex = 0;
          }
          void this.renderCurrentScreen(true);
          this.scheduleUiRender();
        });
      };
    });

    root.querySelector<HTMLDetailsElement>('#setupDetails')?.addEventListener('toggle', (ev) => {
      this.setupOpen = (ev.target as HTMLDetailsElement).open;
    });
    root.querySelector<HTMLDetailsElement>('#advancedDetails')?.addEventListener('toggle', (ev) => {
      this.advancedOpen = (ev.target as HTMLDetailsElement).open;
    });

    root.querySelectorAll<HTMLButtonElement>('[data-gesture]').forEach((btn) => {
      btn.onclick = () => {
        const g = btn.dataset.gesture as 'CLICK' | 'DOUBLE_CLICK' | 'SCROLL_UP' | 'SCROLL_DOWN' | 'LONG_PRESS';
        this.simulateHardwareEvent(g);
      };
    });

    root.querySelectorAll<HTMLButtonElement>('[data-test-card]').forEach((btn) => {
      btn.onclick = () => {
        const k = btn.dataset.testCard as 'music' | 'walk_nav' | 'weather_shift';
        this.triggerTestCard(k);
      };
    });

    root.querySelector<HTMLButtonElement>('#saveSettingsBtn')?.addEventListener('click', () => {
      const relayUrl = (document.getElementById('relayUrlInput') as HTMLInputElement | null)?.value ?? '';
      const pairCode = (document.getElementById('pairCodeInput') as HTMLInputElement | null)?.value ?? '';
      void this.transport.updateSettings({
        relayUrl,
        pairCode,
        standaloneMode: !relayUrl.trim(),
      });
    });
  }

  private pushLog(msg: string): void {
    const time = new Date().toLocaleTimeString([], { hour12: false });
    this.logs.unshift(`${time} ${msg}`);
    if (this.logs.length > 30) this.logs.pop();
    this.scheduleUiRender();
  }

  async dispose(): Promise<void> {
    this.clearDictationTimers();
    if (this.feedbackTimer) clearTimeout(this.feedbackTimer);
    this.hud.dispose();
    this.transport.dispose();
    await this.sensors.dispose();
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/'/g, '&#39;');
}

const app = new ContextOSPluginApp();
void app.boot();
