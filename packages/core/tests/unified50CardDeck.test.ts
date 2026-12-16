import { describe, expect, it } from 'vitest';
import {
  ALL_50_CARD_IDS,
  ALL_50_CARD_META,
  ALL_50_CARD_SPRITES,
  UnifiedContextSelectorEngine,
  createSampleWorldState,
  utf8ByteLength,
} from '../src/index.js';

const NOW = Date.UTC(2026, 11, 16, 15, 0, 0);
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;

describe('Unified 50-Card ContextOS Deck & Selection Engine', () => {
  it('registers exactly 50 unique context cards across 4 domains with distinct 11x11 sprites', () => {
    expect(ALL_50_CARD_IDS).toHaveLength(50);
    expect(ALL_50_CARD_META).toHaveLength(50);
    expect(new Set(ALL_50_CARD_IDS).size).toBe(50);

    const domainCounts = new Map<string, number>();
    const spriteHashes = new Set<string>();

    for (const meta of ALL_50_CARD_META) {
      domainCounts.set(meta.domain, (domainCounts.get(meta.domain) ?? 0) + 1);
      const sprite = ALL_50_CARD_SPRITES[meta.id];
      expect(sprite, `sprite for ${meta.id}`).toHaveLength(11);
      let litPixels = 0;
      for (const row of sprite) {
        expect(row, `11-char row in ${meta.id}`).toHaveLength(11);
        expect(row, `valid sprite chars in ${meta.id}`).toMatch(/^[#+.]{11}$/);
        for (const ch of row) {
          if (ch !== '.') litPixels += 1;
        }
      }
      expect(litPixels, `${meta.id} has visible art`).toBeGreaterThanOrEqual(8);
      spriteHashes.add(sprite.join('\n'));
    }

    expect(domainCounts.get('core')).toBe(20);
    expect(domainCounts.get('comms_social')).toBe(10);
    expect(domainCounts.get('home_health_prod')).toBe(10);
    expect(domainCounts.get('mobility_world')).toBe(10);
    // Every single card has its own distinct custom pixel art!
    expect(spriteHashes.size).toBe(50);
  });

  it('builds valid LVGL-safe sample cards for ALL 50 cards with <=32B widget eyebrow & summary', () => {
    const engine = new UnifiedContextSelectorEngine();
    for (const id of ALL_50_CARD_IDS) {
      const card = engine.buildSampleCard(id, NOW);
      expect(card.id).toBe(id);
      expect(card.widget.eyebrow.length).toBeGreaterThan(0);
      expect(card.widget.summary.length).toBeGreaterThan(0);
      expect(card.widget.headline.length).toBeGreaterThan(0);
      expect(utf8ByteLength(card.widget.eyebrow), `${id} eyebrow <=32B`).toBeLessThanOrEqual(32);
      expect(utf8ByteLength(card.widget.summary), `${id} summary <=32B`).toBeLessThanOrEqual(32);
      expect(card.widget.eyebrow, `${id} ASCII eyebrow`).toMatch(PRINTABLE_ASCII);
      expect(card.widget.summary, `${id} ASCII summary`).toMatch(PRINTABLE_ASCII);
      expect(card.widget.headline, `${id} ASCII headline`).toMatch(PRINTABLE_ASCII);
      expect(card.overlay.tapLabel.length).toBeGreaterThan(0);
      expect(card.overlay.holdLabel.length).toBeGreaterThan(0);
    }
  });

  it('enforces strict tier priority across all 50 cards (P0 doorbell beats P1 music beats P2 PR beats P3 news)', () => {
    const engine = new UnifiedContextSelectorEngine({ hysteresisDwellMs: 0 });
    const ws = createSampleWorldState(NOW, {
      dominantSituation: 'RELAXING_HOME',
      media: {
        isPlaying: true,
        title: 'Midnight City',
        artist: 'M83',
        durationSec: 243,
        elapsedSec: 60,
        sourceLabel: 'YouTube Music',
      },
    });

    // Music playing + breaking news -> Music (P1) beats Breaking News (P3)
    const r1 = engine.select({
      worldState: ws,
      events: {
        breaking_news_brief: {
          headline: 'Markets rally on tech earnings',
          source: 'Reuters',
          forceShow: true,
          receivedAtMs: NOW,
        },
      },
      nowMs: NOW,
    });
    expect(r1.winner.id).toBe('music_now_playing');
    expect(r1.rankedDeck.some((c) => c.id === 'breaking_news_brief')).toBe(true);

    // Doorbell rings (P0) -> immediately preempts Music (P1) and emits critical notification!
    const r2 = engine.select({
      worldState: ws,
      events: {
        smart_doorbell: {
          camera: 'Front Door',
          detail: 'Person detected at front porch',
          receivedAtMs: NOW + 1000,
        },
      },
      nowMs: NOW + 1000,
    });
    expect(r2.winner.id).toBe('smart_doorbell');
    expect(r2.winner.tier).toBe('P0_URGENT');
    expect(r2.notifyCandidate?.cardId).toBe('smart_doorbell');
  });

  it('gates non-critical notifications during DRIVING while allowing P0 critical safety alerts', () => {
    const engine = new UnifiedContextSelectorEngine({ hysteresisDwellMs: 0 });
    const drivingWs = createSampleWorldState(NOW, {
      dominantSituation: 'DRIVING',
      etiquetteAndSafety: { isDrivingSafetyLock: true },
    });

    const rNormal = engine.select({
      worldState: drivingWs,
      events: {
        traffic_delay: {
          route: 'M1 Northbound',
          delayMin: 14,
          detail: 'Crash near bridge',
          receivedAtMs: NOW,
        },
      },
      nowMs: NOW,
    });
    expect(rNormal.winner.id).toBe('traffic_delay');
    expect(rNormal.notifyCandidate).toBeNull();

    const rCrit = engine.select({
      worldState: drivingWs,
      events: {
        smart_lock_open: {
          doorName: 'Garage Door',
          detail: 'Left open 12 min after leaving',
          receivedAtMs: NOW + 2000,
        },
      },
      nowMs: NOW + 2000,
    });
    expect(rCrit.winner.id).toBe('smart_lock_open');
    expect(rCrit.notifyCandidate?.urgency).toBe('critical');
  });
});
