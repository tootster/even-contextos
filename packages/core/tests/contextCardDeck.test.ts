import { describe, expect, it } from 'vitest';
import {
  ALL_CONTEXT_CARD_IDS,
  CONTEXT_CARD_CATALOG,
  CONTEXT_CARD_SPRITES,
  ContextCardSelectorEngine,
  createSampleWorldState,
  evaluateCardNotificationGate,
  getContextCardDefinition,
  sanitizeContextCardText,
  truncateContextCardUtf8,
  utf8ByteLength,
  type ContextCardId,
  type ContextCardTier,
} from '../src/index.js';

const BASE_NOW_MS = Date.UTC(2026, 11, 16, 15, 0, 0);
const LVGL_ASCII_RE = /^[\x20-\x7e]+$/;

const EXPECTED_DECK_SPECS: ReadonlyArray<{
  id: ContextCardId;
  tier: ContextCardTier;
  tapLabel: string;
  holdLabel: string;
}> = [
  { id: 'incoming_text', tier: 'P0_URGENT', tapLabel: 'VOICE REPLY', holdLabel: 'QUICK' },
  { id: 'missed_call', tier: 'P0_URGENT', tapLabel: 'TEXT BACK', holdLabel: 'VOICE REPLY' },
  { id: 'rain_shift', tier: 'P0_URGENT', tapLabel: 'GOT IT', holdLabel: 'SNOOZE' },
  { id: 'flight_gate', tier: 'P0_URGENT', tapLabel: 'GATE INFO', holdLabel: 'REFRESH' },
  { id: 'smart_timer', tier: 'P0_URGENT', tapLabel: '+2 MIN', holdLabel: 'STOP' },
  { id: 'package_delivery', tier: 'P1_ACTIVE_ACTION', tapLabel: 'ACK', holdLabel: 'DISMISS' },
  { id: 'meeting_imminent', tier: 'P1_ACTIVE_ACTION', tapLabel: '5M LATE', holdLabel: 'BRIEF' },
  { id: 'transit_departure', tier: 'P1_ACTIVE_ACTION', tapLabel: 'NEXT ONE', holdLabel: 'DISMISS' },
  { id: 't3_agent_needs_you', tier: 'P1_ACTIVE_ACTION', tapLabel: 'OK', holdLabel: 'DEFER 10M' },
  { id: 'music_now_playing', tier: 'P1_ACTIVE_ACTION', tapLabel: 'SKIP', holdLabel: 'PAUSE' },
  { id: 'walk_route', tier: 'P2_TIMELY_CONTEXT', tapLabel: 'DIRECTIONS', holdLabel: 'SHARE ETA' },
  { id: 'workout_pace', tier: 'P2_TIMELY_CONTEXT', tapLabel: 'NEXT TRACK', holdLabel: 'LAP' },
  { id: 'battery_low', tier: 'P2_TIMELY_CONTEXT', tapLabel: 'ECO MODE', holdLabel: 'DISMISS' },
  { id: 'parking_pin', tier: 'P2_TIMELY_CONTEXT', tapLabel: 'GUIDE BACK', holdLabel: 'CLEAR PIN' },
  { id: 'morning_brief', tier: 'P2_TIMELY_CONTEXT', tapLabel: 'AGENDA', holdLabel: 'DISMISS' },
  { id: 'home_arrival', tier: 'P2_TIMELY_CONTEXT', tapLabel: 'CHILL SCENE', holdLabel: 'DISMISS' },
  { id: 'focus_shield', tier: 'P2_TIMELY_CONTEXT', tapLabel: 'PEEK HELD', holdLabel: 'EXTEND' },
  { id: 'hydration_posture', tier: 'P3_AMBIENT_STATUS', tapLabel: 'DONE', holdLabel: 'SNOOZE 30M' },
  { id: 'social_venue', tier: 'P3_AMBIENT_STATUS', tapLabel: 'PEEK HELD', holdLabel: 'UNMUTE' },
  { id: 'voice_cursor', tier: 'P3_AMBIENT_STATUS', tapLabel: 'SPEAK', holdLabel: 'CLIPBOARD' },
];

describe('@contextos/core — 20-Card Context Deck, Sprites & Selector Engine', () => {
  it('defines all 20 distinct cards in CONTEXT_CARD_CATALOG with valid, unique 11x11 sprites', () => {
    expect(CONTEXT_CARD_CATALOG).toHaveLength(20);
    expect(ALL_CONTEXT_CARD_IDS).toHaveLength(20);
    expect(Object.keys(CONTEXT_CARD_SPRITES)).toHaveLength(20);

    const seenSprites = new Set<string>();

    for (const spec of EXPECTED_DECK_SPECS) {
      const def = getContextCardDefinition(spec.id);
      expect(def.id).toBe(spec.id);
      expect(def.tier).toBe(spec.tier);
      expect(def.defaultBehavior.tapLabel).toBe(spec.tapLabel);
      expect(def.defaultBehavior.holdLabel).toBe(spec.holdLabel);

      const sprite = CONTEXT_CARD_SPRITES[spec.id];
      expect(def.sprite).toBe(sprite);
      expect(sprite).toHaveLength(11);

      let brightPixels = 0;
      for (const row of sprite) {
        expect(row).toHaveLength(11);
        expect(row).toMatch(/^[#+.]{11}$/);
        for (const ch of row) {
          if (ch === '#') brightPixels += 1;
        }
      }
      expect(brightPixels).toBeGreaterThanOrEqual(8);

      const serialized = sprite.join('\n');
      expect(seenSprites.has(serialized)).toBe(false);
      seenSprites.add(serialized);
    }
  });

  it('wins cleanly for all 20 cards in their target scenarios with LVGL-safe strings and <= 32B widget caps', () => {
    for (const spec of EXPECTED_DECK_SPECS) {
      const def = getContextCardDefinition(spec.id);
      const engine = new ContextCardSelectorEngine();
      const scenario = def.createSampleScenario(BASE_NOW_MS);

      const res = engine.select({
        worldState: scenario.worldState,
        signals: scenario.signals,
        nowMs: BASE_NOW_MS,
      });

      expect(res.winner.id).toBe(spec.id);
      expect(res.winner.tier).toBe(spec.tier);
      expect(res.winner.sprite).toBe(CONTEXT_CARD_SPRITES[spec.id]);

      // LVGL-safe non-empty widget fields & exact Even Hub 2.5.0 UTF-8 byte caps
      const { widget, overlay, behavior } = res.winner;
      for (const field of [
        widget.eyebrow,
        widget.summary,
        widget.headline,
        widget.detail,
        widget.secondary,
        widget.footer,
      ]) {
        expect(field.length).toBeGreaterThan(0);
        expect(field).toMatch(LVGL_ASCII_RE);
      }
      expect(utf8ByteLength(widget.eyebrow)).toBeLessThanOrEqual(32);
      expect(utf8ByteLength(widget.summary)).toBeLessThanOrEqual(32);
      expect(utf8ByteLength(widget.headline)).toBeLessThanOrEqual(128);
      expect(utf8ByteLength(widget.detail)).toBeLessThanOrEqual(256);
      expect(utf8ByteLength(widget.secondary)).toBeLessThanOrEqual(128);
      expect(utf8ByteLength(widget.footer)).toBeLessThanOrEqual(64);

      // G2 512x144 Action Overlay formatting
      expect(overlay.eyebrow).toMatch(LVGL_ASCII_RE);
      expect(overlay.headline).toMatch(LVGL_ASCII_RE);
      expect(overlay.detail).toMatch(LVGL_ASCII_RE);
      expect(overlay.tapLabel).toBe(spec.tapLabel);
      expect(overlay.holdLabel).toBe(spec.holdLabel);
      expect(overlay.bodyLines.length).toBeGreaterThan(0);
      for (const line of overlay.bodyLines) {
        expect(line).toMatch(LVGL_ASCII_RE);
      }

      // Valid tap/hold commands & notification copy
      expect(behavior.tapCommand.length).toBeGreaterThan(0);
      expect(behavior.holdCommand.length).toBeGreaterThan(0);
      expect(behavior.notifyTitle.length).toBeGreaterThan(0);
      expect(behavior.notifyTitle.length).toBeLessThanOrEqual(100);
      expect(behavior.notifyDescription.length).toBeLessThanOrEqual(1000);

      // buildSampleCard() produces matching crisp preview card
      const sample = engine.buildSampleCard(spec.id, BASE_NOW_MS);
      expect(sample.id).toBe(spec.id);
      expect(utf8ByteLength(sample.widget.summary)).toBeLessThanOrEqual(32);
      expect(utf8ByteLength(sample.widget.eyebrow)).toBeLessThanOrEqual(32);
    }
  });

  it('sanitizes emojis & long Unicode text strictly within 32 UTF-8 bytes', () => {
    const dirty = '🎵🔥 Super Long Café — “Meeting” with Sarah… 🚀';
    const clean = sanitizeContextCardText(dirty);
    expect(clean).toMatch(LVGL_ASCII_RE);
    expect(clean).not.toContain('🎵');
    expect(clean).not.toContain('🚀');

    const capped = truncateContextCardUtf8(dirty, 32);
    expect(utf8ByteLength(capped)).toBeLessThanOrEqual(32);
    expect(capped).toMatch(LVGL_ASCII_RE);

    const engine = new ContextCardSelectorEngine();
    const res = engine.select({
      worldState: createSampleWorldState(BASE_NOW_MS),
      signals: {
        activeMessage: {
          id: 'msg_unicode',
          sender: '🔥 Maximilian-Christopher-Alexanderson 🚀',
          handle: '+14155550101',
          body: 'Are you still coming to the café tonight? 🍜✨ Let me know soon!',
          channel: 'imessage',
          receivedAtMs: BASE_NOW_MS - 5_000,
          quickReplies: ['Yes! On my way 🚀'],
        },
      },
      nowMs: BASE_NOW_MS,
    });
    expect(res.winner.id).toBe('incoming_text');
    expect(utf8ByteLength(res.winner.widget.eyebrow)).toBeLessThanOrEqual(32);
    expect(utf8ByteLength(res.winner.widget.summary)).toBeLessThanOrEqual(32);
    expect(res.winner.widget.eyebrow).toMatch(LVGL_ASCII_RE);
    expect(res.winner.widget.summary).toMatch(LVGL_ASCII_RE);
  });

  it('enforces priority ordering: incoming_text > music_now_playing > walk_route > voice_cursor', () => {
    const ws = createSampleWorldState(BASE_NOW_MS, {
      dominantSituation: 'COMMUTING_WALK',
      media: {
        isPlaying: true,
        mediaType: 'music',
        earbudsWorn: true,
        trackId: 'trk_1',
        title: 'Midnight City',
        artist: 'M83',
        durationSec: 243,
        elapsedSec: 60,
        artworkUrl: 'https://example.invalid/art.png',
      },
      place: {
        walkedDistanceFromAnchorM: 120,
        predictedNextPlaces: [
          {
            placeId: 'p_work',
            label: 'Mission Studio',
            category: 'WORK',
            probability: 0.9,
            etaSeconds: 480,
            distanceM: 650,
            bearingAlignment: 0.9,
          },
        ],
      },
    });

    const msg = {
      id: 'msg_1',
      sender: 'Sam',
      handle: '+14155550188',
      body: 'Lobby door code is 4821',
      channel: 'imessage' as const,
      receivedAtMs: BASE_NOW_MS - 15_000,
      quickReplies: ['Got it'],
    };

    const e1 = new ContextCardSelectorEngine();
    const r1 = e1.select({ worldState: ws, signals: { activeMessage: msg }, nowMs: BASE_NOW_MS });
    expect(r1.winner.id).toBe('incoming_text');
    expect(r1.rankedDeck.map((c) => c.id)).toEqual([
      'incoming_text',
      'music_now_playing',
      'walk_route',
      'voice_cursor',
    ]);

    // Suppress incoming_text -> music_now_playing wins (and usesAlbumArt=true)
    const e2 = new ContextCardSelectorEngine();
    const r2 = e2.select({
      worldState: ws,
      signals: { activeMessage: msg },
      suppressedIds: new Set<ContextCardId>(['incoming_text']),
      nowMs: BASE_NOW_MS,
    });
    expect(r2.winner.id).toBe('music_now_playing');
    expect(r2.winner.usesAlbumArt).toBe(true);

    // Suppress music_now_playing too -> walk_route wins
    const e3 = new ContextCardSelectorEngine();
    const r3 = e3.select({
      worldState: ws,
      signals: { activeMessage: msg },
      suppressedIds: new Set<ContextCardId>(['incoming_text', 'music_now_playing']),
      nowMs: BASE_NOW_MS,
    });
    expect(r3.winner.id).toBe('walk_route');

    // Suppress walk_route too -> voice_cursor fallback wins
    const e4 = new ContextCardSelectorEngine();
    const r4 = e4.select({
      worldState: ws,
      signals: { activeMessage: msg },
      suppressedIds: new Set<ContextCardId>(['incoming_text', 'music_now_playing', 'walk_route']),
      nowMs: BASE_NOW_MS,
    });
    expect(r4.winner.id).toBe('voice_cursor');
  });

  it('uses equalizer sprite fallback when music_now_playing has no album art and applies userWeights within tier', () => {
    const ws = createSampleWorldState(BASE_NOW_MS, {
      dominantSituation: 'TRANSITIONING',
      media: {
        isPlaying: true,
        mediaType: 'music',
        earbudsWorn: false,
        trackId: 'trk_2',
        title: 'Resonance',
        artist: 'Home',
        durationSec: 212,
        elapsedSec: 40,
        artworkUrl: null,
      },
    });

    const engine = new ContextCardSelectorEngine();
    const base = engine.select({
      worldState: ws,
      signals: {
        transit: {
          line: 'Muni 22',
          destination: 'Marina',
          departsInMin: 18, // rawScore 0.65 vs music 0.62
          mode: 'bus',
        },
      },
      nowMs: BASE_NOW_MS,
    });
    expect(base.winner.id).toBe('transit_departure');
    const musicCard = base.rankedDeck.find((c) => c.id === 'music_now_playing')!;
    expect(musicCard.usesAlbumArt).toBe(false);
    expect(musicCard.sprite).toBe(CONTEXT_CARD_SPRITES.music_now_playing);

    // User prefers music_now_playing -> weight flips within P1 without needing P0
    const weightedEngine = new ContextCardSelectorEngine();
    const weighted = weightedEngine.select({
      worldState: ws,
      signals: {
        transit: {
          line: 'Muni 22',
          destination: 'Marina',
          departsInMin: 18,
          mode: 'bus',
        },
      },
      userWeights: { music_now_playing: 1.4, transit_departure: 0.7 },
      nowMs: BASE_NOW_MS,
    });
    expect(weighted.winner.id).toBe('music_now_playing');
  });

  it('applies anti-thrash dwell hysteresis for close same-tier challengers, but allows >= 0.12 margin or higher tier', () => {
    const engine = new ContextCardSelectorEngine({
      hysteresisMargin: 0.12,
      hysteresisDwellMs: 15_000,
    });

    // t = 0: transit_departure (P1, departsInMin=12 -> rawScore 0.74 -> score 2.74) wins over music (2.66)
    const ws = createSampleWorldState(BASE_NOW_MS, {
      dominantSituation: 'TRANSITIONING',
      media: {
        isPlaying: true,
        mediaType: 'music',
        earbudsWorn: true,
        trackId: 'trk_hyst',
        title: 'Sunset',
        artist: 'The Midnight',
        durationSec: 270,
        elapsedSec: 80,
      },
    });

    const r0 = engine.select({
      worldState: ws,
      signals: {
        transit: { line: 'J Church', destination: 'Balboa Park', departsInMin: 12, mode: 'tram' },
      },
      nowMs: BASE_NOW_MS,
    });
    expect(r0.winner.id).toBe('transit_departure');
    expect(r0.hysteresisHeld).toBe(false);

    // t = +4s (within 15s dwell): t3_agent_needs_you (failed=1 -> rawScore 0.81 -> score 2.81)
    // beats transit_departure (2.74) by only 0.07 (< 0.12 margin) -> HYSTERESIS HOLDS transit_departure!
    const r1 = engine.select({
      worldState: ws,
      signals: {
        transit: { line: 'J Church', destination: 'Balboa Park', departsInMin: 12, mode: 'tram' },
        t3Summary: {
          ask: 0,
          run: 1,
          failed: 1,
          line: '1 failed build',
          needs: [{ title: 'Unit Tests', wants: 'Inspect failure' }],
        },
      },
      nowMs: BASE_NOW_MS + 4_000,
    });
    expect(r1.rankedDeck[0]!.id).toBe('t3_agent_needs_you');
    expect(r1.winner.id).toBe('transit_departure');
    expect(r1.hysteresisHeld).toBe(true);

    // t = +6s (still within dwell): package_delivery at_door (rawScore 0.93 -> score 2.93)
    // beats transit_departure (2.74) by 0.19 (>= 0.12) -> SWITCHES cleanly!
    const r2 = engine.select({
      worldState: ws,
      signals: {
        transit: { line: 'J Church', destination: 'Balboa Park', departsInMin: 12, mode: 'tram' },
        delivery: {
          id: 'deliv_hyst',
          carrierOrVendor: 'UPS',
          itemLabel: 'Hardware Kit',
          status: 'at_door',
        },
      },
      nowMs: BASE_NOW_MS + 6_000,
    });
    expect(r2.winner.id).toBe('package_delivery');
    expect(r2.hysteresisHeld).toBe(false);

    // t = +8s (within dwell of package_delivery): P0 incoming_text arrives -> higher tier ALWAYS preempts!
    const r3 = engine.select({
      worldState: ws,
      signals: {
        delivery: {
          id: 'deliv_hyst',
          carrierOrVendor: 'UPS',
          itemLabel: 'Hardware Kit',
          status: 'at_door',
        },
        activeMessage: {
          id: 'msg_preempt',
          sender: 'Jordan',
          handle: '+14155550177',
          body: 'I am downstairs!',
          channel: 'sms',
          receivedAtMs: BASE_NOW_MS + 7_000,
          quickReplies: ['Coming down'],
        },
      },
      nowMs: BASE_NOW_MS + 8_000,
    });
    expect(r3.winner.id).toBe('incoming_text');
    expect(r3.hysteresisHeld).toBe(false);
  });

  it('allows close challenger once hysteresis dwell window expires', () => {
    const engine = new ContextCardSelectorEngine({
      hysteresisMargin: 0.12,
      hysteresisDwellMs: 10_000,
    });
    const ws = createSampleWorldState(BASE_NOW_MS, { dominantSituation: 'TRANSITIONING' });

    const r0 = engine.select({
      worldState: ws,
      signals: {
        transit: { line: 'K Ingleside', destination: 'Embarcadero', departsInMin: 12, mode: 'tram' },
      },
      nowMs: BASE_NOW_MS,
    });
    expect(r0.winner.id).toBe('transit_departure');

    // After dwell window (+12s), 0.07 margin challenger takes over smoothly
    const r1 = engine.select({
      worldState: ws,
      signals: {
        transit: { line: 'K Ingleside', destination: 'Embarcadero', departsInMin: 12, mode: 'tram' },
        t3Summary: { ask: 0, run: 1, failed: 1, line: '1 failed task' },
      },
      nowMs: BASE_NOW_MS + 12_000,
    });
    expect(r1.winner.id).toBe('t3_agent_needs_you');
    expect(r1.hysteresisHeld).toBe(false);
  });

  it('gates notifications with I(t): suppresses normal/low in DRIVING, SLEEPING, IN_CONVERSATION & desktop calls, allows critical alerts, and enforces cooldowns', () => {
    // 1. Direct I(t) gate checks across situations
    const drivingWs = createSampleWorldState(BASE_NOW_MS, { dominantSituation: 'DRIVING' });
    const sleepingWs = createSampleWorldState(BASE_NOW_MS, { dominantSituation: 'SLEEPING' });
    const convoWs = createSampleWorldState(BASE_NOW_MS, { dominantSituation: 'IN_CONVERSATION' });
    const desktopCallWs = createSampleWorldState(BASE_NOW_MS, {
      dominantSituation: 'DEEP_WORK',
      continuity: { desktopCallActive: true },
    });

    for (const ws of [drivingWs, sleepingWs, convoWs, desktopCallWs]) {
      expect(evaluateCardNotificationGate(ws, 'low').allowNotify).toBe(false);
      expect(evaluateCardNotificationGate(ws, 'normal').allowNotify).toBe(false);
      expect(evaluateCardNotificationGate(ws, 'critical').allowNotify).toBe(true);
    }

    // 2. End-to-end engine check: normal meeting alert suppressed in DRIVING & IN_CONVERSATION
    const normalMeetingOverrides = {
      calendar: {
        nextMeetingId: 'm_10',
        nextMeetingTitle: 'Roadmap Sync',
        nextMeetingStartsInSec: 12 * 60, // >5m => notifyUrgency = 'normal'
        nextMeetingBrief: 'Q4 milestones',
      },
    };
    const eDriving = new ContextCardSelectorEngine();
    const resDrivingNormal = eDriving.select({
      worldState: createSampleWorldState(BASE_NOW_MS, {
        dominantSituation: 'DRIVING',
        ...normalMeetingOverrides,
      }),
      signals: {},
      nowMs: BASE_NOW_MS,
    });
    expect(resDrivingNormal.winner.id).toBe('meeting_imminent');
    expect(resDrivingNormal.winner.behavior.notifyUrgency).toBe('normal');
    expect(resDrivingNormal.notifyCandidate).toBeNull();
    expect(resDrivingNormal.interruptibility.allowNotify).toBe(false);

    const eConvo = new ContextCardSelectorEngine();
    const resConvoNormal = eConvo.select({
      worldState: createSampleWorldState(BASE_NOW_MS, {
        dominantSituation: 'IN_CONVERSATION',
        ...normalMeetingOverrides,
      }),
      signals: {},
      nowMs: BASE_NOW_MS,
    });
    expect(resConvoNormal.winner.id).toBe('meeting_imminent');
    expect(resConvoNormal.notifyCandidate).toBeNull();

    // 3. Normal battery warning (14%) suppressed while SLEEPING, whereas critical battery (<10%) breaks through
    const eSleepNorm = new ContextCardSelectorEngine();
    const sleepLowBat = eSleepNorm.select({
      worldState: createSampleWorldState(BASE_NOW_MS, {
        dominantSituation: 'SLEEPING',
        hardware: { glassesBatteryPct: 14 },
      }),
      signals: {},
      nowMs: BASE_NOW_MS,
    });
    expect(sleepLowBat.winner.id).toBe('battery_low');
    expect(sleepLowBat.winner.behavior.notifyUrgency).toBe('normal');
    expect(sleepLowBat.notifyCandidate).toBeNull();

    const eSleepCrit = new ContextCardSelectorEngine();
    const sleepCritBat = eSleepCrit.select({
      worldState: createSampleWorldState(BASE_NOW_MS, {
        dominantSituation: 'SLEEPING',
        hardware: { glassesBatteryPct: 7 },
      }),
      signals: {},
      nowMs: BASE_NOW_MS,
    });
    expect(sleepCritBat.winner.id).toBe('battery_low');
    expect(sleepCritBat.winner.behavior.notifyUrgency).toBe('critical');
    expect(sleepCritBat.notifyCandidate).not.toBeNull();
    expect(sleepCritBat.notifyCandidate!.urgency).toBe('critical');

    // 4. Critical severe storm breaks through DRIVING and enforces per-card cooldown (30m)
    const eStorm = new ContextCardSelectorEngine();
    const stormWs = createSampleWorldState(BASE_NOW_MS, {
      dominantSituation: 'DRIVING',
      weather: {
        tempC: 12,
        condition: 'Thunderstorm',
        precipNext15mMmPerHr: 5.5,
        precipDeltaMmPerHr: 4.5,
        rainStartsInMin: 5,
      },
    });

    const storm1 = eStorm.select({ worldState: stormWs, signals: {}, nowMs: BASE_NOW_MS });
    expect(storm1.winner.id).toBe('rain_shift');
    expect(storm1.winner.behavior.notifyUrgency).toBe('critical');
    expect(storm1.notifyCandidate).not.toBeNull();
    expect(storm1.notifyCandidate!.cardId).toBe('rain_shift');

    // 5 minutes later (within 30m cooldown) -> cooldown suppresses duplicate notification
    const storm2 = eStorm.select({
      worldState: stormWs,
      signals: {},
      nowMs: BASE_NOW_MS + 5 * 60_000,
    });
    expect(storm2.winner.id).toBe('rain_shift');
    expect(storm2.notifyCandidate).toBeNull();

    // 31 minutes later (cooldown elapsed) -> notification emitted again
    const storm3 = eStorm.select({
      worldState: stormWs,
      signals: {},
      nowMs: BASE_NOW_MS + 31 * 60_000,
    });
    expect(storm3.winner.id).toBe('rain_shift');
    expect(storm3.notifyCandidate).not.toBeNull();
  });

  it('never notifies when notifyUrgency is none or when glasses are not worn', () => {
    const engine = new ContextCardSelectorEngine();
    const musicScenario = getContextCardDefinition('music_now_playing').createSampleScenario(BASE_NOW_MS);
    const resMusic = engine.select({ ...musicScenario, nowMs: BASE_NOW_MS });
    expect(resMusic.winner.id).toBe('music_now_playing');
    expect(resMusic.winner.behavior.notifyUrgency).toBe('none');
    expect(resMusic.notifyCandidate).toBeNull();

    const unwornEngine = new ContextCardSelectorEngine();
    const resUnworn = unwornEngine.select({
      worldState: createSampleWorldState(BASE_NOW_MS, {
        hardware: { isWearingGlasses: false, isInCase: true },
        weather: {
          tempC: 11,
          condition: 'Storm',
          precipNext15mMmPerHr: 6.0,
          precipDeltaMmPerHr: 5.0,
          rainStartsInMin: 2,
        },
      }),
      signals: {},
      nowMs: BASE_NOW_MS,
    });
    expect(resUnworn.winner.id).toBe('rain_shift');
    expect(resUnworn.notifyCandidate).toBeNull();
  });

  it('still returns a safe fallback card even when voice_cursor is in suppressedIds and nothing else matches', () => {
    const engine = new ContextCardSelectorEngine();
    const res = engine.select({
      worldState: createSampleWorldState(BASE_NOW_MS, { dominantSituation: 'TRANSITIONING' }),
      signals: {},
      suppressedIds: new Set<ContextCardId>(['voice_cursor']),
      nowMs: BASE_NOW_MS,
    });
    expect(res.winner.id).toBe('voice_cursor');
    expect(res.suppressedCards.some((s) => s.id === 'voice_cursor')).toBe(true);
  });
});
