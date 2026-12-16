import { describe, expect, it } from 'vitest';
import {
  UniversalFeedService,
  parseAnyFeedDocument,
  parseOpmlFeeds,
  smartBuildFeedSource,
  type CustomFeedSource,
} from './feedEngine.js';
import { fitWidth, textWidth } from './g2Font.js';

describe('UniversalFeedService & smart feed parser', () => {
  it('parses RSS 2.0, Atom 1.0, and JSON Feed 1.1 cleanly', () => {
    const src: CustomFeedSource = {
      id: 'test_rss',
      kind: 'rss',
      label: 'Verge',
      target: 'https://www.theverge.com/rss/index.xml',
      category: 'tech',
      enabled: true,
    };

    const rssXml = `<?xml version="1.0"?><rss><channel><item><title><![CDATA[Even Realities G2 adds custom RSS &amp; X widgets]]></title><description>Glanceable waveguides get 5-minute rotating feeds.</description><pubDate>Tue, 16 Dec 2026 11:00:00 GMT</pubDate></item></channel></rss>`;
    const rssItems = parseAnyFeedDocument(rssXml, src, 5, 1_700_000_000_000);
    expect(rssItems).toHaveLength(1);
    expect(rssItems[0]!.title).toBe('Even Realities G2 adds custom RSS & X widgets');

    const atomXml = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Bun v1.4.0 Release</title><summary>Faster bundler and SQLite fixes</summary><link href="https://github.com/oven-sh/bun/releases/tag/v1.4.0"/><updated>2026-12-16T10:00:00Z</updated></entry></feed>`;
    const atomItems = parseAnyFeedDocument(atomXml, { ...src, kind: 'github', label: 'GH bun' }, 5);
    expect(atomItems).toHaveLength(1);
    expect(atomItems[0]!.title).toBe('Bun v1.4.0 Release');
    expect(atomItems[0]!.url).toContain('github.com/oven-sh/bun');

    const jsonFeed = JSON.stringify({
      version: 'https://jsonfeed.org/version/1.1',
      title: 'Daring Fireball',
      items: [{ id: '1', title: 'On-device AI latency drops below 40ms', url: 'https://example.com/1' }],
    });
    const jfItems = parseAnyFeedDocument(jsonFeed, { ...src, label: 'DF' }, 5);
    expect(jfItems).toHaveLength(1);
    expect(jfItems[0]!.title).toContain('below 40ms');
  });

  it('smartly classifies @handles, X searches, X lists, Bluesky, Mastodon, topics, GitHub, and Reddit', async () => {
    const xHandle = await smartBuildFeedSource('@karpathy');
    expect(xHandle.kind).toBe('x_handle');
    expect(xHandle.target).toBe('karpathy');

    const xQuery = await smartBuildFeedSource('x:search:Even Realities');
    expect(xQuery.kind).toBe('x_query');
    expect(xQuery.target).toBe('Even Realities');

    const xList = await smartBuildFeedSource('https://x.com/i/lists/123456789');
    expect(xList.kind).toBe('x_list');
    expect(xList.target).toBe('123456789');

    const bsky = await smartBuildFeedSource('bsky:verge.bsky.social');
    expect(bsky.kind).toBe('bluesky');
    expect(bsky.target).toBe('verge.bsky.social');

    const masto = await smartBuildFeedSource('@Gargron@mastodon.social');
    expect(masto.kind).toBe('mastodon');
    expect(masto.target).toBe('@Gargron@mastodon.social');

    const topic = await smartBuildFeedSource('topic:Even Realities');
    expect(topic.kind).toBe('google_news');
    expect(topic.target).toBe('Even Realities');

    const gh = await smartBuildFeedSource('gh:oven-sh/bun');
    expect(gh.kind).toBe('github');
    expect(gh.target).toBe('oven-sh/bun');

    const reddit = await smartBuildFeedSource('r/LocalLLaMA');
    expect(reddit.kind).toBe('reddit');
    expect(reddit.target).toBe('LocalLLaMA');
  });

  it('imports OPML XML feeds and supports presets, toggles, removals, and webhook ingestion', () => {
    const opml = `<opml version="2.0"><body><outline text="Simon Willison" xmlUrl="https://simonwillison.net/atom/everything/"/><outline title="Verge" xmlUrl="https://www.theverge.com/rss/index.xml"/></body></opml>`;
    const parsed = parseOpmlFeeds(opml);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]!.label).toBe('Simon Willison');

    const svc = new UniversalFeedService();
    const added = svc.applyPreset('x_builders');
    expect(added.length).toBeGreaterThanOrEqual(3);
    const id = added[0]!.id;
    expect(svc.toggleSource(id, false)?.enabled).toBe(false);
    expect(svc.removeSource(id)).toBe(true);

    const wh = svc.ingestWebhookItem({ source: 'X', handle: '@sama', title: 'Live tweet straight to G2 glasses', isX: true });
    expect(wh.handle).toBe('@sama');
    expect(wh.kind).toBe('x_handle');
  });

  it('fills full 352px card and 576px expanded news lines without premature truncation', () => {
    const headline = 'ABC AFP takes down online reporting tool amid international cyber investigation';
    const cardLine = fitWidth(headline, 350);
    expect(textWidth(cardLine)).toBeLessThanOrEqual(350);
    expect(textWidth(cardLine)).toBeGreaterThanOrEqual(300);

    const wideLine = fitWidth(headline, 574);
    expect(textWidth(wideLine)).toBeLessThanOrEqual(574);
    expect(textWidth(wideLine)).toBeGreaterThanOrEqual(500);
  });
});
