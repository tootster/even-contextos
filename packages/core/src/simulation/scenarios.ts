import { ContextOSEngine } from '../engine.js';
import type { ContinuityMessage, SignalEnvelope } from '../types.js';

export interface ReplayStep {
  id: string;
  label: string;
  timeLabel: string;
  offsetMin: number;
  scene: 'home' | 'street' | 'desk' | 'meeting' | 'cafe' | 'gym' | 'tokyo';
  description: string;
  signals: Array<Omit<SignalEnvelope, 'id' | 'observedAtMs' | 'receivedAtMs'>>;
  continuity?: Array<ContinuityMessage>;
}

/**
 * Seeds a realistic 14-day learned daily routine (Home, Work, Blue Bottle Cafe, Equinox Gym)
 * so both Day Timeline replay and Studio Simulator immediately show rich next-place & routine modeling.
 */
export function seedLearnedRoutine(engine: ContextOSEngine, baseDayMs: number): void {
  const home = engine.places.upsertPinnedPlace({
    id: 'pl_home',
    label: 'Home',
    category: 'HOME',
    lat: 37.7749,
    lon: -122.4194,
    radiusM: 50,
    radioHashes: ['wifi_home_5g'],
    nowMs: baseDayMs,
  });
  const work = engine.places.upsertPinnedPlace({
    id: 'pl_work',
    label: 'Studio HQ',
    category: 'WORK',
    lat: 37.7897,
    lon: -122.4014,
    radiusM: 60,
    radioHashes: ['wifi_office_corp'],
    nowMs: baseDayMs,
  });
  const cafe = engine.places.upsertPinnedPlace({
    id: 'pl_cafe',
    label: 'Sightglass Coffee',
    category: 'CAFE',
    lat: 37.7768,
    lon: -122.4112,
    radiusM: 40,
    radioHashes: ['wifi_sightglass_guest'],
    nowMs: baseDayMs,
  });
  const gym = engine.places.upsertPinnedPlace({
    id: 'pl_gym',
    label: 'Equinox Gym',
    category: 'GYM',
    lat: 37.7852,
    lon: -122.4088,
    radiusM: 55,
    radioHashes: ['wifi_equinox'],
    nowMs: baseDayMs,
  });

  // Train 10 weekdays of morning Home -> Studio HQ (08:20) and evening Studio HQ -> Equinox -> Home
  for (let d = 14; d >= 1; d--) {
    const dayStart = baseDayMs - d * 86_400_000;
    const dt = new Date(dayStart);
    const dow = dt.getDay();
    if (dow === 0 || dow === 6) {
      const satCafe = new Date(dayStart).setHours(10, 0, 0, 0);
      engine.predictor.recordTransition(home.id, cafe.id, satCafe, 1.15, home, false);
      engine.predictor.recordSituationObservation(home.id, 'RELAXING_HOME', satCafe - 3_600_000, 1.0);
    } else {
      const morn = new Date(dayStart).setHours(8, 20, 0, 0);
      const eve = new Date(dayStart).setHours(17, 45, 0, 0);
      engine.predictor.recordTransition(home.id, work.id, morn, 0.72, home, false);
      engine.predictor.recordTransition(work.id, gym.id, eve, 4.1, work, false);
      engine.predictor.recordTransition(gym.id, home.id, eve + 3_600_000, 3.8, gym, false);
      engine.predictor.recordSituationObservation(home.id, 'MORNING_ROUTINE', morn - 1_800_000, 1.0);
      engine.predictor.recordSituationObservation(work.id, 'DEEP_WORK', morn + 3_600_000, 1.0);
    }
  }
}

export function buildFullDayScenario(baseMorningMs: number): ReplayStep[] {
  return [
    {
      id: 'step_morning_home',
      label: 'Morning at Home',
      timeLabel: '07:45',
      offsetMin: 0,
      scene: 'home',
      description: 'Put on G2 glasses at Home, AirPods in, chill track starts.',
      signals: [
        { source: 'glasses.status', rawConfidence: 1, payload: { connectType: 'connected', isWearing: true, isInCase: false, isCharging: false, batteryLevel: 96, ringConnected: true, ringBatteryLevel: 90 } },
        { source: 'loc.gps', rawConfidence: 0.95, payload: { lat: 37.7749, lon: -122.4194, horizontalAccuracyM: 12, speedMps: 0 } },
        { source: 'net.ambient_sig', rawConfidence: 0.95, payload: { wifiConnected: true, radioHashes: ['wifi_home_5g'] } },
        { source: 'audio.route', rawConfidence: 0.98, payload: { outputPort: 'earbuds', portName: 'AirPods Pro', isOtherAudioPlaying: true } },
        { source: 'os.phone_screen', rawConfidence: 0.98, payload: { isScreenActive: false } },
        { source: 'media.now_playing', rawConfidence: 0.96, payload: { sourceDeviceId: 'iphone', sourceKind: 'iphone', isPlaying: true, playbackRate: 1, mediaType: 'music', trackId: 'trk_1', albumId: 'alb_1', title: 'Everything In Its Right Place', artist: 'Radiohead', durationSec: 251, elapsedSec: 4, provider: 'apple_music', earbudsConnectedHere: true } },
      ],
    },
    {
      id: 'step_walk_commute',
      label: 'Step Out -> Commute Walk',
      timeLabel: '08:22',
      offsetMin: 37,
      scene: 'street',
      description: 'Leave Home Wi-Fi, walk 120m NE toward Studio HQ — ContextOS predicts destination & suggests route.',
      signals: [
        { source: 'net.ambient_sig', rawConfidence: 0.95, payload: { wifiConnected: false, radioHashes: [] } },
        { source: 'loc.gps', rawConfidence: 0.95, payload: { lat: 37.7764, lon: -122.4178, horizontalAccuracyM: 10, speedMps: 1.42, courseDeg: 41 } },
        { source: 'loc.heading', rawConfidence: 0.9, payload: { headingDeg: 41, displacementM: 140 } },
        { source: 'motion.activity', rawConfidence: 0.92, payload: { stationary: false, walking: true, running: false, cycling: false, automotive: false } },
        { source: 'motion.pedometer', rawConfidence: 0.95, payload: { cadenceStepsPerSec: 1.85 } },
      ],
    },
    {
      id: 'step_walk_song_change',
      label: 'New Song While Walking',
      timeLabel: '08:25',
      offsetMin: 40,
      scene: 'street',
      description: 'Next track starts on AirPods while walking — 3s glanceable card pops up with 1-tap Ring Skip.',
      signals: [
        { source: 'loc.gps', rawConfidence: 0.95, payload: { lat: 37.7795, lon: -122.4142, horizontalAccuracyM: 9, speedMps: 1.45, courseDeg: 42 } },
        { source: 'media.now_playing', rawConfidence: 0.96, payload: { sourceDeviceId: 'iphone', sourceKind: 'iphone', isPlaying: true, playbackRate: 1, mediaType: 'music', trackId: 'trk_2', albumId: 'alb_2', title: 'Midnight City', artist: 'M83', durationSec: 243, elapsedSec: 2, provider: 'spotify', earbudsConnectedHere: true } },
      ],
    },
    {
      id: 'step_rain_onset',
      label: 'Sudden Rain While Walking',
      timeLabel: '08:28',
      offsetMin: 43,
      scene: 'street',
      description: 'Rain jumps to 3.8mm/h outdoors -> promotes to P1 high-contrast alert (EC-16).',
      signals: [
        { source: 'env.weather', rawConfidence: 0.94, payload: { tempC: 15, condition: 'Heavy Rain', precipMmPerHr: 0.4, precipNext15mMmPerHr: 3.8, precipDeltaMmPerHr: 3.4, rainStartsInMin: 5 } },
      ],
    },
    {
      id: 'step_desk_mac',
      label: 'Sit at MacBook (Continuity)',
      timeLabel: '08:42',
      offsetMin: 57,
      scene: 'desk',
      description: 'Arrive at Studio HQ, unlock MacBook Pro in VS Code -> AT_DESK engages, desktop owns Spotify.',
      signals: [
        { source: 'loc.gps', rawConfidence: 0.95, payload: { lat: 37.7897, lon: -122.4014, horizontalAccuracyM: 12, speedMps: 0 } },
        { source: 'net.ambient_sig', rawConfidence: 0.95, payload: { wifiConnected: true, radioHashes: ['wifi_office_corp'] } },
        { source: 'motion.activity', rawConfidence: 0.92, payload: { stationary: true, walking: false, running: false, cycling: false, automotive: false } },
        { source: 'motion.pedometer', rawConfidence: 0.95, payload: { cadenceStepsPerSec: 0 } },
        { source: 'os.focus', rawConfidence: 0.98, payload: { isFocused: true, focusName: 'Work', isOnPhoneCall: false } },
      ],
      continuity: [
        {
          type: 'PRESENCE_HEARTBEAT',
          hostId: 'macbook_pro',
          hostName: 'MacBook Pro',
          os: 'macos',
          observedAtMs: baseMorningMs + 57 * 60_000,
          screenLocked: false,
          hidIdleSec: 3,
          appCategory: 'ide',
          frontmostApp: 'Cursor',
          micInUse: false,
          camInUse: false,
          fullScreenMedia: false,
          proximityOk: true,
        },
      ],
    },
    {
      id: 'step_meeting_prep',
      label: 'External Sync in 8 Min',
      timeLabel: '09:52',
      offsetMin: 127,
      scene: 'meeting',
      description: 'External client review approaches — pre-cached Tier-1 FoundationModels 1-line brief surfaces.',
      signals: [
        { source: 'os.focus', rawConfidence: 0.98, payload: { isFocused: false, focusName: null, isOnPhoneCall: false } },
        {
          source: 'calendar.events',
          rawConfidence: 0.98,
          payload: {
            events: [
              {
                id: 'ev_design_sync',
                title: 'G2 Context Design Review',
                startMs: baseMorningMs + 135 * 60_000,
                endMs: baseMorningMs + 165 * 60_000,
                isAllDay: false,
                status: 'confirmed',
                selfResponse: 'accepted',
                availability: 'busy',
                attendees: ['Alex', 'Maya'],
                isExternal: true,
                conferenceUrl: 'https://meet.google.com/abc-defg-hij',
                aiBrief: 'Alex & Maya · Finalize R1 ring dwell + ANCS spec',
              },
            ],
          },
        },
      ],
    },
    {
      id: 'step_coworker_convo',
      label: 'Hallway Conversation (Suppressed)',
      timeLabel: '11:15',
      offsetMin: 210,
      scene: 'cafe',
      description: 'G2 4-mic detects speakerRole="other" -> IN_CONVERSATION locks HUD silent in 2.5s (EC-27).',
      signals: [
        { source: 'glasses.audio_role', rawConfidence: 0.92, payload: { speakerRole: 'other', direction: 12, energyRms: 0.45 } },
      ],
    },
  ];
}
