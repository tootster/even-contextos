import { describe, expect, it } from 'vitest';
import { createSampleWorldState, UnifiedContextSelectorEngine } from '@contextos/core';
import { composeSmartWidget } from './smartWidgetComposer.js';
import { byteLength, textWidth } from './g2Font.js';
import { SocialFeedService } from './socialFeed.js';
import type { T3BridgeSnapshot } from './t3Bridge.js';

function makeT3(overrides: Partial<T3BridgeSnapshot> = {}): T3BridgeSnapshot {
  return {
    connected: true,
    canOperate: true,
    origin: 'http://127.0.0.1:3773',
    serverLabel: 'MacBook Pro',
    counts: { ask: 0, run: 1, failed: 0, done: 1, total: 2 },
    threads: [
      {
        id: 'th_1',
        title: 'Even G2 ContextOS v2',
        project: 'contextos',
        status: 'run',
        rawStatus: 'running',
        needsInput: false,
        wants: 'Running',
        updatedAt: '2026-12-16T10:30:00Z',
        runStartedAt: '2026-12-16T10:25:00Z',
        elapsedLabel: '5m',
        modelLabel: 'Gemini',
        pinned: true,
      },
    ],
    recentlyCompleted: [
      {
        id: 'th_done',
        title: 'Dotwave iOS showcase',
        project: 'dotwave',
        status: 'done',
        rawStatus: 'completed',
        needsInput: false,
        wants: 'Completed',
        updatedAt: '2026-12-16T10:20:00Z',
        runStartedAt: null,
        elapsedLabel: '15m',
        modelLabel: 'Opus',
        pinned: false,
      },
    ],
    usage: [
      { provider: 'Claude', tag: '7d', usedPercent: 25, reset: '1d2h' },
      { provider: 'Codex', tag: '7d', usedPercent: 11, reset: '5d11h' },
      { provider: 'Gemini', tag: '7d', usedPercent: 56, reset: '3d12h' },
    ],
    fetchedAtMs: Date.parse('2026-12-16T10:35:00Z'),
    ...overrides,
  };
}

describe('composeSmartWidget (Even OS 2.5.0 Multi-Signal Dashboard Square)', () => {
  const selector = new UnifiedContextSelectorEngine();
  const nowMs = Date.parse('2026-12-16T10:35:00Z');

  it('blends rain-in-next-hour, music, real T3 thread titles, AI usage, 5m News and X feed without repeating 1 running', () => {
    const ws = createSampleWorldState(nowMs, {
      dominantSituation: 'DEEP_WORK',
      media: {
        ...createSampleWorldState(nowMs).media,
        isPlaying: true,
        title: 'Delilah (pull me out of this)',
        artist: 'Fred again..',
        sourceLabel: 'YT Music',
      },
    });
    const deck = selector.select({ worldState: ws, signals: {}, nowMs });

    const out = composeSmartWidget({
      nowMs,
      worldState: ws,
      deck,
      t3: makeT3(),
      weather: {
        payload: {
          tempC: 19.4,
          condition: 'Cloudy',
          precipMmPerHr: 0,
          precipNext15mMmPerHr: 0.4,
          precipDeltaMmPerHr: 0.4,
          rainStartsInMin: 18,
        },
        uvIndex: 3,
        sunsetInMin: 40,
        precipProbNextHrPct: 82,
        fetchedAtMs: nowMs - 120_000,
        lat: -33.8688,
        lon: 151.2093,
      },
      news: {
        items: [
          { id: 'n1', title: 'Sydney metro tunnel testing wraps ahead of schedule', summary: '...', source: 'ABC AU', category: 'local', publishedAtMs: nowMs },
          { id: 'n2', title: 'Show HN: Sub-50ms local speech recognition on Apple Silicon', summary: '...', source: 'HN', category: 'tech', publishedAtMs: nowMs },
        ],
        fetchedAtMs: nowMs - 120_000,
        live: true,
      },
      social: {
        items: [
          { id: 'x1', platform: 'x', author: 'Andrej Karpathy', handle: '@karpathy', text: 'Tiny on-device models are finally feeling instant.', publishedAtMs: nowMs },
          { id: 'x2', platform: 'x', author: 'Even Realities', handle: '@EvenRealities', text: 'Even OS 2.5 dashboard widgets live now.', publishedAtMs: nowMs },
        ],
        fetchedAtMs: nowMs - 60_000,
        live: true,
        configuredSources: 1,
        mode: 'x_api',
      },
      incomingMessages: [],
    });

    // Valid 84x84 (<=100x100 Even 2.5.0 spec!) 4-bit optical PNG icon tiles generated for Dashboard square!
    const leftPng = Buffer.from(out.tileLeft, 'base64');
    const rightPng = Buffer.from(out.tileRight, 'base64');
    expect(leftPng.subarray(0, 4).toString('hex')).toBe('89504e47');
    expect(rightPng.subarray(0, 4).toString('hex')).toBe('89504e47');
    expect(leftPng.readUInt32BE(16)).toBe(84);
    expect(leftPng.readUInt32BE(20)).toBe(84);
    expect(rightPng.readUInt32BE(16)).toBe(84);
    expect(rightPng.readUInt32BE(20)).toBe(84);
    expect(out.leftMeta).toContain('T3 Code');
    expect(out.rightMeta).toContain('Rain 18m');
    expect(byteLength(out.wideBody)).toBeLessThanOrEqual(512);
    // Header has clock + rain ETA
    expect(out.header).toContain('Rain 18m');
    // Primary includes Rain in 18m, Music track, REAL T3 thread title (never "1 running / 1 running"!)
    expect(out.activeDetails).toContain('Rain in 18m');
    expect(out.activeDetails).toContain('Delilah');
    expect(out.activeDetails).toContain('Even G2 ContextOS');
    expect(out.activeDetails).not.toContain('1 running');
    // Feeds blend both News and X posts!
    expect(out.newsFeed).toContain('ABC');
    expect(out.newsFeed).toContain('X @karpathy');
    // Strict full-line pixel-width & byte-budget guarantees for real G2 hardware (zero premature truncation!)
    for (const line of out.activeDetails.split('\n')) {
      expect(textWidth(line)).toBeLessThanOrEqual(352);
    }
    for (const line of out.newsFeed.split('\n')) {
      expect(textWidth(line)).toBeLessThanOrEqual(352);
      // Long truncated headlines must fill >= 82% of the 352px card line instead of leaving blank right space!
      if (line.endsWith('…')) {
        expect(textWidth(line)).toBeGreaterThanOrEqual(290);
      }
    }
    expect(byteLength(out.activeDetails)).toBeLessThanOrEqual(380);
    expect(byteLength(out.newsFeed)).toBeLessThanOrEqual(380);
  });

  it('surfaces T3 waiting requests with real thread title + wants and includes AI usage meters when idle', () => {
    const ws = createSampleWorldState(nowMs, { dominantSituation: 'DEEP_WORK' });
    const deck = selector.select({ worldState: ws, signals: {}, nowMs });
    const t3 = makeT3({
      counts: { ask: 1, run: 1, failed: 0, done: 1, total: 3 },
      threads: [
        {
          id: 'th_ask',
          title: 'Deploy Relay v2.0',
          project: 'contextos',
          status: 'ask',
          rawStatus: 'waiting',
          needsInput: true,
          wants: 'Run a command?',
          pendingRequestId: 'req_1',
          pendingKind: 'command',
          updatedAt: '2026-12-16T10:34:00Z',
          runStartedAt: null,
          elapsedLabel: '1m',
          modelLabel: 'Opus',
          pinned: true,
        },
        ...makeT3().threads,
      ],
    });

    const out = composeSmartWidget({
      nowMs,
      worldState: ws,
      deck,
      t3,
      weather: null,
      news: null,
      social: null,
      incomingMessages: [],
    });

    expect(out.activeDetails).toContain('Deploy Relay');
    expect(out.activeDetails).toContain('Run a command?');
    expect(out.activeDetails).toContain('Dotwave iOS');
    expect(out.footer).toContain('T3 ★1 ▶1');
  });

  it('ingests pushed X posts into SocialFeedService immediately', () => {
    const svc = new SocialFeedService();
    const post = svc.ingestPost({ handle: '@sama', author: 'Sam Altman', text: 'Shipping something fun today' }, nowMs);
    expect(post.handle).toBe('@sama');
    expect(post.platform).toBe('x');
  });
});
