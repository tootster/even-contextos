import { describe, expect, it, vi } from 'vitest';
import {
  FDA_UNAVAILABLE_MESSAGE,
  MacNotificationsWatcher,
  friendlyAppName,
  isSelfNotification,
  parseNotificationPlistJson,
  xmlPlistToJson,
  type MacNotificationRecord,
} from '../src/macNotificationsBridge.js';
import type { CommandRunner } from '../src/macSensors.js';

describe('parseNotificationPlistJson', () => {
  it('extracts titl, subt, body, and app from standard usernoted req plist JSON', () => {
    const json = JSON.stringify({
      app: 'com.ubercab.UberClient',
      req: {
        titl: 'Uber',
        subt: 'Toyota Camry · ABC-123',
        body: 'Your driver is 2 min away',
      },
    });

    const parsed = parseNotificationPlistJson(json);
    expect(parsed).toEqual({
      app: 'com.ubercab.UberClient',
      title: 'Uber',
      subtitle: 'Toyota Camry · ABC-123',
      body: 'Your driver is 2 min away',
      isFromIphone: false,
    });
  });

  it('extracts flat top-level titl, subt, body, and app fields', () => {
    const json = JSON.stringify({
      app: 'com.tinyspeck.tinyspeckmacgap',
      titl: '#engineering',
      subt: 'Sarah',
      body: 'Can you review PR #42?',
    });

    const parsed = parseNotificationPlistJson(json);
    expect(parsed).toEqual({
      app: 'com.tinyspeck.tinyspeckmacgap',
      title: '#engineering',
      subtitle: 'Sarah',
      body: 'Can you review PR #42?',
      isFromIphone: false,
    });
  });

  it('detects iPhone Mirroring cues and unwraps mirrored bundle ID from orig', () => {
    const json = JSON.stringify({
      app: 'com.apple.ScreenContinuity',
      orig: 'com.ui.protect',
      req: {
        titl: 'Front Door',
        subt: 'Person Detected',
        body: 'Motion at front porch',
      },
    });

    const parsed = parseNotificationPlistJson(json);
    expect(parsed).toEqual({
      app: 'com.ui.protect',
      title: 'Front Door',
      subtitle: 'Person Detected',
      body: 'Motion at front porch',
      isFromIphone: true,
    });
  });

  it('detects iPhone Mirroring via mirrored/remote flags and srce hints', () => {
    const byFlag = parseNotificationPlistJson(
      JSON.stringify({
        app: 'com.doordash.driver',
        mirrored: true,
        req: { titl: 'DoorDash', body: 'Order arriving in 4 min' },
      }),
    );
    expect(byFlag?.isFromIphone).toBe(true);

    const bySrce = parseNotificationPlistJson(
      JSON.stringify({
        app: 'com.apple.Passbook',
        srce: 'iPhone 16 Pro',
        req: { titl: 'Coffee Shop', body: '$5.50 via Apple Pay' },
      }),
    );
    expect(bySrce?.isFromIphone).toBe(true);
  });

  it('returns null for empty, invalid, or non-object JSON', () => {
    expect(parseNotificationPlistJson('')).toBeNull();
    expect(parseNotificationPlistJson('not-json')).toBeNull();
    expect(parseNotificationPlistJson('[1, 2, 3]')).toBeNull();
    expect(parseNotificationPlistJson('null')).toBeNull();
  });

  it('parses Apple XML plist fallback containing <date>, <data>, and XML entities', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>app</key>
  <string>com.ubercab.UberClient</string>
  <key>date</key>
  <date>2026-12-16T06:33:16Z</date>
  <key>blob</key>
  <data>AQI=</data>
  <key>req</key>
  <dict>
    <key>titl</key>
    <string>Uber &amp; Co</string>
    <key>subt</key>
    <string>Arriving &lt;2m</string>
    <key>body</key>
    <string>Driver outside</string>
  </dict>
</dict>
</plist>`;

    const json = xmlPlistToJson(xml);
    expect(json).not.toBeNull();
    const parsed = parseNotificationPlistJson(json!);
    expect(parsed).toEqual({
      app: 'com.ubercab.UberClient',
      title: 'Uber & Co',
      subtitle: 'Arriving <2m',
      body: 'Driver outside',
      isFromIphone: false,
    });
  });
});

describe('friendlyAppName', () => {
  it('maps common macOS and iOS bundle IDs to friendly app names', () => {
    expect(friendlyAppName('com.ubercab.UberClient')).toBe('Uber');
    expect(friendlyAppName('com.ubercab.UberEats')).toBe('Uber Eats');
    expect(friendlyAppName('com.tinyspeck.tinyspeckmacgap')).toBe('Slack');
    expect(friendlyAppName('com.ui.protect')).toBe('UniFi Protect');
    expect(friendlyAppName('com.apple.MobileSMS')).toBe('Messages');
    expect(friendlyAppName('com.apple.mail')).toBe('Mail');
    expect(friendlyAppName('com.apple.Passbook')).toBe('Apple Wallet');
    expect(friendlyAppName('com.doordash.driver')).toBe('DoorDash');
    expect(friendlyAppName('doordash')).toBe('DoorDash');
  });

  it('produces clean fallback names from unknown bundle IDs', () => {
    expect(friendlyAppName('com.example.my-cool_app')).toBe('My Cool App');
    expect(friendlyAppName('io.acme.FlightTracker')).toBe('Flight Tracker');
    expect(friendlyAppName('com.acme.ios')).toBe('Acme');
    expect(friendlyAppName('')).toBe('Notification');
  });
});

describe('isSelfNotification', () => {
  it('skips ContextOS and Even self-notifications to prevent feedback loops', () => {
    expect(isSelfNotification({ appId: 'com.contextos.desktop', title: 'Connected' })).toBe(true);
    expect(isSelfNotification({ appId: 'com.even.g2', title: 'HUD Ready' })).toBe(true);
    expect(isSelfNotification({ appId: 'com.evenrealities.even', title: 'Sync' })).toBe(true);
    expect(isSelfNotification({ appId: 'com.apple.Terminal', title: 'ContextOS Relay' })).toBe(true);
    expect(isSelfNotification({ appId: 'com.custom.app', appName: 'Even' })).toBe(true);
    expect(isSelfNotification({ appId: 'com.custom.app', title: 'Even Realities Alert' })).toBe(true);
  });

  it('does not filter unrelated apps or messages containing the English word "even"', () => {
    expect(
      isSelfNotification({
        appId: 'com.apple.MobileSMS',
        appName: 'Messages',
        title: 'Alex',
        body: "I didn't even know you were flying tonight!",
      }),
    ).toBe(false);
    expect(
      isSelfNotification({
        appId: 'com.eventbrite.attendee',
        appName: 'Eventbrite',
        title: 'Show starts in 30 min',
        body: 'Doors open at 7pm',
      }),
    ).toBe(false);
    expect(
      isSelfNotification({
        appId: 'com.ubercab.UberClient',
        appName: 'Uber',
        title: 'Your Uber is arriving',
        body: '2 min away',
      }),
    ).toBe(false);
  });
});

describe('MacNotificationsWatcher', () => {
  it('seeds MAX(rec_id) watermark on start, reads file:<path>?mode=ro, skips self-loops, and emits only new notifications', async () => {
    const received: MacNotificationRecord[] = [];
    const seenArgs: string[][] = [];

    const payloads = new Map<string, string>();
    const hexOf = (obj: Record<string, unknown>): string => {
      const json = JSON.stringify(obj);
      const hex = Buffer.from(json, 'utf8').toString('hex');
      payloads.set(hex, json);
      return hex;
    };

    const selfHex = hexOf({
      app: 'com.evenrealities.contextos',
      req: { titl: 'ContextOS', body: 'Mirrored notification' },
    });
    const uberHex = hexOf({
      app: 'com.ubercab.UberClient',
      mirrored: true,
      req: { titl: 'Uber', subt: 'White Prius', body: 'Arriving in 2 min' },
    });

    let callIndex = 0;
    const runner: CommandRunner = async (_cmd, args) => {
      seenArgs.push(args);
      callIndex += 1;
      if (callIndex === 1) {
        // Seed MAX(rec_id) = 100 so historical 1..100 are never replayed
        return { stdout: '100\n', stderr: '' };
      }
      // Next poll returns one self-notification (101) and one real mirrored Uber notification (102)
      return {
        stdout: [
          `101|||com.evenrealities.contextos|||${selfHex}|||787560000`,
          `102|||com.ubercab.UberClient|||${uberHex}|||787560010`,
        ].join('\n'),
        stderr: '',
      };
    };

    const watcher = new MacNotificationsWatcher({
      dbPaths: ['/mock/usernoted/db2/db'],
      pollIntervalMs: 60_000,
      platform: 'darwin',
      commandRunner: runner,
      plistConverter: async (buf) => payloads.get(buf.toString('hex')) ?? buf.toString('utf8'),
      onNotification: (rec) => {
        received.push(rec);
      },
    });

    const started = await watcher.start();
    expect(started).toBe(true);
    expect(watcher.currentWatermark).toBe(100);
    expect(received).toHaveLength(0);
    expect(seenArgs[0]).toContain('file:/mock/usernoted/db2/db?mode=ro');

    const batch = await watcher.pollOnce();
    watcher.stop();

    expect(batch).toHaveLength(1);
    expect(received).toHaveLength(1);
    expect(watcher.currentWatermark).toBe(102);
    expect(received[0]).toMatchObject({
      recId: 102,
      appId: 'com.ubercab.UberClient',
      appName: 'Uber',
      title: 'Uber',
      subtitle: 'White Prius',
      body: 'Arriving in 2 min',
      isFromIphone: true,
    });
  });

  it('falls back to secondary DB path when primary path is unavailable', async () => {
    const runner: CommandRunner = async (_cmd, args) => {
      if (args.includes('file:/primary/db?mode=ro')) {
        throw new Error('Error: unable to open database "file:/primary/db?mode=ro"');
      }
      return { stdout: '42\n', stderr: '' };
    };

    const watcher = new MacNotificationsWatcher({
      dbPaths: ['/primary/db', '/fallback/com.apple.notificationcenter/db2/db'],
      pollIntervalMs: 60_000,
      platform: 'darwin',
      commandRunner: runner,
      onNotification: () => {},
    });

    const started = await watcher.start();
    watcher.stop();

    expect(started).toBe(true);
    expect(watcher.dbPath).toBe('/fallback/com.apple.notificationcenter/db2/db');
    expect(watcher.currentWatermark).toBe(42);
  });

  it('logs one clean FDA message and stays completely silent with zero crashes when Full Disk Access is denied', async () => {
    const logs: string[] = [];
    const runner = vi.fn<CommandRunner>(async () => {
      throw new Error('Error: unable to open database: Operation not permitted');
    });

    const watcher = new MacNotificationsWatcher({
      dbPaths: ['/protected/usernoted/db2/db'],
      pollIntervalMs: 60_000,
      platform: 'darwin',
      commandRunner: runner,
      onNotification: () => {},
      onLog: (msg) => logs.push(msg),
    });

    const started = await watcher.start();
    expect(started).toBe(false);
    expect(watcher.isUnavailable).toBe(true);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain(FDA_UNAVAILABLE_MESSAGE);

    // Subsequent polls must remain silent and avoid invoking sqlite3 again
    const res1 = await watcher.pollOnce();
    const res2 = await watcher.pollOnce();
    expect(res1).toEqual([]);
    expect(res2).toEqual([]);
    expect(logs).toHaveLength(1);
    expect(runner).toHaveBeenCalledTimes(1);
    watcher.stop();
  });
});
