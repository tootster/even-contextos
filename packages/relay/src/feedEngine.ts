/**
 * Universal Plug-Anything Feed Engine for ContextOS Relay.
 *
 * Lets any user hook up ANY feed into their Even G2 Dashboard & 60Hz Reader:
 *  - Any RSS 2.0, Atom 1.0, or JSON Feed 1.1 URL (news, Substack, blogs, podcasts, RSS.app, RSSHub, FreshRSS)
 *  - Plain website / blog / YouTube @handle URLs with automatic `<link rel="alternate">` RSS/Atom discovery
 *  - X / Twitter: Official X API v2 Bearer Token (`@handle`, live search query, List ID),
 *    optional self-hosted/custom RSSHub base URL, RSS.app/OpenRSS bridges, and `POST /api/webhooks/x`
 *  - Zero-key Bluesky handles, Mastodon `@user@instance`, Google News live topics,
 *    GitHub Repo Releases, Hacker News, Lobste.rs, and Reddit subreddits
 *  - OPML bulk import (Feedly / NetNewsWire / Reeder / Inoreader) + 1-tap Starter Packs
 *  - Configurable 5-minute refresh & 5-minute rotation cadence across all hooked-up sources
 */

export type FeedSourceKind =
  | 'rss'
  | 'x_handle'
  | 'x_query'
  | 'x_list'
  | 'bluesky'
  | 'mastodon'
  | 'google_news'
  | 'youtube'
  | 'github'
  | 'hackernews'
  | 'lobsters'
  | 'reddit';

export interface CustomFeedSource {
  id: string;
  kind: FeedSourceKind;
  /** Short badge shown on the G2 line, e.g. "ABC", "X @karpathy", "Verge", "YT MKBHD", "AI". */
  label: string;
  /** Feed URL, handle, topic query, repo slug, or list ID depending on `kind`. */
  target: string;
  category: 'news' | 'social' | 'tech' | 'custom';
  enabled: boolean;
  /** True for bundled starter feeds (still fully toggleable & removable). */
  builtin?: boolean;
}

export interface UniversalFeedConfig {
  sources: CustomFeedSource[];
  refreshMinutes: number;
  rotationMinutes: number;
  xBearerToken?: string;
  rssHubBaseUrl?: string;
}

export interface UnifiedFeedItem {
  id: string;
  sourceId: string;
  sourceLabel: string;
  kind: FeedSourceKind | 'webhook';
  category: 'news' | 'social' | 'tech' | 'custom';
  /** Short handle when social (e.g. `@karpathy`), optional for news/RSS. */
  handle?: string;
  author?: string;
  title: string;
  summary: string;
  publishedAtMs: number;
  url?: string;
}

export interface FeedSourceHealth {
  sourceId: string;
  label: string;
  kind: FeedSourceKind;
  enabled: boolean;
  itemCount: number;
  lastFetchedAtMs: number | null;
  lastError: string | null;
}

export interface UniversalFeedSnapshot {
  items: UnifiedFeedItem[];
  newsItems: UnifiedFeedItem[];
  socialItems: UnifiedFeedItem[];
  health: FeedSourceHealth[];
  fetchedAtMs: number;
  refreshMinutes: number;
  rotationMinutes: number;
  live: boolean;
}

export interface FeedPresetDefinition {
  id: string;
  name: string;
  description: string;
  sources: Array<Omit<CustomFeedSource, 'id' | 'enabled'>>;
}

export const DEFAULT_FEED_SOURCES: CustomFeedSource[] = [
  {
    id: 'builtin_abc_au',
    kind: 'rss',
    label: 'ABC',
    target: 'https://www.abc.net.au/news/feed/51120/rss.xml',
    category: 'news',
    enabled: true,
    builtin: true,
  },
  {
    id: 'builtin_bbc_world',
    kind: 'rss',
    label: 'BBC',
    target: 'https://feeds.bbci.co.uk/news/world/rss.xml',
    category: 'news',
    enabled: true,
    builtin: true,
  },
  {
    id: 'builtin_hn',
    kind: 'hackernews',
    label: 'HN',
    target: 'front_page',
    category: 'tech',
    enabled: true,
    builtin: true,
  },
  {
    id: 'builtin_bsky_verge',
    kind: 'bluesky',
    label: 'Verge',
    target: 'verge.bsky.social',
    category: 'social',
    enabled: true,
    builtin: true,
  },
  {
    id: 'builtin_lobsters',
    kind: 'lobsters',
    label: 'DEV',
    target: 'hottest',
    category: 'tech',
    enabled: true,
    builtin: true,
  },
];

export const FEED_PRESETS: FeedPresetDefinition[] = [
  {
    id: 'ai_tech',
    name: 'AI & Tech Builders',
    description: 'Hacker News, Simon Willison, Lobste.rs, Topic: AI Agents',
    sources: [
      { kind: 'hackernews', label: 'HN', target: 'front_page', category: 'tech' },
      { kind: 'rss', label: 'Willison', target: 'https://simonwillison.net/atom/everything/', category: 'tech' },
      { kind: 'google_news', label: 'AI', target: 'AI agents OR LLM', category: 'tech' },
      { kind: 'lobsters', label: 'DEV', target: 'hottest', category: 'tech' },
    ],
  },
  {
    id: 'x_builders',
    name: 'X / Twitter Tech Pack',
    description: '@karpathy, @sama, @EvenRealities (uses X Bearer Token or RSSHub)',
    sources: [
      { kind: 'x_handle', label: '@karpathy', target: 'karpathy', category: 'social' },
      { kind: 'x_handle', label: '@sama', target: 'sama', category: 'social' },
      { kind: 'x_handle', label: '@EvenRealities', target: 'EvenRealities', category: 'social' },
    ],
  },
  {
    id: 'au_world',
    name: 'AU & Global News',
    description: 'ABC Australia, BBC World, Google News Breaking',
    sources: [
      { kind: 'rss', label: 'ABC', target: 'https://www.abc.net.au/news/feed/51120/rss.xml', category: 'news' },
      { kind: 'rss', label: 'BBC', target: 'https://feeds.bbci.co.uk/news/world/rss.xml', category: 'news' },
      { kind: 'google_news', label: 'World', target: 'breaking world news', category: 'news' },
    ],
  },
  {
    id: 'wearables',
    name: 'Wearables & G2',
    description: 'Even Realities topic, Smart Glasses news, The Verge',
    sources: [
      { kind: 'google_news', label: 'G2', target: 'Even Realities OR smart glasses', category: 'tech' },
      { kind: 'rss', label: 'Verge', target: 'https://www.theverge.com/rss/index.xml', category: 'tech' },
    ],
  },
  {
    id: 'markets',
    name: 'Finance & Markets',
    description: 'ASX & Global Markets, Tech Earnings',
    sources: [
      { kind: 'google_news', label: 'MKT', target: 'ASX OR global stock market', category: 'news' },
      { kind: 'google_news', label: 'EARN', target: 'big tech earnings', category: 'news' },
    ],
  },
];

const FETCH_TIMEOUT_MS = 4_500;
const MAX_BODY_CHARS = 1_200_000;

function slugId(prefix: string, raw: string): string {
  const clean = raw
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);
  return `${prefix}_${clean || Math.random().toString(36).slice(2, 8)}`;
}

export function decodeFeedText(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&mdash;|&ndash;/gi, '-')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    })
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    })
    .replace(/https?:\/\/t\.co\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanXHandle(raw: string): string {
  return (
    raw
      .trim()
      .replace(/^x:/i, '')
      .replace(/^twitter:/i, '')
      .replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, '')
      .replace(/^@+/, '')
      .split(/[/?#]/)[0] ?? ''
  ).trim();
}

function shortHostLabel(urlStr: string): string {
  try {
    const host = new URL(urlStr).hostname.replace(/^www\./i, '');
    const first = host.split('.')[0] ?? host;
    if (first.length <= 10) return first.charAt(0).toUpperCase() + first.slice(1);
    return first.slice(0, 9);
  } catch {
    return 'RSS';
  }
}

async function fetchTextSafe(
  url: string,
  extraHeaders: Record<string, string> = {},
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<{ ok: boolean; status: number; contentType: string; text: string; finalUrl: string }> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'follow',
    headers: {
      'User-Agent': 'ContextOS-Relay/2.3 (+https://github.com/tootster/even-contextos)',
      Accept:
        'application/feed+json, application/json, application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.8',
      ...extraHeaders,
    },
  });
  const text = (await res.text()).slice(0, MAX_BODY_CHARS);
  return {
    ok: res.ok,
    status: res.status,
    contentType: res.headers.get('content-type') ?? '',
    text,
    finalUrl: res.url || url,
  };
}

/** Parses RSS 2.0, Atom 1.0, or JSON Feed 1.1 into normalized items. */
export function parseAnyFeedDocument(
  rawBody: string,
  source: CustomFeedSource,
  maxCount = 8,
  nowMs = Date.now(),
): UnifiedFeedItem[] {
  const trimmed = rawBody.trim();
  if (!trimmed) return [];

  // 1. JSON Feed 1.1 (`{ version: "https://jsonfeed.org/...", items: [...] }`)
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        title?: string;
        items?: Array<{
          id?: string;
          url?: string;
          title?: string;
          summary?: string;
          content_text?: string;
          content_html?: string;
          date_published?: string;
          date_modified?: string;
          authors?: Array<{ name?: string }>;
          author?: { name?: string };
        }>;
      };
      if (Array.isArray(parsed.items)) {
        const out: UnifiedFeedItem[] = [];
        for (const it of parsed.items.slice(0, maxCount)) {
          const title = decodeFeedText(it.title || it.content_text || it.summary || it.content_html || '');
          if (!title) continue;
          const summary = decodeFeedText(it.summary || it.content_text || it.content_html || title).slice(0, 320);
          const ts = Date.parse(it.date_published || it.date_modified || '');
          const author = it.authors?.[0]?.name || it.author?.name;
          out.push({
            id: `${source.id}_jf_${it.id ?? out.length}`,
            sourceId: source.id,
            sourceLabel: source.label,
            kind: source.kind,
            category: source.category,
            author,
            title: title.slice(0, 240),
            summary,
            publishedAtMs: Number.isFinite(ts) ? ts : nowMs,
            url: it.url,
          });
        }
        return out;
      }
    } catch {
      // fall through to XML parser
    }
  }

  const isXBridge =
    source.kind === 'x_handle' ||
    /x\.com|twitter\.com|nitter|rsshub|xcancel/i.test(source.target + trimmed.slice(0, 500));

  const out: UnifiedFeedItem[] = [];

  // 2. RSS 2.0 `<item>`
  const rssItems = [...trimmed.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)];
  for (const m of rssItems) {
    if (out.length >= maxCount) break;
    const block = m[1] ?? '';
    const titleRaw = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '';
    const descRaw = block.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i)?.[1] ?? '';
    const contentRaw = block.match(/<content:encoded\b[^>]*>([\s\S]*?)<\/content:encoded>/i)?.[1] ?? '';
    const linkRaw = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i)?.[1] ?? '';
    const creatorRaw =
      block.match(/<(?:dc:creator|author)\b[^>]*>([\s\S]*?)<\/(?:dc:creator|author)>/i)?.[1] ?? '';
    const pubRaw = block.match(/<(?:pubDate|dc:date)\b[^>]*>([\s\S]*?)<\/(?:pubDate|dc:date)>/i)?.[1] ?? '';

    const rawTitle = decodeFeedText(titleRaw);
    const rawDesc = decodeFeedText(descRaw || contentRaw);
    // Clean Google News trailing " - Publisher" suffix if already very long
    const title = (isXBridge && rawDesc.length > rawTitle.length + 12 ? rawDesc : rawTitle || rawDesc)
      .replace(/\s+-\s+Google News$/i, '')
      .trim();
    if (!title || title.length < 4) continue;

    const creator = decodeFeedText(creatorRaw);
    const ts = pubRaw ? Date.parse(decodeFeedText(pubRaw)) : NaN;
    const handle =
      source.kind === 'mastodon'
        ? source.target.startsWith('@')
          ? source.target.split('@')[1]
            ? `@${source.target.split('@')[1]}`
            : source.label
          : source.label
        : isXBridge && creator
          ? creator.startsWith('@')
            ? creator
            : `@${creator.replace(/\s+/g, '').slice(0, 18)}`
          : undefined;

    out.push({
      id: `${source.id}_r_${out.length}_${title.slice(0, 16)}`,
      sourceId: source.id,
      sourceLabel: isXBridge && source.label === 'RSS' ? 'X' : source.label,
      kind: isXBridge ? 'x_handle' : source.kind,
      category: isXBridge ? 'social' : source.category,
      handle,
      author: creator || source.label,
      title: title.slice(0, 240),
      summary: (rawDesc || title).slice(0, 320),
      publishedAtMs: Number.isFinite(ts) ? ts : nowMs,
      url: decodeFeedText(linkRaw) || undefined,
    });
  }
  if (out.length > 0) return out;

  // 3. Atom 1.0 `<entry>` (YouTube, GitHub Releases, Substack, Simon Willison, Reddit, etc.)
  const atomEntries = [...trimmed.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)];
  for (const m of atomEntries) {
    if (out.length >= maxCount) break;
    const block = m[1] ?? '';
    const titleRaw = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '';
    const summaryRaw =
      block.match(/<(?:summary|content|media:description)\b[^>]*>([\s\S]*?)<\/(?:summary|content|media:description)>/i)?.[1] ??
      '';
    const linkHref = block.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*\/?>/i)?.[1] ?? '';
    const authorRaw = block.match(/<name\b[^>]*>([\s\S]*?)<\/name>/i)?.[1] ?? '';
    const updatedRaw =
      block.match(/<(?:published|updated)\b[^>]*>([\s\S]*?)<\/(?:published|updated)>/i)?.[1] ?? '';

    const title = decodeFeedText(titleRaw);
    const summary = decodeFeedText(summaryRaw) || title;
    if (!title && !summary) continue;
    const ts = updatedRaw ? Date.parse(decodeFeedText(updatedRaw)) : NaN;
    const author = decodeFeedText(authorRaw) || source.label;

    out.push({
      id: `${source.id}_a_${out.length}_${(title || summary).slice(0, 16)}`,
      sourceId: source.id,
      sourceLabel: source.label,
      kind: source.kind,
      category: source.category,
      author,
      title: (title || summary).slice(0, 240),
      summary: summary.slice(0, 320),
      publishedAtMs: Number.isFinite(ts) ? ts : nowMs,
      url: linkHref || undefined,
    });
  }

  return out;
}

/** Parses OPML 1.0/2.0 XML into `CustomFeedSource[]` (Feedly, NetNewsWire, Reeder, Inoreader exports). */
export function parseOpmlFeeds(opmlXml: string): CustomFeedSource[] {
  const out: CustomFeedSource[] = [];
  const seen = new Set<string>();
  const matches = opmlXml.matchAll(/<outline\b([^>]+?)\/?>/gi);
  for (const m of matches) {
    const attrs = m[1] ?? '';
    const xmlUrl = attrs.match(/\bxmlUrl=["']([^"']+)["']/i)?.[1]?.trim();
    if (!xmlUrl || !/^https?:\/\//i.test(xmlUrl) || seen.has(xmlUrl)) continue;
    seen.add(xmlUrl);
    const titleAttr =
      attrs.match(/\btitle=["']([^"']+)["']/i)?.[1] ??
      attrs.match(/\btext=["']([^"']+)["']/i)?.[1] ??
      shortHostLabel(xmlUrl);
    const label = decodeFeedText(titleAttr).slice(0, 14) || shortHostLabel(xmlUrl);
    out.push({
      id: slugId('opml', xmlUrl),
      kind: 'rss',
      label,
      target: xmlUrl,
      category: /twitter|x\.com|nitter|rsshub|bsky|mastodon/i.test(xmlUrl) ? 'social' : 'news',
      enabled: true,
    });
  }
  return out;
}

/**
 * Discovers an RSS/Atom/JSON Feed URL from any plain webpage (blogs, news sites, Substack, YouTube `@channel`).
 */
export async function discoverFeedFromWebsite(
  pageUrl: string,
): Promise<{ feedUrl: string; detectedTitle?: string; kind: 'rss' | 'youtube' } | null> {
  try {
    const res = await fetchTextSafe(pageUrl);
    if (!res.ok) return null;
    const body = res.text;
    const base = res.finalUrl;

    // Already an XML RSS/Atom or JSON Feed!
    const trimmed = body.trim();
    if (
      /^<\?xml/i.test(trimmed) ||
      /<(rss|feed|rdf:RDF)\b/i.test(trimmed.slice(0, 1200)) ||
      (trimmed.startsWith('{') && trimmed.includes('"items"') && trimmed.includes('jsonfeed.org'))
    ) {
      const feedTitle = decodeFeedText(body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
      return {
        feedUrl: base,
        detectedTitle: feedTitle || undefined,
        kind: /youtube\.com\/feeds\/videos\.xml/i.test(base) ? 'youtube' : 'rss',
      };
    }

    // YouTube channel page (`youtube.com/@handle` or `/channel/UC...`)
    if (/youtube\.com/i.test(base)) {
      const ytLink = body.match(/https:\/\/www\.youtube\.com\/feeds\/videos\.xml\?channel_id=(UC[\w-]+)/i);
      const chanId = ytLink?.[1] ?? body.match(/"(?:externalId|channelId)":"(UC[\w-]+)"/)?.[1];
      if (chanId) {
        const title = decodeFeedText(body.match(/<title>([^<]+)<\/title>/i)?.[1] ?? '').replace(/\s*-\s*YouTube$/i, '');
        return {
          feedUrl: `https://www.youtube.com/feeds/videos.xml?channel_id=${chanId}`,
          detectedTitle: title || undefined,
          kind: 'youtube',
        };
      }
    }

    // Standard HTML `<link rel="alternate" type="application/rss+xml|atom+xml|feed+json" href="...">`
    const linkTags = [...body.matchAll(/<link\b([^>]+)>/gi)];
    for (const tag of linkTags) {
      const attrs = tag[1] ?? '';
      if (!/\brel=["'][^"']*alternate[^"']*["']/i.test(attrs)) continue;
      if (!/\btype=["'][^"']*(rss\+xml|atom\+xml|feed\+json|xml)[^"']*["']/i.test(attrs)) continue;
      const href = attrs.match(/\bhref=["']([^"']+)["']/i)?.[1];
      if (!href) continue;
      const resolved = new URL(href, base).toString();
      const title = attrs.match(/\btitle=["']([^"']+)["']/i)?.[1];
      return {
        feedUrl: resolved,
        detectedTitle: title ? decodeFeedText(title) : undefined,
        kind: 'rss',
      };
    }

    // Fallback: probe common paths (`/feed`, `/rss.xml`, `/atom.xml`, `/feed.json`)
    for (const suffix of ['/feed', '/rss.xml', '/atom.xml', '/feed.xml', '/rss', '/feed.json']) {
      try {
        const candidate = new URL(suffix, base).toString();
        const probe = await fetchTextSafe(candidate, {}, 2_500);
        if (
          probe.ok &&
          (/<(item|entry)\b/i.test(probe.text) ||
            (probe.text.trim().startsWith('{') && probe.text.includes('"items"')))
        ) {
          return { feedUrl: probe.finalUrl, kind: 'rss' };
        }
      } catch {
        // try next suffix
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Smart single-box parser: turns ANY user string (`@karpathy`, `topic:AI agents`,
 * `bsky:verge.bsky.social`, `@Gargron@mastodon.social`, `gh:oven-sh/bun`, `r/LocalLLaMA`,
 * `https://www.youtube.com/@mkbhd`, `https://simonwillison.net`, or any RSS/Atom/JSON URL)
 * into a live `CustomFeedSource`.
 */
export async function smartBuildFeedSource(
  rawInput: string,
  customLabel?: string,
): Promise<CustomFeedSource> {
  const input = rawInput.trim();
  if (!input) throw new Error('Enter a feed URL, @handle, topic, or site URL');

  const labelOverride = customLabel?.trim().slice(0, 14) || undefined;

  // 1. X / Twitter search query: `x:search:Even Realities`
  const xQueryMatch = input.match(/^(?:x|twitter):(?:search|q):(.+)$/i);
  if (xQueryMatch) {
    const q = xQueryMatch[1]!.trim();
    return {
      id: slugId('xq', q),
      kind: 'x_query',
      label: labelOverride || `X ${q.slice(0, 10)}`,
      target: q,
      category: 'social',
      enabled: true,
    };
  }

  // 2. X / Twitter List ID: `x:list:12345` or `https://x.com/i/lists/12345`
  const xListMatch =
    input.match(/^(?:x|twitter):list:(\d+)$/i) ?? input.match(/^https?:\/\/(?:x|twitter)\.com\/i\/lists\/(\d+)/i);
  if (xListMatch) {
    const listId = xListMatch[1]!;
    return {
      id: slugId('xlist', listId),
      kind: 'x_list',
      label: labelOverride || 'X List',
      target: listId,
      category: 'social',
      enabled: true,
    };
  }

  // 3. Google News live topic: `topic:AI agents` or `news:Sydney`
  const topicMatch = input.match(/^(?:topic|news|gnews):(.+)$/i);
  if (topicMatch) {
    const query = topicMatch[1]!.trim();
    const shortTopic = query.split(/\s+/).slice(0, 2).join(' ').slice(0, 12);
    return {
      id: slugId('topic', query),
      kind: 'google_news',
      label: labelOverride || shortTopic,
      target: query,
      category: 'news',
      enabled: true,
    };
  }

  // 4. Bluesky: `bsky:verge.bsky.social` or `https://bsky.app/profile/handle`
  const bskyMatch =
    input.match(/^(?:bsky|bluesky):@?([\w.-]+)$/i) ??
    input.match(/^https?:\/\/bsky\.app\/profile\/([\w.-]+)/i);
  if (bskyMatch) {
    const actor = bskyMatch[1]!;
    const short = actor.replace(/\.bsky\.social$/i, '').slice(0, 12);
    return {
      id: slugId('bsky', actor),
      kind: 'bluesky',
      label: labelOverride || `@${short}`,
      target: actor,
      category: 'social',
      enabled: true,
    };
  }

  // 5. Mastodon: `@user@instance.tld`
  const mastoMatch = input.match(/^@?([\w.-]+)@([\w.-]+\.[a-z]{2,})$/i);
  if (mastoMatch) {
    const user = mastoMatch[1]!;
    const host = mastoMatch[2]!;
    return {
      id: slugId('masto', `${user}_${host}`),
      kind: 'mastodon',
      label: labelOverride || `@${user.slice(0, 11)}`,
      target: `@${user}@${host}`,
      category: 'social',
      enabled: true,
    };
  }

  // 6. GitHub repo releases: `gh:owner/repo` or `https://github.com/owner/repo`
  const ghMatch =
    input.match(/^(?:gh|github):([\w.-]+\/[\w.-]+)$/i) ??
    input.match(/^https?:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\/releases(?:\.atom)?)?\/?$/i);
  if (ghMatch) {
    const repo = ghMatch[1]!;
    const shortRepo = repo.split('/')[1] ?? repo;
    return {
      id: slugId('gh', repo),
      kind: 'github',
      label: labelOverride || `GH ${shortRepo.slice(0, 9)}`,
      target: repo,
      category: 'tech',
      enabled: true,
    };
  }

  // 7. Reddit subreddit: `r/LocalLLaMA` or `https://reddit.com/r/LocalLLaMA`
  const redditMatch =
    input.match(/^r\/([a-zA-Z0-9_]+)$/i) ??
    input.match(/^https?:\/\/(?:www\.|old\.)?reddit\.com\/r\/([a-zA-Z0-9_]+)/i);
  if (redditMatch) {
    const sub = redditMatch[1]!;
    return {
      id: slugId('reddit', sub),
      kind: 'reddit',
      label: labelOverride || `r/${sub.slice(0, 10)}`,
      target: sub,
      category: 'social',
      enabled: true,
    };
  }

  // 8. X / Twitter handle: `@karpathy`, `x:@sama`, or `https://x.com/karpathy`
  const xHandleMatch =
    input.match(/^(?:x:|twitter:)?@([A-Za-z0-9_]{1,15})$/i) ??
    input.match(/^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/?$/i);
  if (xHandleMatch) {
    const handle = cleanXHandle(xHandleMatch[1]!);
    return {
      id: slugId('x', handle),
      kind: 'x_handle',
      label: labelOverride || `@${handle.slice(0, 12)}`,
      target: handle,
      category: 'social',
      enabled: true,
    };
  }

  // 9. URL (RSS / Atom / JSON Feed / YouTube / Substack / Any Website with Auto-Discovery)
  const normalizedUrl = /^https?:\/\//i.test(input)
    ? input
    : /^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(input)
      ? `https://${input}`
      : null;

  if (normalizedUrl) {
    const discovered = await discoverFeedFromWebsite(normalizedUrl);
    const finalUrl = discovered?.feedUrl ?? normalizedUrl;
    const isYt = discovered?.kind === 'youtube' || /youtube\.com\/feeds\/videos\.xml/i.test(finalUrl);
    const isSocial = /twitter|x\.com|rsshub|nitter|xcancel|rss\.app|bsky|mastodon/i.test(finalUrl);
    const fallbackLabel = isYt
      ? `YT ${(discovered?.detectedTitle || 'Video').slice(0, 9)}`
      : (discovered?.detectedTitle?.split(/[\s|—–:-]+/)[0] || shortHostLabel(finalUrl)).slice(0, 12);

    return {
      id: slugId(isYt ? 'yt' : 'rss', finalUrl),
      kind: isYt ? 'youtube' : 'rss',
      label: labelOverride || fallbackLabel,
      target: finalUrl,
      category: isSocial ? 'social' : 'news',
      enabled: true,
    };
  }

  // 10. Plain topic phrase fallback (e.g. "Even Realities" -> live Google News topic!)
  return {
    id: slugId('topic', input),
    kind: 'google_news',
    label: labelOverride || input.split(/\s+/).slice(0, 2).join(' ').slice(0, 12),
    target: input,
    category: 'news',
    enabled: true,
  };
}

export class UniversalFeedService {
  private config: UniversalFeedConfig = {
    sources: DEFAULT_FEED_SOURCES.map((s) => ({ ...s })),
    refreshMinutes: 5,
    rotationMinutes: 5,
  };
  private pushedItems: UnifiedFeedItem[] = [];
  private cache: UniversalFeedSnapshot | null = null;
  private inflight: Promise<UniversalFeedSnapshot> | null = null;

  getConfig(): Omit<UniversalFeedConfig, 'xBearerToken'> & { hasXBearerToken: boolean } {
    return {
      sources: this.config.sources.map((s) => ({ ...s })),
      refreshMinutes: this.config.refreshMinutes,
      rotationMinutes: this.config.rotationMinutes,
      rssHubBaseUrl: this.config.rssHubBaseUrl,
      hasXBearerToken: Boolean(this.config.xBearerToken),
    };
  }

  getFullConfigForPersistence(): UniversalFeedConfig {
    return {
      sources: this.config.sources.map((s) => ({ ...s })),
      refreshMinutes: this.config.refreshMinutes,
      rotationMinutes: this.config.rotationMinutes,
      ...(this.config.xBearerToken ? { xBearerToken: this.config.xBearerToken } : {}),
      ...(this.config.rssHubBaseUrl ? { rssHubBaseUrl: this.config.rssHubBaseUrl } : {}),
    };
  }

  setConfig(next: Partial<UniversalFeedConfig>): void {
    if (next.sources) {
      this.config.sources = next.sources.map((s) => ({ ...s }));
    }
    if (typeof next.refreshMinutes === 'number' && Number.isFinite(next.refreshMinutes)) {
      this.config.refreshMinutes = Math.max(1, Math.min(60, Math.round(next.refreshMinutes)));
    }
    if (typeof next.rotationMinutes === 'number' && Number.isFinite(next.rotationMinutes)) {
      this.config.rotationMinutes = Math.max(1, Math.min(60, Math.round(next.rotationMinutes)));
    }
    if (next.xBearerToken !== undefined) {
      this.config.xBearerToken = next.xBearerToken?.trim() || undefined;
    }
    if (next.rssHubBaseUrl !== undefined) {
      const clean = next.rssHubBaseUrl?.trim().replace(/\/+$/, '');
      this.config.rssHubBaseUrl = clean && /^https?:\/\//i.test(clean) ? clean : undefined;
    }
    this.cache = null;
  }

  upsertSource(source: CustomFeedSource): CustomFeedSource {
    const idx = this.config.sources.findIndex(
      (s) => s.id === source.id || (s.kind === source.kind && s.target.toLowerCase() === source.target.toLowerCase()),
    );
    if (idx >= 0) {
      this.config.sources[idx] = { ...source, id: this.config.sources[idx]!.id };
    } else {
      this.config.sources.unshift({ ...source });
    }
    this.cache = null;
    return idx >= 0 ? this.config.sources[idx]! : this.config.sources[0]!;
  }

  toggleSource(id: string, enabled?: boolean): CustomFeedSource | null {
    const found = this.config.sources.find((s) => s.id === id);
    if (!found) return null;
    found.enabled = enabled !== undefined ? enabled : !found.enabled;
    this.cache = null;
    return { ...found };
  }

  removeSource(id: string): boolean {
    const before = this.config.sources.length;
    this.config.sources = this.config.sources.filter((s) => s.id !== id);
    if (this.config.sources.length !== before) {
      this.cache = null;
      return true;
    }
    return false;
  }

  applyPreset(presetId: string): CustomFeedSource[] {
    const preset = FEED_PRESETS.find((p) => p.id === presetId);
    if (!preset) return [];
    const added: CustomFeedSource[] = [];
    for (const src of preset.sources) {
      added.push(
        this.upsertSource({
          ...src,
          id: slugId(src.kind, src.target),
          enabled: true,
        }),
      );
    }
    return added;
  }

  ingestWebhookItem(
    input: {
      source?: string;
      handle?: string;
      author?: string;
      title?: string;
      text?: string;
      summary?: string;
      url?: string;
      category?: UnifiedFeedItem['category'];
      isX?: boolean;
    },
    nowMs = Date.now(),
  ): UnifiedFeedItem {
    const title = decodeFeedText(input.title || input.text || '').slice(0, 240);
    const handleRaw = input.handle?.trim().replace(/^@+/, '');
    const isX = Boolean(input.isX || (input.source && /^x$/i.test(input.source.trim())));
    const item: UnifiedFeedItem = {
      id: `wh_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      sourceId: isX ? 'webhook_x' : 'webhook_feed',
      sourceLabel: (input.source?.trim() || (isX ? 'X' : 'Feed')).slice(0, 12),
      kind: isX ? 'x_handle' : 'webhook',
      category: input.category ?? (isX ? 'social' : 'custom'),
      handle: handleRaw ? `@${handleRaw}` : undefined,
      author: input.author?.trim() || (handleRaw ? `@${handleRaw}` : input.source),
      title: title || 'New feed item',
      summary: decodeFeedText(input.summary || input.text || title).slice(0, 320),
      publishedAtMs: nowMs,
      url: input.url,
    };
    this.pushedItems = [item, ...this.pushedItems].slice(0, 30);
    if (this.cache) {
      this.cache = this.assembleSnapshot([this.pushedItems, this.cache.items], this.cache.health, nowMs);
    }
    return item;
  }

  getLatest(): UniversalFeedSnapshot | null {
    return this.cache;
  }

  async getFeed(force = false, nowMs = Date.now()): Promise<UniversalFeedSnapshot> {
    const ttlMs = this.config.refreshMinutes * 60_000;
    if (!force && this.cache && nowMs - this.cache.fetchedAtMs < ttlMs) {
      return this.cache;
    }
    if (this.inflight) return this.inflight;
    this.inflight = this.refresh(nowMs).finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async refresh(nowMs: number): Promise<UniversalFeedSnapshot> {
    const enabled = this.config.sources.filter((s) => s.enabled);
    const health: FeedSourceHealth[] = this.config.sources
      .filter((s) => !s.enabled)
      .map((s) => ({
        sourceId: s.id,
        label: s.label,
        kind: s.kind,
        enabled: false,
        itemCount: 0,
        lastFetchedAtMs: null,
        lastError: null,
      }));

    // Batch all `x_handle` sources into ONE X API v2 query when a Bearer token is set (saves rate limits!)
    const xHandleSources = enabled.filter((s) => s.kind === 'x_handle');
    const otherSources = enabled.filter((s) => s.kind !== 'x_handle');
    const batches: UnifiedFeedItem[][] = [this.pushedItems];

    const tasks: Array<Promise<void>> = [];

    if (xHandleSources.length > 0) {
      if (this.config.xBearerToken) {
        tasks.push(
          this.fetchXHandlesViaApi(xHandleSources, nowMs).then(({ items, error }) => {
            if (items.length > 0) batches.push(items);
            for (const src of xHandleSources) {
              const cnt = items.filter((i) => i.sourceId === src.id).length;
              health.push({
                sourceId: src.id,
                label: src.label,
                kind: src.kind,
                enabled: true,
                itemCount: cnt,
                lastFetchedAtMs: nowMs,
                lastError: error,
              });
            }
          }),
        );
      } else if (this.config.rssHubBaseUrl) {
        for (const src of xHandleSources) {
          tasks.push(
            this.fetchSourceViaRssUrl(
              src,
              `${this.config.rssHubBaseUrl}/twitter/user/${encodeURIComponent(cleanXHandle(src.target))}`,
              nowMs,
            ).then(({ items, error }) => {
              if (items.length > 0) batches.push(items);
              health.push({
                sourceId: src.id,
                label: src.label,
                kind: src.kind,
                enabled: true,
                itemCount: items.length,
                lastFetchedAtMs: nowMs,
                lastError: error,
              });
            }),
          );
        }
      } else {
        for (const src of xHandleSources) {
          health.push({
            sourceId: src.id,
            label: src.label,
            kind: src.kind,
            enabled: true,
            itemCount: 0,
            lastFetchedAtMs: nowMs,
            lastError: 'Add X API v2 Bearer Token, RSSHub URL, or paste an rss.app X feed URL',
          });
        }
      }
    }

    for (const src of otherSources.slice(0, 18)) {
      tasks.push(
        this.fetchSingleSource(src, nowMs).then(({ items, error }) => {
          if (items.length > 0) batches.push(items);
          health.push({
            sourceId: src.id,
            label: src.label,
            kind: src.kind,
            enabled: true,
            itemCount: items.length,
            lastFetchedAtMs: nowMs,
            lastError: error,
          });
        }),
      );
    }

    await Promise.all(tasks);
    this.cache = this.assembleSnapshot(batches, health, nowMs);
    return this.cache;
  }

  private assembleSnapshot(
    batches: UnifiedFeedItem[][],
    health: FeedSourceHealth[],
    nowMs: number,
  ): UniversalFeedSnapshot {
    // Round-robin interleave across batches so every enabled feed gets fair airtime on the glasses!
    const nonEmpty = batches.filter((b) => b.length > 0);
    const maxLen = nonEmpty.reduce((m, b) => Math.max(m, b.length), 0);
    const items: UnifiedFeedItem[] = [];
    const seen = new Set<string>();

    for (let i = 0; i < maxLen; i++) {
      for (const batch of nonEmpty) {
        const it = batch[i];
        if (!it) continue;
        const key = it.title.toLowerCase().slice(0, 52);
        if (seen.has(key)) continue;
        seen.add(key);
        items.push(it);
        if (items.length >= 40) break;
      }
      if (items.length >= 40) break;
    }

    const socialItems = items.filter((i) => i.category === 'social' || i.kind === 'x_handle' || i.kind === 'x_query' || i.kind === 'x_list' || i.kind === 'bluesky' || i.kind === 'mastodon');
    const newsItems = items.filter((i) => !socialItems.includes(i));

    return {
      items,
      newsItems: newsItems.length > 0 ? newsItems : items,
      socialItems,
      health,
      fetchedAtMs: nowMs,
      refreshMinutes: this.config.refreshMinutes,
      rotationMinutes: this.config.rotationMinutes,
      live: items.length > 0,
    };
  }

  private async fetchXHandlesViaApi(
    sources: CustomFeedSource[],
    nowMs: number,
  ): Promise<{ items: UnifiedFeedItem[]; error: string | null }> {
    const token = this.config.xBearerToken?.replace(/^Bearer\s+/i, '').trim();
    if (!token) return { items: [], error: 'Missing X Bearer Token' };
    try {
      const byHandle = new Map(sources.map((s) => [cleanXHandle(s.target).toLowerCase(), s]));
      const query = [...byHandle.keys()].slice(0, 10).map((h) => `from:${h}`).join(' OR ') + ' -is:retweet';
      const url = `https://api.x.com/2/tweets/search/recent?query=${encodeURIComponent(query)}&max_results=15&tweet.fields=created_at,author_id&expansions=author_id&user.fields=name,username`;
      const res = await fetchTextSafe(url, { Authorization: `Bearer ${token}` });
      if (!res.ok) return { items: [], error: `X API HTTP ${res.status}` };
      const data = JSON.parse(res.text) as {
        data?: Array<{ id: string; text: string; author_id?: string; created_at?: string }>;
        includes?: { users?: Array<{ id: string; name: string; username: string }> };
      };
      const users = new Map((data.includes?.users ?? []).map((u) => [u.id, u]));
      const out: UnifiedFeedItem[] = [];
      for (const t of data.data ?? []) {
        const u = t.author_id ? users.get(t.author_id) : undefined;
        const text = decodeFeedText(t.text);
        if (!text) continue;
        const uname = u?.username ?? 'x';
        const src = byHandle.get(uname.toLowerCase()) ?? sources[0]!;
        const ts = t.created_at ? Date.parse(t.created_at) : NaN;
        out.push({
          id: `x_${t.id}`,
          sourceId: src.id,
          sourceLabel: 'X',
          kind: 'x_handle',
          category: 'social',
          handle: `@${uname}`,
          author: u?.name ?? `@${uname}`,
          title: text.slice(0, 240),
          summary: text.slice(0, 320),
          publishedAtMs: Number.isFinite(ts) ? ts : nowMs,
          url: `https://x.com/${uname}/status/${t.id}`,
        });
      }
      return { items: out, error: null };
    } catch (err) {
      return { items: [], error: err instanceof Error ? err.message : 'X API error' };
    }
  }

  private async fetchSourceViaRssUrl(
    source: CustomFeedSource,
    url: string,
    nowMs: number,
  ): Promise<{ items: UnifiedFeedItem[]; error: string | null }> {
    try {
      const res = await fetchTextSafe(url);
      if (!res.ok) return { items: [], error: `HTTP ${res.status}` };
      const items = parseAnyFeedDocument(res.text, source, 6, nowMs);
      return { items, error: items.length === 0 ? 'No feed items found' : null };
    } catch (err) {
      return { items: [], error: err instanceof Error ? err.message : 'Fetch error' };
    }
  }

  private async fetchSingleSource(
    src: CustomFeedSource,
    nowMs: number,
  ): Promise<{ items: UnifiedFeedItem[]; error: string | null }> {
    switch (src.kind) {
      case 'rss':
      case 'youtube':
        return this.fetchSourceViaRssUrl(src, src.target, nowMs);

      case 'google_news': {
        const url = `https://news.google.com/rss/search?q=${encodeURIComponent(src.target)}&hl=en-AU&gl=AU&ceid=AU:en`;
        return this.fetchSourceViaRssUrl(src, url, nowMs);
      }

      case 'github': {
        const url = `https://github.com/${src.target.replace(/^\/+/, '')}/releases.atom`;
        return this.fetchSourceViaRssUrl(src, url, nowMs);
      }

      case 'mastodon': {
        const m = src.target.match(/^@?([\w.-]+)@([\w.-]+)$/);
        if (!m) return { items: [], error: 'Invalid Mastodon handle' };
        return this.fetchSourceViaRssUrl(src, `https://${m[2]}/@${m[1]}.rss`, nowMs);
      }

      case 'reddit': {
        const sub = src.target.replace(/^r\//i, '');
        return this.fetchSourceViaRssUrl(src, `https://www.reddit.com/r/${encodeURIComponent(sub)}/.rss`, nowMs);
      }

      case 'hackernews': {
        try {
          const url =
            src.target === 'front_page' || !src.target
              ? 'https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=6'
              : `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(src.target)}&tags=story&hitsPerPage=6`;
          const res = await fetchTextSafe(url);
          if (!res.ok) return { items: [], error: `HN HTTP ${res.status}` };
          const data = JSON.parse(res.text) as {
            hits?: Array<{ objectID?: string; title?: string; url?: string; points?: number; num_comments?: number; created_at_i?: number }>;
          };
          const items: UnifiedFeedItem[] = (data.hits ?? [])
            .filter((h) => Boolean(h.title))
            .map((h, i) => ({
              id: `hn_${h.objectID ?? i}`,
              sourceId: src.id,
              sourceLabel: src.label,
              kind: 'hackernews',
              category: src.category,
              title: (h.title ?? '').trim(),
              summary: `${h.points ?? 0} pts · ${h.num_comments ?? 0} comments on Hacker News`,
              publishedAtMs: h.created_at_i ? h.created_at_i * 1000 : nowMs,
              url: h.url,
            }));
          return { items, error: null };
        } catch (err) {
          return { items: [], error: err instanceof Error ? err.message : 'HN error' };
        }
      }

      case 'lobsters': {
        try {
          const res = await fetchTextSafe('https://lobste.rs/hottest.json');
          if (!res.ok) return { items: [], error: `Lobste.rs HTTP ${res.status}` };
          const rows = JSON.parse(res.text) as Array<{
            short_id?: string;
            title?: string;
            submitter_user?: string;
            created_at?: string;
            tags?: string[];
            url?: string;
          }>;
          const items: UnifiedFeedItem[] = rows.slice(0, 6).map((r, i) => ({
            id: `lob_${r.short_id ?? i}`,
            sourceId: src.id,
            sourceLabel: src.label,
            kind: 'lobsters',
            category: src.category,
            author: r.submitter_user,
            title: `${r.tags?.[0] ? `[${r.tags[0]}] ` : ''}${r.title ?? ''}`.trim(),
            summary: `${r.title ?? ''} (via lobste.rs)`,
            publishedAtMs: r.created_at && Number.isFinite(Date.parse(r.created_at)) ? Date.parse(r.created_at) : nowMs,
            url: r.url,
          }));
          return { items, error: null };
        } catch (err) {
          return { items: [], error: err instanceof Error ? err.message : 'Lobste.rs error' };
        }
      }

      case 'bluesky': {
        try {
          const res = await fetchTextSafe(
            `https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(src.target)}&limit=5&filter=posts_no_replies`,
          );
          if (!res.ok) return { items: [], error: `Bluesky HTTP ${res.status}` };
          const data = JSON.parse(res.text) as {
            feed?: Array<{
              post?: {
                uri?: string;
                author?: { handle?: string; displayName?: string };
                record?: { text?: string; createdAt?: string };
              };
            }>;
          };
          const items: UnifiedFeedItem[] = [];
          for (const entry of data.feed ?? []) {
            const p = entry.post;
            const text = decodeFeedText(p?.record?.text ?? '');
            if (!text || text.length < 8) continue;
            const shortHandle = (p?.author?.handle ?? src.target).replace(/\.bsky\.social$/i, '');
            const ts = p?.record?.createdAt ? Date.parse(p.record.createdAt) : NaN;
            items.push({
              id: `bsky_${p?.uri ?? items.length}`,
              sourceId: src.id,
              sourceLabel: 'BSKY',
              kind: 'bluesky',
              category: 'social',
              handle: `@${shortHandle}`,
              author: p?.author?.displayName || shortHandle,
              title: text.slice(0, 240),
              summary: text.slice(0, 320),
              publishedAtMs: Number.isFinite(ts) ? ts : nowMs,
            });
          }
          return { items, error: null };
        } catch (err) {
          return { items: [], error: err instanceof Error ? err.message : 'Bluesky error' };
        }
      }

      case 'x_query':
      case 'x_list': {
        const token = this.config.xBearerToken?.replace(/^Bearer\s+/i, '').trim();
        if (!token) {
          return { items: [], error: 'Add X API v2 Bearer Token above to fetch X searches & lists' };
        }
        try {
          const url =
            src.kind === 'x_list'
              ? `https://api.x.com/2/lists/${encodeURIComponent(src.target)}/tweets?max_results=10&tweet.fields=created_at,author_id&expansions=author_id&user.fields=name,username`
              : `https://api.x.com/2/tweets/search/recent?query=${encodeURIComponent(src.target + ' -is:retweet')}&max_results=10&tweet.fields=created_at,author_id&expansions=author_id&user.fields=name,username`;
          const res = await fetchTextSafe(url, { Authorization: `Bearer ${token}` });
          if (!res.ok) return { items: [], error: `X API HTTP ${res.status}` };
          const data = JSON.parse(res.text) as {
            data?: Array<{ id: string; text: string; author_id?: string; created_at?: string }>;
            includes?: { users?: Array<{ id: string; name: string; username: string }> };
          };
          const users = new Map((data.includes?.users ?? []).map((u) => [u.id, u]));
          const items: UnifiedFeedItem[] = [];
          for (const t of data.data ?? []) {
            const u = t.author_id ? users.get(t.author_id) : undefined;
            const text = decodeFeedText(t.text);
            if (!text) continue;
            const ts = t.created_at ? Date.parse(t.created_at) : NaN;
            items.push({
              id: `x_${t.id}`,
              sourceId: src.id,
              sourceLabel: 'X',
              kind: src.kind,
              category: 'social',
              handle: u?.username ? `@${u.username}` : '@x',
              author: u?.name ?? 'X',
              title: text.slice(0, 240),
              summary: text.slice(0, 320),
              publishedAtMs: Number.isFinite(ts) ? ts : nowMs,
            });
          }
          return { items, error: null };
        } catch (err) {
          return { items: [], error: err instanceof Error ? err.message : 'X API error' };
        }
      }

      default:
        return { items: [], error: null };
    }
  }
}
