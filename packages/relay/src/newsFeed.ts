/**
 * Live News Briefing fetcher for ContextOS Relay (`GET /api/news`).
 *
 * Pulls concise, glance-friendly world + tech headlines from zero-key public feeds
 * (Hacker News Front Page JSON + BBC World RSS + ABC News Australia RSS) with a
 * 5-minute in-memory cache, strict 3.5s per-source timeout, and clean offline fallback.
 */

export interface NewsHeadlineItem {
  id: string;
  title: string;
  summary: string;
  source: string;
  category: 'world' | 'tech' | 'local';
  publishedAtMs: number;
  url?: string;
}

export interface NewsFeedSnapshot {
  items: NewsHeadlineItem[];
  fetchedAtMs: number;
  live: boolean;
}

const CACHE_TTL_MS = 5 * 60 * 1_000;
const FETCH_TIMEOUT_MS = 3_500;

const FALLBACK_NEWS: NewsHeadlineItem[] = [
  {
    id: 'fallback_1',
    title: 'Wearable AI shifts toward glanceable ambient HUDs',
    summary: 'Micro-LED smart glasses are moving from manual app grids toward passive context-aware micro-cards.',
    source: 'Tech Brief',
    category: 'tech',
    publishedAtMs: Date.now(),
  },
  {
    id: 'fallback_2',
    title: 'On-device tiny models slash mobile latency below 50ms',
    summary: 'Local inference lets phones classify walking, music, and desk focus without cloud round-trips.',
    source: 'AI Digest',
    category: 'tech',
    publishedAtMs: Date.now(),
  },
  {
    id: 'fallback_3',
    title: 'Global markets steady ahead of central bank rate decisions',
    summary: 'Equities traded in narrow ranges across Asia-Pacific and Europe as traders awaited guidance.',
    source: 'World Wire',
    category: 'world',
    publishedAtMs: Date.now(),
  },
  {
    id: 'fallback_4',
    title: 'Connect Relay over Tailscale for live RSS & HN headlines',
    summary: 'Once reachable, ContextOS Relay refreshes World, Australia, and Hacker News briefs every 10 minutes.',
    source: 'ContextOS',
    category: 'local',
    publishedAtMs: Date.now(),
  },
];

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRssItems(
  xml: string,
  source: string,
  category: NewsHeadlineItem['category'],
  maxCount: number,
): NewsHeadlineItem[] {
  const out: NewsHeadlineItem[] = [];
  const itemMatches = xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi);
  let idx = 0;

  for (const match of itemMatches) {
    if (out.length >= maxCount) break;
    const block = match[1] ?? '';
    const titleRaw = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '';
    const descRaw = block.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i)?.[1] ?? '';
    const linkRaw = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i)?.[1] ?? '';
    const pubRaw = block.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1] ?? '';

    const title = decodeXmlEntities(titleRaw);
    if (!title || title.length < 6) continue;
    const summary = decodeXmlEntities(descRaw) || title;
    const parsedDate = pubRaw ? Date.parse(decodeXmlEntities(pubRaw)) : NaN;

    out.push({
      id: `${source.toLowerCase().replace(/\W+/g, '_')}_${++idx}`,
      title,
      summary: summary.slice(0, 260),
      source,
      category,
      publishedAtMs: Number.isFinite(parsedDate) ? parsedDate : Date.now(),
      url: decodeXmlEntities(linkRaw) || undefined,
    });
  }
  return out;
}

async function fetchWithTimeout(url: string, timeoutMs = FETCH_TIMEOUT_MS): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'ContextOS-Relay/1.0 (EvenG2-NewsBrief)',
        Accept: 'application/json, application/rss+xml, application/xml, text/xml;q=0.9',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchHackerNews(maxCount: number): Promise<NewsHeadlineItem[]> {
  try {
    const res = await fetchWithTimeout(
      `https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=${maxCount}`,
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      hits?: Array<{
        objectID?: string;
        title?: string;
        url?: string;
        points?: number;
        num_comments?: number;
        created_at_i?: number;
      }>;
    };
    const out: NewsHeadlineItem[] = [];
    for (const hit of data.hits ?? []) {
      const title = (hit.title ?? '').trim();
      if (!title) continue;
      const pts = hit.points ?? 0;
      const comments = hit.num_comments ?? 0;
      out.push({
        id: `hn_${hit.objectID ?? out.length + 1}`,
        title,
        summary: `${pts} pts · ${comments} comments on Hacker News`,
        source: 'HN',
        category: 'tech',
        publishedAtMs: hit.created_at_i ? hit.created_at_i * 1000 : Date.now(),
        url: hit.url || undefined,
      });
      if (out.length >= maxCount) break;
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchRssFeed(
  url: string,
  source: string,
  category: NewsHeadlineItem['category'],
  maxCount: number,
): Promise<NewsHeadlineItem[]> {
  try {
    const res = await fetchWithTimeout(url);
    if (!res.ok) return [];
    const xml = await res.text();
    return parseRssItems(xml, source, category, maxCount);
  } catch {
    return [];
  }
}

export class NewsFeedService {
  private cache: NewsFeedSnapshot | null = null;
  private inflight: Promise<NewsFeedSnapshot> | null = null;

  async getHeadlines(forceRefresh = false, nowMs = Date.now()): Promise<NewsFeedSnapshot> {
    if (!forceRefresh && this.cache && nowMs - this.cache.fetchedAtMs < CACHE_TTL_MS) {
      return this.cache;
    }
    if (this.inflight) return this.inflight;

    this.inflight = this.refresh(nowMs).finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async refresh(nowMs: number): Promise<NewsFeedSnapshot> {
    const [abcAu, bbcWorld, hnTech] = await Promise.all([
      fetchRssFeed('https://www.abc.net.au/news/feed/51120/rss.xml', 'ABC AU', 'local', 4),
      fetchRssFeed('https://feeds.bbci.co.uk/news/world/rss.xml', 'BBC World', 'world', 4),
      fetchHackerNews(4),
    ]);

    // Interleave local, world, and tech so the G2 top news feels crisp and varied
    const combined: NewsHeadlineItem[] = [];
    const maxLen = Math.max(abcAu.length, bbcWorld.length, hnTech.length);
    const seen = new Set<string>();

    for (let i = 0; i < maxLen; i++) {
      for (const list of [abcAu, bbcWorld, hnTech]) {
        const item = list[i];
        if (!item) continue;
        const key = item.title.toLowerCase().slice(0, 48);
        if (seen.has(key)) continue;
        seen.add(key);
        combined.push(item);
      }
    }

    if (combined.length > 0) {
      this.cache = {
        items: combined.slice(0, 10),
        fetchedAtMs: nowMs,
        live: true,
      };
      return this.cache;
    }

    if (this.cache) return this.cache;

    return {
      items: FALLBACK_NEWS.map((item) => ({ ...item, publishedAtMs: nowMs })),
      fetchedAtMs: nowMs,
      live: false,
    };
  }
}
