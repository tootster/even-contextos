/**
 * Live X / Twitter + Social Feed Engine for ContextOS Relay.
 *
 * Refreshes every 5 minutes and works for ANY user:
 *  1. Official X API v2 Bearer Token + followed handles (`@karpathy`, `@sama`, etc.)
 *  2. Custom X/Twitter RSS / RSSHub / rss.app / Nitter URLs (RSS 2.0 + Atom)
 *  3. Bluesky public author feeds (`public.api.bsky.app`, zero API key)
 *  4. Zero-setup Tech/AI Social Pulse (Lobste.rs + curated Bluesky AI accounts) when unconfigured
 *  5. Direct webhook push (`POST /api/webhooks/x` from IFTTT / Zapier / n8n / Shortcuts)
 */

export interface SocialPostItem {
  id: string;
  platform: 'x' | 'bluesky' | 'rss' | 'pulse';
  author: string;
  handle: string;
  text: string;
  publishedAtMs: number;
  url?: string;
}

export interface SocialFeedConfig {
  xBearerToken?: string;
  xHandles: string[];
  rssUrls: string[];
  bskyHandles: string[];
}

export interface SocialFeedSnapshot {
  items: SocialPostItem[];
  fetchedAtMs: number;
  live: boolean;
  configuredSources: number;
  mode: 'x_api' | 'rss_bridge' | 'bluesky' | 'pulse';
}

const CACHE_TTL_MS = 5 * 60_000;
const FETCH_TIMEOUT_MS = 4_000;
const DEFAULT_BSKY_HANDLES = ['anthropic.com', 'bsky.app', 'verge.bsky.social'];

function decodeXml(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanHandle(raw: string): string {
  return raw.trim().replace(/^@+/, '').replace(/^https?:\/\/(x|twitter)\.com\//i, '').split(/[/?#]/)[0] ?? '';
}

function parseRssOrAtomPosts(xml: string, fallbackSource: string, maxCount = 6): SocialPostItem[] {
  const out: SocialPostItem[] = [];
  // RSS <item>
  const rssItems = [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)];
  for (const m of rssItems) {
    if (out.length >= maxCount) break;
    const block = m[1] ?? '';
    const title = decodeXml(block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
    const desc = decodeXml(block.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i)?.[1] ?? '');
    const creator = decodeXml(
      block.match(/<(?:dc:creator|author)\b[^>]*>([\s\S]*?)<\/(?:dc:creator|author)>/i)?.[1] ?? fallbackSource,
    );
    const pub = decodeXml(block.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1] ?? '');
    const text = (desc.length > title.length + 12 ? desc : title || desc).slice(0, 260);
    if (!text) continue;
    const ts = pub ? Date.parse(pub) : NaN;
    const handle = creator.startsWith('@') ? creator : `@${creator.replace(/\s+/g, '').slice(0, 18)}`;
    out.push({
      id: `rss_${out.length}_${text.slice(0, 18)}`,
      platform: /x\.com|twitter|nitter|rsshub/i.test(fallbackSource + xml.slice(0, 300)) ? 'x' : 'rss',
      author: creator || fallbackSource,
      handle,
      text,
      publishedAtMs: Number.isFinite(ts) ? ts : Date.now(),
    });
  }
  if (out.length > 0) return out;

  // Atom <entry>
  const atomEntries = [...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)];
  for (const m of atomEntries) {
    if (out.length >= maxCount) break;
    const block = m[1] ?? '';
    const title = decodeXml(block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
    const summary = decodeXml(block.match(/<(?:summary|content)\b[^>]*>([\s\S]*?)<\/(?:summary|content)>/i)?.[1] ?? '');
    const author = decodeXml(block.match(/<name\b[^>]*>([\s\S]*?)<\/name>/i)?.[1] ?? fallbackSource);
    const updated = decodeXml(block.match(/<(?:published|updated)\b[^>]*>([\s\S]*?)<\/(?:published|updated)>/i)?.[1] ?? '');
    const text = (summary.length > title.length + 12 ? summary : title || summary).slice(0, 260);
    if (!text) continue;
    const ts = updated ? Date.parse(updated) : NaN;
    out.push({
      id: `atom_${out.length}_${text.slice(0, 18)}`,
      platform: 'x',
      author: author || fallbackSource,
      handle: author.startsWith('@') ? author : `@${author.replace(/\s+/g, '').slice(0, 18)}`,
      text,
      publishedAtMs: Number.isFinite(ts) ? ts : Date.now(),
    });
  }
  return out;
}

async function fetchXApiPosts(bearerToken: string, handles: string[]): Promise<SocialPostItem[]> {
  const token = bearerToken.trim().replace(/^Bearer\s+/i, '');
  if (!token) return [];
  const cleanHandles = handles.map(cleanHandle).filter(Boolean).slice(0, 6);
  const out: SocialPostItem[] = [];

  try {
    if (cleanHandles.length > 0) {
      const query = cleanHandles.map((h) => `from:${h}`).join(' OR ') + ' -is:retweet';
      const url = `https://api.x.com/2/tweets/search/recent?query=${encodeURIComponent(query)}&max_results=10&tweet.fields=created_at,author_id&expansions=author_id&user.fields=name,username`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          data?: Array<{ id: string; text: string; author_id?: string; created_at?: string }>;
          includes?: { users?: Array<{ id: string; name: string; username: string }> };
        };
        const users = new Map((data.includes?.users ?? []).map((u) => [u.id, u]));
        for (const t of data.data ?? []) {
          const u = t.author_id ? users.get(t.author_id) : undefined;
          const text = t.text.replace(/https?:\/\/t\.co\/\S+/g, '').replace(/\s+/g, ' ').trim();
          if (!text) continue;
          const ts = t.created_at ? Date.parse(t.created_at) : NaN;
          out.push({
            id: `x_${t.id}`,
            platform: 'x',
            author: u?.name ?? 'X',
            handle: u?.username ? `@${u.username}` : '@x',
            text: text.slice(0, 260),
            publishedAtMs: Number.isFinite(ts) ? ts : Date.now(),
          });
        }
      }
    }
  } catch {
    // non-fatal
  }
  return out;
}

async function fetchBlueskyAuthor(actor: string, limit = 3): Promise<SocialPostItem[]> {
  try {
    const res = await fetch(
      `https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(actor)}&limit=${limit}&filter=posts_no_replies`,
      { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      feed?: Array<{
        post?: {
          uri?: string;
          author?: { handle?: string; displayName?: string };
          record?: { text?: string; createdAt?: string };
        };
      }>;
    };
    const out: SocialPostItem[] = [];
    for (const entry of data.feed ?? []) {
      const p = entry.post;
      const text = (p?.record?.text ?? '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
      if (!text || text.length < 8) continue;
      const handle = p?.author?.handle ?? actor;
      const shortHandle = handle.replace(/\.bsky\.social$/i, '');
      const ts = p?.record?.createdAt ? Date.parse(p.record.createdAt) : NaN;
      out.push({
        id: `bsky_${p?.uri ?? out.length}`,
        platform: 'bluesky',
        author: p?.author?.displayName || shortHandle,
        handle: `@${shortHandle}`,
        text: text.slice(0, 260),
        publishedAtMs: Number.isFinite(ts) ? ts : Date.now(),
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchLobstersPulse(limit = 5): Promise<SocialPostItem[]> {
  try {
    const res = await fetch('https://lobste.rs/hottest.json', {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'User-Agent': 'ContextOS-Relay/2.0' },
    });
    if (!res.ok) return [];
    const rows = (await res.json()) as Array<{
      short_id?: string;
      title?: string;
      submitter_user?: string;
      created_at?: string;
      score?: number;
      tags?: string[];
      url?: string;
    }>;
    return rows.slice(0, limit).map((r, idx) => {
      const ts = r.created_at ? Date.parse(r.created_at) : NaN;
      const tag = r.tags?.[0] ? `[${r.tags[0]}] ` : '';
      return {
        id: `lob_${r.short_id ?? idx}`,
        platform: 'pulse' as const,
        author: r.submitter_user || 'lobsters',
        handle: `@${r.submitter_user || 'dev'}`,
        text: `${tag}${r.title ?? ''}`.trim().slice(0, 240),
        publishedAtMs: Number.isFinite(ts) ? ts : Date.now(),
        url: r.url,
      };
    });
  } catch {
    return [];
  }
}

export class SocialFeedService {
  private config: SocialFeedConfig = { xHandles: [], rssUrls: [], bskyHandles: [] };
  private cache: SocialFeedSnapshot | null = null;
  private pushedPosts: SocialPostItem[] = [];
  private inflight: Promise<SocialFeedSnapshot> | null = null;

  setConfig(next: Partial<SocialFeedConfig>): void {
    this.config = {
      xBearerToken: next.xBearerToken !== undefined ? next.xBearerToken?.trim() || undefined : this.config.xBearerToken,
      xHandles: next.xHandles !== undefined ? next.xHandles.map(cleanHandle).filter(Boolean) : this.config.xHandles,
      rssUrls:
        next.rssUrls !== undefined
          ? next.rssUrls.map((u) => u.trim()).filter((u) => /^https?:\/\//i.test(u))
          : this.config.rssUrls,
      bskyHandles:
        next.bskyHandles !== undefined
          ? next.bskyHandles.map((h) => h.trim().replace(/^@+/, '')).filter(Boolean)
          : this.config.bskyHandles,
    };
    this.cache = null;
  }

  getConfig(): Omit<SocialFeedConfig, 'xBearerToken'> & { hasXBearerToken: boolean } {
    return {
      xHandles: [...this.config.xHandles],
      rssUrls: [...this.config.rssUrls],
      bskyHandles: [...this.config.bskyHandles],
      hasXBearerToken: Boolean(this.config.xBearerToken),
    };
  }

  /** Accepts pushed posts (e.g. from IFTTT / Zapier / n8n / Apple Shortcut X feed webhook). */
  ingestPost(post: { author?: string; handle?: string; text: string; platform?: SocialPostItem['platform'] }, nowMs = Date.now()): SocialPostItem {
    const handleRaw = (post.handle || post.author || 'x').replace(/^@+/, '');
    const item: SocialPostItem = {
      id: `push_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      platform: post.platform ?? 'x',
      author: post.author || handleRaw,
      handle: `@${handleRaw}`,
      text: post.text.replace(/\s+/g, ' ').trim().slice(0, 260),
      publishedAtMs: nowMs,
    };
    this.pushedPosts = [item, ...this.pushedPosts].slice(0, 20);
    if (this.cache) {
      this.cache = {
        ...this.cache,
        items: [item, ...this.cache.items.filter((x) => x.id !== item.id)].slice(0, 16),
      };
    }
    return item;
  }

  getLatest(): SocialFeedSnapshot | null {
    return this.cache;
  }

  async getPosts(force = false, nowMs = Date.now()): Promise<SocialFeedSnapshot> {
    if (!force && this.cache && nowMs - this.cache.fetchedAtMs < CACHE_TTL_MS) {
      return this.cache;
    }
    if (this.inflight) return this.inflight;
    this.inflight = this.refresh(nowMs).finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async refresh(nowMs: number): Promise<SocialFeedSnapshot> {
    const tasks: Array<Promise<SocialPostItem[]>> = [];
    let mode: SocialFeedSnapshot['mode'] = 'pulse';

    if (this.config.xBearerToken && this.config.xHandles.length > 0) {
      mode = 'x_api';
      tasks.push(fetchXApiPosts(this.config.xBearerToken, this.config.xHandles));
    }

    for (const url of this.config.rssUrls.slice(0, 5)) {
      if (mode === 'pulse') mode = 'rss_bridge';
      tasks.push(
        fetch(url, {
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          headers: { 'User-Agent': 'ContextOS-Relay/2.0' },
        })
          .then((r) => (r.ok ? r.text() : ''))
          .then((xml) => (xml ? parseRssOrAtomPosts(xml, new URL(url).hostname, 6) : []))
          .catch(() => []),
      );
    }

    const bskyTargets =
      this.config.bskyHandles.length > 0
        ? this.config.bskyHandles.slice(0, 5)
        : tasks.length === 0
          ? DEFAULT_BSKY_HANDLES
          : [];
    for (const actor of bskyTargets) {
      if (mode === 'pulse' && this.config.bskyHandles.length > 0) mode = 'bluesky';
      tasks.push(fetchBlueskyAuthor(actor, 3));
    }

    // Always pull Lobste.rs tech social pulse as fast zero-key fallback if no custom X API/RSS configured
    if (!this.config.xBearerToken && this.config.rssUrls.length === 0) {
      tasks.push(fetchLobstersPulse(5));
    }

    const results = await Promise.all(tasks);
    const merged: SocialPostItem[] = [...this.pushedPosts];
    const seen = new Set(merged.map((p) => p.text.toLowerCase().slice(0, 48)));

    for (const batch of results) {
      for (const item of batch) {
        const key = item.text.toLowerCase().slice(0, 48);
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(item);
      }
    }

    merged.sort((a, b) => b.publishedAtMs - a.publishedAtMs);

    const configuredSources =
      (this.config.xBearerToken ? 1 : 0) + this.config.rssUrls.length + this.config.bskyHandles.length;

    this.cache = {
      items: merged.slice(0, 14),
      fetchedAtMs: nowMs,
      live: merged.length > 0,
      configuredSources,
      mode,
    };
    return this.cache;
  }
}
