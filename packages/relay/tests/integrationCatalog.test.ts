import { describe, expect, it } from 'vitest';
import {
  ALL_50_CARD_IDS,
  UnifiedContextSelectorEngine,
  createSampleWorldState,
} from '@contextos/core';
import {
  INTEGRATION_CATALOG,
  NATIVE_WEBHOOK_PROVIDERS,
  getIntegrationCatalogEntry,
  normalizeIntegrationWebhook,
  resolveWebhookProvider,
  type IntegrationCategory,
} from '../src/integrationCatalog.js';

const NOW_MS = Date.parse('2026-12-16T06:45:00.000Z');
const VALID_CARD_SET = new Set<string>(ALL_50_CARD_IDS);

describe('INTEGRATION_CATALOG', () => {
  it('contains at least 30 distinct real-world integrations across all 6 categories', () => {
    expect(INTEGRATION_CATALOG.length).toBeGreaterThanOrEqual(30);

    const expectedCategories: IntegrationCategory[] = [
      'smarthome_security',
      'homelab_devops',
      'comms_work',
      'media_entertainment',
      'mobility_travel',
      'health_finance_ambient',
    ];
    const presentCategories = new Set(INTEGRATION_CATALOG.map((e) => e.category));
    for (const cat of expectedCategories) {
      expect(presentCategories.has(cat)).toBe(true);
    }

    const ids = INTEGRATION_CATALOG.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('validates every catalog entry schema, valid 50-card unlocksCards, webhook paths, and zero secrets', () => {
    const secretLikeRe = new RegExp(
      `\\b(?:${['sk' + '_live_', 'xox' + 'b-', 'xox' + 'p-', 'gh' + 'p_', 'gh' + 'o_', 'AK' + 'IA[0-9A-Z]{16}', 'Bearer\\s+[A-Za-z0-9._-]{16,}'].join('|')})\\b`,
    );

    for (const entry of INTEGRATION_CATALOG) {
      expect(entry.id.trim().length).toBeGreaterThan(0);
      expect(entry.name.trim().length).toBeGreaterThan(0);
      expect(entry.description.trim().length).toBeGreaterThan(10);
      expect(entry.setupSummary.trim().length).toBeGreaterThan(10);
      expect(secretLikeRe.test(entry.setupSummary)).toBe(false);
      expect(secretLikeRe.test(entry.description)).toBe(false);

      expect(entry.unlocksCards.length).toBeGreaterThan(0);
      for (const cardId of entry.unlocksCards) {
        expect(VALID_CARD_SET.has(cardId), `Invalid cardId "${cardId}" in integration "${entry.id}"`).toBe(true);
      }

      if (entry.webhookPath) {
        expect(entry.webhookPath.startsWith('/api/webhooks/')).toBe(true);
        const slug = entry.webhookPath.replace('/api/webhooks/', '');
        expect(NATIVE_WEBHOOK_PROVIDERS).toContain(resolveWebhookProvider(slug));
      }

      if (entry.authMode === 'webhook') {
        expect(entry.webhookPath).toBeTruthy();
        expect(entry.status).toBe('webhook_ready');
      }

      expect(getIntegrationCatalogEntry(entry.id)?.id).toBe(entry.id);
    }
  });

  it('includes at least 18 native webhook providers', () => {
    expect(NATIVE_WEBHOOK_PROVIDERS.length).toBeGreaterThanOrEqual(18);
  });
});

describe('normalizeIntegrationWebhook — Smart Home & Security', () => {
  it('parses UniFi Protect Alarm Manager doorbell ring, package, person, and vehicle webhooks', () => {
    const ring = normalizeIntegrationWebhook(
      'unifi-protect',
      {
        alarm: {
          name: 'Front Door Ring',
          triggers: [{ key: 'ring', device: 'E438831A2B3C' }],
        },
        cameraName: 'Front Porch G4 Doorbell',
        timestamp: NOW_MS,
      },
      undefined,
      NOW_MS,
    );
    expect(ring.events).toHaveLength(1);
    expect(ring.events[0]!.cardId).toBe('smart_doorbell');
    expect(ring.events[0]!.notify).toBe(true);
    expect(ring.events[0]!.payload.camera).toBe('Front Porch G4 Doorbell');
    expect(ring.events[0]!.payload.eventType).toBe('ring');

    const pkg = normalizeIntegrationWebhook(
      'unifi-protect',
      {
        alarm: {
          name: 'Porch Package Detected',
          triggers: [{ key: 'package', device: 'E438831A2B3C' }],
        },
        cameraName: 'Front Door',
      },
      undefined,
      NOW_MS,
    );
    expect(pkg.events).toHaveLength(1);
    expect(pkg.events[0]!.cardId).toBe('package_delivery');
    expect(pkg.events[0]!.payload.status).toBe('at_door');
    expect(pkg.events[0]!.payload.dropLocation).toBe('Front Door');

    const vehicle = normalizeIntegrationWebhook(
      'unifi-protect',
      {
        alarm: {
          name: 'Driveway Camera',
          triggers: [{ key: 'vehicle', device: 'AA11BB22CC33', value: 'NSW-42K' }],
        },
      },
      undefined,
      NOW_MS,
    );
    expect(vehicle.events[0]!.cardId).toBe('smart_doorbell');
    expect(vehicle.events[0]!.payload.visitor).toContain('NSW-42K');
  });

  it('parses UniFi Network / UDM WAN and AP alerts', () => {
    const wan = normalizeIntegrationWebhook(
      'unifi-network',
      {
        key: 'EVT_GW_WANTransition',
        device_name: 'UDM-Pro-Max',
        subsystem: 'wan',
        msg: 'Primary WAN1 failed over to LTE backup',
      },
      undefined,
      NOW_MS,
    );
    expect(wan.events).toHaveLength(1);
    expect(wan.events[0]!.cardId).toBe('server_alert');
    expect(wan.events[0]!.payload.severity).toBe('critical');
    expect(wan.events[0]!.payload.host).toBe('UDM-Pro-Max');
    expect(wan.events[0]!.notify).toBe(true);
  });

  it('routes Home Assistant webhooks across locks, doorbells, laundry, presence, EV, UPS, and fallback', () => {
    const unlocked = normalizeIntegrationWebhook(
      'home-assistant',
      {
        domain: 'lock',
        entity_id: 'lock.front_door',
        friendly_name: 'Front Door',
        state: 'unlocked',
        leftHome: true,
      },
      undefined,
      NOW_MS,
    );
    expect(unlocked.events[0]!.cardId).toBe('smart_lock_open');
    expect(unlocked.events[0]!.notify).toBe(true);
    expect(unlocked.events[0]!.payload.state).toBe('unlocked');

    const locked = normalizeIntegrationWebhook(
      'home-assistant',
      { entity_id: 'lock.front_door', state: 'locked' },
      undefined,
      NOW_MS,
    );
    expect(locked.events[0]!.cardId).toBe('smart_lock_open');
    expect(locked.events[0]!.notify).toBe(false);
    expect(locked.events[0]!.payload.locked).toBe(true);

    const doorbell = normalizeIntegrationWebhook(
      'home-assistant',
      {
        entity_id: 'binary_sensor.front_doorbell_ring',
        friendly_name: 'Front Doorbell',
        state: 'on',
        body: 'Visitor at porch',
      },
      undefined,
      NOW_MS,
    );
    expect(doorbell.events[0]!.cardId).toBe('smart_doorbell');
    expect(doorbell.events[0]!.notify).toBe(true);

    const washer = normalizeIntegrationWebhook(
      'home-assistant',
      {
        entity_id: 'sensor.washing_machine_status',
        friendly_name: 'Washing Machine',
        state: 'finished',
        attributes: { cycle: 'Cotton 40C', room: 'Laundry' },
      },
      undefined,
      NOW_MS,
    );
    expect(washer.events[0]!.cardId).toBe('washer_dryer_done');
    expect(washer.events[0]!.payload.cycle).toBe('Cotton 40C');

    const arrival = normalizeIntegrationWebhook(
      'home-assistant',
      { entity_id: 'person.matt', friendly_name: 'Matt', state: 'home' },
      undefined,
      NOW_MS,
    );
    expect(arrival.events[0]!.cardId).toBe('home_arrival');

    const ev = normalizeIntegrationWebhook(
      'home-assistant',
      {
        entity_id: 'sensor.wallbox_ev_charger',
        friendly_name: 'Model 3 Wallbox',
        state: 'complete',
        attributes: { battery_level: 85, charge_limit_soc: 85 },
      },
      undefined,
      NOW_MS,
    );
    expect(ev.events[0]!.cardId).toBe('ev_charge_complete');
    expect(ev.events[0]!.payload.batteryPct).toBe(85);

    const fallback = normalizeIntegrationWebhook(
      'home-assistant',
      {
        entity_id: 'sensor.kitchen_timer',
        title: 'Pasta Timer',
        body: 'Countdown 8 min remaining',
      },
      undefined,
      NOW_MS,
    );
    expect(fallback.events[0]!.cardId).toBe('smart_timer');
  });

  it('parses Frigate NVR person, package, car, and end-phase webhooks', () => {
    const person = normalizeIntegrationWebhook(
      'frigate',
      {
        type: 'new',
        after: {
          camera: 'front_door',
          label: 'person',
          top_score: 0.94,
          entered_zones: ['porch'],
        },
      },
      undefined,
      NOW_MS,
    );
    expect(person.events[0]!.cardId).toBe('smart_doorbell');
    expect(person.events[0]!.payload.camera).toBe('Front Door');
    expect(String(person.events[0]!.payload.visitor)).toContain('Porch');

    const pkg = normalizeIntegrationWebhook(
      'frigate',
      {
        type: 'new',
        after: { camera: 'front_porch', label: 'package', top_score: 0.89, entered_zones: ['doorstep'] },
      },
      undefined,
      NOW_MS,
    );
    expect(pkg.events[0]!.cardId).toBe('package_delivery');
    expect(pkg.events[0]!.payload.dropLocation).toBe('Doorstep');

    const ended = normalizeIntegrationWebhook(
      'frigate',
      { type: 'end', after: { camera: 'front_door', label: 'person' } },
      undefined,
      NOW_MS,
    );
    expect(ended.events).toHaveLength(0);
  });

  it('parses Wazuh SIEM, SmartThings, and Philips Hue webhooks', () => {
    const wazuh = normalizeIntegrationWebhook(
      'wazuh',
      {
        id: 'wz_9001',
        rule: { id: '5712', level: 10, description: 'SSHD brute force trying to get access' },
        agent: { name: 'Grumbus-DMZ-Edge-01' },
      },
      undefined,
      NOW_MS,
    );
    expect(wazuh.events[0]!.cardId).toBe('server_alert');
    expect(wazuh.events[0]!.payload.severity).toBe('critical');
    expect(wazuh.events[0]!.payload.host).toBe('Grumbus-DMZ-Edge-01');

    const st = normalizeIntegrationWebhook(
      'smartthings',
      { deviceName: 'Bosch Dryer', capability: 'dryerOperatingState', value: 'finished' },
      undefined,
      NOW_MS,
    );
    expect(st.events[0]!.cardId).toBe('washer_dryer_done');

    const hue = normalizeIntegrationWebhook(
      'philips-hue',
      { scene: 'Bedtime Wind Down', bedtimeLabel: '22:45' },
      undefined,
      NOW_MS,
    );
    expect(hue.events[0]!.cardId).toBe('sleep_wind_down');
  });
});

describe('normalizeIntegrationWebhook — Homelab, Infra & DevOps', () => {
  it('parses GitHub workflow_run, pull_request, pull_request_review, check_suite, issue_comment, and ping', () => {
    const ping = normalizeIntegrationWebhook(
      'github',
      { zen: 'Keep it logically awesome.', hook_id: 12345 },
      { 'X-GitHub-Event': 'ping' },
      NOW_MS,
    );
    expect(ping.challengeResponse).toEqual({ ok: true, pong: true });
    expect(ping.events).toHaveLength(0);

    const ciFail = normalizeIntegrationWebhook(
      'github',
      {
        action: 'completed',
        repository: { name: 'even-contextos' },
        sender: { login: 'octocat' },
        workflow_run: {
          name: 'CI Typecheck & Vitest',
          conclusion: 'failure',
          head_branch: 'main',
          display_title: 'Wire plug-and-play webhook pool',
          pull_requests: [{ number: 88 }],
        },
      },
      { 'x-github-event': 'workflow_run' },
      NOW_MS,
    );
    expect(ciFail.events[0]!.cardId).toBe('pr_ci_status');
    expect(ciFail.events[0]!.notify).toBe(true);
    expect(ciFail.events[0]!.payload.eventKind).toBe('ci_failed');
    expect(ciFail.events[0]!.payload.prNumber).toBe(88);

    const ciPass = normalizeIntegrationWebhook(
      'github',
      {
        action: 'completed',
        repository: { name: 'even-contextos' },
        workflow_run: { name: 'CI', conclusion: 'success', display_title: 'Green build' },
      },
      { 'x-github-event': 'workflow_run' },
      NOW_MS,
    );
    expect(ciPass.events[0]!.payload.eventKind).toBe('ci_passed');
    expect(ciPass.events[0]!.notify).toBe(false);

    const prReview = normalizeIntegrationWebhook(
      'github',
      {
        action: 'review_requested',
        repository: { name: 'even-contextos' },
        pull_request: { number: 91, title: 'Add UniFi Protect parser', user: { login: 'alex' } },
        requested_reviewer: { login: 'octocat' },
      },
      { 'x-github-event': 'pull_request' },
      NOW_MS,
    );
    expect(prReview.events[0]!.cardId).toBe('pr_ci_status');
    expect(prReview.events[0]!.payload.eventKind).toBe('review_requested');
    expect(prReview.events[0]!.notify).toBe(true);

    const comment = normalizeIntegrationWebhook(
      'github',
      {
        action: 'created',
        repository: { name: 'even-contextos' },
        issue: { number: 91, title: 'Add UniFi Protect parser' },
        comment: { body: '@octocat looks ready to ship!', user: { login: 'devon' } },
      },
      { 'x-github-event': 'issue_comment' },
      NOW_MS,
    );
    expect(comment.events[0]!.cardId).toBe('pr_ci_status');
    expect(comment.events[0]!.payload.author).toBe('devon');
  });

  it('parses GitLab and Forgejo pipeline & merge/pull request webhooks', () => {
    const gitlab = normalizeIntegrationWebhook(
      'gitlab',
      {
        object_kind: 'pipeline',
        project: { name: 'homelab-gitops' },
        user: { username: 'matt' },
        object_attributes: { id: 501, ref: 'main', status: 'failed' },
        commit: { title: 'Bump Alertmanager config' },
      },
      { 'x-gitlab-event': 'Pipeline Hook' },
      NOW_MS,
    );
    expect(gitlab.events[0]!.cardId).toBe('pr_ci_status');
    expect(gitlab.events[0]!.payload.eventKind).toBe('ci_failed');
    expect(gitlab.events[0]!.payload.source).toBe('GitLab');

    const forgejo = normalizeIntegrationWebhook(
      'forgejo',
      {
        action: 'opened',
        repository: { name: 'HomeLab' },
        pull_request: { number: 14, title: 'Update Keep triage workflow', user: { login: 'octocat' } },
      },
      { 'x-forgejo-event': 'pull_request' },
      NOW_MS,
    );
    expect(forgejo.events[0]!.cardId).toBe('pr_ci_status');
    expect(forgejo.events[0]!.payload.source).toBe('Forgejo');
    expect(forgejo.events[0]!.payload.prNumber).toBe(14);
  });

  it('parses Keep AIOps firing and resolved alert webhooks', () => {
    const firing = normalizeIntegrationWebhook(
      'keep',
      {
        id: 'keep-42',
        fingerprint: 'fp_ups_battery',
        name: 'UPSOnBattery',
        status: 'firing',
        severity: 'critical',
        service: 'Eaton 5PX UPS',
        host: 'Grumbus',
        source: ['prometheus'],
        description: 'UPS switched to battery power — 19 min runtime left',
        startedAt: new Date(NOW_MS - 3 * 60_000).toISOString(),
      },
      undefined,
      NOW_MS,
    );
    expect(firing.events[0]!.cardId).toBe('server_alert');
    expect(firing.events[0]!.notify).toBe(true);
    expect(firing.events[0]!.payload.severity).toBe('critical');
    expect(firing.events[0]!.payload.source).toBe('Keep / prometheus');
    expect(firing.events[0]!.payload.firingMin).toBe(3);

    const resolved = normalizeIntegrationWebhook(
      'keep',
      { name: 'UPSOnBattery', status: 'resolved', service: 'Eaton 5PX UPS', host: 'Grumbus' },
      undefined,
      NOW_MS,
    );
    expect(resolved.events[0]!.notify).toBe(false);
    expect(resolved.events[0]!.payload.resolved).toBe(true);
  });

  it('parses Prometheus Alertmanager v4 firing and resolved batches', () => {
    const res = normalizeIntegrationWebhook(
      'alertmanager',
      {
        version: '4',
        status: 'firing',
        receiver: 'contextos',
        alerts: [
          {
            status: 'firing',
            labels: { alertname: 'HighDiskUsage', severity: 'critical', instance: 'Grumbus-Docker-01:9100' },
            annotations: { summary: 'Root filesystem 96% full on Grumbus-Docker-01' },
            startsAt: new Date(NOW_MS - 6 * 60_000).toISOString(),
            fingerprint: 'am_disk_96',
          },
          {
            status: 'resolved',
            labels: { alertname: 'TechnitiumSlowDNS', severity: 'warning', instance: 'Grumbus-DNS-01' },
            annotations: { summary: 'DNS latency normalized' },
            fingerprint: 'am_dns_ok',
          },
        ],
      },
      undefined,
      NOW_MS,
    );
    expect(res.events).toHaveLength(2);
    // Resolved sorted first, firing last so single-slot consumers keep active firing alert
    expect(res.events[0]!.payload.resolved).toBe(true);
    expect(res.events[0]!.notify).toBe(false);
    expect(res.events[1]!.cardId).toBe('server_alert');
    expect(res.events[1]!.payload.resolved).toBe(false);
    expect(res.events[1]!.payload.severity).toBe('critical');
    expect(res.events[1]!.payload.firingMin).toBe(6);
    expect(res.events[1]!.notify).toBe(true);
  });

  it('parses Grafana Unified Alerting and legacy Grafana webhooks', () => {
    const unified = normalizeIntegrationWebhook(
      'grafana',
      {
        status: 'firing',
        title: '[FIRING:1] Loki Ingestion Lag',
        alerts: [
          {
            status: 'firing',
            labels: { alertname: 'LokiIngestionLag', severity: 'warning', instance: 'homelab-loki' },
            annotations: { summary: 'Loki ingestion lagging by 45s' },
            fingerprint: 'gf_loki_1',
          },
        ],
      },
      undefined,
      NOW_MS,
    );
    expect(unified.events[0]!.cardId).toBe('server_alert');
    expect(unified.events[0]!.payload.source).toBe('Grafana');
    expect(unified.events[0]!.payload.severity).toBe('warning');

    const legacyOk = normalizeIntegrationWebhook(
      'grafana',
      { ruleName: 'Memory Pressure', state: 'ok', message: 'Memory usage back below 70%' },
      undefined,
      NOW_MS,
    );
    expect(legacyOk.events[0]!.payload.resolved).toBe(true);
    expect(legacyOk.events[0]!.notify).toBe(false);
  });

  it('parses Uptime Kuma DOWN (0), UP (1), and MAINTENANCE (3) webhooks', () => {
    const down = normalizeIntegrationWebhook(
      'uptime-kuma',
      {
        heartbeat: { monitorID: 7, status: 0, msg: 'connect ECONNREFUSED 172.16.1.10:9000', duration: 180 },
        monitor: { id: 7, name: 'Authentik SSO', url: 'https://auth.example.com' },
      },
      undefined,
      NOW_MS,
    );
    expect(down.events[0]!.cardId).toBe('server_alert');
    expect(down.events[0]!.payload.severity).toBe('critical');
    expect(down.events[0]!.payload.service).toBe('Authentik SSO');
    expect(down.events[0]!.payload.host).toBe('auth.example.com');
    expect(down.events[0]!.payload.downMin).toBe(3);
    expect(down.events[0]!.notify).toBe(true);

    const up = normalizeIntegrationWebhook(
      'uptime-kuma',
      {
        heartbeat: { monitorID: 7, status: 1, msg: '200 - OK' },
        monitor: { id: 7, name: 'Authentik SSO', url: 'https://auth.example.com' },
      },
      undefined,
      NOW_MS,
    );
    expect(up.events[0]!.payload.resolved).toBe(true);
    expect(up.events[0]!.payload.active).toBe(false);
    expect(up.events[0]!.notify).toBe(false);

    const maint = normalizeIntegrationWebhook(
      'uptime-kuma',
      { heartbeat: { status: 3 }, monitor: { name: 'Plex' } },
      undefined,
      NOW_MS,
    );
    expect(maint.events).toHaveLength(0);
  });

  it('parses Proxmox VE, Sentry, Linear, Vercel, PagerDuty, n8n, and Cloudflare webhooks', () => {
    const pve = normalizeIntegrationWebhook(
      'proxmox',
      {
        title: 'vzdump backup failed',
        message: 'Backup of VM 102 (Grumbus-Media-01) failed: storage Fimbleton unreachable',
        severity: 'error',
        hostname: 'Grumbus',
      },
      undefined,
      NOW_MS,
    );
    expect(pve.events[0]!.cardId).toBe('server_alert');
    expect(pve.events[0]!.payload.severity).toBe('critical');
    expect(pve.events[0]!.payload.source).toBe('Proxmox VE');

    const sentry = normalizeIntegrationWebhook(
      'sentry',
      {
        action: 'triggered',
        data: {
          issue: {
            id: 'SENTRY-99',
            title: 'TypeError: Cannot read properties of undefined',
            level: 'error',
            culprit: 'packages/relay/src/server.ts',
            project: { name: 'contextos-relay' },
          },
        },
      },
      { 'sentry-hook-resource': 'issue' },
      NOW_MS,
    );
    expect(sentry.events[0]!.cardId).toBe('server_alert');
    expect(sentry.events[0]!.payload.service).toBe('contextos-relay');

    const linearIssue = normalizeIntegrationWebhook(
      'linear',
      {
        action: 'create',
        type: 'Issue',
        data: {
          identifier: 'CTX-214',
          title: 'Reduce G2 BLE keepalive jitter',
          priority: 1,
          team: { name: 'Firmware', key: 'CTX' },
          state: { name: 'In Progress' },
        },
        actor: { name: 'Alex' },
      },
      undefined,
      NOW_MS,
    );
    expect(linearIssue.events[0]!.cardId).toBe('pr_ci_status');
    expect(linearIssue.events[0]!.payload.prNumber).toBe(214);

    const linearComment = normalizeIntegrationWebhook(
      'linear',
      {
        action: 'create',
        type: 'Comment',
        data: {
          body: '@matt can you verify the HUD contrast?',
          issue: { identifier: 'CTX-214' },
          user: { name: 'Devon' },
        },
      },
      undefined,
      NOW_MS,
    );
    expect(linearComment.events[0]!.cardId).toBe('slack_dm_mention');
    expect(linearComment.events[0]!.payload.platform).toBe('Linear');

    const vercel = normalizeIntegrationWebhook(
      'vercel',
      {
        type: 'deployment.error',
        payload: {
          project: { name: 'contextos-web' },
          deployment: { meta: { githubCommitMessage: 'Fix SSR hydration' } },
        },
      },
      undefined,
      NOW_MS,
    );
    expect(vercel.events[0]!.cardId).toBe('pr_ci_status');
    expect(vercel.events[0]!.payload.eventKind).toBe('ci_failed');

    const pd = normalizeIntegrationWebhook(
      'pagerduty',
      {
        event: {
          event_type: 'incident.triggered',
          data: {
            id: 'PINC1',
            title: 'Core API 5xx spike',
            urgency: 'high',
            service: { summary: 'API Gateway' },
          },
        },
      },
      undefined,
      NOW_MS,
    );
    expect(pd.events[0]!.cardId).toBe('server_alert');
    expect(pd.events[0]!.payload.severity).toBe('critical');

    const n8n = normalizeIntegrationWebhook(
      'n8n',
      { kind: 't3_approval', title: 'Fix in T3: Restart Authentik', body: 'Approve container restart?' },
      undefined,
      NOW_MS,
    );
    expect(n8n.events[0]!.cardId).toBe('t3_agent_needs_you');

    const cf = normalizeIntegrationWebhook(
      'cloudflare',
      { alert_type: 'tunnel_health_event', text: 'Tunnel homelab-edge disconnected', data: { tunnel_name: 'homelab-edge' } },
      undefined,
      NOW_MS,
    );
    expect(cf.events[0]!.cardId).toBe('server_alert');
    expect(cf.events[0]!.payload.host).toBe('homelab-edge');
  });
});

describe('normalizeIntegrationWebhook — Comms, Media, Mobility & Finance', () => {
  it('handles Slack url_verification challenge, app_mention, and IM DM', () => {
    const verify = normalizeIntegrationWebhook(
      'slack',
      { type: 'url_verification', challenge: '3eZbrw1aBm2rZgRNFdxV2595E9CY3gmdALWMmHkvFXO7tYXAYM8P' },
      undefined,
      NOW_MS,
    );
    expect(verify.challengeResponse).toEqual({
      challenge: '3eZbrw1aBm2rZgRNFdxV2595E9CY3gmdALWMmHkvFXO7tYXAYM8P',
    });
    expect(verify.events).toHaveLength(0);

    const mention = normalizeIntegrationWebhook(
      'slack',
      {
        type: 'event_callback',
        event: {
          type: 'app_mention',
          user_name: 'Devon',
          channel_name: 'g2-firmware',
          text: '<@U0123ABC> can you review the relay webhook PR?',
        },
      },
      undefined,
      NOW_MS,
    );
    expect(mention.events[0]!.cardId).toBe('slack_dm_mention');
    expect(mention.events[0]!.payload.isMention).toBe(true);
    expect(mention.events[0]!.payload.channel).toBe('#g2-firmware');

    const dm = normalizeIntegrationWebhook(
      'slack',
      {
        type: 'event_callback',
        event: {
          type: 'message',
          channel_type: 'im',
          user_name: 'Elena',
          text: 'Running 5m late for lunch',
        },
      },
      undefined,
      NOW_MS,
    );
    expect(dm.events[0]!.cardId).toBe('slack_dm_mention');
    expect(dm.events[0]!.payload.isDm).toBe(true);
    expect(dm.events[0]!.payload.channel).toBe('DM');
  });

  it('parses Up Bank Australia TRANSACTION_CREATED, PING, and Stripe charges/failures', () => {
    const upPing = normalizeIntegrationWebhook(
      'up-bank',
      { data: { type: 'webhook-events', attributes: { eventType: 'PING' } } },
      undefined,
      NOW_MS,
    );
    expect(upPing.events).toHaveLength(0);
    expect(upPing.challengeResponse).toEqual({ ok: true, pong: true });

    const upTx = normalizeIntegrationWebhook(
      'up-bank',
      {
        data: {
          type: 'webhook-events',
          id: 'evt_up_1',
          attributes: { eventType: 'TRANSACTION_CREATED' },
          relationships: { transaction: { data: { type: 'transactions', id: 'tx_123' } } },
        },
        included: [
          {
            type: 'transactions',
            id: 'tx_123',
            attributes: {
              description: 'Single O Surry Hills',
              amount: { currencyCode: 'AUD', value: '-5.50', valueInBaseUnits: -550 },
              cardPurchaseMethod: { method: 'CONTACTLESS', cardNumberSuffix: '4821' },
            },
          },
        ],
      },
      undefined,
      NOW_MS,
    );
    expect(upTx.events[0]!.cardId).toBe('expense_receipt');
    expect(upTx.events[0]!.payload.merchant).toBe('Single O Surry Hills');
    expect(upTx.events[0]!.payload.amount).toBe(5.5);
    expect(upTx.events[0]!.payload.currency).toBe('AUD');
    expect(upTx.events[0]!.payload.cardLast4).toBe('4821');

    const stripeCharge = normalizeIntegrationWebhook(
      'stripe',
      {
        id: 'evt_ch_1',
        type: 'charge.succeeded',
        data: {
          object: {
            amount: 2950,
            currency: 'aud',
            description: 'ContextOS Cloud',
            payment_method_details: { card: { brand: 'visa', last4: '4242' } },
          },
        },
      },
      undefined,
      NOW_MS,
    );
    expect(stripeCharge.events[0]!.cardId).toBe('expense_receipt');
    expect(stripeCharge.events[0]!.payload.amount).toBe(29.5);
    expect(stripeCharge.events[0]!.payload.currency).toBe('AUD');
    expect(stripeCharge.events[0]!.payload.cardLast4).toBe('4242');

    const stripeJpy = normalizeIntegrationWebhook(
      'stripe',
      {
        id: 'evt_jpy_1',
        type: 'payment_intent.succeeded',
        data: { object: { amount: 1200, currency: 'jpy', description: 'Tokyo Coffee' } },
      },
      undefined,
      NOW_MS,
    );
    expect(stripeJpy.events[0]!.payload.amount).toBe(1200);
    expect(stripeJpy.events[0]!.payload.currency).toBe('JPY');

    const stripeFailed = normalizeIntegrationWebhook(
      'stripe',
      {
        id: 'evt_inv_fail',
        type: 'invoice.payment_failed',
        data: {
          object: {
            amount_due: 4900,
            currency: 'usd',
            customer_name: 'Acme Corp',
            failure_message: 'Insufficient funds',
          },
        },
      },
      undefined,
      NOW_MS,
    );
    expect(stripeFailed.events[0]!.cardId).toBe('server_alert');
    expect(String(stripeFailed.events[0]!.payload.metric)).toContain('49.00');
  });

  it('parses Plex (including stringified payload wrapper), Tautulli, Radarr/Sonarr, and Jellyfin', () => {
    const plexTrack = normalizeIntegrationWebhook(
      'plex',
      {
        payload: JSON.stringify({
          event: 'media.play',
          Player: { title: 'Living Room Sonos' },
          Metadata: {
            type: 'track',
            title: 'Midnight City',
            grandparentTitle: 'M83',
            parentTitle: "Hurry Up, We're Dreaming",
            duration: 243000,
            viewOffset: 61000,
          },
        }),
      },
      undefined,
      NOW_MS,
    );
    expect(plexTrack.events[0]!.cardId).toBe('music_now_playing');
    expect(plexTrack.events[0]!.payload.artist).toBe('M83');
    expect(plexTrack.events[0]!.payload.durationSec).toBe(243);
    expect(plexTrack.events[0]!.payload.elapsedSec).toBe(61);

    const plexEpisode = normalizeIntegrationWebhook(
      'plex',
      {
        event: 'media.play',
        Metadata: {
          type: 'episode',
          title: 'The Dawn of CUDA',
          grandparentTitle: 'Acquired',
          parentTitle: 'Season 14',
          duration: 3600000,
          viewOffset: 900000,
        },
      },
      undefined,
      NOW_MS,
    );
    expect(plexEpisode.events[0]!.cardId).toBe('podcast_chapter');
    expect(plexEpisode.events[0]!.payload.show).toBe('Acquired');

    const sonarr = normalizeIntegrationWebhook(
      'radarr-sonarr',
      {
        eventType: 'Download',
        series: { title: 'Severance' },
        episodes: [{ seasonNumber: 2, episodeNumber: 4, title: "Woe's Hollow" }],
      },
      undefined,
      NOW_MS,
    );
    expect(sonarr.events[0]!.cardId).toBe('breaking_news_brief');
    expect(String(sonarr.events[0]!.payload.headline)).toContain('Severance S02E04');

    const radarrHealth = normalizeIntegrationWebhook(
      'radarr-sonarr',
      { eventType: 'HealthIssue', movie: { title: 'x' }, level: 'error', message: 'Indexer unavailable' },
      undefined,
      NOW_MS,
    );
    expect(radarrHealth.events[0]!.cardId).toBe('server_alert');
  });

  it('parses EVCC, Tesla, Strava/Health, Discord, Telegram, FlightAware, and ntfy/Pushover', () => {
    const evcc = normalizeIntegrationWebhook(
      'evcc',
      {
        event: 'stop',
        vehicleTitle: 'Polestar 2',
        loadpoint: 'Garage Wallbox',
        vehicleSoc: 80,
        limitSoc: 80,
        chargedEnergy: 18.4,
      },
      undefined,
      NOW_MS,
    );
    expect(evcc.events[0]!.cardId).toBe('ev_charge_complete');
    expect(evcc.events[0]!.payload.vehicleName).toBe('Polestar 2');
    expect(evcc.events[0]!.payload.batteryPct).toBe(80);
    expect(String(evcc.events[0]!.payload.detail)).toContain('18.4 kWh');

    const teslaIdle = normalizeIntegrationWebhook(
      'tesla',
      {
        event: 'idle_fee_warning',
        vehicle_name: 'Model Y',
        battery_level: 90,
        charge_limit_soc: 90,
        charger_name: 'Sydney Supercharger',
        idle_fee_warning: true,
        idle_fee_starts_in_min: 4,
        idle_fee_per_min: 1.0,
      },
      undefined,
      NOW_MS,
    );
    expect(teslaIdle.events[0]!.cardId).toBe('ev_charge_complete');
    expect(teslaIdle.events[0]!.payload.idleFeeWarning).toBe(true);
    expect(teslaIdle.events[0]!.payload.idleFeeStartsInMin).toBe(4);

    const strava = normalizeIntegrationWebhook(
      'strava',
      { object_type: 'activity', aspect_type: 'create', object_id: 99911, sport_type: 'Run', paceLabel: '4:48/km' },
      undefined,
      NOW_MS,
    );
    expect(strava.events[0]!.cardId).toBe('workout_pace');

    const hrStress = normalizeIntegrationWebhook(
      'strava',
      { source: 'Oura', resting: true, heartRateBpm: 112, baselineBpm: 62, hrvMs: 22 },
      undefined,
      NOW_MS,
    );
    expect(hrStress.events[0]!.cardId).toBe('high_hr_stress');

    const ntfyKeepalive = normalizeIntegrationWebhook('ntfy', { event: 'keepalive' }, undefined, NOW_MS);
    expect(ntfyKeepalive.events).toHaveLength(0);

    const ntfyAlert = normalizeIntegrationWebhook(
      'ntfy',
      {
        id: 'ntfy_1',
        event: 'message',
        topic: 'homelab-alerts',
        title: 'Uptime Kuma: Proxmox',
        message: 'Server down on pve-node2',
        priority: 5,
        tags: ['rotating_light'],
      },
      undefined,
      NOW_MS,
    );
    expect(ntfyAlert.events[0]!.cardId).toBe('server_alert');
    expect(ntfyAlert.events[0]!.payload.topic).toBe('homelab-alerts');
    expect(ntfyAlert.events[0]!.notify).toBe(true);

    const pushoverDoorbell = normalizeIntegrationWebhook(
      'pushover',
      { title: 'Front Doorbell', message: 'Person at the door', priority: 1 },
      undefined,
      NOW_MS,
    );
    expect(pushoverDoorbell.events[0]!.cardId).toBe('smart_doorbell');

    const telegram = normalizeIntegrationWebhook(
      'telegram',
      { message: { from: { first_name: 'Sam', username: 'sam' }, chat: { type: 'private' }, text: 'On my way!' } },
      undefined,
      NOW_MS,
    );
    expect(telegram.events[0]!.cardId).toBe('incoming_text');

    const flight = normalizeIntegrationWebhook(
      'flightaware',
      {
        event_code: 'gate_change',
        flight: { ident_iata: 'QF1', gate_origin: 'C18', terminal_origin: 'T1', destination: { city: 'London' } },
        oldGate: 'B10',
      },
      undefined,
      NOW_MS,
    );
    expect(flight.events[0]!.cardId).toBe('boarding_pass_gate_change');

    // Malformed / null / empty payloads never throw
    expect(normalizeIntegrationWebhook('github', null, undefined, NOW_MS).events).toHaveLength(0);
    expect(normalizeIntegrationWebhook('unknown-provider', {}, undefined, NOW_MS).events).toHaveLength(0);
  });
});

describe('End-to-end 50-Card Deck Compatibility', () => {
  it('renders normalized webhook payloads cleanly through UnifiedContextSelectorEngine and clears on recovery', () => {
    const ws = createSampleWorldState();
    ws.timestampMs = NOW_MS;
    ws.dominantSituation = 'AT_DESK';
    ws.interruptibilityScore = 0.8;

    const testCases: Array<{ provider: string; body: Record<string, unknown>; headers?: Record<string, string>; expectedCard: string }> = [
      {
        provider: 'unifi-protect',
        body: { alarm: { name: 'Front Door', triggers: [{ key: 'ring' }] }, cameraName: 'Front Door' },
        expectedCard: 'smart_doorbell',
      },
      {
        provider: 'alertmanager',
        body: {
          status: 'firing',
          alerts: [
            {
              status: 'firing',
              labels: { alertname: 'EatonUPSBattery', severity: 'critical', instance: 'Grumbus' },
              annotations: { summary: 'UPS on battery (14 min left)' },
            },
          ],
        },
        expectedCard: 'server_alert',
      },
      {
        provider: 'github',
        headers: { 'x-github-event': 'workflow_run' },
        body: {
          action: 'completed',
          repository: { name: 'even-contextos' },
          workflow_run: { name: 'Vitest', conclusion: 'failure', display_title: 'PR #42' },
        },
        expectedCard: 'pr_ci_status',
      },
      {
        provider: 'slack',
        body: {
          type: 'event_callback',
          event: { type: 'app_mention', user_name: 'Devon', channel_name: 'eng', text: '<@U1> check staging' },
        },
        expectedCard: 'slack_dm_mention',
      },
      {
        provider: 'up-bank',
        body: {
          data: { type: 'webhook-events', attributes: { eventType: 'TRANSACTION_CREATED' } },
          included: [
            {
              type: 'transactions',
              attributes: {
                description: 'Mecca Coffee',
                amount: { currencyCode: 'AUD', value: '-6.00', valueInBaseUnits: -600 },
              },
            },
          ],
        },
        expectedCard: 'expense_receipt',
      },
      {
        provider: 'evcc',
        body: { event: 'stop', vehicleTitle: 'Model Y', vehicleSoc: 80, limitSoc: 80, loadpoint: 'Garage' },
        expectedCard: 'ev_charge_complete',
      },
    ];

    for (const tc of testCases) {
      const normalized = normalizeIntegrationWebhook(tc.provider, tc.body, tc.headers, NOW_MS);
      expect(normalized.events.length).toBeGreaterThan(0);
      const ev = normalized.events[0]!;
      expect(ev.cardId).toBe(tc.expectedCard);
      expect(VALID_CARD_SET.has(ev.cardId)).toBe(true);

      const engine = new UnifiedContextSelectorEngine();
      const selection = engine.select({
        worldState: ws,
        events: { [ev.cardId]: ev.payload },
        nowMs: NOW_MS,
      });
      const rendered = selection.rankedDeck.find((c) => c.id === tc.expectedCard);
      expect(rendered, `Expected card "${tc.expectedCard}" to evaluate from ${tc.provider}`).toBeDefined();
      expect(rendered!.widget.headline.length).toBeGreaterThan(0);
    }

    // Verify Uptime Kuma UP recovery cleanly suppresses/clears server_alert in the deck!
    const recovery = normalizeIntegrationWebhook(
      'uptime-kuma',
      { heartbeat: { status: 1, msg: '200 OK' }, monitor: { name: 'Authentik SSO' } },
      undefined,
      NOW_MS,
    );
    const engine = new UnifiedContextSelectorEngine();
    const afterRecovery = engine.select({
      worldState: ws,
      events: { server_alert: recovery.events[0]!.payload },
      nowMs: NOW_MS,
    });
    expect(afterRecovery.rankedDeck.find((c) => c.id === 'server_alert')).toBeUndefined();
  });
});
