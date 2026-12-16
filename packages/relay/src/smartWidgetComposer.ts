/**
 * Multi-Signal Even-Native Dashboard Widget Composer for Even OS 2.5.0 (`352×288` Card & `576×288` Expanded).
 *
 * Combines 2 crisp top optical icon cards (`tileLeft` = T3 Ring Card, `tileRight` = Weather/Rain/Music/Nav Icon)
 * with pixel-fitted native text blocks showing REAL details (active thread names, recently completed threads,
 * Now Playing track, Rain ETA, AI Usage) above a dedicated Even News & X/Twitter bottom feed section.
 * Never wastes the screen on a single card and never prints fake "Tap to open" prompts inside widgets.
 */
import type { UnifiedSelectionResult, WorldState } from '@contextos/core';
import type { UniversalFeedSnapshot } from './feedEngine.js';
import { fitBlock, fitTitleWithTail, fitWidth } from './g2Font.js';
import type { NewsFeedSnapshot } from './newsFeed.js';
import type { SocialFeedSnapshot } from './socialFeed.js';
import type { T3BridgeSnapshot } from './t3Bridge.js';
import type { WeatherFeedSnapshot } from './weatherFeed.js';
import { renderWidgetIconTiles } from './widgetGraphics.js';

export interface SmartWidgetInput {
  nowMs: number;
  worldState: WorldState;
  deck: UnifiedSelectionResult;
  t3: T3BridgeSnapshot;
  weather: WeatherFeedSnapshot | null;
  news: NewsFeedSnapshot | null;
  social: SocialFeedSnapshot | null;
  unifiedFeed?: UniversalFeedSnapshot | null;
  incomingMessages: Array<{ sender: string; body: string; repliedAtMs?: number; receivedAtMs: number }>;
  activeAlertSummary?: { service: string; host?: string; metric?: string; severity?: string } | null;
}

export interface SmartWidgetFields {
  // v2.3 Even-2.5.0-Spec-Compliant Icon-Bento Dashboard Widget fields (`84×84` icons + native firmware text)
  tileLeft: string;
  leftMeta: string;
  tileRight: string;
  rightMeta: string;
  activeDetails: string;
  newsFeed: string;
  wideStatus: string;
  wideBody: string;
  // Backwards-compatible text fields
  header: string;
  primary: string;
  feeds: string;
  footer: string;
  wideHeader: string;
  widePrimary: string;
  wideFeeds: string;
  wideFooter: string;
}

// Full borderless text container widths matching `widget/layout.json` (zero wasted blank right margin!)
const CARD_W = 350; // inside 352px card (`borderWidth: 0, padding: 0`)
const WIDE_W = 574; // inside 576px expanded card (`borderWidth: 0, padding: 0`)
const META_LEFT_W = 82; // beside 84×84 tileLeft on Card (fits cleanly in 112px on Expanded too)
const META_RIGHT_W = 84; // beside 84×84 tileRight on Card (fits cleanly in 104px on Expanded too)
const WIDE_SIDE_W = 158; // inside 160px top-right expanded status block

function cleanArtistName(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\s*-\s*Topic$/i, '').trim();
}

function compactSourceTag(raw: string): string {
  if (raw === 'ABC AU') return 'ABC';
  if (raw === 'BBC World') return 'BBC';
  return raw.trim().slice(0, 10);
}

function formatClock24(nowMs: number): string {
  const d = new Date(nowMs);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function composeSections(input: SmartWidgetInput, widthPx: number, wide: boolean): {
  header: string;
  activeRows: string[];
  feedRows: string[];
  footer: string;
} {
  const { nowMs, worldState: ws, t3, weather, news, social, incomingMessages, activeAlertSummary } = input;
  const clock = formatClock24(nowMs);
  const w = weather?.payload ?? (ws.weather.tempC !== null
    ? {
        tempC: ws.weather.tempC,
        condition: ws.weather.condition ?? 'Clear',
        precipMmPerHr: ws.weather.precipNext15mMmPerHr,
        precipNext15mMmPerHr: ws.weather.precipNext15mMmPerHr,
        precipDeltaMmPerHr: ws.weather.precipDeltaMmPerHr,
        rainStartsInMin: ws.weather.rainStartsInMin,
      }
    : null);
  const tempStr = w ? `${Math.round(w.tempC)}° ${w.condition}` : '';
  const rainIn = w?.rainStartsInMin ?? null;
  const rainProb = weather?.precipProbNextHrPct ?? null;
  const isRainingNow = Boolean(w && w.precipMmPerHr >= 0.3);
  const rainSoon = !isRainingNow && rainIn !== null && rainIn > 0 && rainIn <= 60;
  const media = ws.media;
  const musicPlaying = Boolean(media.isPlaying && media.title);
  const nextMeetingMin =
    ws.calendar.nextMeetingStartsInSec !== null ? Math.round(ws.calendar.nextMeetingStartsInSec / 60) : null;

  const headParts: string[] = [clock];
  if (isRainingNow) headParts.push(`${Math.round(w!.tempC)}° Rain`);
  else if (rainSoon) headParts.push(`${Math.round(w!.tempC)}° Rain ${rainIn}m`);
  else if (tempStr) headParts.push(tempStr);
  if (musicPlaying) headParts.push(`♪ ${media.title}`);
  const header = fitWidth(headParts.join(' · '), widthPx);

  // ── ACTIVE CONTEXT DETAILS (REAL thread names, recently completed, music, rain, alerts) ──
  const activeRows: string[] = [];

  if (activeAlertSummary) {
    activeRows.push(
      fitTitleWithTail(
        `! ${activeAlertSummary.service}${activeAlertSummary.host ? ` @ ${activeAlertSummary.host}` : ''}`,
        activeAlertSummary.severity === 'critical' ? 'CRIT' : 'ALERT',
        widthPx,
      ),
    );
  }
  const freshMsg = incomingMessages.find(
    (m) => !m.repliedAtMs && nowMs - m.receivedAtMs <= 15 * 60_000,
  );
  if (freshMsg) {
    activeRows.push(`@ ${freshMsg.sender}: ${freshMsg.body}`);
  }
  if (musicPlaying) {
    const cleanArtist = cleanArtistName(media.artist);
    const trackLine = cleanArtist ? `${media.title} - ${cleanArtist}` : media.title!;
    activeRows.push(`♪ ${trackLine}`);
  }
  if (rainSoon) {
    activeRows.push(`Rain in ${rainIn}m${rainProb ? ` (${rainProb}%)` : ''} · ${tempStr}`);
  } else if (isRainingNow) {
    activeRows.push(`Raining now (${w!.precipMmPerHr.toFixed(1)}mm/h) · ${Math.round(w!.tempC)}°`);
  }

  // Real T3 waiting threads (exact title + what it wants)
  const asking = t3.threads.filter((th) => th.status === 'ask' || th.status === 'failed');
  for (const th of asking.slice(0, 2)) {
    activeRows.push(fitTitleWithTail(`${th.status === 'failed' ? '×' : '★'} ${th.title}`, th.wants, widthPx));
  }

  // Real T3 running threads (exact title + elapsed)
  const running = t3.threads.filter((th) => th.status === 'run');
  for (const th of running.slice(0, wide ? 2 : 1)) {
    activeRows.push(fitTitleWithTail(`▶ ${th.title}`, th.elapsedLabel || 'active', widthPx));
  }

  // Recently completed T3 thread (user specifically asked for this!)
  const doneList = t3.recentlyCompleted ?? t3.threads.filter((th) => th.status === 'done');
  if (doneList.length > 0 && activeRows.length < 3) {
    const done = doneList[0]!;
    activeRows.push(fitTitleWithTail(`√ ${done.title}`, `done ${done.elapsedLabel}`, widthPx));
  }

  // Upcoming calendar event
  if (ws.calendar.nextMeetingTitle && nextMeetingMin !== null && nextMeetingMin >= -5 && nextMeetingMin <= 60) {
    activeRows.push(
      fitTitleWithTail(ws.calendar.nextMeetingTitle, nextMeetingMin <= 0 ? 'NOW' : `in ${nextMeetingMin}m`, widthPx),
    );
  }

  // Compact AI usage meters when room remains
  if (activeRows.length < 3 && t3.usage.length > 0) {
    const mStr = t3.usage
      .slice(0, 3)
      .map((m) => `${wide ? m.provider : m.provider.slice(0, 3)} ${m.usedPercent}%`)
      .join(' · ');
    activeRows.push(`AI  ${mStr}`);
  }

  if (activeRows.length === 0) {
    activeRows.push(tempStr ? `${tempStr} · HomeLab OK` : 'All quiet · HomeLab OK');
  }

  // ── BOTTOM EVEN NEWS, CUSTOM RSS & X/SOCIAL FEED SECTION (Full Edge-to-Edge Lines, 5-Min Rotation) ──
  const feedRows: string[] = [];
  const unified = input.unifiedFeed;
  const rotationMinutes = Math.max(1, unified?.rotationMinutes ?? 5);
  const tick = Math.floor(nowMs / (rotationMinutes * 60_000));

  const pickRotating = <T,>(arr: T[], count: number, offset: number): T[] => {
    if (arr.length <= count) return arr;
    const start = (tick + offset) % arr.length;
    const out: T[] = [];
    for (let i = 0; i < count; i++) out.push(arr[(start + i) % arr.length]!);
    return out;
  };

  if (unified && unified.items.length > 0) {
    const newsPool = unified.newsItems;
    const socialPool = unified.socialItems;
    const wantSocial = socialPool.length > 0 ? (newsPool.length > 0 ? 1 : 3) : 0;
    const wantNews = 3 - wantSocial;

    for (const item of pickRotating(newsPool, wantNews, 0)) {
      const tag = compactSourceTag(item.sourceLabel);
      feedRows.push(`${tag} ${item.title}`);
    }
    for (const post of pickRotating(socialPool, wantSocial, 1)) {
      const badge =
        post.kind === 'x_handle' || post.kind === 'x_query' || post.kind === 'x_list'
          ? 'X'
          : post.kind === 'bluesky'
            ? 'BSKY'
            : post.kind === 'mastodon'
              ? 'MAST'
              : compactSourceTag(post.sourceLabel);
      const handle = post.handle ? (wide ? post.handle : post.handle.slice(0, 11)) : '';
      feedRows.push(handle ? `${badge} ${handle} ${post.title}` : `${badge} ${post.title}`);
    }
  } else {
    const newsItems = news?.items ?? [];
    const socialItems = social?.items ?? [];
    const wantNews = socialItems.length > 0 ? 2 : 3;
    const wantSocial = newsItems.length > 0 ? 1 : 3;

    for (const item of pickRotating(newsItems, wantNews, 0)) {
      const src = compactSourceTag(item.source);
      feedRows.push(`${src} ${item.title}`);
    }
    for (const post of pickRotating(socialItems, wantSocial, 1)) {
      const badge = post.platform === 'x' ? 'X' : post.platform === 'bluesky' ? 'BSKY' : 'DEV';
      const handle = wide ? post.handle : post.handle.slice(0, 11);
      feedRows.push(`${badge} ${handle} ${post.text}`);
    }
  }
  if (feedRows.length === 0) {
    feedRows.push('News, RSS & X feed syncing...');
  }

  const newsCount = unified ? unified.newsItems.length : (news?.items.length ?? 0);
  const socialCount = unified ? unified.socialItems.length : (social?.items.length ?? 0);
  const footParts: string[] = [];
  if (t3.connected) {
    footParts.push(
      t3.counts.ask > 0
        ? `T3 ★${t3.counts.ask} ▶${t3.counts.run}`
        : `T3 ▶${t3.counts.run}${t3.counts.done ? ` √${t3.counts.done}` : ''}`,
    );
  }
  if (newsCount > 0) footParts.push(`Feed ${rotationMinutes}m`);
  if (socialCount > 0) footParts.push(`X ${socialCount}`);
  footParts.push(clock);

  return { header, activeRows, feedRows, footer: fitWidth(footParts.join(' · '), widthPx) };
}

export function composeSmartWidget(input: SmartWidgetInput): SmartWidgetFields {
  const { nowMs, worldState: ws, t3, weather, activeAlertSummary } = input;
  const card = composeSections(input, CARD_W, false);
  const wide = composeSections(input, WIDE_W, true);

  const w = weather?.payload ?? (ws.weather.tempC !== null
    ? {
        tempC: ws.weather.tempC,
        condition: ws.weather.condition ?? 'Clear',
        precipMmPerHr: ws.weather.precipNext15mMmPerHr,
        rainStartsInMin: ws.weather.rainStartsInMin,
      }
    : null);
  const hour = new Date(nowMs).getHours();
  const isNight = hour >= 19 || hour < 6;
  const isRainingNow = Boolean(w && w.precipMmPerHr >= 0.3);
  const media = ws.media;
  const musicProgress =
    media.durationSec > 0 ? Math.max(0.05, Math.min(1, media.elapsedSec / media.durationSec)) : 0.45;
  const nextPlace = ws.place.predictedNextPlaces[0];

  const { tileLeftBase64, tileRightBase64 } = renderWidgetIconTiles({
    askCount: t3.counts.ask,
    runCount: t3.counts.run,
    doneCount: t3.counts.done ?? (t3.recentlyCompleted?.length ?? 0),
    t3Connected: t3.connected,
    musicPlaying: Boolean(media.isPlaying && media.title),
    musicTitle: media.title ?? null,
    musicProgress,
    tempC: w?.tempC ?? null,
    condition: w?.condition ?? 'Clear',
    rainInMin: w?.rainStartsInMin ?? null,
    isRainingNow,
    isNight,
    hasUrgentAlert: Boolean(activeAlertSummary),
    alertLabel: activeAlertSummary?.service,
    walking: ws.motion.outdoorWalkActive,
    navLabel: nextPlace?.label,
  });

  // Native firmware text beside tileLeft (84×84 T3 Ring) -> 3 lines × 28px = 84px
  const doneCount = t3.counts.done ?? (t3.recentlyCompleted?.length ?? 0);
  const leftMetaLines: string[] = t3.counts.ask > 0
    ? [`★ ${t3.counts.ask} ask`, `▶ ${t3.counts.run} run`, 'T3 Code']
    : t3.counts.run > 0
      ? [`${t3.counts.run} active`, doneCount > 0 ? `${doneCount} done` : 'T3 live', 'T3 Code']
      : [doneCount > 0 ? `${doneCount} done` : 'Quiet', t3.connected ? 'T3 live' : 'Offline', 'T3 Code'];

  // Native firmware text beside tileRight (84×84 Context Icon) -> 3 lines × 28px = 84px
  const rainSoon = !isRainingNow && w?.rainStartsInMin !== null && w?.rainStartsInMin !== undefined && w.rainStartsInMin > 0 && w.rainStartsInMin <= 60;
  const rainProb = weather?.precipProbNextHrPct ?? null;
  let rightMetaLines: string[];
  if (activeAlertSummary) {
    rightMetaLines = ['! Alert', activeAlertSummary.service, activeAlertSummary.host ?? 'Lab'];
  } else if (isRainingNow || rainSoon) {
    rightMetaLines = [
      w ? `${Math.round(w.tempC)}°` : 'Rain',
      isRainingNow ? 'Rain now' : `Rain ${w!.rainStartsInMin}m`,
      rainProb ? `${rainProb}%` : 'Umbrella',
    ];
  } else if (media.isPlaying && media.title) {
    rightMetaLines = ['♪ Playing', media.title, cleanArtistName(media.artist) || 'Music'];
  } else if (ws.motion.outdoorWalkActive) {
    rightMetaLines = ['↗ Walk', nextPlace?.label ?? 'Route', w ? `${Math.round(w.tempC)}°` : 'Live'];
  } else {
    rightMetaLines = [
      w ? `${Math.round(w.tempC)}°` : 'Live',
      w?.condition ?? 'Clear',
      formatClock24(nowMs),
    ];
  }

  // Expanded top-right status card (Clock · Music/Weather · AI Usage)
  const clock = formatClock24(nowMs);
  const wideSideLines: string[] = [
    `${clock} · ${w ? `${Math.round(w.tempC)}°` : 'Live'}`,
  ];
  if (media.isPlaying && media.title) {
    wideSideLines.push(`♪ ${media.title}`);
  } else if (w?.rainStartsInMin && w.rainStartsInMin <= 60) {
    wideSideLines.push(`Rain in ${w.rainStartsInMin}m`);
  } else if (ws.continuity.activeHostName) {
    wideSideLines.push(ws.continuity.activeHostName);
  }
  if (t3.usage.length > 0) {
    wideSideLines.push(
      t3.usage
        .slice(0, 2)
        .map((m) => `${m.provider.slice(0, 3)} ${m.usedPercent}%`)
        .join(' · '),
    );
  }

  // Expanded full-width body (strictly <= 480 UTF-8 bytes so we NEVER exceed Even's 512B hardware limit!):
  // Top 3 Real Active Context Details + Bottom 3 Full-Width News/RSS/X Headlines + 1 Footer
  const wideBodyLines = [
    ...wide.activeRows.slice(0, 3),
    ...wide.feedRows.slice(0, 3),
    wide.footer,
  ];

  const leftMeta = fitBlock(leftMetaLines, 3, META_LEFT_W, 120);
  const rightMeta = fitBlock(rightMetaLines, 3, META_RIGHT_W, 120);
  const activeDetails = fitBlock(card.activeRows, 3, CARD_W, 380);
  const newsFeed = fitBlock(card.feedRows, 3, CARD_W, 380);

  return {
    tileLeft: tileLeftBase64,
    leftMeta,
    tileRight: tileRightBase64,
    rightMeta,
    activeDetails,
    newsFeed,
    wideStatus: fitBlock(wideSideLines, 3, WIDE_SIDE_W, 180),
    wideBody: fitBlock(wideBodyLines, 7, WIDE_W, 480),
    // Backwards-compatible fields
    header: card.header,
    primary: activeDetails,
    feeds: newsFeed,
    footer: card.footer,
    wideHeader: wide.header,
    widePrimary: fitBlock(wide.activeRows, 4, WIDE_W, 460),
    wideFeeds: fitBlock(wide.feedRows, 4, WIDE_W, 460),
    wideFooter: wide.footer,
  };
}
