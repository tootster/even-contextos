import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { ContinuityMessage, SignalEnvelope } from '@contextos/core';
import {
  ContextOSRelayServer,
  SpotifyAdaptivePoller,
  truncateUtf8Bytes,
} from '../src/index.js';

function createWsCollector(url: string): Promise<{
  ws: WebSocket;
  messages: Record<string, unknown>[];
  waitFor: (predicate: (msg: Record<string, unknown>) => boolean, timeoutMs?: number) => Promise<Record<string, unknown>>;
  close: () => Promise<void>;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages: Record<string, unknown>[] = [];
    const waiters: Array<{
      predicate: (msg: Record<string, unknown>) => boolean;
      resolve: (msg: Record<string, unknown>) => void;
    }> = [];

    ws.on('message', (raw) => {
      const parsed = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
      messages.push(parsed);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].predicate(parsed)) {
          const w = waiters.splice(i, 1)[0];
          w.resolve(parsed);
        }
      }
    });

    ws.once('open', () => {
      resolve({
        ws,
        messages,
        waitFor(predicate, timeoutMs = 3_000) {
          const existing = messages.find(predicate);
          if (existing) return Promise.resolve(existing);
          return new Promise((res, rej) => {
            const timer = setTimeout(() => {
              const idx = waiters.findIndex((w) => w.resolve === res);
              if (idx >= 0) waiters.splice(idx, 1);
              rej(new Error(`Timed out waiting for WebSocket message (${messages.length} received)`));
            }, timeoutMs);
            waiters.push({
              predicate,
              resolve: (m) => {
                clearTimeout(timer);
                res(m);
              },
            });
          });
        },
        close() {
          return new Promise<void>((res) => {
            if (ws.readyState === WebSocket.CLOSED) return res();
            ws.once('close', () => res());
            ws.close();
          });
        },
      });
    });

    ws.once('error', reject);
  });
}

describe('ContextOSRelayServer', () => {
  const servers: ContextOSRelayServer[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop()!;
      await s.stop();
    }
  });

  async function startTestServer(opts: ConstructorParameters<typeof ContextOSRelayServer>[0] = {}) {
    const server = new ContextOSRelayServer({
      port: 0,
      host: '127.0.0.1',
      tickIntervalMs: 0,
      deterministicBandit: true,
      ...opts,
    });
    servers.push(server);
    await server.start();
    return server;
  }

  it('handles CORS headers, OPTIONS preflight, and /api/ingest single + batched SignalEnvelopes', async () => {
    const server = await startTestServer();
    expect(server.port).toBeGreaterThan(0);

    // OPTIONS preflight
    const optRes = await fetch(`${server.baseUrl}/api/ingest`, { method: 'OPTIONS' });
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get('access-control-allow-origin')).toBe('*');

    const now = Date.now();
    // Single envelope ingest
    const singleEnv: SignalEnvelope = {
      id: 'sig_glasses_1',
      source: 'glasses.status',
      observedAtMs: now,
      receivedAtMs: now,
      rawConfidence: 1,
      payload: {
        connectType: 'connected',
        isWearing: true,
        isInCase: false,
        isCharging: false,
        batteryLevel: 84,
        ringConnected: true,
        ringBatteryLevel: 77,
      },
    };
    const r1 = await fetch(`${server.baseUrl}/api/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(singleEnv),
    });
    expect(r1.status).toBe(200);
    expect(r1.headers.get('access-control-allow-origin')).toBe('*');
    const j1 = (await r1.json()) as { accepted: number; worldState: { hardware: { glassesBatteryPct: number } } };
    expect(j1.accepted).toBe(1);
    expect(j1.worldState.hardware.glassesBatteryPct).toBe(84);

    // Batched envelope ingest
    const batch: SignalEnvelope[] = [
      {
        id: 'sig_weather_1',
        source: 'env.weather',
        observedAtMs: now + 500,
        receivedAtMs: now + 500,
        rawConfidence: 0.95,
        payload: {
          tempC: 19,
          condition: 'Cloudy',
          precipMmPerHr: 0,
          precipNext15mMmPerHr: 0.2,
          precipDeltaMmPerHr: 0.2,
          rainStartsInMin: null,
        },
      },
      {
        id: 'sig_focus_1',
        source: 'os.focus',
        observedAtMs: now + 600,
        receivedAtMs: now + 600,
        rawConfidence: 0.99,
        payload: {
          isFocused: true,
          focusName: 'Work',
          isOnPhoneCall: false,
        },
      },
    ];
    const r2 = await fetch(`${server.baseUrl}/api/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(batch),
    });
    expect(r2.status).toBe(200);
    const j2 = (await r2.json()) as {
      accepted: number;
      worldState: { weather: { tempC: number }; etiquetteAndSafety: { focusModeName: string } };
    };
    expect(j2.accepted).toBe(2);
    expect(j2.worldState.weather.tempC).toBe(19);
    expect(j2.worldState.etiquetteAndSafety.focusModeName).toBe('Work');
  });

  it('converts iOS Shortcuts webhooks via /api/webhooks/shortcut and /api/shortcuts', async () => {
    const server = await startTestServer();

    const r1 = await fetch(`${server.baseUrl}/api/shortcuts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'focus_change', value: 'Deep Focus' }),
    });
    expect(r1.status).toBe(200);
    const j1 = (await r1.json()) as {
      ok: boolean;
      signals: SignalEnvelope[];
      worldState: { etiquetteAndSafety: { isFocusModeActive: boolean; focusModeName: string } };
    };
    expect(j1.ok).toBe(true);
    expect(j1.signals[0].source).toBe('os.focus');
    expect(j1.worldState.etiquetteAndSafety.isFocusModeActive).toBe(true);
    expect(j1.worldState.etiquetteAndSafety.focusModeName).toBe('Deep Focus');

    // Spotify app_open activates shortcut signal gate
    const r2 = await fetch(`${server.baseUrl}/api/webhooks/shortcut`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'app_open', value: 'Spotify' }),
    });
    expect(r2.status).toBe(200);
    expect(server.spotifyPoller.getStatus().activeGates).toContain('shortcut');

    // Wi-Fi join hashes SSID and wifi_leave disconnects
    const r3 = await fetch(`${server.baseUrl}/api/webhooks/shortcut`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'wifi_join', value: 'Office-5G' }),
    });
    expect(r3.status).toBe(200);
    const j3 = (await r3.json()) as { signals: SignalEnvelope<{ wifiConnected: boolean; radioHashes: string[] }>[] };
    expect(j3.signals[0].source).toBe('net.ambient_sig');
    expect(j3.signals[0].payload.wifiConnected).toBe(true);
    expect(j3.signals[0].payload.radioHashes).toHaveLength(1);

    // mic_handoff webhook triggers MIC_HANDOFF_REQ
    const r4 = await fetch(`${server.baseUrl}/api/webhooks/shortcut`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'mic_handoff', value: 'mac-work' }),
    });
    expect(r4.status).toBe(200);
    const j4 = (await r4.json()) as { continuityReply: ContinuityMessage };
    expect(j4.continuityReply.type).toBe('MIC_HANDOFF_ACK');
  });

  it('serves Even Hub 2.5.0 Widget data.endpoint (<=32B LVGL-safe summary) and notify.endpoint with 256-ID dedup', async () => {
    const server = await startTestServer();

    // Submit a card with emoji and long title to verify LVGL sanitization & 32B truncation
    const now = Date.now();
    server.engine.submitCandidate(
      {
        id: 'card_widget_test',
        dedupeKey: 'widget_test',
        family: 'weather_shift',
        tier: 'P0_SAFETY_URGENT',
        createdAtMs: now,
        expiresAtMs: now + 20_000,
        eyebrow: 'RAIN ALERT 🌧️',
        headline: 'Heavy Downpour Starting In 5 Minutes Near Mission Street ☔️',
        detail: 'Grab umbrella before stepping outside 🏃‍♂️',
        actions: [{ id: 'ok', label: 'Got it', command: 'dismiss' }],
        triggerConfidence: 1,
        domainSignal: 1,
      },
      now,
    );

    const dataRes = await fetch(`${server.baseUrl}/api/widget/data`, {
      headers: {
        'X-EvenHub-Recipient-Id': 'user-abc',
        'X-EvenHub-Plugin-Version': '1.0.0',
      },
    });
    expect(dataRes.status).toBe(200);
    const widgetData = (await dataRes.json()) as {
      eyebrow: string;
      summary: string;
      headline: string;
      detail: string;
      secondary: string;
      footer: string;
      situation: string;
      nextPlace: string | null;
      battery: number;
      updatedAt: string;
    };
    expect(Buffer.byteLength(widgetData.summary, 'utf8')).toBeLessThanOrEqual(32);
    expect(widgetData.summary).not.toMatch(/[\u{1F000}-\u{1FFFF}]/u);
    expect(widgetData.eyebrow).toContain('RAIN ALERT');
    expect(widgetData.headline).toContain('Heavy Downpour');
    expect(widgetData.detail).toContain('Grab umbrella');
    expect(widgetData.battery).toBe(92);
    expect(typeof widgetData.updatedAt).toBe('string');

    // Enqueue a second notification to test 1-per-poll and receivedIds deduplication
    const n2 = server.enqueueWidgetNotification({
      id: 'notif_second',
      title: 'A'.repeat(130),
      description: 'B'.repeat(1200),
    });
    expect(n2.title.length).toBeLessThanOrEqual(100);
    expect(n2.description.length).toBeLessThanOrEqual(1000);

    // Poll 1 for recipient-1 -> returns first notification (from presented card)
    const p1 = await fetch(`${server.baseUrl}/api/widget/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-EvenHub-Recipient-Id': 'recipient-1',
        'X-EvenHub-Plugin-Version': '1.0.0',
      },
      body: JSON.stringify({ receivedIds: [] }),
    });
    const j1 = (await p1.json()) as { notification: { available: boolean; id?: string; title?: string; description?: string } };
    expect(j1.notification.available).toBe(true);
    const firstId = j1.notification.id!;
    expect(firstId).toBeTruthy();

    // Poll 2 WITHOUT acknowledging firstId -> returns firstId again (deferred while plugin open semantics)
    const p2 = await fetch(`${server.baseUrl}/api/widget/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-EvenHub-Recipient-Id': 'recipient-1',
      },
      body: JSON.stringify({ receivedIds: [] }),
    });
    const j2 = (await p2.json()) as { notification: { available: boolean; id?: string } };
    expect(j2.notification.id).toBe(firstId);

    // Poll 3 acknowledging firstId -> returns second notification (truncated <=100 / <=1000 chars)
    const p3 = await fetch(`${server.baseUrl}/api/widget/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-EvenHub-Recipient-Id': 'recipient-1',
      },
      body: JSON.stringify({ receivedIds: [firstId] }),
    });
    const j3 = (await p3.json()) as { notification: { available: boolean; id?: string; title?: string; description?: string } };
    expect(j3.notification.available).toBe(true);
    expect(j3.notification.id).toBe('notif_second');
    expect(j3.notification.title!.length).toBeLessThanOrEqual(100);
    expect(j3.notification.description!.length).toBeLessThanOrEqual(1000);

    // Poll 4 acknowledging notif_second -> none left!
    const p4 = await fetch(`${server.baseUrl}/api/widget/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-EvenHub-Recipient-Id': 'recipient-1',
      },
      body: JSON.stringify({ receivedIds: ['notif_second'] }),
    });
    const j4 = (await p4.json()) as { notification: { available: boolean } };
    expect(j4).toEqual({ notification: { available: false } });

    // Poll 5 with EMPTY receivedIds still remembers previous ACKs for recipient-1!
    const p5 = await fetch(`${server.baseUrl}/api/widget/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-EvenHub-Recipient-Id': 'recipient-1',
      },
      body: JSON.stringify({ receivedIds: [] }),
    });
    expect(await p5.json()).toEqual({ notification: { available: false } });

    // Independent recipient-2 still receives firstId!
    const pOther = await fetch(`${server.baseUrl}/api/widget/notify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-EvenHub-Recipient-Id': 'recipient-2',
      },
      body: JSON.stringify({ receivedIds: [] }),
    });
    const jOther = (await pOther.json()) as { notification: { available: boolean; id?: string } };
    expect(jOther.notification.available).toBe(true);
    expect(jOther.notification.id).toBe(firstId);
  });

  it('supports /api/feedback (thumbs up/down, undo, rule pin), /api/rules CRUD, /api/gesture, and /api/snapshot', async () => {
    const tmpState = path.join(os.tmpdir(), `contextos-relay-test-${Date.now()}.json`);
    const server = await startTestServer({ statePath: tmpState });

    const now = Date.now();
    const trace = server.engine.submitCandidate(
      {
        id: 'card_fb_1',
        dedupeKey: 'fb_test',
        family: 'music',
        tier: 'P0_SAFETY_URGENT',
        createdAtMs: now,
        expiresAtMs: now + 15_000,
        eyebrow: 'NOW PLAYING',
        headline: 'Midnight City',
        detail: 'M83',
        actions: [{ id: 'next', label: 'Next', command: 'media_next' }],
        triggerConfidence: 1,
        domainSignal: 1,
      },
      now,
    );

    // Explicit thumbs-down + pin rule
    const fbRes = await fetch(`${server.baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decisionId: trace.decisionId,
        rating: 'down',
        pinNeverInCurrentSituation: true,
        source: 'ios_timeline',
      }),
    });
    expect(fbRes.status).toBe(200);
    const fbJson = (await fbRes.json()) as {
      updated: boolean;
      ruleCreated?: { id: string; effect: string };
      decision: { explicitRating: string };
    };
    expect(fbJson.updated).toBe(true);
    expect(fbJson.ruleCreated?.effect).toBe('NEVER');
    expect(fbJson.decision.explicitRating).toBe('down');

    // Undo feedback
    const undoRes = await fetch(`${server.baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decisionId: trace.decisionId, isUndo: true }),
    });
    const undoJson = (await undoRes.json()) as { updated: boolean; decision: { explicitRating: string | null } };
    expect(undoJson.updated).toBe(true);
    expect(undoJson.decision.explicitRating).toBeNull();

    // Add + delete rule via /api/rules
    const addRuleRes = await fetch(`${server.baseUrl}/api/rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        effect: 'NEVER',
        family: 'focus_nudge',
        situation: 'DEEP_WORK',
        label: 'Quiet deep work',
      }),
    });
    expect(addRuleRes.status).toBe(201);
    const addRuleJson = (await addRuleRes.json()) as { rule: { id: string } };

    const delRuleRes = await fetch(`${server.baseUrl}/api/rules/${encodeURIComponent(addRuleJson.rule.id)}`, {
      method: 'DELETE',
    });
    expect(delRuleRes.status).toBe(200);
    expect((await delRuleRes.json()) as { deleted: boolean }).toMatchObject({ deleted: true });

    // Hardware gesture after 300ms arrival grace
    const gestRes = await fetch(`${server.baseUrl}/api/gesture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'CLICK', source: 'ring', nowMs: now + 500 }),
    });
    expect(gestRes.status).toBe(200);
    const gestJson = (await gestRes.json()) as { handled: boolean; note: string };
    expect(gestJson.handled).toBe(true);
    expect(gestJson.note).toBe('ACTION_TAKEN');

    // Snapshot includes clients summary & rules
    const snapRes = await fetch(`${server.baseUrl}/api/snapshot`);
    expect(snapRes.status).toBe(200);
    const snapJson = (await snapRes.json()) as {
      rules: unknown[];
      clients: { total: number };
      worldState: { dominantSituation: string };
    };
    expect(snapJson.rules.length).toBeGreaterThanOrEqual(1);
    expect(snapJson.clients.total).toBe(0);

    // State persisted to disk cleanly
    expect(fs.existsSync(tmpState)).toBe(true);
    fs.rmSync(tmpState, { force: true });
  });

  it('routes WebSocket duplex Continuity & Mic Handoff with EC-56 coworker speech filtering', async () => {
    const server = await startTestServer();

    const desktop = await createWsCollector(`${server.wsUrl}?role=desktop_agent&hostId=mac-pro&hostName=MacBook%20Pro`);
    const glasses = await createWsCollector(`${server.wsUrl}?role=g2_plugin&clientId=g2-lens`);

    try {
      // Initial world_state arrives on connect
      await desktop.waitFor((m) => m.type === 'world_state');
      await glasses.waitFor((m) => m.type === 'world_state');

      // 1. Desktop sends PRESENCE_HEARTBEAT
      const now = Date.now();
      const hb: ContinuityMessage = {
        type: 'PRESENCE_HEARTBEAT',
        hostId: 'mac-pro',
        hostName: 'MacBook Pro',
        os: 'macos',
        observedAtMs: now,
        screenLocked: false,
        hidIdleSec: 2,
        appCategory: 'ide',
        frontmostApp: 'Cursor',
        micInUse: false,
        camInUse: false,
        fullScreenMedia: false,
        proximityOk: true,
      };
      desktop.ws.send(JSON.stringify(hb));
      await glasses.waitFor((m) => m.type === 'PRESENCE_HEARTBEAT' && m.hostId === 'mac-pro');

      // 2. Desktop initiates MIC_HANDOFF_REQ -> both peers receive MIC_HANDOFF_ACK & mic_handoff_control(openMic: true)
      const sessionId = 'mic_sess_duplex_1';
      const req: ContinuityMessage = {
        type: 'MIC_HANDOFF_REQ',
        sessionId,
        targetHostId: 'mac-pro',
        initiator: 'desktop_hotkey',
        targetSink: 'focused_cursor',
        autoEndpointSilenceMs: 2_200,
      };
      desktop.ws.send(JSON.stringify(req));

      const ackDesktop = await desktop.waitFor((m) => m.type === 'MIC_HANDOFF_ACK' && m.sessionId === sessionId);
      expect(ackDesktop.sampleRateHz).toBe(16000);
      const micOpen = await glasses.waitFor((m) => m.type === 'mic_handoff_control' && m.openMic === true);
      expect(micOpen.openMic).toBe(true);

      // 3. Glasses streams PCM frames: self (forwarded), other/coworker (DROPPED!), self (forwarded)
      const selfChunk1: ContinuityMessage = {
        type: 'MIC_PCM_CHUNK',
        sessionId,
        seq: 1,
        speakerRole: 'self',
        direction: 0,
        pcmBase64: Buffer.from([1, 2, 3, 4]).toString('base64'),
      };
      const coworkerChunk: ContinuityMessage = {
        type: 'MIC_PCM_CHUNK',
        sessionId,
        seq: 2,
        speakerRole: 'other',
        direction: 140,
        pcmBase64: Buffer.from([9, 9, 9, 9]).toString('base64'),
      };
      const selfChunk2: ContinuityMessage = {
        type: 'MIC_PCM_CHUNK',
        sessionId,
        seq: 3,
        speakerRole: 'self',
        direction: 5,
        pcmBase64: Buffer.from([5, 6, 7, 8]).toString('base64'),
      };

      glasses.ws.send(JSON.stringify(selfChunk1));
      glasses.ws.send(JSON.stringify(coworkerChunk));
      glasses.ws.send(JSON.stringify(selfChunk2));

      await desktop.waitFor((m) => m.type === 'MIC_PCM_CHUNK' && m.seq === 3);

      const receivedChunks = desktop.messages.filter((m) => m.type === 'MIC_PCM_CHUNK');
      expect(receivedChunks.map((c) => c.seq)).toEqual([1, 3]);
      expect(receivedChunks.some((c) => c.speakerRole === 'other')).toBe(false);

      const handoffStatus = server.engine.micHandoff.getStatus();
      expect(handoffStatus.acceptedSelfFrames).toBe(2);
      expect(handoffStatus.droppedOtherFrames).toBe(1);

      // 4. Glasses sends transcript delta & commits handoff
      glasses.ws.send(
        JSON.stringify({
          type: 'MIC_TRANSCRIPT_DELTA',
          sessionId,
          partialText: 'ship the relay package',
          isFinal: true,
        } satisfies ContinuityMessage),
      );
      await desktop.waitFor((m) => m.type === 'MIC_TRANSCRIPT_DELTA');

      glasses.ws.send(
        JSON.stringify({
          type: 'MIC_HANDOFF_COMMIT',
          sessionId,
          finalText: 'ship the relay package',
        } satisfies ContinuityMessage),
      );

      const commitMsg = await desktop.waitFor((m) => m.type === 'MIC_HANDOFF_COMMIT' && m.sessionId === sessionId);
      expect(commitMsg.finalText).toBe('ship the relay package');
      const micClosed = await glasses.waitFor((m) => m.type === 'mic_handoff_control' && m.openMic === false);
      expect(micClosed.openMic).toBe(false);
    } finally {
      await desktop.close();
      await glasses.close();
    }
  });

  it('truncates UTF-8 strings safely to exact byte limits', () => {
    expect(Buffer.byteLength(truncateUtf8Bytes('Short summary', 32), 'utf8')).toBeLessThanOrEqual(32);
    expect(Buffer.byteLength(truncateUtf8Bytes('A very long track name that exceeds thirty two bytes easily', 32), 'utf8')).toBeLessThanOrEqual(32);
    expect(Buffer.byteLength(truncateUtf8Bytes('Café résumé naïve — Tokyo Station 🚆', 32), 'utf8')).toBeLessThanOrEqual(32);
  });
});

describe('SpotifyAdaptivePoller', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stays completely silent (0 calls) when signal-gated idle, then schedules remaining+800ms, +1500ms fast retry, and 18s heartbeat', async () => {
    vi.useFakeTimers();
    let fakeNow = 1_700_000_000_000;
    const responses: Array<() => Response> = [
      // 1. Track with 5000ms remaining -> boundary wait = 5000 + 800 = 5800ms
      () =>
        new Response(
          JSON.stringify({
            is_playing: true,
            progress_ms: 195_000,
            currently_playing_type: 'track',
            item: {
              id: 'track_A',
              name: 'Midnight City',
              duration_ms: 200_000,
              artists: [{ name: 'M83' }],
              album: { id: 'alb_1', name: 'Hurry Up' },
            },
            device: { id: 'dev_1', type: 'Smartphone' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      // 2. Boundary poll still returns track_A -> triggers 1 fast retry at +1500ms
      () =>
        new Response(
          JSON.stringify({
            is_playing: true,
            progress_ms: 199_900,
            currently_playing_type: 'track',
            item: {
              id: 'track_A',
              name: 'Midnight City',
              duration_ms: 200_000,
              artists: [{ name: 'M83' }],
              album: { id: 'alb_1', name: 'Hurry Up' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      // 3. Fast retry returns track_B with 120s remaining -> clamps to 18_000ms skip heartbeat
      () =>
        new Response(
          JSON.stringify({
            is_playing: true,
            progress_ms: 1_000,
            currently_playing_type: 'track',
            item: {
              id: 'track_B',
              name: 'Wait',
              duration_ms: 121_000,
              artists: [{ name: 'M83' }],
              album: { id: 'alb_1', name: 'Hurry Up' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    ];

    const fetchSpy = vi.fn(async () => {
      const next = responses.shift();
      return next ? next() : new Response(null, { status: 204 });
    });

    const receivedTracks: Array<string | null> = [];
    const poller = new SpotifyAdaptivePoller({
      accessToken: 'tok_test',
      fetchImpl: fetchSpy as unknown as typeof fetch,
      nowFn: () => fakeNow,
      onNowPlaying: (p) => receivedTracks.push(p.trackId),
    });

    poller.start();

    // Idle (no signal gate): advance 60s -> 0 calls!
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchSpy).toHaveBeenCalledTimes(0);

    // Flip audio signal gate -> immediate 0ms poll
    poller.setSignalGate('audio', true);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toContain('additional_types=track,episode');
    expect(poller.getStatus().lastScheduleReason).toBe('boundary');
    expect(poller.getStatus().lastScheduledDelayMs).toBe(5_800);

    // Local cursor interpolation advances without polling
    fakeNow += 2_000;
    expect(poller.getInterpolatedPlayback(fakeNow).elapsedSec).toBe(197);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Advance remaining 5800ms -> boundary poll fires, still track_A -> schedules 1 fast retry at +1500ms!
    fakeNow += 3_800;
    await vi.advanceTimersByTimeAsync(5_800);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(poller.getStatus().lastScheduleReason).toBe('boundary_retry');
    expect(poller.getStatus().lastScheduledDelayMs).toBe(1_500);
    expect(poller.getStatus().boundaryRetryPending).toBe(true);

    // Advance 1500ms -> fast retry sees track_B -> clamps next wait to 18_000ms heartbeat!
    fakeNow += 1_500;
    await vi.advanceTimersByTimeAsync(1_500);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(poller.getStatus().lastScheduleReason).toBe('heartbeat');
    expect(poller.getStatus().lastScheduledDelayMs).toBe(18_000);
    expect(poller.getStatus().boundaryRetryPending).toBe(false);
    expect(receivedTracks).toEqual(['track_A', 'track_A', 'track_B']);

    // Closing gate cancels scheduled timers -> 0 additional calls!
    poller.setSignalGate('audio', false);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchSpy).toHaveBeenCalledTimes(3);

    poller.stop();
  });

  it('handles 429 Retry-After exponential backoff, 204/ad/podcast responses, and Spotify Connect commands', async () => {
    vi.useFakeTimers();
    let fakeNow = 1_700_000_000_000;

    const rateEvents: Array<{ retryAfterMs: number; quotaExceeded: boolean; consecutive429s: number }> = [];
    const queue: Array<() => Response> = [
      // 1st 429 with Retry-After: 4 -> waits 4000ms
      () =>
        new Response(JSON.stringify({ error: { status: 429, message: 'Too many requests' } }), {
          status: 429,
          headers: { 'Retry-After': '4', 'Content-Type': 'application/json' },
        }),
      // 2nd consecutive 429 with Retry-After: 4 + QUOTA_EXCEEDED -> exponential 4000 * 2 = 8000ms
      () =>
        new Response(
          JSON.stringify({ error: { status: 429, message: 'Too many requests', reason: 'QUOTA_EXCEEDED' } }),
          {
            status: 429,
            headers: { 'Retry-After': '4', 'Content-Type': 'application/json' },
          },
        ),
      // 3rd poll: podcast episode
      () =>
        new Response(
          JSON.stringify({
            is_playing: true,
            progress_ms: 10_000,
            currently_playing_type: 'episode',
            item: {
              id: 'ep_1',
              type: 'episode',
              name: 'Ambient Computing Deep Dive',
              duration_ms: 1_800_000,
              show: { id: 'show_1', name: 'Hardware Lab' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      // 4th: ad response
      () =>
        new Response(
          JSON.stringify({
            is_playing: true,
            progress_ms: 5_000,
            currently_playing_type: 'ad',
            item: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      // 5th: 204 No Content
      () => new Response(null, { status: 204 }),
      // 6th: Connect POST /next -> 204
      () => new Response(null, { status: 204 }),
      // 7th: Connect PUT /pause -> 204
      () => new Response(null, { status: 204 }),
    ];

    const fetchSpy = vi.fn(async () => queue.shift()!());
    const poller = new SpotifyAdaptivePoller({
      accessToken: 'tok_test',
      fetchImpl: fetchSpy as unknown as typeof fetch,
      nowFn: () => fakeNow,
      onRateLimited: (info) => rateEvents.push(info),
    });

    poller.setSignalGate('manual', true);

    // 1st 429 -> 4000ms backoff
    expect(await poller.pollOnce()).toBeNull();
    expect(rateEvents[0]).toEqual({ retryAfterMs: 4_000, quotaExceeded: false, consecutive429s: 1 });
    expect(poller.getStatus().backoffUntilMs).toBe(fakeNow + 4_000);

    // Polling during backoff window is skipped (0 extra fetch calls!)
    expect(await poller.pollOnce()).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Advance past 1st backoff -> 2nd consecutive 429 -> 8000ms backoff + quotaExceeded
    fakeNow += 4_000;
    expect(await poller.pollOnce()).toBeNull();
    expect(rateEvents[1]).toEqual({ retryAfterMs: 8_000, quotaExceeded: true, consecutive429s: 2 });

    // Advance past 2nd backoff -> podcast episode succeeds & resets 429 counter!
    fakeNow += 8_000;
    const pod = await poller.pollOnce();
    expect(pod?.mediaType).toBe('podcast');
    expect(pod?.title).toBe('Ambient Computing Deep Dive');
    expect(pod?.artist).toBe('Hardware Lab');
    expect(poller.getStatus().consecutive429s).toBe(0);
    expect(poller.getStatus().quotaExceeded).toBe(false);

    // Ad handling
    const ad = await poller.pollOnce();
    expect(ad?.title).toBe('Advertisement');
    expect(ad?.trackId).toBeNull();

    // 204 No Content handling
    const empty = await poller.pollOnce();
    expect(empty?.isPlaying).toBe(false);
    expect(empty?.trackId).toBeNull();

    // Spotify Connect commands
    const nextRes = await poller.next();
    expect(nextRes.ok).toBe(true);
    expect(fetchSpy.mock.calls[5][0]).toBe('https://api.spotify.com/v1/me/player/next');
    expect(fetchSpy.mock.calls[5][1]?.method).toBe('POST');

    const pauseRes = await poller.pause();
    expect(pauseRes.ok).toBe(true);
    expect(fetchSpy.mock.calls[6][0]).toBe('https://api.spotify.com/v1/me/player/pause');
    expect(fetchSpy.mock.calls[6][1]?.method).toBe('PUT');

    poller.stop();
  });

  it('serves live album art on /api/widget/data + /api/media/artwork, enforces IP allowlist & /api/policy/interrupt', async () => {
    const server = new ContextOSRelayServer({
      port: 0,
      host: '127.0.0.1',
      tickIntervalMs: 0,
      allowedIps: ['127.0.0.1', '::1'],
    });
    const restricted = new ContextOSRelayServer({
      port: 0,
      host: '127.0.0.1',
      tickIntervalMs: 0,
      allowedIps: ['172.16.1.10'],
    });
    await server.start();
    await restricted.start();
    try {

    // Fallback PNG artwork is always served cleanly
    const artFallback = await fetch(`${server.baseUrl}/api/media/artwork`);
    expect(artFallback.status).toBe(200);
    expect(artFallback.headers.get('content-type')).toBe('image/png');
    expect(artFallback.headers.get('x-artwork-fallback')).toBe('1');

    // Ingest live artwork via POST /api/media (valid 1x1 PNG)
    const tinyPngB64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const mediaRes = await fetch(`${server.baseUrl}/api/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Midnight City',
        artist: 'M83',
        source: 'YouTube Music',
        isPlaying: true,
        artworkBase64: tinyPngB64,
      }),
    });
    expect(mediaRes.status).toBe(200);
    const mediaJson = (await mediaRes.json()) as {
      ok: boolean;
      widget: { eyebrow: string; headline: string; detail: string; artwork: string; artworkVersion: string };
    };
    expect(mediaJson.widget.eyebrow).toBe('NOW PLAYING');
    expect(mediaJson.widget.detail).toBe('M83 - YouTube Music');
    expect(mediaJson.widget.artwork).toBe(tinyPngB64);

    const artLive = await fetch(`${server.baseUrl}/api/media/artwork`);
    expect(artLive.status).toBe(200);
    expect(artLive.headers.get('x-artwork-fallback')).toBe('0');

    // /api/policy/interrupt allows in default state, defers normal alerts during active call
    const pOpen = await fetch(`${server.baseUrl}/api/policy/interrupt?category=agent_alert&urgency=normal`);
    expect(pOpen.status).toBe(200);
    const jOpen = (await pOpen.json()) as { allow: boolean; deferSec: number };
    expect(jOpen.allow).toBe(true);

    // Put engine into active phone call -> normal deferred, high still allowed
    const now = Date.now();
    server.engine.ingestSignal({
      id: 'focus_call_test',
      source: 'os.focus',
      observedAtMs: now,
      receivedAtMs: now,
      rawConfidence: 1,
      payload: { isFocused: false, focusName: null, isOnPhoneCall: true },
    });
    server.engine.tick(now);

    const pNorm = await fetch(`${server.baseUrl}/api/policy/interrupt?category=agent_alert&urgency=normal`);
    const jNorm = (await pNorm.json()) as { allow: boolean; deferSec: number };
    expect(jNorm.allow).toBe(false);
    expect(jNorm.deferSec).toBeGreaterThanOrEqual(60);

    const pHigh = await fetch(`${server.baseUrl}/api/policy/interrupt?category=agent_alert&urgency=high`);
    const jHigh = (await pHigh.json()) as { allow: boolean };
    expect(jHigh.allow).toBe(true);

    // Non-allowlisted peer IP server blocks localhost with 403
    const blocked = await fetch(`${restricted.baseUrl}/health`);
    expect(blocked.status).toBe(403);
    } finally {
      await server.stop();
      await restricted.stop();
    }
  });

  it('auto-discovers YTMDesktop2 API, strips - Topic artist suffix, extracts thumbnail, and executes direct controls', async () => {
    const httpMod = await import('node:http');
    const { YTMDesktop2Provider } = await import('../../desktop-agent/src/mediaProviders.js');

    const commands: string[] = [];
    const mockServer = httpMod.createServer((req, res) => {
      if (req.url === '/track/state' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'dX3k_QDnzHE', playing: true, progress: 88, duration: 243 }));
        return;
      }
      if (req.url === '/track' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'dX3k_QDnzHE',
            video: {
              videoId: 'dX3k_QDnzHE',
              title: 'Midnight City',
              author: 'M83 - Topic',
              lengthSeconds: '243',
              thumbnail: {
                thumbnails: [
                  { url: 'https://lh3.googleusercontent.com/art-60', width: 60 },
                  { url: 'https://lh3.googleusercontent.com/art-226', width: 226 },
                ],
              },
            },
            music: { album: "Hurry Up, We're Dreaming" },
          }),
        );
        return;
      }
      if (req.method === 'POST' && req.url?.startsWith('/track/')) {
        commands.push(req.url);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = mockServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const provider = new YTMDesktop2Provider({ port, tokenFile: '/nonexistent-test-token' });
      const snap = await provider.readNowPlaying();
      expect(snap).not.toBeNull();
      expect(snap?.title).toBe('Midnight City');
      expect(snap?.artist).toBe('M83');
      expect(snap?.albumId).toBe("Hurry Up, We're Dreaming");
      expect(snap?.artworkUrl).toBe('https://lh3.googleusercontent.com/art-226');
      expect(snap?.provider).toBe('ytmdesktop2');
      expect(snap?.sourceLabel).toBe('YouTube Music');

      expect(await provider.executeControl('next')).toBe(true);
      expect(await provider.executeControl('play_pause')).toBe(true);
      expect(commands).toEqual(['/track/next', '/track/pause']);
    } finally {
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    }
  });

  it('handles incoming text messages (/api/message), generates situation-aware quick replies, prioritizes widget, and dispatches replies', async () => {
    const server = new ContextOSRelayServer({ port: 0, host: '127.0.0.1', tickIntervalMs: 0 });
    await server.start();
    try {
      const res = await fetch(`${server.baseUrl}/api/message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sender: 'Sarah',
          handle: '+61400111222',
          body: 'Hey, are you free for coffee in 10 mins?',
          channel: 'imessage',
        }),
      });
      expect(res.status).toBe(200);
      const j = (await res.json()) as {
        ok: boolean;
        message: { id: string; sender: string; quickReplies: string[] };
        widget: { eyebrow: string; headline: string; detail: string; footer: string };
      };
      expect(j.ok).toBe(true);
      expect(j.message.sender).toBe('Sarah');
      expect(j.message.quickReplies.length).toBeGreaterThanOrEqual(2);
      expect(j.widget.eyebrow).toContain('SARAH');
      expect(j.widget.detail).toContain('coffee');

      const replyRes = await fetch(`${server.baseUrl}/api/message/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId: j.message.id, replyText: 'On my way now!' }),
      });
      expect(replyRes.status).toBe(200);

      // Once replied, active unread message clears cleanly
      const listRes = await fetch(`${server.baseUrl}/api/messages`);
      const listJson = (await listRes.json()) as { activeMessage: unknown };
      expect(listJson.activeMessage).toBeNull();
    } finally {
      await server.stop();
    }
  });

  it('enforces strict Even Hub 2.5.0 widget manifest and layout schema (20-100px images, exact PNG dims, <=32B defaults)', () => {
    const widgetDir = path.resolve(process.cwd(), 'packages/g2-hud-plugin/public/widget');
    const manifest = JSON.parse(fs.readFileSync(path.join(widgetDir, 'manifest.json'), 'utf8')) as Record<string, any>;
    const layout = JSON.parse(fs.readFileSync(path.join(widgetDir, 'layout.json'), 'utf8')) as Record<string, any>;

    expect('icon' in manifest).toBe(false);
    expect(manifest.data.interval).toBeGreaterThanOrEqual(60);
    expect(manifest.notify.interval).toBeGreaterThanOrEqual(60);

    const imageDims = new Map<string, { width: number; height: number }>();
    for (const view of ['card', 'expanded'] as const) {
      const v = layout[view];
      const maxW = view === 'card' ? 352 : 576;
      const maxH = 288;
      expect(v.textObject.length).toBeLessThanOrEqual(8);
      expect((v.imageObject ?? []).length).toBeLessThanOrEqual(4);
      expect(v.containerTotalNum).toBe(v.textObject.length + (v.imageObject?.length ?? 0));
      for (const t of v.textObject) {
        expect(typeof t.content).toBe('string');
        expect(t.content.length).toBeGreaterThan(0);
        expect(Buffer.byteLength(t.content, 'utf8')).toBeLessThanOrEqual(32);
        expect(t.xPosition + t.width).toBeLessThanOrEqual(maxW);
        expect(t.yPosition + t.height).toBeLessThanOrEqual(maxH);
      }
      for (const im of v.imageObject ?? []) {
        // Official Even App 2.5.0 Widget spec: images MUST be 20–100 px on each side!
        expect(im.width, `${view}.${im.containerName}.width must be 20..100`).toBeGreaterThanOrEqual(20);
        expect(im.width, `${view}.${im.containerName}.width must be 20..100`).toBeLessThanOrEqual(100);
        expect(im.height, `${view}.${im.containerName}.height must be 20..100`).toBeGreaterThanOrEqual(20);
        expect(im.height, `${view}.${im.containerName}.height must be 20..100`).toBeLessThanOrEqual(100);
        expect(im.xPosition + im.width).toBeLessThanOrEqual(maxW);
        expect(im.yPosition + im.height).toBeLessThanOrEqual(maxH);
        imageDims.set(im.containerName, { width: im.width, height: im.height });
      }
    }

    for (const [k, v] of Object.entries(manifest.defaultData.response as Record<string, string>)) {
      if (k === 'artwork' || imageDims.has(k)) {
        const png = Buffer.from(v, 'base64');
        expect(png.length, `defaultData.response.${k} must be a valid non-empty PNG`).toBeGreaterThan(32);
        expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
        const expected = imageDims.get(k);
        if (expected) {
          expect(png.readUInt32BE(16)).toBe(expected.width);
          expect(png.readUInt32BE(20)).toBe(expected.height);
        }
      } else {
        expect(Buffer.byteLength(v, 'utf8'), `defaultData.response.${k} <= 32B`).toBeLessThanOrEqual(32);
      }
    }
  });

  it('serves all 50 cards (/api/context/cards), classifies universal webhooks (/api/context/intake), and previews any card with bespoke 96x96 PNG art', async () => {
    const server = new ContextOSRelayServer({ port: 0, host: '127.0.0.1', tickIntervalMs: 0 });
    await server.start();
    try {
      // 1. Catalog exposes all 50 unique cards
      const catRes = await fetch(`${server.baseUrl}/api/context/cards`);
      expect(catRes.status).toBe(200);
      const catJson = (await catRes.json()) as { total: number; catalog: Array<{ id: string }>; winner: { id: string } };
      expect(catJson.total).toBe(50);
      expect(catJson.catalog).toHaveLength(50);

      // 2. Universal intake classifies a UniFi Protect Doorbell event -> P0 smart_doorbell + custom 96x96 PNG artwork
      const doorRes = await fetch(`${server.baseUrl}/api/context/intake`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app: 'UniFi Protect',
          title: 'Front Door',
          body: 'Person detected at front porch',
        }),
      });
      expect(doorRes.status).toBe(200);
      const doorJson = (await doorRes.json()) as {
        ok: boolean;
        classified: { cardId: string };
        winner: { id: string };
        notifyQueued: boolean;
        widget: { cardId: string; eyebrow: string; summary: string; artwork: string };
      };
      expect(doorJson.classified.cardId).toBe('smart_doorbell');
      expect(doorJson.winner.id).toBe('smart_doorbell');
      expect(doorJson.widget.cardId).toBe('smart_doorbell');
      expect(doorJson.notifyQueued).toBe(true);
      const doorPng = Buffer.from(doorJson.widget.artwork, 'base64');
      expect(doorPng.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      expect(doorPng.readUInt32BE(16)).toBe(96);
      expect(doorPng.readUInt32BE(20)).toBe(96);

      // 3. Universal intake classifies Uber pickup -> rideshare_arriving
      const uberRes = await fetch(`${server.baseUrl}/api/context/intake`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app: 'Uber',
          title: 'Alex in White Camry',
          body: 'Arriving in 2 min · Plate XYZ-981',
        }),
      });
      const uberJson = (await uberRes.json()) as { classified: { cardId: string } };
      expect(uberJson.classified.cardId).toBe('rideshare_arriving');

      // 4. 1-tap preview pins ANY of the 50 cards with its custom 96x96 PNG artwork
      const prevRes = await fetch(`${server.baseUrl}/api/context/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cardId: 'boarding_pass_gate_change', durationSec: 60 }),
      });
      expect(prevRes.status).toBe(200);
      const prevJson = (await prevRes.json()) as {
        ok: boolean;
        card: { id: string };
        widget: { cardId: string; eyebrow: string; summary: string; artwork: string };
      };
      expect(prevJson.card.id).toBe('boarding_pass_gate_change');
      expect(prevJson.widget.cardId).toBe('boarding_pass_gate_change');
      expect(Buffer.byteLength(prevJson.widget.summary, 'utf8')).toBeLessThanOrEqual(32);

      // 5. HEAD /api/media/artwork?cardId=server_alert works cleanly
      const headArt = await fetch(`${server.baseUrl}/api/media/artwork?cardId=server_alert`, { method: 'HEAD' });
      expect(headArt.status).toBe(200);
      expect(headArt.headers.get('content-type')).toBe('image/png');
    } finally {
      await server.stop();
    }
  });

  it('serves /connect portal, /api/integrations (42 services), PKCE OAuth start, and native /api/webhooks/:provider ingress', async () => {
    const server = new ContextOSRelayServer({
      port: 0,
      host: '127.0.0.1',
      tickIntervalMs: 0,
      connectorsPath: null,
    });
    await server.start();
    try {
      // 1. Mobile Safari 1-Tap Connect portal renders cleanly
      const portalRes = await fetch(`${server.baseUrl}/connect`);
      expect(portalRes.status).toBe(200);
      expect(portalRes.headers.get('content-type')).toContain('text/html');
      const html = await portalRes.text();
      expect(html).toContain('1-Tap Consumer Connections');
      expect(html).toContain('UniFi Protect');

      // 2. /api/integrations exposes all 42 services with full webhook URLs
      const intRes = await fetch(`${server.baseUrl}/api/integrations`);
      expect(intRes.status).toBe(200);
      const intJson = (await intRes.json()) as {
        total: number;
        integrations: Array<{ id: string; webhookUrl: string | null }>;
      };
      expect(intJson.total).toBeGreaterThanOrEqual(42);
      const unifi = intJson.integrations.find((i) => i.id === 'unifi-protect');
      expect(unifi?.webhookUrl).toContain('/api/webhooks/unifi-protect');

      // 3. Configure Spotify PKCE OAuth Client ID -> /api/oauth/spotify/start redirects with S256 PKCE
      const cfgRes = await fetch(`${server.baseUrl}/api/connectors/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'spotify', clientId: 'test_spotify_client_123' }),
      });
      expect(cfgRes.status).toBe(200);
      const authRes = await fetch(`${server.baseUrl}/api/oauth/spotify/start`, { redirect: 'manual' });
      expect(authRes.status).toBe(302);
      const loc = authRes.headers.get('location') ?? '';
      expect(loc).toContain('https://accounts.spotify.com/authorize');
      expect(loc).toContain('code_challenge_method=S256');
      expect(loc).toContain('client_id=test_spotify_client_123');

      // 4. Native Slack url_verification challenge works out of the box
      const slackRes = await fetch(`${server.baseUrl}/api/webhooks/slack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'url_verification', challenge: 'ctx_challenge_42' }),
      });
      expect(slackRes.status).toBe(200);
      expect(await slackRes.json()).toEqual({ challenge: 'ctx_challenge_42' });

      // 5. Native UniFi Protect doorbell webhook updates live Dashboard Widget with custom 96x96 PNG
      const unifiRes = await fetch(`${server.baseUrl}/api/webhooks/unifi-protect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          alarm: {
            name: 'Front Porch Ring',
            triggers: [{ key: 'ring', device: 'G4 Doorbell Pro' }],
          },
        }),
      });
      expect(unifiRes.status).toBe(200);
      const unifiJson = (await unifiRes.json()) as {
        ok: boolean;
        winner: { id: string };
        widget: { cardId: string; artwork: string };
      };
      expect(unifiJson.winner.id).toBe('smart_doorbell');
      expect(unifiJson.widget.cardId).toBe('smart_doorbell');
      expect(Buffer.from(unifiJson.widget.artwork, 'base64').subarray(0, 4).toString('hex')).toBe('89504e47');

      // 6. Native GitHub workflow failure webhook activates pr_ci_status
      const ghRes = await fetch(`${server.baseUrl}/api/webhooks/github`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-github-event': 'workflow_run' },
        body: JSON.stringify({
          action: 'completed',
          repository: { full_name: 'tootster/even-contextos', name: 'even-contextos' },
          workflow_run: { name: 'CI Build', conclusion: 'failure', head_branch: 'main' },
        }),
      });
      expect(ghRes.status).toBe(200);
      const ghJson = (await ghRes.json()) as { ok: boolean; eventsCount: number };
      expect(ghJson.eventsCount).toBeGreaterThanOrEqual(1);
    } finally {
      await server.stop();
    }
  });
});
