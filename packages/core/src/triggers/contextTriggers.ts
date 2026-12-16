import type {
  CalendarEventItem,
  CardCandidate,
  MediaNowPlayingPayload,
  WorldState,
} from '../types.js';
import { haversineMeters } from '../routine/placeClusterer.js';

const PLACEHOLDER_BLOCK_RE = /\b(focus(\s+time)?|deep\s+work|lunch|gym|hold|blocked|busy|ooo|pto)\b/i;
const VIRTUAL_MEETING_RE = /(zoom\.us|meet\.google\.com|teams\.microsoft\.com|webex\.com|whereby\.com|huddle)/i;

export interface TriggerState {
  lastTrackId: string | null;
  lastAlbumId: string | null;
  lastTrackElapsedSec: number;
  lastTrackDurationSec: number;
  lastPresentedTrackAtMs: Map<string, number>;
  recentSkipTimestampsMs: number[];
  lastPausedTrackId: string | null;
  lastResumeAtMs: number;
  presentedEventIds: Set<string>;
  lastWalkNavDestId: string | null;
  lastWalkNavTripAtMs: number;
  lastWeatherAlertAtMs: number;
  lastPlaceArrivalId: string | null;
  lastDeskNudgeAtMs: number;
}

export function createInitialTriggerState(): TriggerState {
  return {
    lastTrackId: null,
    lastAlbumId: null,
    lastTrackElapsedSec: 0,
    lastTrackDurationSec: 0,
    lastPresentedTrackAtMs: new Map(),
    recentSkipTimestampsMs: [],
    lastPausedTrackId: null,
    lastResumeAtMs: 0,
    presentedEventIds: new Set(),
    lastWalkNavDestId: null,
    lastWalkNavTripAtMs: 0,
    lastWeatherAlertAtMs: 0,
    lastPlaceArrivalId: null,
    lastDeskNudgeAtMs: 0,
  };
}

export function filterValidCalendarEvents(events: CalendarEventItem[]): {
  meetings: CalendarEventItem[];
  focusBlocks: CalendarEventItem[];
  allDayDigest: CalendarEventItem[];
} {
  const meetings: CalendarEventItem[] = [];
  const focusBlocks: CalendarEventItem[] = [];
  const allDayDigest: CalendarEventItem[] = [];

  for (const ev of events) {
    // EC-22: Filter canceled, declined, or free availability
    if (ev.status === 'canceled' || ev.selfResponse === 'declined' || ev.availability === 'free') {
      continue;
    }
    const durHr = (ev.endMs - ev.startMs) / 3_600_000;
    // EC-21: All-day or >= 10h events go strictly to passive P3 dashboard
    if (ev.isAllDay || durHr >= 10) {
      allDayDigest.push(ev);
      continue;
    }
    // EC-29: Solo placeholder blocks ("Focus Time", "Lunch", "Gym", "Hold")
    if (ev.attendees.length <= 1 && PLACEHOLDER_BLOCK_RE.test(ev.title)) {
      if (/focus|deep\s+work/i.test(ev.title)) {
        focusBlocks.push(ev);
      }
      continue;
    }
    meetings.push(ev);
  }
  return { meetings, focusBlocks, allDayDigest };
}

export function isVirtualEvent(ev: CalendarEventItem): boolean {
  if (ev.conferenceUrl && VIRTUAL_MEETING_RE.test(ev.conferenceUrl)) return true;
  if (ev.locationText && VIRTUAL_MEETING_RE.test(ev.locationText)) return true;
  return false;
}

export function evaluateMusicTrigger(params: {
  media: MediaNowPlayingPayload;
  ws: WorldState;
  state: TriggerState;
  nowMs: number;
  mediaStableActive: boolean;
  userOptInEveryTrack?: boolean;
}): { candidate: CardCandidate | null; suppressedReason: string | null } {
  const { media, ws, state, nowMs } = params;

  if (!media.isPlaying || !media.trackId || !media.title) {
    if (media.trackId && !media.isPlaying) {
      state.lastPausedTrackId = media.trackId;
    }
    return { candidate: null, suppressedReason: null };
  }

  // EC-09: Suppress video/Reels/TikTok OR unlocked active phone screen
  if (media.mediaType === 'video') {
    return { candidate: null, suppressedReason: 'EC09_VIDEO_MEDIA' };
  }
  if (ws.etiquetteAndSafety.isPhoneScreenActive && media.sourceKind === 'iphone') {
    return { candidate: null, suppressedReason: 'EC09_PHONE_SCREEN_ACTIVE' };
  }

  // EC-03: Hard-exclude podcasts from ambient track-change trigger
  if (media.mediaType === 'podcast' || media.durationSec > 900) {
    return { candidate: null, suppressedReason: 'EC03_PODCAST_EXCLUDED' };
  }

  // EC-04: Filter short <45s album interludes / skits
  if (media.durationSec > 0 && media.durationSec < 45) {
    return { candidate: null, suppressedReason: 'EC04_SHORT_INTERLUDE' };
  }

  // EC-08: Shazam ambient song-ID gate
  if (media.provider === 'shazam') {
    if (ws.etiquetteAndSafety.isSpeakingOrInConversation || ws.calendar.inActiveMeeting) {
      return { candidate: null, suppressedReason: 'EC08_SHAZAM_IN_CONVO' };
    }
    if ((media.shazamScore ?? 0) < 0.88 || (media.shazamSustainedSec ?? 0) < 8) {
      return { candidate: null, suppressedReason: 'EC08_SHAZAM_LOW_CONF' };
    }
  }

  // EC-07 / EC-49: Require winning ActiveMediaOwner (blocks unattended HomePod/remote Mac)
  const owner = ws.continuity.activeMediaOwner;
  if (owner.kind === 'none' || owner.deviceId !== media.sourceDeviceId) {
    return { candidate: null, suppressedReason: 'EC07_NOT_ACTIVE_MEDIA_OWNER' };
  }

  // Track pause -> resume detection (EC-05, EC-06)
  if (state.lastPausedTrackId === media.trackId) {
    state.lastPausedTrackId = null;
    state.lastResumeAtMs = nowMs;
  }
  if (nowMs - state.lastResumeAtMs < 15_000 && media.trackId === state.lastTrackId) {
    return { candidate: null, suppressedReason: 'EC06_POST_RESUME_QUIET' };
  }

  const trackChanged = media.trackId !== state.lastTrackId;
  if (!trackChanged) {
    state.lastTrackElapsedSec = media.elapsedSec;
    state.lastTrackDurationSec = media.durationSec;
    return { candidate: null, suppressedReason: null };
  }

  // Detect rapid skip vs natural album finish
  const prevEndedNaturally =
    state.lastTrackDurationSec > 0 && state.lastTrackElapsedSec >= state.lastTrackDurationSec - 4;
  const wasQuickSkip =
    state.lastTrackId !== null && state.lastTrackElapsedSec < 20 && !prevEndedNaturally;

  if (wasQuickSkip) {
    state.recentSkipTimestampsMs.push(nowMs);
  }
  state.recentSkipTimestampsMs = state.recentSkipTimestampsMs.filter((t) => nowMs - t <= 25_000);

  // EC-02: Album gapless flow suppression
  const sameAlbumNatural =
    !params.userOptInEveryTrack &&
    media.albumId &&
    state.lastAlbumId === media.albumId &&
    prevEndedNaturally &&
    state.recentSkipTimestampsMs.length === 0;

  // Update track cursor BEFORE returning
  const prevTrackId = state.lastTrackId;
  state.lastTrackId = media.trackId;
  state.lastAlbumId = media.albumId ?? null;
  state.lastTrackElapsedSec = media.elapsedSec;
  state.lastTrackDurationSec = media.durationSec;

  if (sameAlbumNatural) {
    return { candidate: null, suppressedReason: 'EC02_GAPLESS_ALBUM_FLOW' };
  }

  // EC-05: 20-minute same-track dedupe
  const lastShown = state.lastPresentedTrackAtMs.get(media.trackId);
  if (lastShown && nowMs - lastShown < 20 * 60_000) {
    return { candidate: null, suppressedReason: 'EC05_TRACK_DEDUPED_20M' };
  }

  // EC-01: Rapid skip-burst collapse (>= 2 skips in 25s -> in-place update without burning tokens)
  const isSkipBurst = state.recentSkipTimestampsMs.length >= 2;
  const skipBurstScore = Math.min(1, state.recentSkipTimestampsMs.length / 3);
  const targetHostId = owner.kind === 'mac' || owner.kind === 'pc' ? owner.deviceId : null;
  const ownerTag = owner.kind === 'mac' ? 'MAC' : owner.kind === 'pc' ? 'PC' : ws.dominantSituation === 'COMMUTING_WALK' ? 'WALK' : 'MUSIC';

  const artistStr = media.artist ? truncate(media.artist, 26) : 'Playing';
  const durMin = Math.floor(media.durationSec / 60);
  const durSec = String(Math.floor(media.durationSec % 60)).padStart(2, '0');
  const durLabel = media.durationSec > 0 ? ` · ${durMin}:${durSec}` : '';

  state.lastPresentedTrackAtMs.set(media.trackId, nowMs);

  return {
    candidate: {
      id: `card_music_${media.trackId}_${nowMs}`,
      dedupeKey: isSkipBurst ? 'music_skip_burst' : `music_${media.trackId}`,
      family: 'music',
      tier: 'P2_AMBIENT_GLANCE',
      createdAtMs: nowMs,
      expiresAtMs: nowMs + (isSkipBurst ? 12_000 : 18_000),
      eyebrow: isSkipBurst ? `SKIP MODE · ${ownerTag}` : `NOW PLAYING · ${ownerTag}`,
      headline: truncate(media.title, 30),
      detail: `${artistStr}${durLabel}`,
      actions: [
        { id: 'next', label: 'Next', command: 'media_next', targetHostId },
        { id: 'pause', label: 'Pause', command: 'media_play_pause', targetHostId },
        { id: 'prev', label: 'Prev', command: 'media_prev', targetHostId },
      ],
      triggerConfidence: prevTrackId === null ? 0.85 : 0.94,
      domainSignal: Math.max(0.45, skipBurstScore),
      inPlaceUpdate: isSkipBurst,
      meta: { trackId: media.trackId, ownerKind: owner.kind },
    },
    suppressedReason: null,
  };
}

export function evaluateWalkNavTrigger(params: {
  ws: WorldState;
  state: TriggerState;
  nowMs: number;
}): CardCandidate | null {
  const { ws, state, nowMs } = params;
  // EC-11 / EC-19: Must be confirmed outdoor walk, not gym treadmill
  if (!ws.motion.outdoorWalkActive || ws.dominantSituation === 'WORKOUT') return null;
  if (ws.place.walkedDistanceFromAnchorM < 75) return null;

  const top = ws.place.predictedNextPlaces[0];
  if (!top) return null;

  // EC-12 / EC-14: Require high next-place posterior AND strong forward bearing alignment
  if (top.probability < 0.65 || top.bearingAlignment < 0.55) return null;

  // Once per outbound trip (15m) unless destination switched
  if (
    state.lastWalkNavDestId === top.placeId &&
    nowMs - state.lastWalkNavTripAtMs < 15 * 60_000
  ) {
    return null;
  }

  state.lastWalkNavDestId = top.placeId;
  state.lastWalkNavTripAtMs = nowMs;

  const etaMin = top.etaSeconds ? Math.max(1, Math.round(top.etaSeconds / 60)) : 8;
  const distStr = top.distanceM >= 1000
    ? `${(top.distanceM / 1000).toFixed(1)} km`
    : `${top.distanceM} m`;

  return {
    id: `card_walk_${top.placeId}_${nowMs}`,
    dedupeKey: `walk_nav_${top.placeId}`,
    family: 'walk_nav',
    tier: 'P1_TIMELY_ACTION',
    createdAtMs: nowMs,
    expiresAtMs: nowMs + 60_000,
    eyebrow: ws.isTravelMode ? 'WALK ROUTE · TRAVEL' : 'SUGGESTED ROUTE',
    headline: `To ${truncate(top.label, 22)} · ${etaMin} min`,
    detail: `${distStr} · ${Math.round(top.probability * 100)}% match`,
    actions: [
      { id: 'nav', label: 'Start Nav', command: 'start_walk_nav', meta: { placeId: top.placeId, label: top.label } },
      { id: 'dismiss', label: 'Dismiss', command: 'dismiss' },
    ],
    triggerConfidence: Math.min(0.98, top.probability),
    domainSignal: top.probability,
  };
}

export function evaluateCalendarTriggers(params: {
  meetings: CalendarEventItem[];
  ws: WorldState;
  state: TriggerState;
  nowMs: number;
  currentLatLon: { lat: number; lon: number } | null;
}): CardCandidate[] {
  const { meetings, ws, state, nowMs, currentLatLon } = params;
  const out: CardCandidate[] = [];

  const upcoming = meetings
    .filter((m) => m.startMs > nowMs && m.startMs - nowMs <= 45 * 60_000)
    .sort((a, b) => a.startMs - b.startMs);

  if (upcoming.length === 0) return out;

  // EC-28: Detect overlapping double-booked events at next start slot
  const first = upcoming[0];
  const overlapping = upcoming.filter((m) => Math.abs(m.startMs - first.startMs) <= 10 * 60_000);
  if (overlapping.length >= 2) {
    const conflictKey = `conflict_${overlapping.map((x) => x.id).sort().join('_')}`;
    const minsTo = Math.round((first.startMs - nowMs) / 60_000);
    if (minsTo <= 15 && !state.presentedEventIds.has(conflictKey)) {
      state.presentedEventIds.add(conflictKey);
      const ranked = [...overlapping].sort((a, b) => {
        const score = (e: CalendarEventItem) =>
          (e.isOrganizedByUser ? 4 : 0) + (e.isExternal ? 3 : 0) + (!e.isRecurring ? 2 : 0);
        return score(b) - score(a);
      });
      out.push({
        id: `card_${conflictKey}`,
        dedupeKey: conflictKey,
        family: 'meeting_prep',
        tier: 'P1_TIMELY_ACTION',
        createdAtMs: nowMs,
        expiresAtMs: nowMs + 90_000,
        eyebrow: `CONFLICT IN ${minsTo}M`,
        headline: `${truncate(ranked[0].title, 14)} / ${truncate(ranked[1].title, 14)}`,
        detail: `${ranked[0].isExternal ? 'External' : 'Internal'} priority`,
        actions: [
          { id: 'brief', label: 'Brief', command: 'open_meeting_brief', meta: { eventId: ranked[0].id } },
          { id: 'dismiss', label: 'Dismiss', command: 'dismiss' },
        ],
        triggerConfidence: 0.92,
        domainSignal: 0.9,
      });
      return out;
    }
  }

  // EC-24 & EC-25: In-person distance/ETA vs virtual meeting prep
  const ev = first;
  const minsToStart = (ev.startMs - nowMs) / 60_000;
  const virtual = isVirtualEvent(ev);
  const hasGeo = ev.lat !== undefined && ev.lon !== undefined && currentLatLon !== null;
  const distM = hasGeo
    ? haversineMeters(currentLatLon!.lat, currentLatLon!.lon, ev.lat!, ev.lon!)
    : 0;
  const isInPersonFar = !virtual && hasGeo && distM > 400;

  if (isInPersonFar) {
    const walkEtaMin = Math.round(distM / 1.35 / 60);
    const lateByMin = Math.round(walkEtaMin - minsToStart);
    const shouldLeaveWindow = minsToStart <= walkEtaMin + 10;

    if (shouldLeaveWindow && !state.presentedEventIds.has(`eta_${ev.id}`)) {
      state.presentedEventIds.add(`eta_${ev.id}`);
      const isLate = lateByMin >= 3;
      out.push({
        id: `card_eta_${ev.id}`,
        dedupeKey: `eta_${ev.id}`,
        family: 'commute_eta',
        tier: 'P1_TIMELY_ACTION',
        createdAtMs: nowMs,
        expiresAtMs: nowMs + 90_000,
        eyebrow: isLate ? `RUNNING ${lateByMin}M LATE` : `LEAVE FOR MEETING`,
        headline: truncate(ev.title, 28),
        detail: `${walkEtaMin}m walk · ${truncate(ev.locationText ?? 'In person', 18)}`,
        actions: [
          { id: 'nav', label: 'Start Nav', command: 'start_walk_nav', meta: { eventId: ev.id, label: ev.title } },
          { id: 'dismiss', label: 'Dismiss', command: 'dismiss' },
        ],
        triggerConfidence: ev.status === 'tentative' ? 0.55 : 0.95,
        domainSignal: isLate ? 0.95 : 0.75,
      });
      return out;
    }
  }

  // Virtual or local meeting prep
  const leadMin = ev.isExternal ? 10 : 5;
  // EC-23: Back-to-back call -> suppress T-10m, allow ultra-minimal T-2m cue
  if (ws.calendar.inActiveMeeting) {
    if (minsToStart <= 2.2 && !state.presentedEventIds.has(`b2b_${ev.id}`)) {
      state.presentedEventIds.add(`b2b_${ev.id}`);
      out.push({
        id: `card_b2b_${ev.id}`,
        dedupeKey: `b2b_${ev.id}`,
        family: 'meeting_prep',
        tier: 'P1_TIMELY_ACTION',
        createdAtMs: nowMs,
        expiresAtMs: nowMs + 45_000,
        eyebrow: 'NEXT IN 2M',
        headline: truncate(ev.title, 28),
        detail: ev.aiBrief ? truncate(ev.aiBrief, 34) : `${ev.attendees.slice(0, 2).join(', ') || 'Call'}`,
        actions: [
          { id: 'brief', label: 'Open Brief', command: 'open_meeting_brief', meta: { eventId: ev.id } },
          { id: 'dismiss', label: 'Got it', command: 'dismiss' },
        ],
        triggerConfidence: 0.92,
        domainSignal: ev.isExternal ? 0.9 : 0.65,
      });
    }
    return out;
  }

  if (minsToStart <= leadMin && !state.presentedEventIds.has(`prep_${ev.id}`)) {
    state.presentedEventIds.add(`prep_${ev.id}`);
    const attendees = ev.attendees.slice(0, 2).join(', ');
    out.push({
      id: `card_prep_${ev.id}`,
      dedupeKey: `prep_${ev.id}`,
      family: 'meeting_prep',
      tier: 'P1_TIMELY_ACTION',
      createdAtMs: nowMs,
      expiresAtMs: nowMs + 90_000,
      eyebrow: `IN ${Math.max(1, Math.round(minsToStart))}M · ${ev.isExternal ? 'EXTERNAL' : 'SYNC'}`,
      headline: truncate(ev.title, 28),
      detail: ev.aiBrief
        ? truncate(ev.aiBrief, 34)
        : truncate(attendees || (virtual ? 'Virtual call' : ev.locationText ?? 'Meeting'), 34),
      actions: [
        { id: 'brief', label: 'Prep Brief', command: 'open_meeting_brief', meta: { eventId: ev.id } },
        { id: 'dismiss', label: 'Dismiss', command: 'dismiss' },
      ],
      triggerConfidence: ev.status === 'tentative' ? 0.5 : 0.95,
      domainSignal: ev.isExternal ? 0.92 : 0.55,
    });
  }

  return out;
}

export function evaluateWeatherTrigger(params: {
  ws: WorldState;
  state: TriggerState;
  nowMs: number;
}): CardCandidate | null {
  const { ws, state, nowMs } = params;
  const { precipNext15mMmPerHr, precipDeltaMmPerHr, rainStartsInMin } = ws.weather;
  if (precipNext15mMmPerHr < 1.2 || precipDeltaMmPerHr < 1.0) return null;
  if (nowMs - state.lastWeatherAlertAtMs < 45 * 60_000 && precipDeltaMmPerHr < 3.0) return null;

  // EC-16: Sudden heavy rain outdoors promotes to P1 with high contrast
  const heavyOutdoor = ws.motion.outdoorWalkActive && precipNext15mMmPerHr >= 2.5 && precipDeltaMmPerHr >= 2.0;
  state.lastWeatherAlertAtMs = nowMs;

  const eta = rainStartsInMin !== null && rainStartsInMin > 0 ? `in ${rainStartsInMin}m` : 'now';
  return {
    id: `card_weather_${nowMs}`,
    dedupeKey: 'weather_rain_onset',
    family: 'weather_shift',
    tier: heavyOutdoor ? 'P1_TIMELY_ACTION' : 'P2_AMBIENT_GLANCE',
    createdAtMs: nowMs,
    expiresAtMs: nowMs + 60_000,
    eyebrow: heavyOutdoor ? 'RAIN ALERT' : 'WEATHER SHIFT',
    headline: `Rain ${eta} · ${precipNext15mMmPerHr.toFixed(1)} mm/h`,
    detail: ws.weather.tempC !== null ? `${Math.round(ws.weather.tempC)}C · ${ws.weather.condition ?? 'Wet'}` : 'Grab umbrella',
    actions: [{ id: 'dismiss', label: 'Noted', command: 'dismiss' }],
    triggerConfidence: 0.9,
    domainSignal: Math.min(1, precipNext15mMmPerHr / 4.0),
  };
}

export function evaluatePlaceArrivalTrigger(params: {
  ws: WorldState;
  state: TriggerState;
  nowMs: number;
}): CardCandidate | null {
  const { ws, state, nowMs } = params;
  const pid = ws.place.currentPlaceId;
  if (!pid || !ws.place.currentPlaceLabel) return null;
  if (pid === state.lastPlaceArrivalId) return null;

  state.lastPlaceArrivalId = pid;
  const isNew = ws.place.visitCount <= 2 || ws.isTravelMode;
  if (!isNew && ws.place.currentPlaceCategory === 'HOME') return null;

  return {
    id: `card_arrival_${pid}_${nowMs}`,
    dedupeKey: `arrival_${pid}`,
    family: 'place_arrival',
    tier: 'P2_AMBIENT_GLANCE',
    createdAtMs: nowMs,
    expiresAtMs: nowMs + 30_000,
    eyebrow: isNew ? 'NEW SPOT' : 'ARRIVED',
    headline: truncate(ws.place.currentPlaceLabel, 28),
    detail: ws.isTravelMode ? 'Travel mode · Saved to map' : `Visit #${ws.place.visitCount}`,
    actions: [{ id: 'dismiss', label: 'Got it', command: 'dismiss' }],
    triggerConfidence: 0.85,
    domainSignal: isNew ? 0.9 : 0.3,
  };
}

export function evaluateFocusNudgeTrigger(params: {
  ws: WorldState;
  state: TriggerState;
  nowMs: number;
}): CardCandidate | null {
  const { ws, state, nowMs } = params;
  // Trigger only at a natural desk breakpoint after >= 90 min of DEEP_WORK
  if (ws.dominantSituation !== 'DEEP_WORK' || ws.situationDwellMs < 90 * 60_000) return null;
  if (ws.breakpointScore < 0.5) return null;
  if (nowMs - state.lastDeskNudgeAtMs < 60 * 60_000) return null;

  state.lastDeskNudgeAtMs = nowMs;
  const hrs = (ws.situationDwellMs / 3_600_000).toFixed(1);
  return {
    id: `card_focus_${nowMs}`,
    dedupeKey: 'focus_break_nudge',
    family: 'focus_nudge',
    tier: 'P2_AMBIENT_GLANCE',
    createdAtMs: nowMs,
    expiresAtMs: nowMs + 30_000,
    eyebrow: 'BREAKPOINT · FOCUS',
    headline: `${hrs}h deep focus block`,
    detail: 'Stretch or grab water',
    actions: [{ id: 'dismiss', label: 'Got it', command: 'dismiss' }],
    triggerConfidence: 0.8,
    domainSignal: Math.min(1, ws.situationDwellMs / (2 * 3_600_000)),
  };
}

function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, Math.max(1, max - 1))}…`;
}
