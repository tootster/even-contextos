import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  UnifiedContextSelectorEngine,
  createSampleWorldState,
  type CalendarEventItem,
} from '@contextos/core';
import {
  IcsCalendarFeed,
  TravelFxFeed,
  normalizeAndValidateIcsUrl,
  parseIcsEvents,
} from '../src/ambientFeeds.js';
import {
  extractCardsFromEmails,
  type EmailMessageMeta,
} from '../src/emailCardExtractor.js';

// ============================================================================
// 1. TravelFxFeed Tests
// ============================================================================

describe('TravelFxFeed', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('fetches default AUD->USD rate from Frankfurter and caches for 6 hours', async () => {
    const fetchSpy = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('from=AUD&to=USD')) {
        return new Response(
          JSON.stringify({ amount: 1, base: 'AUD', date: '2026-12-16', rates: { USD: 0.6542 } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ error: 'unexpected pair' }), { status: 404 });
    });

    const feed = new TravelFxFeed({ fetchImpl: fetchSpy as unknown as typeof fetch });
    expect(feed.getPair()).toEqual({ base: 'AUD', quote: 'USD' });
    expect(feed.getLatest()).toBeNull();

    const t0 = Date.UTC(2026, 11, 16, 8, 0, 0);
    const snap1 = await feed.refreshIfStale(t0);
    expect(snap1).toEqual({
      base: 'AUD',
      quote: 'USD',
      rate: 0.6542,
      fetchedAtMs: t0,
    });
    expect(feed.getLatest()).toEqual(snap1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]![0])).toBe('https://api.frankfurter.app/latest?from=AUD&to=USD');

    // Within 6h window (5h59m later) -> served from cache with 0 extra fetch calls
    const snap2 = await feed.refreshIfStale(t0 + 5 * 3_600_000 + 59 * 60_000);
    expect(snap2).toEqual(snap1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // At 6h -> refreshes live
    const t6h = t0 + 6 * 3_600_000;
    const snap3 = await feed.refreshIfStale(t6h);
    expect(snap3?.fetchedAtMs).toBe(t6h);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('supports setPair(), normalizes currency codes, invalidates cache, and handles same-currency pairs', async () => {
    const fetchSpy = vi.fn(async (_input: string | URL | Request) =>
      new Response(
        JSON.stringify({ amount: 1, base: 'USD', date: '2026-12-16', rates: { JPY: 154.25 } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const feed = new TravelFxFeed({ fetchImpl: fetchSpy as unknown as typeof fetch });
    expect(feed.setPair('US', 'USD')).toBe(false);
    expect(feed.setPair('123', 'USD')).toBe(false);
    expect(feed.setPair('EURO', 'USD')).toBe(false);
    expect(feed.setPair(' usd ', 'jpy')).toBe(true);
    expect(feed.getPair()).toEqual({ base: 'USD', quote: 'JPY' });

    const t0 = Date.UTC(2026, 11, 16, 9, 0, 0);
    const snap = await feed.refreshIfStale(t0);
    expect(snap).toEqual({ base: 'USD', quote: 'JPY', rate: 154.25, fetchedAtMs: t0 });
    expect(String(fetchSpy.mock.calls[0]![0])).toBe('https://api.frankfurter.app/latest?from=USD&to=JPY');

    // Switching pair clears previous cached rate
    expect(feed.setPair('EUR', 'EUR')).toBe(true);
    expect(feed.getLatest()).toBeNull();
    const same = await feed.refreshIfStale(t0 + 1_000);
    expect(same).toEqual({ base: 'EUR', quote: 'EUR', rate: 1, fetchedAtMs: t0 + 1_000 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('never throws on network failure, HTTP error, or 3.5s timeout and preserves cached value', async () => {
    let mode: 'ok' | 'network_err' | 'http_500' | 'hang' = 'ok';
    const fetchSpy = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      if (mode === 'ok') {
        return new Response(JSON.stringify({ base: 'AUD', rates: { USD: 0.66 } }), { status: 200 });
      }
      if (mode === 'network_err') {
        throw new Error('ECONNRESET');
      }
      if (mode === 'http_500') {
        return new Response('Internal Server Error', { status: 500 });
      }
      // Hang until aborted by AbortController timeout
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    });

    const feed = new TravelFxFeed({
      timeoutMs: 40,
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });

    const t0 = Date.UTC(2026, 11, 16, 10, 0, 0);
    // Network error when uncached returns null without throwing
    mode = 'network_err';
    expect(await feed.refreshIfStale(t0)).toBeNull();

    // Populate cache
    mode = 'ok';
    const seeded = await feed.refreshIfStale(t0);
    expect(seeded?.rate).toBe(0.66);

    // HTTP 500 on forced refresh returns stale cache without throwing
    mode = 'http_500';
    expect(await feed.refreshIfStale(t0 + 10_000, true)).toEqual(seeded);

    // Timeout abort returns stale cache without throwing
    mode = 'hang';
    expect(await feed.refreshIfStale(t0 + 20_000, true)).toEqual(seeded);
  });
});

// ============================================================================
// 2. parseIcsEvents & IcsCalendarFeed Tests
// ============================================================================

describe('parseIcsEvents & IcsCalendarFeed', () => {
  const NOW_MS = Date.UTC(2026, 11, 16, 12, 0, 0); // 2026-12-16 12:00:00Z

  it('unfolds folded lines, parses UTC + TZID + all-day birthday + pending RSVP invite, ignores VALARM and CANCELLED', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//ContextOS//Test//EN',
      // 1. Folded UTC event (in-person, starting in 45 min) with nested VALARM
      'BEGIN:VEVENT',
      'UID:evt-utc-folded@contextos.test',
      'SUMMARY:Design Review with',
      '  Optics Team',
      'LOCATION:Level 4\\, Boardroom',
      '\t North',
      'DESCRIPTION:Review G2 lens contrast\\nBring prototype unit\\; check',
      '  firmware v2.5',
      'DTSTART:20261216T124500Z',
      'DTEND:20261216T133000Z',
      'STATUS:CONFIRMED',
      'ATTENDEE;CN=Alex Rivera;PARTSTAT=ACCEPTED:mailto:alex@example.com',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'DESCRIPTION:Reminder should not overwrite event description',
      'SUMMARY:VALARM summary should be ignored',
      'TRIGGER:-PT10M',
      'END:VALARM',
      'END:VEVENT',
      // 2. TZID event (America/New_York = UTC-5 in Dec -> 09:30 EST = 14:30Z) + pending RSVP invite + Zoom link
      'BEGIN:VEVENT',
      'UID:evt-tzid-rsvp@contextos.test',
      'SUMMARY:Q1 Roadmap Sync',
      'ORGANIZER;CN="Marcus Chen":mailto:marcus@example.com',
      'ATTENDEE;CN=Marcus Chen;PARTSTAT=ACCEPTED:mailto:marcus@example.com',
      'ATTENDEE;CN=You;PARTSTAT=NEEDS-ACTION:mailto:you@example.com',
      'LOCATION:https://zoom.us/j/9876543210',
      'DESCRIPTION:Align on Q1 milestones',
      'DTSTART;TZID="America/New_York":20261216T093000',
      'DTEND;TZID="America/New_York":20261216T101500',
      'STATUS:CONFIRMED',
      'END:VEVENT',
      // 3. All-day Birthday TODAY (2026-12-16)
      'BEGIN:VEVENT',
      'UID:evt-bday-today@contextos.test',
      'SUMMARY:Hannah Brooks\' 31st Birthday',
      'DESCRIPTION:Loves matcha & ceramic mugs',
      'DTSTART;VALUE=DATE:20261216',
      'DTEND;VALUE=DATE:20261217',
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
      // 4. All-day Birthday TOMORROW (within 48h events, but NOT today's birthdays!)
      'BEGIN:VEVENT',
      'UID:evt-bday-tomorrow@contextos.test',
      'SUMMARY:Sam\'s Birthday',
      'DTSTART;VALUE=DATE:20261217',
      'DTEND;VALUE=DATE:20261218',
      'END:VEVENT',
      // 5. Cancelled event (must be excluded)
      'BEGIN:VEVENT',
      'UID:evt-cancelled@contextos.test',
      'SUMMARY:Cancelled Standup',
      'DTSTART:20261216T130000Z',
      'DTEND:20261216T131500Z',
      'STATUS:CANCELLED',
      'END:VEVENT',
      // 6. Old event ended > 2h ago (must be excluded)
      'BEGIN:VEVENT',
      'UID:evt-too-old@contextos.test',
      'SUMMARY:Early Morning Call',
      'DTSTART:20261216T080000Z',
      'DTEND:20261216T090000Z',
      'END:VEVENT',
      // 7. Far future event > 48h away (must be excluded)
      'BEGIN:VEVENT',
      'UID:evt-too-far@contextos.test',
      'SUMMARY:Next Week Planning',
      'DTSTART:20261220T120000Z',
      'DTEND:20261220T130000Z',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const result = parseIcsEvents(ics, NOW_MS);

    // 4 valid events in window: today bday (00:00Z), folded UTC (12:45Z), TZID sync (14:30Z), tomorrow bday (Dec 17 00:00Z)
    expect(result.events.map((e) => e.id)).toEqual([
      'evt-bday-today@contextos.test',
      'evt-utc-folded@contextos.test',
      'evt-tzid-rsvp@contextos.test',
      'evt-bday-tomorrow@contextos.test',
    ]);

    // Check @contextos/core CalendarEventItem assignability
    const coreTyped: CalendarEventItem[] = result.events;
    expect(coreTyped).toHaveLength(4);

    // Verify folded UTC event + VALARM immunity + RFC-5545 unescaping
    const utcEvt = result.events[1]!;
    expect(utcEvt.title).toBe('Design Review with Optics Team');
    expect(utcEvt.location).toBe('Level 4, Boardroom North');
    expect(utcEvt.locationText).toBe('Level 4, Boardroom North');
    expect(utcEvt.isInPerson).toBe(true);
    expect(utcEvt.brief).toBe('Review G2 lens contrast Bring prototype unit; check firmware v2.5');
    expect(utcEvt.aiBrief).toBe(utcEvt.brief);
    expect(utcEvt.startMs).toBe(Date.UTC(2026, 11, 16, 12, 45, 0));
    expect(utcEvt.endMs).toBe(Date.UTC(2026, 11, 16, 13, 30, 0));

    // Verify TZID America/New_York (EST = UTC-5 in December) + virtual conference + pending RSVP
    const tzidEvt = result.events[2]!;
    expect(tzidEvt.startMs).toBe(Date.UTC(2026, 11, 16, 14, 30, 0));
    expect(tzidEvt.endMs).toBe(Date.UTC(2026, 11, 16, 15, 15, 0));
    expect(tzidEvt.isInPerson).toBe(false);
    expect(tzidEvt.conferenceUrl).toBe('https://zoom.us/j/9876543210');
    expect(tzidEvt.selfResponse).toBe('pending');

    expect(result.pendingInvites).toHaveLength(1);
    expect(result.pendingInvites[0]).toMatchObject({
      id: 'evt-tzid-rsvp@contextos.test',
      title: 'Q1 Roadmap Sync',
      organizer: 'Marcus Chen',
      durationMin: 45,
      attendeeCount: 2,
      rsvpStatus: 'pending',
    });

    // Verify only TODAY's birthday is in `birthdays`, not tomorrow's
    expect(result.birthdays).toHaveLength(1);
    expect(result.birthdays[0]).toMatchObject({
      id: 'evt-bday-today@contextos.test',
      person: 'Hannah Brooks',
      turningAge: 31,
      note: 'Loves matcha & ceramic mugs',
    });
  });

  it('validates webcal:// -> https:// conversion and blocks SSRF private/local targets', () => {
    expect(normalizeAndValidateIcsUrl('webcal://calendar.google.com/calendar/ical/abc/basic.ics')).toBe(
      'https://calendar.google.com/calendar/ical/abc/basic.ics',
    );
    expect(normalizeAndValidateIcsUrl('https://p12-caldav.icloud.com/published/2/token')).toBe(
      'https://p12-caldav.icloud.com/published/2/token',
    );

    // Unsafe schemes & private/loopback/metadata/CGNAT/IPv6 targets must all be rejected
    const blocked = [
      'http://calendar.google.com/basic.ics',
      'file:///etc/passwd',
      'https://localhost/cal.ics',
      'https://sub.localhost/cal.ics',
      'https://myhost.local/cal.ics',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://127.0.0.1/cal.ics',
      'https://10.0.0.5/cal.ics',
      'https://172.16.0.1/cal.ics',
      'https://192.168.1.10/cal.ics',
      'https://169.254.169.254/latest/meta-data/',
      'https://100.64.12.3/cal.ics',
      'https://[::1]/cal.ics',
      'https://[fc00::1]/cal.ics',
      'https://[fe80::1]/cal.ics',
      'https://[::ffff:127.0.0.1]/cal.ics',
      'https://intranet/cal.ics',
    ];
    for (const url of blocked) {
      expect(normalizeAndValidateIcsUrl(url), `Expected blocked: ${url}`).toBeNull();
    }
  });

  it('caches fetched .ics feed for 10 minutes and blocks unsafe SSRF redirects', async () => {
    const sampleIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:cached-1',
      'SUMMARY:Coffee Catchup',
      'LOCATION:Blue Bottle Coffee',
      'DTSTART:20261216T130000Z',
      'DTEND:20261216T133000Z',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const fetchSpy = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('redirect-evil')) {
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://169.254.169.254/latest/meta-data/' },
        });
      }
      return new Response(sampleIcs, { status: 200, headers: { 'Content-Type': 'text/calendar' } });
    });

    const feed = new IcsCalendarFeed({
      url: 'webcal://calendar.example.com/my.ics',
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });
    expect(feed.getUrl()).toBe('https://calendar.example.com/my.ics');

    const s1 = await feed.refreshIfStale(NOW_MS);
    expect(s1?.events).toHaveLength(1);
    expect(s1?.events[0]!.isInPerson).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // 5 minutes later -> cached (no extra fetch)
    const s2 = await feed.refreshIfStale(NOW_MS + 5 * 60_000);
    expect(s2?.fetchedAtMs).toBe(NOW_MS);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // 10 minutes later -> refreshes
    const s3 = await feed.refreshIfStale(NOW_MS + 10 * 60_000);
    expect(s3?.fetchedAtMs).toBe(NOW_MS + 10 * 60_000);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Unsafe direct URL rejected without calling fetch
    expect(feed.setUrl('https://192.168.0.10/private.ics')).toBe(false);
    expect(feed.getUrl()).toBe('https://calendar.example.com/my.ics');

    // SSRF redirect blocked cleanly without throwing
    expect(feed.setUrl('https://calendar.example.com/redirect-evil.ics')).toBe(true);
    const evilSnap = await feed.refreshIfStale(NOW_MS + 11 * 60_000);
    expect(evilSnap).toBeNull();
    expect(feed.getLastError()).toContain('unsafe');
  });
});

// ============================================================================
// 3. extractCardsFromEmails Tests
// ============================================================================

describe('extractCardsFromEmails', () => {
  const NOW_MS = Date.UTC(2026, 11, 16, 14, 0, 0);

  it('extracts all 6 consumer card types accurately and filters newsletters/noreply/read mail', () => {
    const emails: EmailMessageMeta[] = [
      // 1. boarding_pass_gate_change (previous gate + new gate + flight code)
      {
        id: 'em_gate_change',
        from: 'Qantas Alerts <alerts@qantas.com>',
        subject: 'Gate Change: Flight QF1 to London',
        snippet: 'Your departure gate has changed from Gate A4 to Gate B12 at Terminal 1. Boarding begins soon.',
        receivedAtMs: NOW_MS - 5 * 60_000,
        isUnread: true,
        isImportant: true,
      },
      // 2. flight_gate (check-in open within 24h)
      {
        id: 'em_flight_checkin',
        from: 'United Airlines <checkin@united.com>',
        subject: 'Check-in is now open for flight UA 875 to San Francisco (SFO)',
        snippet: 'Your United flight UA875 departs from Terminal 3, Gate 24. Check in now for your mobile boarding pass.',
        receivedAtMs: NOW_MS - 2 * 3_600_000,
        isUnread: false,
        isImportant: true,
      },
      // 3. hotel_checkin (property + room + door PIN)
      {
        id: 'em_hotel',
        from: 'Booking.com <noreply@booking.com>',
        subject: 'Your check-in at Park Hyatt Tokyo is ready',
        snippet: 'Check-in starts at 3:00 PM. Room 4108 is prepared; your door PIN is 8492#.',
        receivedAtMs: NOW_MS - 45 * 60_000,
        isUnread: true,
        isImportant: false,
      },
      // 4. package_delivery (carrier + item + status + ETA)
      {
        id: 'em_delivery_amazon',
        from: 'Amazon.com <shipment-tracking@amazon.com>',
        subject: 'Out for delivery: Sony WH-1000XM5 Headphones',
        snippet: 'Your Amazon package is out for delivery and arriving by 6:00 PM today.',
        receivedAtMs: NOW_MS - 20 * 60_000,
        isUnread: true,
        isImportant: false,
      },
      // 5. expense_receipt (merchant + currency amount + cardLast4)
      {
        id: 'em_expense_commbank',
        from: 'CommBank <alerts@commbank.com.au>',
        subject: 'CommBank transaction alert',
        snippet: 'You spent A$18.90 at Woolworths Metro on card ending in 7712 using Apple Pay.',
        receivedAtMs: NOW_MS - 10 * 60_000,
        isUnread: true,
        isImportant: false,
      },
      // 6. vip_email (unread + important direct human)
      {
        id: 'em_vip_human',
        from: 'Elena Vance <elena@sequoia.example>',
        subject: 'Q4 Board Deck Sign-Off',
        snippet: 'Need your final numbers before the 3 PM partner review today.',
        receivedAtMs: NOW_MS - 3 * 60_000,
        isUnread: true,
        isImportant: true,
      },
      // --- Filtered / Ignored Noise ---
      // Newsletter with Unsubscribe (even if unread + important!)
      {
        id: 'em_noise_substack',
        from: 'Stratechery <ben@substack.com>',
        subject: 'Weekly Tech Digest: AI Wearables',
        snippet: 'Read this edition online or click here to unsubscribe from this newsletter.',
        receivedAtMs: NOW_MS - 15 * 60_000,
        isUnread: true,
        isImportant: true,
      },
      // Noreply automated notification
      {
        id: 'em_noise_noreply',
        from: 'No-Reply Service <no-reply@example-saas.com>',
        subject: 'Your weekly workspace summary',
        snippet: 'Here is what happened in your workspace this week.',
        receivedAtMs: NOW_MS - 18 * 60_000,
        isUnread: true,
        isImportant: true,
      },
      // Unsubscribe promotional email
      {
        id: 'em_noise_promo',
        from: 'Sarah at CoolBrand <sarah@coolbrand.com>',
        subject: 'Flash Sale: 40% off this weekend only!',
        snippet: 'Use promo code SAVE40. Unsubscribe anytime.',
        receivedAtMs: NOW_MS - 25 * 60_000,
        isUnread: true,
        isImportant: false,
      },
      // Already-read human email (must NOT trigger vip_email)
      {
        id: 'em_noise_read_human',
        from: 'Devon Park <devon@acme.io>',
        subject: 'Lunch tomorrow?',
        snippet: 'Let me know if noon works for ramen.',
        receivedAtMs: NOW_MS - 30 * 60_000,
        isUnread: false,
        isImportant: true,
      },
    ];

    const cards = extractCardsFromEmails(emails, NOW_MS);
    const byId = new Map(cards.map((c) => [c.cardId, c]));

    expect(cards).toHaveLength(6);
    expect([...byId.keys()].sort()).toEqual([
      'boarding_pass_gate_change',
      'expense_receipt',
      'flight_gate',
      'hotel_checkin',
      'package_delivery',
      'vip_email',
    ]);

    // 1. boarding_pass_gate_change
    const gateCard = byId.get('boarding_pass_gate_change')!;
    expect(gateCard.confidence).toBeGreaterThanOrEqual(0.95);
    expect(gateCard.payload).toMatchObject({
      flight: 'QF1',
      flightNumber: 'QF1',
      newGate: 'B12',
      gate: 'B12',
      previousGate: 'A4',
      oldGate: 'A4',
      terminal: 'Terminal 1',
      status: 'GATE CHANGE',
    });

    // 2. flight_gate
    const flightCard = byId.get('flight_gate')!;
    expect(flightCard.payload).toMatchObject({
      flight: 'UA875',
      flightNumber: 'UA875',
      destination: 'San Francisco (SFO)',
      terminal: 'Terminal 3',
      gate: '24',
    });

    // 3. hotel_checkin
    const hotelCard = byId.get('hotel_checkin')!;
    expect(hotelCard.payload).toMatchObject({
      property: 'Park Hyatt Tokyo',
      hotelName: 'Park Hyatt Tokyo',
      room: '4108',
      roomNumber: '4108',
      doorPin: '8492#',
      pin: '8492#',
      checkInTime: '3:00 PM',
    });

    // 4. package_delivery
    const pkgCard = byId.get('package_delivery')!;
    expect(pkgCard.payload).toMatchObject({
      carrier: 'Amazon',
      itemLabel: 'Sony WH-1000XM5 Headphones',
      status: 'out_for_delivery',
      eta: 'by 6:00 PM',
    });

    // 5. expense_receipt
    const expCard = byId.get('expense_receipt')!;
    expect(expCard.payload).toMatchObject({
      merchant: 'Woolworths Metro',
      amount: 18.9,
      currency: 'AUD',
      amountText: 'A$18.90',
      method: 'Apple Pay',
      cardLast4: '7712',
    });

    // 6. vip_email
    const vipCard = byId.get('vip_email')!;
    expect(vipCard.payload).toMatchObject({
      sender: 'Elena Vance',
      senderEmail: 'elena@sequoia.example',
      subject: 'Q4 Board Deck Sign-Off',
      isVip: true,
      urgent: true,
    });

    // End-to-end compatibility check with @contextos/core UnifiedContextSelectorEngine
    const selector = new UnifiedContextSelectorEngine();
    const ws = createSampleWorldState(NOW_MS, { isTravelMode: true });
    const events: Record<string, Record<string, unknown>> = {};
    for (const card of cards) {
      events[card.cardId] = card.payload;
    }
    const selection = selector.select({ worldState: ws, events, nowMs: NOW_MS });
    expect(selection.winner.id).toBe('boarding_pass_gate_change');
    expect(selection.winner.widget.summary).toContain('QF1');
    expect(selection.winner.widget.summary).toContain('B12');
  });

  it('handles variant providers across flight delays, Airbnb, DoorDash/AusPost/Uber Eats, Stripe/Amex/Wise, and age cutoffs', () => {
    const emails: EmailMessageMeta[] = [
      // Flight delayed without gate change
      {
        id: 'v_delay',
        from: 'United <noreply@united.com>',
        subject: 'Flight UA875 is delayed by 45 min',
        snippet: 'New departure gate C22. We apologize for the delay.',
        receivedAtMs: NOW_MS - 15 * 60_000,
        isUnread: true,
        isImportant: true,
      },
      // Airbnb check-in with keypad code
      {
        id: 'v_airbnb',
        from: 'Airbnb <automated@airbnb.com>',
        subject: 'Check-in instructions for Sunny Surry Hills Loft',
        snippet: 'Your keypad code is 5829#. Check-in after 2:00 PM.',
        receivedAtMs: NOW_MS - 30 * 60_000,
        isUnread: true,
        isImportant: false,
      },
      // DoorDash arriving with numeric ETA minutes
      {
        id: 'v_doordash',
        from: 'DoorDash <no-reply@doordash.com>',
        subject: 'Your DoorDash order from Din Tai Fung is arriving in 7 mins',
        snippet: 'Driver Sam is approaching with your order.',
        receivedAtMs: NOW_MS - 2 * 60_000,
        isUnread: true,
        isImportant: false,
      },
      // AusPost out for delivery
      {
        id: 'v_auspost',
        from: 'AusPost <noreply@auspost.com.au>',
        subject: 'Your parcel from JB Hi-Fi is out for delivery today',
        snippet: 'Estimated arrival 2:00 PM - 4:00 PM.',
        receivedAtMs: NOW_MS - 40 * 60_000,
        isUnread: true,
        isImportant: false,
      },
      // Uber Eats delivered
      {
        id: 'v_ubereats',
        from: 'Uber Eats <uber.us@uber.com>',
        subject: 'Your Uber Eats order has been delivered',
        snippet: 'Dropped off at your front door from Messina Gelato.',
        receivedAtMs: NOW_MS - 8 * 60_000,
        isUnread: true,
        isImportant: false,
      },
      // Amex charge at Qantas Airways -> must route to expense_receipt, NOT flight_gate!
      {
        id: 'v_amex_airline',
        from: 'American Express <AmericanExpress@welcome.americanexpress.com>',
        subject: 'Large Purchase Approved — $485.00',
        snippet: 'A charge of $485.00 at Qantas Airways was approved on your Amex card ending in 3001.',
        receivedAtMs: NOW_MS - 12 * 60_000,
        isUnread: true,
        isImportant: false,
      },
      // Wise EUR charge
      {
        id: 'v_wise_eur',
        from: 'Wise <noreply@wise.com>',
        subject: 'You spent €34.20 at Pret A Manger',
        snippet: 'Your Wise card payment of EUR 34.20 at Pret A Manger was approved.',
        receivedAtMs: NOW_MS - 14 * 60_000,
        isUnread: true,
        isImportant: false,
      },
      // Stripe receipt
      {
        id: 'v_stripe',
        from: 'Stripe <receipts@stripe.com>',
        subject: 'Your receipt from Anthropic #1234-5678',
        snippet: 'Amount paid: $20.00 USD on Visa ending 9012.',
        receivedAtMs: NOW_MS - 16 * 60_000,
        isUnread: true,
        isImportant: false,
      },
      // Stale flight confirmation (> 24h old) -> must be ignored
      {
        id: 'v_stale_flight',
        from: 'Qantas <confirm@qantas.com>',
        subject: 'Flight confirmation QF9 to Perth',
        snippet: 'Your itinerary for QF9 is confirmed.',
        receivedAtMs: NOW_MS - 30 * 3_600_000,
        isUnread: true,
        isImportant: true,
      },
    ];

    const cards = extractCardsFromEmails(emails, NOW_MS);
    const bySourceId = new Map(cards.map((c) => [String(c.payload.sourceEmailId), c]));

    expect(bySourceId.has('v_stale_flight')).toBe(false);

    expect(bySourceId.get('v_delay')).toMatchObject({
      cardId: 'boarding_pass_gate_change',
      payload: { flight: 'UA875', delayMin: 45, newGate: 'C22', status: 'DELAYED' },
    });

    expect(bySourceId.get('v_airbnb')).toMatchObject({
      cardId: 'hotel_checkin',
      payload: { property: 'Sunny Surry Hills Loft', doorPin: '5829#', checkInTime: '2:00 PM' },
    });

    expect(bySourceId.get('v_doordash')).toMatchObject({
      cardId: 'package_delivery',
      payload: { carrier: 'DoorDash', itemLabel: 'Din Tai Fung', status: 'arriving', etaMin: 7, eta: '7 min' },
    });

    expect(bySourceId.get('v_auspost')).toMatchObject({
      cardId: 'package_delivery',
      payload: { carrier: 'AusPost', itemLabel: 'JB Hi-Fi', status: 'out_for_delivery', eta: '2:00 PM - 4:00 PM' },
    });

    expect(bySourceId.get('v_ubereats')).toMatchObject({
      cardId: 'package_delivery',
      payload: { carrier: 'Uber Eats', itemLabel: 'Messina Gelato', status: 'delivered' },
    });

    expect(bySourceId.get('v_amex_airline')).toMatchObject({
      cardId: 'expense_receipt',
      payload: { merchant: 'Qantas Airways', amount: 485, currency: 'USD', method: 'Amex', cardLast4: '3001' },
    });

    expect(bySourceId.get('v_wise_eur')).toMatchObject({
      cardId: 'expense_receipt',
      payload: { merchant: 'Pret A Manger', amount: 34.2, currency: 'EUR', method: 'Wise' },
    });

    expect(bySourceId.get('v_stripe')).toMatchObject({
      cardId: 'expense_receipt',
      payload: { merchant: 'Anthropic', amount: 20, currency: 'USD', method: 'Stripe', cardLast4: '9012' },
    });
  });

  it('supports floating ICS times, boarding-now alerts, FedEx/UPS/DHL, Hilton/Marriott/Hyatt, and unread direct human emails', () => {
    // Floating local DTSTART/DTEND without Z or TZID + direct PARTSTAT:NEEDS-ACTION
    const localStart = new Date(2026, 11, 16, 15, 0, 0);
    const localEnd = new Date(2026, 11, 16, 15, 30, 0);
    const floatingIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:floating-1',
      'SUMMARY:Dentist Appointment',
      'LOCATION:42 Market St',
      'DTSTART:20261216T150000',
      'DTEND:20261216T153000',
      'PARTSTAT:NEEDS-ACTION',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\n');

    const parsed = parseIcsEvents(floatingIcs, localStart.getTime() - 30 * 60_000);
    expect(parsed.events).toHaveLength(1);
    expect(parsed.events[0]!.startMs).toBe(localStart.getTime());
    expect(parsed.events[0]!.endMs).toBe(localEnd.getTime());
    expect(parsed.events[0]!.isInPerson).toBe(true);
    expect(parsed.pendingInvites).toHaveLength(1);

    const extras: EmailMessageMeta[] = [
      {
        id: 'e_boarding',
        from: 'American Airlines <alerts@aa.com>',
        subject: 'Now Boarding: Flight AA100 at Gate C19',
        snippet: 'Final call for Group 2 at Gate C19.',
        receivedAtMs: NOW_MS - 60_000,
        isUnread: true,
        isImportant: true,
      },
      {
        id: 'e_hilton',
        from: 'Hilton Honors <reservations@hilton.com>',
        subject: 'Digital Key ready — Hilton Sydney',
        snippet: 'Welcome! Your Room 1204 is ready for mobile check-in.',
        receivedAtMs: NOW_MS - 300_000,
        isUnread: true,
        isImportant: false,
      },
      {
        id: 'e_fedex',
        from: 'FedEx <TrackingUpdates@fedex.com>',
        subject: 'FedEx Delivery Alert: Package delivered',
        snippet: 'Tracking #771234567890 was delivered at 1:14 PM and left at front porch.',
        receivedAtMs: NOW_MS - 600_000,
        isUnread: true,
        isImportant: false,
      },
      {
        id: 'e_ups',
        from: 'UPS <pkginfo@ups.com>',
        subject: 'UPS Update: Package arriving today by 5:00 PM',
        snippet: 'Your shipment from Apple Store is out for delivery.',
        receivedAtMs: NOW_MS - 900_000,
        isUnread: true,
        isImportant: false,
      },
      {
        id: 'e_dhl',
        from: 'DHL Express <noreply@dhl.com>',
        subject: 'DHL Express shipment is out for delivery',
        snippet: 'Arriving today before 4:30 PM.',
        receivedAtMs: NOW_MS - 1_200_000,
        isUnread: true,
        isImportant: false,
      },
      {
        id: 'e_human_direct',
        from: 'Maya Lin <maya.lin@studio.io>',
        subject: 'Quick question about Friday',
        snippet: 'Are we still meeting at 4 PM near Circular Quay?',
        receivedAtMs: NOW_MS - 180_000,
        isUnread: true,
        isImportant: false,
      },
    ];

    const cards = extractCardsFromEmails(extras, NOW_MS);
    const bySrc = new Map(cards.map((c) => [String(c.payload.sourceEmailId), c]));

    expect(bySrc.get('e_boarding')).toMatchObject({
      cardId: 'boarding_pass_gate_change',
      payload: { flight: 'AA100', newGate: 'C19' },
    });
    expect(bySrc.get('e_hilton')).toMatchObject({
      cardId: 'hotel_checkin',
      payload: { property: 'Hilton Sydney', room: '1204' },
    });
    expect(bySrc.get('e_fedex')).toMatchObject({
      cardId: 'package_delivery',
      payload: { carrier: 'FedEx', status: 'delivered' },
    });
    expect(bySrc.get('e_ups')).toMatchObject({
      cardId: 'package_delivery',
      payload: { carrier: 'UPS', status: 'out_for_delivery', eta: 'by 5:00 PM' },
    });
    expect(bySrc.get('e_dhl')).toMatchObject({
      cardId: 'package_delivery',
      payload: { carrier: 'DHL', status: 'out_for_delivery', eta: 'before 4:30 PM' },
    });
    expect(bySrc.get('e_human_direct')).toMatchObject({
      cardId: 'vip_email',
      payload: { sender: 'Maya Lin', senderEmail: 'maya.lin@studio.io' },
    });
  });
});
