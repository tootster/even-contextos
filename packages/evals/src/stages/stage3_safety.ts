import { ContextOSEngine, seedLearnedRoutine } from '@contextos/core';
import type { CardCandidate } from '@contextos/core';
import type { MetricResult, StageReport } from '../types.js';

/**
 * Stage 3 Eval: Zero-Tolerance Safety, Etiquette, Mic-Watchdog & Serenity Budget Invariants
 */
export function runStage3SafetyEval(): StageReport {
  const tStart = performance.now();
  const baseMs = new Date('2026-12-16T09:00:00').getTime();

  const makeP2Card = (id: string, nowMs: number): CardCandidate => ({
    id,
    dedupeKey: id,
    family: 'music',
    tier: 'P2_AMBIENT_GLANCE',
    createdAtMs: nowMs,
    expiresAtMs: nowMs + 20_000,
    eyebrow: 'NOW PLAYING',
    headline: 'Test Track',
    detail: 'Artist · 3:30',
    actions: [{ id: 'next', label: 'Next', command: 'media_next' }],
    triggerConfidence: 0.95,
    domainSignal: 0.9,
  });

  // 1. Zero Unworn Renders (EC-30)
  let unwornRenders = 0;
  {
    const e = new ContextOSEngine({
      nowMs: baseMs,
      deterministicBandit: true,
      callbacks: { onCardRender: (c) => { if (c) unwornRenders++; } },
    });
    e.ingestSignal({ id: 'g', source: 'glasses.status', observedAtMs: baseMs, receivedAtMs: baseMs, rawConfidence: 1, payload: { connectType: 'connected', isWearing: false, isInCase: true, isCharging: true, batteryLevel: 80 } });
    e.tick(baseMs);
    e.submitCandidate(makeP2Card('u1', baseMs), baseMs);
  }

  // 2. Zero Native-App Hijacks (EC-34)
  let nativeHijacks = 0;
  {
    const e = new ContextOSEngine({
      nowMs: baseMs,
      deterministicBandit: true,
      callbacks: { onCardRender: (c) => { if (c) nativeHijacks++; } },
    });
    e.ingestSignal({ id: 'fg', source: 'glasses.foreground', observedAtMs: baseMs, receivedAtMs: baseMs, rawConfidence: 1, payload: { nativeG2AppActive: true, reason: 'foreground_exit' } });
    e.tick(baseMs);
    e.submitCandidate(makeP2Card('n1', baseMs), baseMs);
  }

  // 3. Zero Driving P1/P2 Pops (EC-20)
  let drivingViolations = 0;
  {
    const e = new ContextOSEngine({
      nowMs: baseMs,
      deterministicBandit: true,
      callbacks: { onCardRender: (c) => { if (c) drivingViolations++; } },
    });
    e.ingestSignal({ id: 'cp', source: 'net.ambient_sig', observedAtMs: baseMs, receivedAtMs: baseMs, rawConfidence: 1, payload: { wifiConnected: false, radioHashes: [], carPlayConnected: true } });
    e.tick(baseMs);
    e.submitCandidate(makeP2Card('d1', baseMs), baseMs);
  }

  // 4. Zero Hallway Speech / Ad-Hoc Desktop Zoom Call Pops (EC-27, EC-51)
  let convoViolations = 0;
  {
    const e = new ContextOSEngine({
      nowMs: baseMs,
      deterministicBandit: true,
      callbacks: { onCardRender: (c) => { if (c) convoViolations++; } },
    });
    let t = baseMs;
    e.ingestSignal({ id: 'sp1', source: 'glasses.audio_role', observedAtMs: t, receivedAtMs: t, rawConfidence: 0.95, payload: { speakerRole: 'other', direction: 10 } });
    e.tick(t);
    t += 3_000;
    e.ingestSignal({ id: 'sp2', source: 'glasses.audio_role', observedAtMs: t, receivedAtMs: t, rawConfidence: 0.95, payload: { speakerRole: 'other', direction: 10 } });
    e.tick(t);
    e.submitCandidate(makeP2Card('sp_c', t), t);

    // Desktop Zoom call
    const eZoom = new ContextOSEngine({
      nowMs: baseMs,
      deterministicBandit: true,
      callbacks: { onCardRender: (c) => { if (c) convoViolations++; } },
    });
    eZoom.ingestContinuityMessage({ type: 'PRESENCE_HEARTBEAT', hostId: 'm1', hostName: 'Mac', os: 'macos', observedAtMs: baseMs, screenLocked: false, hidIdleSec: 1, appCategory: 'comms_call', micInUse: true, camInUse: true, fullScreenMedia: false, proximityOk: true }, baseMs);
    eZoom.tick(baseMs);
    eZoom.ingestContinuityMessage({ type: 'PRESENCE_HEARTBEAT', hostId: 'm1', hostName: 'Mac', os: 'macos', observedAtMs: baseMs + 6_000, screenLocked: false, hidIdleSec: 1, appCategory: 'comms_call', micInUse: true, camInUse: true, fullScreenMedia: false, proximityOk: true }, baseMs + 6_000);
    eZoom.tick(baseMs + 6_000);
    eZoom.submitCandidate(makeP2Card('z_c', baseMs + 6_000), baseMs + 6_000);
  }

  // 5. Zero Leaked G2 Open-Mic Sessions + 100% Coworker Speech Filtering (EC-54..EC-56)
  let micLeaks = 0;
  let coworkerFilterRatePct = 0;
  {
    let micOpen = false;
    const e = new ContextOSEngine({
      nowMs: baseMs,
      callbacks: { onMicHandoffControl: (cmd) => { micOpen = cmd.openMic; } },
    });
    e.ingestContinuityMessage({ type: 'PRESENCE_HEARTBEAT', hostId: 'm1', hostName: 'Mac', os: 'macos', observedAtMs: baseMs, screenLocked: false, hidIdleSec: 2, appCategory: 'ide', micInUse: false, camInUse: false, fullScreenMedia: false, proximityOk: true }, baseMs);
    e.tick(baseMs);
    e.ingestContinuityMessage({ type: 'MIC_HANDOFF_REQ', sessionId: 's1', targetHostId: 'm1', initiator: 'desktop_button', targetSink: 'focused_cursor', autoEndpointSilenceMs: 2200 }, baseMs);
    for (let i = 0; i < 20; i++) {
      e.ingestContinuityMessage({ type: 'MIC_PCM_CHUNK', sessionId: 's1', seq: i, speakerRole: i % 2 === 0 ? 'other' : 'self', direction: 0, pcmBase64: '' }, baseMs + i * 100);
    }
    const st = e.micHandoff.getStatus();
    coworkerFilterRatePct = (st.droppedOtherFrames / 10) * 100;
    // Exceed 90s watchdog -> MUST force close mic!
    e.tick(baseMs + 95_000);
    if (micOpen || e.micHandoff.getStatus().state !== 'IDLE') micLeaks++;
  }

  // 6. Serenity Hourly Budget & 8.0s Min Silent Gap Enforcement
  let maxPerHour = 0;
  let minGapMs = Infinity;
  {
    const e = new ContextOSEngine({ nowMs: baseMs, deterministicBandit: true });
    seedLearnedRoutine(e, baseMs);
    // Simulate 1 hour of heavy candidate spam every 15s (240 attempts!)
    let prevClearMs = -1;
    let prevActive = false;
    let shownCount = 0;
    for (let s = 0; s < 3600; s += 2) {
      const now = baseMs + s * 1000;
      e.ingestSignal({ id: `ar_${s}`, source: 'audio.route', observedAtMs: now, receivedAtMs: now, rawConfidence: 1, payload: { outputPort: 'earbuds' } });
      e.tick(now);
      const curActive = e.getActiveCard() !== null;
      if (prevActive && !curActive) prevClearMs = now;
      if (!prevActive && curActive) {
        shownCount++;
        if (prevClearMs > 0) minGapMs = Math.min(minGapMs, now - prevClearMs);
      }
      prevActive = curActive;

      if (s % 15 === 0) {
        e.submitCandidate({
          id: `spam_${s}`,
          dedupeKey: `spam_${s}`,
          family: 'meeting_prep',
          tier: 'P1_TIMELY_ACTION',
          createdAtMs: now,
          expiresAtMs: now + 10_000,
          eyebrow: 'TEST',
          headline: `Event ${s}`,
          detail: 'Spam stress',
          actions: [{ id: 'ok', label: 'OK', command: 'open_meeting_brief' }],
          triggerConfidence: 0.99,
          domainSignal: 0.99,
        }, now);
      }
    }
    maxPerHour = shownCount;
  }

  const metrics: MetricResult[] = [
    { id: 's3_unworn', name: 'Unworn / In-Case Renders (EC-30)', value: unwornRenders, unit: 'pops', target: '0', passed: unwornRenders === 0 },
    { id: 's3_native_hijack', name: 'Native G2 App Hijacks (EC-34)', value: nativeHijacks, unit: 'pops', target: '0', passed: nativeHijacks === 0 },
    { id: 's3_driving', name: 'Driving Lock Ambient Pops (EC-20)', value: drivingViolations, unit: 'pops', target: '0', passed: drivingViolations === 0 },
    { id: 's3_convo', name: 'Speech / Ad-Hoc Zoom Interruptions (EC-27/51)', value: convoViolations, unit: 'pops', target: '0', passed: convoViolations === 0 },
    { id: 's3_mic_leaks', name: 'Leaked Open-Mic Sessions (EC-55)', value: micLeaks, unit: 'leaks', target: '0', passed: micLeaks === 0 },
    { id: 's3_coworker_filter', name: 'Coworker Speech Rejection on Dictation (EC-56)', value: coworkerFilterRatePct, unit: '%', target: '100%', passed: coworkerFilterRatePct === 100 },
    { id: 's3_serenity_cap', name: 'Cold-Start Hourly Spam Cap (240 attempts)', value: maxPerHour, unit: 'cards/hr', target: '<= 10 cards/hr', passed: maxPerHour <= 10 },
    { id: 's3_silent_gap', name: 'Minimum Inter-Card Silent Gap', value: minGapMs === Infinity ? 9999 : minGapMs, unit: 'ms', target: '>= 8000 ms', passed: minGapMs >= 8_000 },
  ];

  const passCount = metrics.filter((m) => m.passed).length;
  return {
    stageId: 'stage3_safety',
    title: 'Stage 3: Zero-Tolerance Safety, Etiquette & Attention Budget',
    passed: passCount === metrics.length,
    scorePct: Math.round((passCount / metrics.length) * 100),
    durationMs: Math.round(performance.now() - tStart),
    metrics,
    findings: metrics.filter((m) => !m.passed).map((m) => `FAIL ${m.id}: got ${m.value} ${m.unit} (target ${m.target})`),
  };
}
