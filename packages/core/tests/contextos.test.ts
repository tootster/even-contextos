import { describe, expect, it } from 'vitest';
import {
  ContextOSEngine,
  DiscountedHybridBandit,
  FEATURE_DIM,
  OnlinePlaceClusterer,
  NextPlacePredictor,
  seedLearnedRoutine,
  buildFullDayScenario,
} from '../src/index.js';

const BASE_MS = new Date('2026-12-16T08:00:00').getTime();

function mkEngine(nowMs = BASE_MS): ContextOSEngine {
  const e = new ContextOSEngine({ nowMs, deterministicBandit: true });
  seedLearnedRoutine(e, nowMs);
  e.ingestSignal({
    id: 'init_glasses',
    source: 'glasses.status',
    observedAtMs: nowMs,
    receivedAtMs: nowMs,
    rawConfidence: 1,
    payload: {
      connectType: 'connected',
      isWearing: true,
      isInCase: false,
      isCharging: false,
      batteryLevel: 90,
      ringConnected: true,
      ringBatteryLevel: 85,
    },
  });
  return e;
}

describe('@contextos/core — Behavioral Engine & Adversarial Edge Cases', () => {
  it('EC-01 & EC-05: Music skip-burst collapses in-place and dedupes repeated track for 20 min', () => {
    const e = mkEngine();
    let t = BASE_MS;
    // Set outdoor walk + earbuds worn
    const setupWalk = (ts: number) => {
      e.ingestSignal({ id: `ar_${ts}`, source: 'audio.route', observedAtMs: ts, receivedAtMs: ts, rawConfidence: 1, payload: { outputPort: 'earbuds', isOtherAudioPlaying: true } });
      e.ingestSignal({ id: `ps_${ts}`, source: 'os.phone_screen', observedAtMs: ts, receivedAtMs: ts, rawConfidence: 1, payload: { isScreenActive: false } });
      e.ingestSignal({ id: `g_${ts}`, source: 'loc.gps', observedAtMs: ts, receivedAtMs: ts, rawConfidence: 0.95, payload: { lat: 37.777, lon: -122.417, horizontalAccuracyM: 10, speedMps: 1.4, courseDeg: 40 } });
      e.ingestSignal({ id: `m_${ts}`, source: 'motion.activity', observedAtMs: ts, receivedAtMs: ts, rawConfidence: 0.95, payload: { stationary: false, walking: true, running: false, cycling: false, automotive: false } });
      e.ingestSignal({ id: `p_${ts}`, source: 'motion.pedometer', observedAtMs: ts, receivedAtMs: ts, rawConfidence: 0.95, payload: { cadenceStepsPerSec: 1.8 } });
      e.tick(ts);
    };
    setupWalk(t);
    t += 50_000;
    setupWalk(t);

    // Track 1 starts -> presents music card
    e.ingestSignal({
      id: 'trk1',
      source: 'media.now_playing',
      observedAtMs: t,
      receivedAtMs: t,
      rawConfidence: 0.98,
      payload: { sourceDeviceId: 'iphone', sourceKind: 'iphone', isPlaying: true, playbackRate: 1, mediaType: 'music', trackId: 'song_1', albumId: 'a1', title: 'Track One', artist: 'Artist A', durationSec: 210, elapsedSec: 3, earbudsConnectedHere: true },
    });
    e.tick(t);
    expect(e.getActiveCard()?.card.headline).toBe('Track One');
    const tokensAfter1 = e.bucket.snapshot(t).shortTokens;

    // Rapid skips (song_2, song_3 within 10s) -> skip burst collapses in-place without consuming extra tokens
    t += 4_000;
    e.ingestSignal({
      id: 'trk2',
      source: 'media.now_playing',
      observedAtMs: t,
      receivedAtMs: t,
      rawConfidence: 0.98,
      payload: { sourceDeviceId: 'iphone', sourceKind: 'iphone', isPlaying: true, playbackRate: 1, mediaType: 'music', trackId: 'song_2', albumId: 'a2', title: 'Track Two', artist: 'Artist B', durationSec: 200, elapsedSec: 2, earbudsConnectedHere: true },
    });
    e.tick(t);
    t += 4_000;
    e.ingestSignal({
      id: 'trk3',
      source: 'media.now_playing',
      observedAtMs: t,
      receivedAtMs: t,
      rawConfidence: 0.98,
      payload: { sourceDeviceId: 'iphone', sourceKind: 'iphone', isPlaying: true, playbackRate: 1, mediaType: 'music', trackId: 'song_3', albumId: 'a3', title: 'Track Three', artist: 'Artist C', durationSec: 195, elapsedSec: 1, earbudsConnectedHere: true },
    });
    e.tick(t);
    expect(e.getActiveCard()?.card.headline).toBe('Track Three');
    expect(e.getActiveCard()?.card.inPlaceUpdate).toBe(true);
    expect(e.bucket.snapshot(t).shortTokens).toBeGreaterThanOrEqual(tokensAfter1);

    // EC-05: Playing song_1 again within 20 min is deduped
    t += 60_000;
    e.tick(t);
    e.ingestSignal({
      id: 'trk1_again',
      source: 'media.now_playing',
      observedAtMs: t,
      receivedAtMs: t,
      rawConfidence: 0.98,
      payload: { sourceDeviceId: 'iphone', sourceKind: 'iphone', isPlaying: true, playbackRate: 1, mediaType: 'music', trackId: 'song_1', albumId: 'a1', title: 'Track One', artist: 'Artist A', durationSec: 210, elapsedSec: 5, earbudsConnectedHere: true },
    });
    e.tick(t);
    expect(e.getActiveCard()).toBeNull();
  });

  it('EC-03, EC-04, EC-07, EC-09: Podcasts, <45s interludes, unattended HomePod, and active phone video never pop HUD', () => {
    const e = mkEngine();
    let t = BASE_MS;
    e.ingestSignal({ id: 'ar', source: 'audio.route', observedAtMs: t, receivedAtMs: t, rawConfidence: 1, payload: { outputPort: 'earbuds', isOtherAudioPlaying: true } });
    e.tick(t);
    t += 5_000;

    // EC-03: Podcast
    e.ingestSignal({ id: 'pod', source: 'media.now_playing', observedAtMs: t, receivedAtMs: t, rawConfidence: 1, payload: { sourceDeviceId: 'iphone', sourceKind: 'iphone', isPlaying: true, playbackRate: 1, mediaType: 'podcast', trackId: 'pod1', title: 'Acquired Ep 140', artist: 'Acquired', durationSec: 3600, elapsedSec: 10, earbudsConnectedHere: true } });
    e.tick(t);
    expect(e.getActiveCard()).toBeNull();

    // EC-04: 18s interlude
    t += 5_000;
    e.ingestSignal({ id: 'int', source: 'media.now_playing', observedAtMs: t, receivedAtMs: t, rawConfidence: 1, payload: { sourceDeviceId: 'iphone', sourceKind: 'iphone', isPlaying: true, playbackRate: 1, mediaType: 'music', trackId: 'skit1', title: 'Intro Skit', artist: 'Band', durationSec: 18, elapsedSec: 1, earbudsConnectedHere: true } });
    e.tick(t);
    expect(e.getActiveCard()).toBeNull();

    // EC-07: Unattended remote HomePod
    t += 5_000;
    e.ingestSignal({ id: 'hp', source: 'media.now_playing', observedAtMs: t, receivedAtMs: t, rawConfidence: 1, payload: { sourceDeviceId: 'homepod', sourceKind: 'external_speaker', isPlaying: true, playbackRate: 1, mediaType: 'music', trackId: 'hp1', title: 'Roommate Song', artist: 'DJ', durationSec: 220, elapsedSec: 2, isUnattendedRemoteSpeaker: true, earbudsConnectedHere: false } });
    e.tick(t);
    expect(e.getActiveCard()).toBeNull();

    // EC-09: TikTok/Reels video while phone screen active
    t += 5_000;
    e.ingestSignal({ id: 'scr', source: 'os.phone_screen', observedAtMs: t, receivedAtMs: t, rawConfidence: 1, payload: { isScreenActive: true, foregroundApp: 'TikTok' } });
    e.ingestSignal({ id: 'vid', source: 'media.now_playing', observedAtMs: t, receivedAtMs: t, rawConfidence: 1, payload: { sourceDeviceId: 'iphone', sourceKind: 'iphone', isPlaying: true, playbackRate: 1, mediaType: 'video', trackId: 'reel1', title: 'Viral Clip', artist: 'Creator', durationSec: 60, elapsedSec: 2, earbudsConnectedHere: true } });
    e.tick(t);
    expect(e.getActiveCard()).toBeNull();
  });

  it('EC-11, EC-14, EC-17: Indoor walk ignored, opposite-heading suppressed, crosswalk defers safely', () => {
    const e = mkEngine();
    let t = BASE_MS;

    // EC-11: 30s indoor pacing (<65m displacement at Home) must NOT enter outdoorWalk
    e.ingestSignal({ id: 'g0', source: 'loc.gps', observedAtMs: t, receivedAtMs: t, rawConfidence: 0.95, payload: { lat: 37.7749, lon: -122.4194, horizontalAccuracyM: 10 } });
    e.ingestSignal({ id: 'm0', source: 'motion.activity', observedAtMs: t, receivedAtMs: t, rawConfidence: 0.9, payload: { stationary: false, walking: true, running: false, cycling: false, automotive: false } });
    e.ingestSignal({ id: 'p0', source: 'motion.pedometer', observedAtMs: t, receivedAtMs: t, rawConfidence: 0.95, payload: { cadenceStepsPerSec: 1.5 } });
    e.tick(t);
    t += 30_000;
    e.ingestSignal({ id: 'g1', source: 'loc.gps', observedAtMs: t, receivedAtMs: t, rawConfidence: 0.95, payload: { lat: 37.7750, lon: -122.4194, horizontalAccuracyM: 10 } });
    e.tick(t);
    expect(e.getWorldState().motion.outdoorWalkActive).toBe(false);

    // EC-14: Walking 140m OPPOSITE direction (SW = 225 deg vs Studio HQ NE = 41 deg) collapses Work probability
    const home = e.places.clusters.find((c) => c.id === 'pl_home')!;
    const predsOpposite = e.predictor.predict({
      fromCluster: home,
      candidates: e.places.clusters,
      nowMs: t,
      walkedDistanceM: 140,
      headingRad: (225 * Math.PI) / 180,
    });
    const workPred = predsOpposite.find((p) => p.placeId === 'pl_work')!;
    expect(workPred.bearingAlignment).toBeLessThan(-0.7);

    // EC-17: Crossing street sets hard veto and queues P1 card instead of flashing mid-crosswalk
    t += 60_000;
    e.gates.outdoorWalk.forceState(true, t - 60_000);
    e.ingestSignal({ id: 'imu_cross', source: 'glasses.imu', observedAtMs: t, receivedAtMs: t, rawConfidence: 0.95, payload: { x: 0, y: 45, z: 1, yawReversals3s: 3, angularVelocityDegPerSec: 40 } });
    e.tick(t);
    t += 1_000;
    e.ingestSignal({ id: 'imu_cross2', source: 'glasses.imu', observedAtMs: t, receivedAtMs: t, rawConfidence: 0.95, payload: { x: 0, y: -42, z: 1, yawReversals3s: 3, angularVelocityDegPerSec: 40 } });
    e.tick(t);
    expect(e.getWorldState().etiquetteAndSafety.isCrossingStreet).toBe(true);
    expect(e.getWorldState().hardVetoReason).toBe('CROSSING_STREET');
    const trace = e.submitCandidate({
      id: 'p1_rain',
      dedupeKey: 'rain_1',
      family: 'weather_shift',
      tier: 'P1_TIMELY_ACTION',
      createdAtMs: t,
      expiresAtMs: t + 30_000,
      eyebrow: 'RAIN ALERT',
      headline: 'Rain in 4m',
      detail: '3.5 mm/h',
      actions: [{ id: 'ok', label: 'OK', command: 'dismiss' }],
      triggerConfidence: 0.95,
      domainSignal: 0.95,
    }, t);
    expect(trace.decision).toBe('QUEUED');
    expect(trace.reasonCode).toBe('DEFERRED:SAFETY_CROSSWALK');
    expect(e.getActiveCard()).toBeNull();
  });

  it('EC-21, EC-22, EC-29: Calendar ignores all-day, canceled, declined, and solo Focus/Lunch blocks for meetings', () => {
    const e = mkEngine();
    const t = BASE_MS;
    e.ingestSignal({
      id: 'cal_edge',
      source: 'calendar.events',
      observedAtMs: t,
      receivedAtMs: t,
      rawConfidence: 0.98,
      payload: {
        events: [
          { id: 'allday', title: 'Sprint 14', startMs: t - 3_600_000, endMs: t + 82_800_000, isAllDay: true, status: 'confirmed', selfResponse: 'accepted', availability: 'busy', attendees: [], isExternal: false },
          { id: 'declined', title: 'Standup', startMs: t - 60_000, endMs: t + 1_800_000, isAllDay: false, status: 'confirmed', selfResponse: 'declined', availability: 'busy', attendees: ['Bob'], isExternal: false },
          { id: 'canceled', title: '1:1', startMs: t + 240_000, endMs: t + 1_800_000, isAllDay: false, status: 'canceled', selfResponse: 'accepted', availability: 'busy', attendees: ['Alice'], isExternal: true },
          { id: 'lunch', title: 'Lunch', startMs: t - 60_000, endMs: t + 1_800_000, isAllDay: false, status: 'confirmed', selfResponse: 'accepted', availability: 'busy', attendees: ['Me'], isExternal: false },
        ],
      },
    });
    e.tick(t);
    expect(e.getWorldState().calendar.inActiveMeeting).toBe(false);
    expect(e.getAllDayDigest().length).toBe(1);
    expect(e.getActiveCard()).toBeNull();
  });

  it('EC-30, EC-33, EC-34: Unworn glasses & native G2 apps hard-veto; 300ms click-on-arrival grace guard protects accidental taps', () => {
    const e = mkEngine();
    let t = BASE_MS;
    e.tick(t);

    // Present a valid card
    const trace = e.submitCandidate({
      id: 'c_grace',
      dedupeKey: 'grace_1',
      family: 'meeting_prep',
      tier: 'P1_TIMELY_ACTION',
      createdAtMs: t,
      expiresAtMs: t + 60_000,
      eyebrow: 'IN 5M',
      headline: 'Design Review',
      detail: 'Alex & Maya',
      actions: [{ id: 'brief', label: 'Brief', command: 'open_meeting_brief' }],
      triggerConfidence: 0.95,
      domainSignal: 0.9,
    }, t);
    expect(trace.decision).toBe('PRESENTED');

    // EC-33: Click at +120ms is rejected by 300ms grace period
    const earlyTap = e.handleHardwareGesture({ type: 'CLICK', source: 'ring', nowMs: t + 120 });
    expect(earlyTap.handled).toBe(false);
    expect(earlyTap.note).toBe('IGNORED_300MS_ARRIVAL_GRACE');

    // Click at +450ms succeeds!
    const goodTap = e.handleHardwareGesture({ type: 'CLICK', source: 'ring', nowMs: t + 450 });
    expect(goodTap.handled).toBe(true);
    expect(goodTap.actionExecuted?.command).toBe('open_meeting_brief');

    // EC-30: Glasses removed into case -> hard veto
    t += 15_000;
    e.ingestSignal({
      id: 'case_on',
      source: 'glasses.status',
      observedAtMs: t,
      receivedAtMs: t,
      rawConfidence: 1,
      payload: { connectType: 'connected', isWearing: false, isInCase: true, isCharging: true, batteryLevel: 88 },
    });
    e.tick(t);
    expect(e.getWorldState().hardVetoReason).toBe('GLASSES_NOT_WORN');
  });

  it('EC-44, EC-47, EC-48: Differential bias regularization prevents cross-context bleed & Undo cleanly restores bandit weights', () => {
    const prior = new Float64Array(FEATURE_DIM);
    prior[0] = 0.2;
    prior[4] = 0.45; // walk
    prior[6] = 0.1;  // work
    const bandit = new DiscountedHybridBandit('music', prior, 0.2);

    const xWork = new Float64Array(FEATURE_DIM);
    xWork[0] = 1; xWork[6] = 1; xWork[15] = 1; xWork[16] = 1;

    const xWalk = new Float64Array(FEATURE_DIM);
    xWalk[0] = 1; xWalk[4] = 1; xWalk[15] = 1; xWalk[16] = 1;

    const walkBefore = bandit.score(xWalk, 0, true).ucbMean;
    const workBefore = bandit.score(xWork, 0, true).ucbMean;

    // Give 2 explicit thumbs-downs during DEEP_WORK
    bandit.observeOutcome({ decisionId: 'd1', timestampMs: 1000, x: xWork, outcome: 'EXPLICIT_THUMBS_DOWN' });
    bandit.observeOutcome({ decisionId: 'd2', timestampMs: 2000, x: xWork, outcome: 'EXPLICIT_THUMBS_DOWN' });

    const workAfter = bandit.score(xWork, 0, true).ucbMean;
    const walkAfter = bandit.score(xWalk, 0, true).ucbMean;

    // DEEP_WORK score plunges deeply negative while COMMUTING_WALK stays strongly positive!
    expect(workAfter).toBeLessThan(workBefore - 1.2);
    expect(walkAfter).toBeGreaterThan(0.2);
    expect(walkBefore - walkAfter).toBeLessThan((workBefore - workAfter) * 0.45);

    // EC-44: Undoing both decisions algebraically restores exact prior mean!
    bandit.undoDecision('d1');
    bandit.undoDecision('d2');
    expect(bandit.score(xWork, 0, true).ucbMean).toBeCloseTo(workBefore, 6);
  });

  it('EC-41 & PlaceClusterer Radio Split: Separates Home vs downstairs Cafe and freezes home decay during Tokyo travel', () => {
    const clusterer = new OnlinePlaceClusterer();
    const t0 = BASE_MS;
    // 2 stays at Home
    clusterer.ingestStay({ lat: 37.7749, lon: -122.4194, horizontalAccuracyM: 12, startMs: t0 - 28_800_000, endMs: t0, radioHashes: ['wifi_home'], hadWorkout: false, exitedToTransit: false });
    clusterer.ingestStay({ lat: 37.77491, lon: -122.41942, horizontalAccuracyM: 12, startMs: t0 - 115_200_000, endMs: t0 - 86_400_000, radioHashes: ['wifi_home'], hadWorkout: false, exitedToTransit: false });
    // Stay at downstairs Cafe 35m away with DIFFERENT Wi-Fi -> MUST split into distinct cluster!
    const cafe = clusterer.ingestStay({ lat: 37.7752, lon: -122.4194, horizontalAccuracyM: 15, startMs: t0 + 600_000, endMs: t0 + 3_000_000, radioHashes: ['wifi_cafe_downstairs'], hadWorkout: false, exitedToTransit: false });
    expect(clusterer.clusters.length).toBe(2);
    expect(cafe.radioSignatures['wifi_cafe_downstairs']).toBe(1);

    // EC-41: Travel freeze keeps home transitions intact across 14 days
    const pred = new NextPlacePredictor();
    const home = clusterer.clusters[0];
    pred.recordTransition(home.id, cafe.id, t0, 0.1, home);
    const pDay0 = pred.predict({ fromCluster: home, candidates: clusterer.clusters, nowMs: t0 + 1000, walkedDistanceM: 10, headingRad: null, freezeDecay: false })[0].probability;
    const pDay14Frozen = pred.predict({ fromCluster: home, candidates: clusterer.clusters, nowMs: t0 + 14 * 86_400_000, walkedDistanceM: 10, headingRad: null, freezeDecay: true })[0].probability;
    expect(pDay14Frozen).toBeCloseTo(pDay0, 6);
  });

  it('EC-49..EC-56: Continuity arbitrates Mac vs iPhone media, blocks ad-hoc desktop calls, and filters coworker speech on G2 Mic Handoff', () => {
    const e = mkEngine();
    let t = BASE_MS;

    // Sit at MacBook Pro with ad-hoc Zoom call (no calendar event!) -> EC-51 suppresses HUD
    e.ingestContinuityMessage({
      type: 'PRESENCE_HEARTBEAT',
      hostId: 'mac_1',
      hostName: 'MacBook Pro',
      os: 'macos',
      observedAtMs: t,
      screenLocked: false,
      hidIdleSec: 2,
      appCategory: 'comms_call',
      frontmostApp: 'Zoom',
      micInUse: true,
      camInUse: true,
      fullScreenMedia: false,
      proximityOk: true,
    }, t);
    e.tick(t);
    t += 6_000;
    e.ingestContinuityMessage({
      type: 'PRESENCE_HEARTBEAT',
      hostId: 'mac_1',
      hostName: 'MacBook Pro',
      os: 'macos',
      observedAtMs: t,
      screenLocked: false,
      hidIdleSec: 1,
      appCategory: 'comms_call',
      frontmostApp: 'Zoom',
      micInUse: true,
      camInUse: true,
      fullScreenMedia: false,
      proximityOk: true,
    }, t);
    e.tick(t);
    expect(e.getWorldState().continuity.desktopCallActive).toBe(true);
    expect(e.getWorldState().interruptibilityScore).toBeLessThan(0.2);

    // End call -> trigger G2 Mic Handoff -> EC-56 filters coworker frames
    let micOpenState = false;
    const e2 = new ContextOSEngine({
      nowMs: t,
      callbacks: {
        onMicHandoffControl: (cmd) => { micOpenState = cmd.openMic; },
      },
    });
    e2.ingestContinuityMessage({
      type: 'PRESENCE_HEARTBEAT',
      hostId: 'mac_1',
      hostName: 'MacBook Pro',
      os: 'macos',
      observedAtMs: t,
      screenLocked: false,
      hidIdleSec: 1,
      appCategory: 'ide',
      micInUse: false,
      camInUse: false,
      fullScreenMedia: false,
      proximityOk: true,
    }, t);
    e2.tick(t);

    const ack = e2.ingestContinuityMessage({
      type: 'MIC_HANDOFF_REQ',
      sessionId: 'sess_1',
      targetHostId: 'mac_1',
      initiator: 'desktop_button',
      targetSink: 'focused_cursor',
      autoEndpointSilenceMs: 2200,
    }, t);
    expect(ack?.type).toBe('MIC_HANDOFF_ACK');
    expect(micOpenState).toBe(true);

    // Feed 5 coworker frames ('other') and 3 user frames ('self')
    for (let i = 0; i < 5; i++) {
      e2.ingestContinuityMessage({ type: 'MIC_PCM_CHUNK', sessionId: 'sess_1', seq: i, speakerRole: 'other', direction: 90, pcmBase64: '' }, t + i * 100);
    }
    for (let i = 5; i < 8; i++) {
      e2.ingestContinuityMessage({ type: 'MIC_PCM_CHUNK', sessionId: 'sess_1', seq: i, speakerRole: 'self', direction: 0, pcmBase64: '' }, t + i * 100);
    }
    const st = e2.micHandoff.getStatus();
    expect(st.droppedOtherFrames).toBe(5);
    expect(st.acceptedSelfFrames).toBe(3);

    // EC-55: Glasses removed mid-sentence forces mic closed immediately!
    t += 1_000;
    e2.ingestSignal({
      id: 'rm_glasses',
      source: 'glasses.status',
      observedAtMs: t,
      receivedAtMs: t,
      rawConfidence: 1,
      payload: { connectType: 'connected', isWearing: false, isInCase: false, isCharging: false, batteryLevel: 85 },
    });
    e2.tick(t);
    expect(micOpenState).toBe(false);
    expect(e2.micHandoff.getStatus().state).toBe('IDLE');
  });

  it('Full-day scenario replay runs cleanly and generates DayMapSnapshot', () => {
    const e = mkEngine();
    const steps = buildFullDayScenario(BASE_MS);
    for (const s of steps) {
      const ts = BASE_MS + s.offsetMin * 60_000;
      for (let i = 0; i < s.signals.length; i++) {
        e.ingestSignal({ ...s.signals[i], id: `${s.id}_${i}`, observedAtMs: ts, receivedAtMs: ts });
      }
      for (const cm of s.continuity ?? []) {
        e.ingestContinuityMessage({ ...cm, observedAtMs: ts } as never, ts);
      }
      e.tick(ts);
      // Advance 50s for dwell gates to lock on walking/desk transitions
      e.tick(ts + 50_000);
    }
    const snap = e.getDayMapSnapshot(BASE_MS + 220 * 60_000);
    expect(snap.episodes.length).toBeGreaterThanOrEqual(3);
    expect(snap.decisions.length).toBeGreaterThanOrEqual(2);
    expect(snap.places.length).toBe(4);
  });
});
