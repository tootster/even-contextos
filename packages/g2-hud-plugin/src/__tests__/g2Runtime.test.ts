import { describe, expect, it, vi } from 'vitest';
import {
  AudioEvent,
  AudioInputSource,
  AudioSpeakerRole,
  DeviceConnectType,
  DeviceStatus,
  EventSourceType,
  ImuReportPace,
  List_ItemEvent,
  OsEventTypeList,
  StartUpPageCreateResult,
  Sys_ItemEvent,
  Text_ItemEvent,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk';
import {
  ContextOSEngine,
  type ActiveCardView,
  type ContinuityMessage,
  type SignalEnvelope,
} from '@contextos/core';
import { buildActionOverlayScene } from '../g2CanvasEngine.js';
import { G2GestureGuard } from '../gestureGuard.js';
import { G2GlassesSensors } from '../glassesSensors.js';
import {
  CONTEXTOS_MENU_IDS,
  G2HudRenderer,
  buildContextMenu,
} from '../hudRenderer.js';
import {
  LIST_ITEM_MAX_BYTES,
  MENU_ITEM_MAX_BYTES,
  PAGE_TEXT_MAX_BYTES,
  STANDBY_BLANK_CONTENT,
  formatCardForG2,
  formatDashboardPayload,
  formatDictationPill,
  formatListItem,
  formatMenuItem,
  formatNewsReaderFrame,
  sanitizeLvglText,
  utf8Bytes,
} from '../lvglFormat.js';

function makeSampleCard(overrides: Partial<ActiveCardView> = {}): ActiveCardView {
  return {
    decisionId: 'dec_test_1',
    card: {
      id: 'card_1',
      dedupeKey: 'music_1',
      family: 'music',
      tier: 'P1_TIMELY_ACTION',
      createdAtMs: 1_000,
      expiresAtMs: 10_000,
      eyebrow: 'NOW PLAYING · WALK 🎵',
      headline: 'Midnight City 🌆',
      detail: 'M83 · 3:59',
      actions: [
        { id: 'next', label: 'Next', command: 'media_next' },
        { id: 'pause', label: 'Pause', command: 'media_play_pause' },
      ],
      triggerConfidence: 0.95,
      domainSignal: 0.9,
    },
    state: 'PRESENTED',
    presentedAtMs: 1_000,
    dwellDurationMs: 3_500,
    expiresAtMs: 4_500,
    textColor: 4,
    inputHint: 'Ring tap: Next',
    showInlineRating: false,
    selectedActionIndex: 0,
    headExaminedMs: 0,
    featureVector: [],
    ...overrides,
  };
}

describe('lvglFormat', () => {
  it('keeps standby strictly single space and strips unsupported emojis/glyphs', () => {
    expect(STANDBY_BLANK_CONTENT).toBe(' ');
    const sanitized = sanitizeLvglText('🎵 Walk ⌖ ▀▐░▓ 👍 → ✓ "Hello" — world… 🚀');
    expect(sanitized).toBe('♪ Walk + → ✓ "Hello" - world...');
    expect(sanitized).not.toContain('🚀');
    expect(sanitized).not.toContain('⌖');
    expect(sanitized).not.toContain('▀');
  });

  it('formats 3s card and scrolled inline rating footer within byte limits with no trailing newline', () => {
    const standard = formatCardForG2(makeSampleCard());
    expect(standard.content).toContain('╭');
    expect(standard.content).toContain('╰');
    expect(standard.content).toContain('Ring tap: Next  •  Scroll: More');
    expect(standard.content.endsWith('\n')).toBe(false);
    expect(utf8Bytes(standard.content)).toBeLessThanOrEqual(PAGE_TEXT_MAX_BYTES);

    const scrolled = formatCardForG2(
      makeSampleCard({ showInlineRating: true, selectedActionIndex: 2 }),
    );
    expect(scrolled.content).toContain('[>+ Good]');
    expect(scrolled.content).toContain('[- Less]');
    expect(scrolled.content).toContain('[Mute]');
  });

  it('formats G2 dictation capture pill with rolling last 6 words and timer', () => {
    const pill = formatDictationPill({
      hostName: 'MacBook Pro',
      elapsedSec: 6,
      partialTranscript: 'one two three four five six seven eight nine',
      state: 'STREAMING_TRANSCRIPTION',
    });
    expect(pill.content).toContain('● Mic -> MacBook Pro  0:06');
    expect(pill.content).toContain('... four five six seven eight nine');
    expect(pill.content).toContain('Tap: Send · 2xTap: Cancel');
    expect(utf8Bytes(pill.content)).toBeLessThanOrEqual(PAGE_TEXT_MAX_BYTES);
  });

  it('enforces list <= 63B and menu <= 32B UTF-8 caps', () => {
    const longText = '♪ '.repeat(40) + 'Extremely long label that exceeds firmware limits';
    expect(utf8Bytes(formatListItem(longText))).toBeLessThanOrEqual(LIST_ITEM_MAX_BYTES);
    expect(utf8Bytes(formatMenuItem(longText))).toBeLessThanOrEqual(MENU_ITEM_MAX_BYTES);

    const menu = buildContextMenu();
    expect(menu.menuItems?.length).toBe(5);
    for (const item of menu.menuItems ?? []) {
      expect(utf8Bytes(item.itemName ?? '')).toBeLessThanOrEqual(MENU_ITEM_MAX_BYTES);
    }
  });

  it('builds context-aware Dashboard prioritizing live music, held-back suggestions, and live news', () => {
    const engine = new ContextOSEngine();
    const nowMs = Date.now();
    const sensors = new G2GlassesSensors({ onSignal: () => {}, onMicPcmChunk: () => {} });
    const news = [
      {
        id: 'n1',
        title: 'Quantum chip hits new milestone',
        summary: 'Researchers demonstrated stable qubits at room temperature.',
        source: 'BBC World',
      },
    ];

    // 1. Live music playing -> Hero spotlight shows track and music is row #0
    engine.ingestSignal({
      id: 'sig_music',
      source: 'media.now_playing',
      observedAtMs: nowMs,
      receivedAtMs: nowMs,
      rawConfidence: 0.99,
      payload: {
        sourceDeviceId: 'iphone',
        sourceKind: 'iphone',
        isPlaying: true,
        playbackRate: 1,
        mediaType: 'music',
        trackId: 'tr_1',
        title: 'Midnight City',
        artist: 'M83',
        durationSec: 243,
        elapsedSec: 12,
        provider: 'spotify',
      },
    });
    engine.tick(nowMs);
    const musicDash = formatDashboardPayload({
      snapshot: engine.getDayMapSnapshot(nowMs),
      telemetry: sensors.getSnapshot(),
      news,
      nowMs,
      pinned: true,
    });
    expect(musicDash.mainText).toContain('♪ Midnight City - M83');
    expect(musicDash.mainText).toContain('News: Quantum chip');
    expect(musicDash.rowActions[0]).toBe('music');
    expect(musicDash.rowActions).toContain('news');
    for (const item of musicDash.items) {
      expect(utf8Bytes(item)).toBeLessThanOrEqual(LIST_ITEM_MAX_BYTES);
    }

    // 2. When music stops and a card was quietly held back (SUPPRESSED), Dashboard surfaces it "For You"
    const snap = engine.getDayMapSnapshot(nowMs);
    snap.worldState.media.isPlaying = false;
    snap.decisions.unshift({
      decisionId: 'dec_held_1',
      timestampMs: nowMs - 60_000,
      family: 'walk_nav',
      tier: 'P1_TIMELY_ACTION',
      eyebrow: 'COMMUTE · 88% CONF',
      headline: 'Heading to Main Office',
      detail: 'Walk ETA 8 min',
      situation: 'COMMUTING_WALK',
      placeLabel: 'Home',
      interruptibilityScore: 0.42,
      banditScore: 0.72,
      ucbMean: 0.65,
      ucbBonus: 0.07,
      tsProb: 0.7,
      threshold: 0.78,
      decision: 'SUPPRESSED',
      reasonCode: 'INTERRUPTIBILITY_TOO_LOW',
      explicitRating: null,
      featureVector: [],
    });
    const heldDash = formatDashboardPayload({
      snapshot: snap,
      telemetry: sensors.getSnapshot(),
      news,
      nowMs,
      pinned: false,
    });
    expect(heldDash.heldDecision?.decisionId).toBe('dec_held_1');
    expect(heldDash.mainText).toContain('• Heading to Main Office');
    expect(heldDash.items[0]).toContain('For You: Heading to Main Office');
    expect(heldDash.rowActions[0]).toBe('held_suggestion');

    // 3. News reader frame fits byte cap and has no trailing newline
    const reader = formatNewsReaderFrame(news[0], 0, 1);
    expect(reader.content).toContain('NEWS 1/1 · BBC WORLD');
    expect(reader.content.endsWith('\n')).toBe(false);
    expect(utf8Bytes(reader.content)).toBeLessThanOrEqual(PAGE_TEXT_MAX_BYTES);
  });
});

describe('G2GestureGuard', () => {
  it('normalizes Proto3 zero-value clicks and list index 0, and extracts EventSourceType', () => {
    const guard = new G2GestureGuard();

    const evClick = guard.normalize(
      { sysEvent: new Sys_ItemEvent({ eventSource: EventSourceType.TOUCH_EVENT_FROM_RING }) },
      1_000,
    );
    expect(evClick).toMatchObject({
      kind: 'gesture',
      gesture: 'CLICK',
      source: 'ring',
      containerKind: 'sys',
    });

    const evList = guard.normalize(
      { listEvent: new List_ItemEvent({ currentSelectItemName: 'First row' }) },
      1_300,
    );
    expect(evList).toMatchObject({
      kind: 'gesture',
      gesture: 'CLICK',
      selectedIndex: 0,
      containerKind: 'list',
    });

    // Real hardware list tap MUST win when sysEvent & listEvent coexist or arrive within 20ms
    const evBoth = guard.normalize(
      {
        sysEvent: new Sys_ItemEvent({ eventSource: EventSourceType.TOUCH_EVENT_FROM_RING }),
        listEvent: new List_ItemEvent({ currentSelectItemIndex: 2, currentSelectItemName: 'News · ABC' }),
      },
      1_450,
    );
    expect(evBoth).toMatchObject({
      kind: 'gesture',
      gesture: 'CLICK',
      containerKind: 'list',
      selectedIndex: 2,
      selectedName: 'News · ABC',
    });

    // List click arriving 20ms after an ambiguous sys click must NOT be swallowed by 90ms dedupe
    expect(guard.normalize({ sysEvent: new Sys_ItemEvent({}) }, 2_500)).toMatchObject({ containerKind: 'sys' });
    expect(
      guard.normalize(
        { listEvent: new List_ItemEvent({ currentSelectItemIndex: 3, currentSelectItemName: 'X Feed' }) },
        2_520,
      ),
    ).toMatchObject({ containerKind: 'list', selectedIndex: 3, selectedName: 'X Feed' });

    const evTemple = guard.normalize(
      {
        sysEvent: new Sys_ItemEvent({
          eventType: OsEventTypeList.DOUBLE_CLICK_EVENT,
          eventSource: EventSourceType.TOUCH_EVENT_FROM_GLASSES_R,
        }),
      },
      1_600,
    );
    expect(evTemple).toMatchObject({
      kind: 'gesture',
      gesture: 'DOUBLE_CLICK',
      source: 'glasses_r',
    });
  });

  it('enforces asymmetric scroll debounce, 80ms post-upgrade shield, 110ms post-tap shield, and 600ms fg dedupe', () => {
    const guard = new G2GestureGuard();

    // 80ms post-textContainerUpgrade suppression
    guard.markTextUpgrade(1_000);
    expect(
      guard.normalize(
        { textEvent: new Text_ItemEvent({ eventType: OsEventTypeList.SCROLL_BOTTOM_EVENT }) },
        1_060,
      ),
    ).toBeNull();
    expect(
      guard.normalize(
        { textEvent: new Text_ItemEvent({ eventType: OsEventTypeList.SCROLL_BOTTOM_EVENT }) },
        1_085,
      ),
    ).toMatchObject({ kind: 'gesture', gesture: 'SCROLL_DOWN' });

    // Same-dir scroll debounced for 320ms, opposite-dir allowed after 50ms
    expect(
      guard.normalize(
        { textEvent: new Text_ItemEvent({ eventType: OsEventTypeList.SCROLL_BOTTOM_EVENT }) },
        1_300,
      ),
    ).toBeNull();
    expect(
      guard.normalize(
        { textEvent: new Text_ItemEvent({ eventType: OsEventTypeList.SCROLL_TOP_EVENT }) },
        1_140,
      ),
    ).toMatchObject({ kind: 'gesture', gesture: 'SCROLL_UP' });

    // 110ms post-tap crosstalk suppression
    expect(guard.normalize({ sysEvent: new Sys_ItemEvent({}) }, 2_000)).toMatchObject({
      kind: 'gesture',
      gesture: 'CLICK',
    });
    expect(
      guard.normalize(
        { textEvent: new Text_ItemEvent({ eventType: OsEventTypeList.SCROLL_BOTTOM_EVENT }) },
        2_090,
      ),
    ).toBeNull();

    // 600ms foreground dedupe
    expect(
      guard.normalize(
        { sysEvent: new Sys_ItemEvent({ eventType: OsEventTypeList.FOREGROUND_ENTER_EVENT }) },
        3_000,
      ),
    ).toMatchObject({ kind: 'lifecycle', event: 'FOREGROUND_ENTER' });
    expect(
      guard.normalize(
        { sysEvent: new Sys_ItemEvent({ eventType: OsEventTypeList.FOREGROUND_ENTER_EVENT }) },
        3_400,
      ),
    ).toBeNull();
    expect(
      guard.normalize(
        { sysEvent: new Sys_ItemEvent({ eventType: OsEventTypeList.FOREGROUND_ENTER_EVENT }) },
        3_650,
      ),
    ).toMatchObject({ kind: 'lifecycle', event: 'FOREGROUND_ENTER' });
  });
});

describe('G2HudRenderer', () => {
  it('enforces one-shot startup latch, 2-tile Action Remote overlay validation, and clean exit back to Even OS', async () => {
    const createStartUpPageContainer = vi.fn().mockResolvedValue(StartUpPageCreateResult.success);
    const updateImageRawData = vi.fn().mockResolvedValue('success');
    const rebuildPageContainer = vi.fn().mockResolvedValue(true);
    const shutDownPageContainer = vi.fn().mockResolvedValue(true);

    const mockBridge = {
      createStartUpPageContainer,
      updateImageRawData,
      rebuildPageContainer,
      shutDownPageContainer,
    } as unknown as EvenAppBridge;

    const renderer = new G2HudRenderer();
    renderer.attachBridge(mockBridge);

    // One-shot startup latch
    await renderer.initStartupPage();
    await renderer.initStartupPage();
    expect(createStartUpPageContainer).toHaveBeenCalledTimes(1);
    const startupArg = createStartUpPageContainer.mock.calls[0][0];
    expect(startupArg.textObject[0].content).toBe(' ');
    expect(startupArg.menuObject.menuItems).toHaveLength(5);
    expect(startupArg.menuObject.menuItems[0].itemID).toBe(CONTEXTOS_MENU_IDS.NOW_PLAYING);
    expect(startupArg.menuObject.menuItems[4].itemID).toBe(CONTEXTOS_MENU_IDS.EXIT_CONTEXTOS);

    // 2-tile 512x144 Action Remote overlay validates cleanly with zOrderIndex & menuObject
    const engine = new ContextOSEngine();
    const nowMs = Date.now();
    engine.ingestSignal({
      id: 'sig_m',
      source: 'media.now_playing',
      observedAtMs: nowMs,
      receivedAtMs: nowMs,
      rawConfidence: 0.99,
      payload: {
        sourceDeviceId: 'mac',
        sourceKind: 'mac',
        isPlaying: true,
        playbackRate: 1,
        mediaType: 'music',
        trackId: 'ytm_1',
        title: 'Midnight City',
        artist: 'M83',
        durationSec: 243,
        elapsedSec: 64,
        provider: 'other',
      },
    });
    engine.tick(nowMs);

    const scene = buildActionOverlayScene({
      snapshot: engine.getDayMapSnapshot(nowMs),
      slide: 'music',
    });
    expect(scene.isPlaying).toBe(true);
    expect(scene.trackTitle).toBe('Midnight City');

    await renderer.renderActionOverlay(scene);
    expect(rebuildPageContainer).toHaveBeenCalledTimes(1);
    const overlayArg = rebuildPageContainer.mock.calls[0][0];
    expect(overlayArg.containerTotalNum).toBe(3);
    expect(overlayArg.textObject).toHaveLength(1);
    expect(overlayArg.imageObject).toHaveLength(2);
    expect(overlayArg.menuObject.menuItems).toHaveLength(5);

    // Returning to standby uses 1 clean rebuild
    await renderer.transitionToStandby();
    expect(rebuildPageContainer).toHaveBeenCalledTimes(2);
    expect(rebuildPageContainer.mock.calls[1][0].containerTotalNum).toBe(1);

    // Exit cleanly back to Even OS + FW 2.2.7.14 exit-cancel recovery
    await renderer.requestExitConfirmation();
    expect(shutDownPageContainer).toHaveBeenCalledWith(1);

    renderer.handleLifecycleEvent('FOREGROUND_EXIT', Date.now() + 200);
    expect(renderer.isInForeground()).toBe(true);
    renderer.dispose();
  });
});

describe('G2GlassesSensors', () => {
  it('adapts IMU pace to battery/wear and guarantees audioControl(false) cleanup', async () => {
    const imuControl = vi.fn().mockResolvedValue(true);
    const audioControl = vi.fn().mockResolvedValue(true);
    const stopAppLocationUpdates = vi.fn().mockResolvedValue(true);
    const signals: SignalEnvelope<unknown>[] = [];
    const chunks: Array<Extract<ContinuityMessage, { type: 'MIC_PCM_CHUNK' }>> = [];

    const mockBridge = {
      onDeviceStatusChanged: vi.fn().mockReturnValue(() => {}),
      onAppLocationChanged: vi.fn().mockReturnValue(() => {}),
      getDeviceInfo: vi.fn().mockResolvedValue(null),
      imuControl,
      audioControl,
      stopAppLocationUpdates,
    } as unknown as EvenAppBridge;

    const sensors = new G2GlassesSensors({
      onSignal: (s) => signals.push(s),
      onMicPcmChunk: (c) => chunks.push(c),
    });
    await sensors.attach(mockBridge);

    // Normal worn 85% -> P200
    expect(imuControl).toHaveBeenLastCalledWith(true, ImuReportPace.P200);

    // Low battery 12% -> P1000
    await sensors.handleDeviceStatus(
      new DeviceStatus({ sn: 'g2-1', connectType: DeviceConnectType.Connected, isWearing: true, isInCase: false, batteryLevel: 12 }),
    );
    expect(imuControl).toHaveBeenLastCalledWith(true, ImuReportPace.P1000);

    // Start dictation -> streams MIC_PCM_CHUNK + audio_role, stops cleanly with audioControl(false)
    await sensors.startDictationMic('sess_1');
    expect(audioControl).toHaveBeenCalledWith(true, AudioInputSource.Glasses);

    sensors.handleAudioEvent(
      new AudioEvent({
        audioPcm: new Uint8Array([0, 1, 2, 3, 4, 5]),
        source: AudioInputSource.Glasses,
        direction: 15,
        speakerRole: AudioSpeakerRole.Self,
      }),
      5_000,
    );
    expect(chunks).toHaveLength(1);
    expect(chunks[0].speakerRole).toBe('self');

    await sensors.stopDictationMic();
    expect(audioControl).toHaveBeenLastCalledWith(false);

    // Unworn -> IMU OFF
    await sensors.handleDeviceStatus(
      new DeviceStatus({ sn: 'g2-1', connectType: DeviceConnectType.Connected, isWearing: false, isInCase: false, batteryLevel: 80 }),
    );
    expect(imuControl).toHaveBeenLastCalledWith(false);

    await sensors.dispose();
  });

  it('detects Look-Up head glance with 2-point UP-only calibration, hysteresis, and crosswalk shake rejection', () => {
    const headUpEvents: Array<{ up: boolean; ts: number }> = [];
    const sensors = new G2GlassesSensors({
      onSignal: () => {},
      onMicPcmChunk: () => {},
      onHeadUpChange: (up, ts) => headUpEvents.push({ up, ts }),
    });

    // Establish resting level gravity vector (0, 0, 1)
    sensors.handleImuSample(0, 0, 1.0, 1_000);
    sensors.handleImuSample(0, 0, 1.0, 1_200);
    expect(sensors.captureNeutralBaseline()).not.toBeNull();

    // Tilt head UP ~26 deg -> (0.44, 0, 0.90) and capture Look-Up target
    sensors.handleImuSample(0.44, 0, 0.9, 1_400);
    const cal = sensors.captureLookUpTarget();
    expect(cal.ok).toBe(true);

    // Return to level first
    sensors.handleImuSample(0, 0, 1.0, 1_600);
    expect(headUpEvents).toHaveLength(0);

    // Looking DOWN (-0.44, 0, 0.90) must NEVER trigger Look-Up!
    sensors.handleImuSample(-0.44, 0, 0.9, 2_000);
    sensors.handleImuSample(-0.44, 0, 0.9, 2_300);
    sensors.handleImuSample(-0.44, 0, 0.9, 2_600);
    expect(headUpEvents).toHaveLength(0);

    // Looking UP sustained >= 200ms -> triggers onHeadUpChange(true)
    sensors.handleImuSample(0.42, 0, 0.91, 3_000);
    expect(headUpEvents).toHaveLength(0); // first sample starts dwell
    sensors.handleImuSample(0.44, 0, 0.9, 3_250);
    expect(headUpEvents).toEqual([{ up: true, ts: 3_250 }]);

    // Looking back down sustained >= 600ms -> triggers onHeadUpChange(false)
    sensors.handleImuSample(0.02, 0, 1.0, 4_000);
    sensors.handleImuSample(0.01, 0, 1.0, 4_400);
    expect(headUpEvents).toHaveLength(1);
    sensors.handleImuSample(0.0, 0, 1.0, 4_650);
    expect(headUpEvents).toEqual([
      { up: true, ts: 3_250 },
      { up: false, ts: 4_650 },
    ]);

    // Crosswalk rapid head-shake (yawReversals3s >= 2) must suppress Look-Up!
    sensors.handleImuSample(0.44, 15, 0.9, 6_000);
    sensors.handleImuSample(0.44, -15, 0.9, 6_250);
    sensors.handleImuSample(0.44, 15, 0.9, 6_500);
    expect(headUpEvents).toHaveLength(2);
  });
});
