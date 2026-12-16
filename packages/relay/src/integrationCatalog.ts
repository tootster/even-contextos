/**
 * Universal Plug-and-Play Integration Catalog & Native Webhook Normalizers for Even ContextOS.
 *
 * Covers BOTH the owner's real self-hosted HomeLab ecosystem (Home Assistant, UniFi, Keep AIOps,
 * Prometheus/Alertmanager, Grafana, Uptime Kuma, Proxmox VE + UPS, Wazuh SIEM, Forgejo, Plex/Tautulli,
 * Sonarr/Radarr/Seerr, n8n/Jarvis, ntfy, Technitium DNS) AND the broadest mass-market consumer & dev
 * ecosystem (GitHub, GitLab, Linear, Sentry, Vercel, PagerDuty, Cloudflare, Slack, Discord, Telegram,
 * Gmail/Calendar, iCal `.ics`, Spotify, YouTube Music, Apple Music, Jellyfin/Sonos, Frigate NVR,
 * Ring/SmartThings/Matter, Philips Hue, Tesla/Tessie/EVCC, Up Bank/Monzo/Wise, Stripe, Strava/Oura/Whoop,
 * FlightAware/TripIt, GTFS Transit, Open-Meteo, Frankfurter FX, RSS News).
 *
 * Zero external dependencies — pure deterministic TypeScript.
 */

import { classifyContextIntake } from './signalClassifier.js';

export type IntegrationCategory =
  | 'smarthome_security'
  | 'homelab_devops'
  | 'comms_work'
  | 'media_entertainment'
  | 'mobility_travel'
  | 'health_finance_ambient';

export type IntegrationAuthMode =
  | 'zero_setup'
  | 'oauth'
  | 'webhook'
  | 'api_token'
  | 'local_optional';

export type IntegrationStatus =
  | 'live'
  | 'webhook_ready'
  | 'oauth_ready'
  | 'optional_desktop';

export interface IntegrationCatalogEntry {
  id: string;
  name: string;
  category: IntegrationCategory;
  authMode: IntegrationAuthMode;
  status: IntegrationStatus;
  description: string;
  unlocksCards: readonly string[];
  webhookPath?: string;
  setupSummary: string;
}

export interface NormalizedWebhookEvent {
  cardId: string;
  payload: Record<string, unknown>;
  ttlMs: number;
  notify?: boolean;
}

export interface NormalizedWebhookResult {
  challengeResponse?: unknown;
  events: NormalizedWebhookEvent[];
}

export const INTEGRATION_CATALOG: readonly IntegrationCatalogEntry[] = [
  // ============================================================================
  // 1. Smart Home & Security (smarthome_security)
  // ============================================================================
  {
    id: 'unifi-protect',
    name: 'UniFi Protect',
    category: 'smarthome_security',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Doorbell rings, person/vehicle detections, and porch package alerts from UniFi Protect Alarm Manager.',
    unlocksCards: ['smart_doorbell', 'package_delivery'],
    webhookPath: '/api/webhooks/unifi-protect',
    setupSummary: 'In UniFi Protect Alarm Manager, add a Custom Webhook action pointing to /api/webhooks/unifi-protect.',
  },
  {
    id: 'unifi-network',
    name: 'UniFi Network / UDM',
    category: 'smarthome_security',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'WAN failover, AP/switch disconnect, IPS/IDS security alerts, and home Wi-Fi presence triggers.',
    unlocksCards: ['server_alert', 'home_arrival'],
    webhookPath: '/api/webhooks/unifi-network',
    setupSummary: 'In UniFi Network System Logs or Alarm Manager, configure a webhook target to /api/webhooks/unifi-network.',
  },
  {
    id: 'home-assistant',
    name: 'Home Assistant',
    category: 'smarthome_security',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Locks, doorbells, laundry cycles, home arrival scenes, UPS telemetry, and custom entity automations.',
    unlocksCards: [
      'smart_doorbell',
      'smart_lock_open',
      'washer_dryer_done',
      'home_arrival',
      'ev_charge_complete',
      'server_alert',
    ],
    webhookPath: '/api/webhooks/home-assistant',
    setupSummary: 'Add a Home Assistant rest_command posting JSON entity events to /api/webhooks/home-assistant.',
  },
  {
    id: 'frigate',
    name: 'Frigate NVR',
    category: 'smarthome_security',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Local AI camera detections for people, packages, and vehicles on porch or driveway zones.',
    unlocksCards: ['smart_doorbell', 'package_delivery'],
    webhookPath: '/api/webhooks/frigate',
    setupSummary: 'Forward Frigate HTTP or MQTT-to-HTTP event JSON directly to /api/webhooks/frigate.',
  },
  {
    id: 'ring-matter-smartthings',
    name: 'Ring / SmartThings / Matter',
    category: 'smarthome_security',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Doorbell rings, smart deadbolt state changes, and LG/Samsung/Bosch washer or dryer cycle completions.',
    unlocksCards: ['smart_doorbell', 'smart_lock_open', 'washer_dryer_done'],
    webhookPath: '/api/webhooks/smartthings',
    setupSummary: 'Connect Ring, SmartThings, or Apple Home automations via webhook or Shortcut to /api/webhooks/smartthings.',
  },
  {
    id: 'philips-hue',
    name: 'Philips Hue & Smart Lighting',
    category: 'smarthome_security',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Evening arrival lighting scenes and bedtime wind-down routines synced to your HUD.',
    unlocksCards: ['home_arrival', 'sleep_wind_down'],
    webhookPath: '/api/webhooks/philips-hue',
    setupSummary: 'Trigger /api/webhooks/philips-hue from your Hue Bridge, Home Assistant, or HomeKit scene automation.',
  },
  {
    id: 'wazuh',
    name: 'Wazuh SIEM & Honeypot',
    category: 'smarthome_security',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'High-severity SIEM intrusion alerts, OpenCanary/Cowrie honeypot trips, and CrowdSec bans.',
    unlocksCards: ['server_alert'],
    webhookPath: '/api/webhooks/wazuh',
    setupSummary: 'Point a Wazuh custom webhook integration or alert forwarder at /api/webhooks/wazuh.',
  },

  // ============================================================================
  // 2. Homelab, Infra & DevOps (homelab_devops)
  // ============================================================================
  {
    id: 'github',
    name: 'GitHub',
    category: 'homelab_devops',
    authMode: 'oauth',
    status: 'oauth_ready',
    description: 'Pull request review requests, GitHub Actions CI failures/passes, check suites, and issue mentions.',
    unlocksCards: ['pr_ci_status', 'server_alert'],
    webhookPath: '/api/webhooks/github',
    setupSummary: 'Connect via 1-Tap OAuth or add a GitHub repository webhook pointing to /api/webhooks/github.',
  },
  {
    id: 'gitlab-forgejo',
    name: 'Forgejo / GitLab / Gitea',
    category: 'homelab_devops',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Self-hosted Forgejo/Gitea Actions and GitLab CI pipeline results plus merge/pull request reviews.',
    unlocksCards: ['pr_ci_status'],
    webhookPath: '/api/webhooks/forgejo',
    setupSummary: 'Add a JSON webhook in Forgejo, Gitea, or GitLab repository settings pointing to /api/webhooks/forgejo (or /api/webhooks/gitlab).',
  },
  {
    id: 'keep',
    name: 'Keep AIOps',
    category: 'homelab_devops',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Deduplicated, AI-triaged homelab and cloud incidents forwarded from Keep workflows.',
    unlocksCards: ['server_alert'],
    webhookPath: '/api/webhooks/keep',
    setupSummary: 'Add a Keep workflow webhook action sending alert JSON to /api/webhooks/keep.',
  },
  {
    id: 'alertmanager',
    name: 'Prometheus Alertmanager',
    category: 'homelab_devops',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Native Alertmanager v4 firing and resolved alerts for CPU, disk, UPS battery, DNS, and container health.',
    unlocksCards: ['server_alert'],
    webhookPath: '/api/webhooks/alertmanager',
    setupSummary: 'Add a webhook_configs receiver in alertmanager.yml targeting /api/webhooks/alertmanager.',
  },
  {
    id: 'grafana',
    name: 'Grafana Alerting',
    category: 'homelab_devops',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Grafana Unified Alerting firing and recovery notifications across Prometheus and Loki rules.',
    unlocksCards: ['server_alert'],
    webhookPath: '/api/webhooks/grafana',
    setupSummary: 'Create a Grafana Contact Point of type Webhook pointing to /api/webhooks/grafana.',
  },
  {
    id: 'uptime-kuma',
    name: 'Uptime Kuma',
    category: 'homelab_devops',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Instant DOWN outage alerts and automatic UP recovery clearing for HTTP, TCP, and DNS monitors.',
    unlocksCards: ['server_alert'],
    webhookPath: '/api/webhooks/uptime-kuma',
    setupSummary: 'In Uptime Kuma Settings -> Notifications, add a Webhook notification to /api/webhooks/uptime-kuma.',
  },
  {
    id: 'proxmox',
    name: 'Proxmox VE & UPS',
    category: 'homelab_devops',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Hypervisor node health, backup job failures, ZFS scrub warnings, and Eaton/NUT UPS power transitions.',
    unlocksCards: ['server_alert'],
    webhookPath: '/api/webhooks/proxmox',
    setupSummary: 'In Proxmox Datacenter -> Notifications, add a Webhook target pointing to /api/webhooks/proxmox.',
  },
  {
    id: 'sentry',
    name: 'Sentry',
    category: 'homelab_devops',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Production exception spikes, regression alerts, and metric threshold breaches from Sentry projects.',
    unlocksCards: ['server_alert'],
    webhookPath: '/api/webhooks/sentry',
    setupSummary: 'Create a Sentry Internal Integration or Alert Webhook targeting /api/webhooks/sentry.',
  },
  {
    id: 'linear',
    name: 'Linear',
    category: 'homelab_devops',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Assigned issues, urgent bug escalations, and @mention comments from Linear engineering workspaces.',
    unlocksCards: ['pr_ci_status', 'slack_dm_mention'],
    webhookPath: '/api/webhooks/linear',
    setupSummary: 'In Linear Settings -> API -> Webhooks, subscribe to Issue and Comment events at /api/webhooks/linear.',
  },
  {
    id: 'vercel',
    name: 'Vercel Deployments',
    category: 'homelab_devops',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Production and preview deployment build failures, successes, and runtime errors.',
    unlocksCards: ['pr_ci_status', 'server_alert'],
    webhookPath: '/api/webhooks/vercel',
    setupSummary: 'In Vercel Team Settings -> Webhooks, subscribe to deployment events pointing to /api/webhooks/vercel.',
  },
  {
    id: 'pagerduty',
    name: 'PagerDuty / Opsgenie / Healthchecks.io',
    category: 'homelab_devops',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'On-call incident pages, dead-man-switch cron failures, and automatic incident resolution sync.',
    unlocksCards: ['server_alert'],
    webhookPath: '/api/webhooks/pagerduty',
    setupSummary: 'Add a PagerDuty v3 webhook or Healthchecks.io integration posting to /api/webhooks/pagerduty.',
  },
  {
    id: 'n8n',
    name: 'n8n & Jarvis Automation',
    category: 'homelab_devops',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'AI-triaged incident summaries, T3 coding agent approval prompts, container updates, and morning digests.',
    unlocksCards: ['server_alert', 't3_agent_needs_you', 'morning_brief'],
    webhookPath: '/api/webhooks/n8n',
    setupSummary: 'Point an n8n HTTP Request node or Jarvis triage hook to POST JSON to /api/webhooks/n8n.',
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare & DNS (Technitium / Pi-hole)',
    category: 'homelab_devops',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Tunnel disconnects, origin 5xx alerts, DDoS mitigations, and local DNS cluster failover warnings.',
    unlocksCards: ['server_alert'],
    webhookPath: '/api/webhooks/cloudflare',
    setupSummary: 'In Cloudflare Notifications -> Destinations, add a Generic Webhook pointing to /api/webhooks/cloudflare.',
  },

  // ============================================================================
  // 3. Comms & Work (comms_work)
  // ============================================================================
  {
    id: 'slack',
    name: 'Slack',
    category: 'comms_work',
    authMode: 'oauth',
    status: 'oauth_ready',
    description: 'Direct messages and @mentions via 1-Tap OAuth or real-time Slack Events API with url_verification.',
    unlocksCards: ['slack_dm_mention', 'group_chat_burst'],
    webhookPath: '/api/webhooks/slack',
    setupSummary: 'Connect via 1-Tap OAuth or set Slack Event Subscriptions Request URL to /api/webhooks/slack.',
  },
  {
    id: 'discord',
    name: 'Discord',
    category: 'comms_work',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Direct messages, channel @mentions, and active server bursts forwarded from Discord bots or bridges.',
    unlocksCards: ['slack_dm_mention', 'group_chat_burst'],
    webhookPath: '/api/webhooks/discord',
    setupSummary: 'Forward Discord mention or DM JSON events from your bot or automation bridge to /api/webhooks/discord.',
  },
  {
    id: 'telegram',
    name: 'Telegram Bot',
    category: 'comms_work',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Direct Telegram messages, bot alerts, and group chat bursts delivered via Telegram Bot webhooks.',
    unlocksCards: ['incoming_text', 'slack_dm_mention', 'group_chat_burst'],
    webhookPath: '/api/webhooks/telegram',
    setupSummary: 'Register your Telegram Bot webhook URL to /api/webhooks/telegram via setWebhook.',
  },
  {
    id: 'ntfy-pushover',
    name: 'ntfy & Pushover Bridge',
    category: 'comms_work',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Universal self-hosted ntfy or Pushover relay that auto-classifies any push alert into the 50-card deck.',
    unlocksCards: ['server_alert', 'package_delivery', 'smart_doorbell', 'incoming_text', 'breaking_news_brief'],
    webhookPath: '/api/webhooks/ntfy',
    setupSummary: 'Forward ntfy topic messages or Pushover webhooks as JSON to /api/webhooks/ntfy (or /api/webhooks/pushover).',
  },
  {
    id: 'google-workspace',
    name: 'Gmail & Google Calendar',
    category: 'comms_work',
    authMode: 'oauth',
    status: 'oauth_ready',
    description: 'Upcoming meetings, VIP emails, flight gate changes, hotel check-ins, deliveries, and payment receipts.',
    unlocksCards: [
      'meeting_imminent',
      'vip_email',
      'calendar_invite',
      'flight_gate',
      'boarding_pass_gate_change',
      'hotel_checkin',
      'package_delivery',
      'expense_receipt',
    ],
    setupSummary: 'Tap 1-Tap Connect for Google in the ContextOS Connect Portal to sync Gmail and Calendar.',
  },
  {
    id: 'caldav-ics',
    name: 'iCloud / Outlook / Fastmail Calendar (.ics)',
    category: 'comms_work',
    authMode: 'api_token',
    status: 'live',
    description: 'Zero-OAuth private iCalendar (.ics / webcal://) feed for imminent meetings, RSVPs, and birthdays.',
    unlocksCards: ['meeting_imminent', 'calendar_invite', 'birthday_reminder', 'morning_brief'],
    setupSummary: 'Paste your private iCloud, Google, Outlook, or Fastmail .ics URL into the Connect Portal.',
  },

  // ============================================================================
  // 4. Media & Entertainment (media_entertainment)
  // ============================================================================
  {
    id: 'spotify',
    name: 'Spotify',
    category: 'media_entertainment',
    authMode: 'oauth',
    status: 'oauth_ready',
    description: 'Live Now Playing music and podcast playback with crisp dithered 1-bit album artwork on Even G2.',
    unlocksCards: ['music_now_playing', 'podcast_chapter'],
    setupSummary: 'Tap 1-Tap Connect for Spotify in the Connect Portal for cloud-synced playback anywhere.',
  },
  {
    id: 'youtube-music',
    name: 'YouTube Music (YTMDesktop2 / PearDesktop)',
    category: 'media_entertainment',
    authMode: 'local_optional',
    status: 'optional_desktop',
    description: 'Real-time track progress, album art, and skip/pause controls from desktop YouTube Music players.',
    unlocksCards: ['music_now_playing'],
    setupSummary: 'Enable the local companion API in YTMDesktop2 or PearDesktop with the optional ContextOS desktop helper.',
  },
  {
    id: 'apple-music-macos',
    name: 'Apple Music & macOS Media Helper',
    category: 'media_entertainment',
    authMode: 'local_optional',
    status: 'optional_desktop',
    description: 'Optional macOS Now Playing, Focus mode, and T3 coding agent presence bridge when at your desk.',
    unlocksCards: ['music_now_playing', 'podcast_chapter', 'focus_shield', 't3_agent_needs_you'],
    setupSummary: 'Run the optional ContextOS macOS desktop helper to stream local Now Playing and desk focus state.',
  },
  {
    id: 'plex',
    name: 'Plex & Tautulli',
    category: 'media_entertainment',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Self-hosted Plex music, audiobook, podcast, and TV episode playback updates via Plex or Tautulli webhooks.',
    unlocksCards: ['music_now_playing', 'podcast_chapter'],
    webhookPath: '/api/webhooks/plex',
    setupSummary: 'Add /api/webhooks/plex in Plex Account Webhooks or Tautulli Notification Agents.',
  },
  {
    id: 'radarr-sonarr',
    name: 'Sonarr / Radarr / Seerr (*arr Stack)',
    category: 'media_entertainment',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'New movie/episode download completions, Seerr media requests, and *arr indexer/disk health alerts.',
    unlocksCards: ['breaking_news_brief', 'server_alert'],
    webhookPath: '/api/webhooks/radarr-sonarr',
    setupSummary: 'In Sonarr, Radarr, Lidarr, or Seerr Settings -> Connect, add a Webhook to /api/webhooks/radarr-sonarr.',
  },
  {
    id: 'jellyfin-sonos',
    name: 'Jellyfin & Sonos',
    category: 'media_entertainment',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Self-hosted Jellyfin and multi-room Sonos playback state for tracks, podcasts, and episodes.',
    unlocksCards: ['music_now_playing', 'podcast_chapter'],
    webhookPath: '/api/webhooks/jellyfin',
    setupSummary: 'Install the Jellyfin Webhook plugin (or Sonos bridge) and point playback events to /api/webhooks/jellyfin.',
  },

  // ============================================================================
  // 5. Mobility & Travel (mobility_travel)
  // ============================================================================
  {
    id: 'evcc-tesla',
    name: 'Tesla / Tessie / EVCC',
    category: 'mobility_travel',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'EV charging complete alerts, solar surplus charging stops, and Supercharger idle-fee countdowns.',
    unlocksCards: ['ev_charge_complete', 'parking_pin'],
    webhookPath: '/api/webhooks/evcc',
    setupSummary: 'Point EVCC messaging webhooks or Tessie/Tesla automation hooks to /api/webhooks/evcc (or /api/webhooks/tesla).',
  },
  {
    id: 'flightaware-tripit',
    name: 'FlightAware / TripIt / Flighty',
    category: 'mobility_travel',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Live flight gate changes, boarding calls, departure delays, and hotel check-in reminders.',
    unlocksCards: ['flight_gate', 'boarding_pass_gate_change', 'hotel_checkin'],
    webhookPath: '/api/webhooks/flightaware',
    setupSummary: 'Configure FlightAware AeroAPI alert webhooks or travel forwarding rules to /api/webhooks/flightaware.',
  },
  {
    id: 'gtfs-transit',
    name: 'GTFS Live Transit & Commute',
    category: 'mobility_travel',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Next train/tram/bus platform departures, commute traffic delays, and last-mile walk cues.',
    unlocksCards: ['transit_departure', 'traffic_delay', 'walk_route'],
    webhookPath: '/api/webhooks/transit',
    setupSummary: 'Post GTFS-RT departure or commute traffic delay payloads to /api/webhooks/transit.',
  },
  {
    id: 'rideshare-shortcuts',
    name: 'Uber / Lyft & iOS Shortcuts Bridge',
    category: 'mobility_travel',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Zero-OAuth iOS Shortcuts bridge for Uber/Lyft pickup plates, CarPlay parking pins, missed calls, and timers.',
    unlocksCards: [
      'rideshare_arriving',
      'parking_pin',
      'missed_call',
      'incoming_text',
      'shared_location_arrival',
      'smart_timer',
    ],
    webhookPath: '/api/webhooks/shortcuts',
    setupSummary: 'Create an iOS Personal Automation posting JSON to /api/webhooks/shortcuts on CarPlay disconnect or alerts.',
  },

  // ============================================================================
  // 6. Health, Finance & Zero-Setup Ambient (health_finance_ambient)
  // ============================================================================
  {
    id: 'up-bank',
    name: 'Up Bank / Monzo / Wise',
    category: 'health_finance_ambient',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Instant card tap and bank transaction receipts on your lens with one-tap fraud flagging.',
    unlocksCards: ['expense_receipt'],
    webhookPath: '/api/webhooks/up-bank',
    setupSummary: 'Register an Up Bank, Monzo, or Wise webhook URL pointing to /api/webhooks/up-bank.',
  },
  {
    id: 'stripe',
    name: 'Stripe',
    category: 'health_finance_ambient',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Real-time charge receipts and failed subscription invoice alerts from Stripe webhooks.',
    unlocksCards: ['expense_receipt', 'server_alert'],
    webhookPath: '/api/webhooks/stripe',
    setupSummary: 'In Stripe Developers -> Webhooks, subscribe to charge and invoice events at /api/webhooks/stripe.',
  },
  {
    id: 'strava-health',
    name: 'Strava / Oura / Whoop / Apple Health',
    category: 'health_finance_ambient',
    authMode: 'webhook',
    status: 'webhook_ready',
    description: 'Live workout pace, resting heart-rate stress alerts, sleep wind-down cues, and daily health habits.',
    unlocksCards: [
      'workout_pace',
      'high_hr_stress',
      'sleep_wind_down',
      'hydration_posture',
      'medication_habit',
    ],
    webhookPath: '/api/webhooks/strava',
    setupSummary: 'Point Strava activity webhooks or Apple Health / Oura / Whoop Shortcuts to /api/webhooks/strava.',
  },
  {
    id: 'open-meteo',
    name: 'Open-Meteo Weather, UV & Golden Hour',
    category: 'health_finance_ambient',
    authMode: 'zero_setup',
    status: 'live',
    description: 'Automatic rain-shift warnings, UV index & AQI alerts, and golden-hour countdowns with zero API key.',
    unlocksCards: ['rain_shift', 'uv_air_quality', 'sunset_golden_hour'],
    setupSummary: 'Always active automatically using your GPS or configured city — no account or API key required.',
  },
  {
    id: 'frankfurter-fx',
    name: 'Frankfurter Travel FX',
    category: 'health_finance_ambient',
    authMode: 'zero_setup',
    status: 'live',
    description: 'Live ECB currency conversion rates for travel cards with zero API key required.',
    unlocksCards: ['currency_travel'],
    setupSummary: 'Always active automatically — choose your preferred currency pair in the Connect Portal.',
  },
  {
    id: 'rss-world-news',
    name: 'Global Breaking News RSS',
    category: 'health_finance_ambient',
    authMode: 'zero_setup',
    status: 'live',
    description: 'Calm-gated breaking headlines and morning news briefs from public RSS feeds.',
    unlocksCards: ['breaking_news_brief', 'morning_brief'],
    setupSummary: 'Always active automatically during calm breaks — no sign-in or API key needed.',
  },
] as const;

const CATALOG_BY_ID = new Map<string, IntegrationCatalogEntry>(
  INTEGRATION_CATALOG.map((entry) => [entry.id, entry]),
);

const PROVIDER_ALIASES: Record<string, string> = {
  'unifi-protect': 'unifi-protect',
  unifiprotect: 'unifi-protect',
  protect: 'unifi-protect',
  'unifi-network': 'unifi-network',
  unifinetwork: 'unifi-network',
  udm: 'unifi-network',
  unifi: 'unifi-network',
  'home-assistant': 'home-assistant',
  homeassistant: 'home-assistant',
  ha: 'home-assistant',
  hass: 'home-assistant',
  frigate: 'frigate',
  'frigate-nvr': 'frigate',
  smartthings: 'smartthings',
  ring: 'smartthings',
  'ring-matter-smartthings': 'smartthings',
  matter: 'smartthings',
  'philips-hue': 'philips-hue',
  hue: 'philips-hue',
  wazuh: 'wazuh',
  opencanary: 'wazuh',
  crowdsec: 'wazuh',
  github: 'github',
  gh: 'github',
  gitlab: 'gitlab',
  forgejo: 'forgejo',
  gitea: 'forgejo',
  'gitlab-forgejo': 'forgejo',
  keep: 'keep',
  keephq: 'keep',
  alertmanager: 'alertmanager',
  prometheus: 'alertmanager',
  grafana: 'grafana',
  'uptime-kuma': 'uptime-kuma',
  uptimekuma: 'uptime-kuma',
  kuma: 'uptime-kuma',
  proxmox: 'proxmox',
  pve: 'proxmox',
  ups: 'proxmox',
  sentry: 'sentry',
  linear: 'linear',
  vercel: 'vercel',
  pagerduty: 'pagerduty',
  opsgenie: 'pagerduty',
  healthchecks: 'pagerduty',
  'healthchecks-io': 'pagerduty',
  n8n: 'n8n',
  jarvis: 'n8n',
  't3-hook': 'n8n',
  cloudflare: 'cloudflare',
  technitium: 'cloudflare',
  pihole: 'cloudflare',
  'pi-hole': 'cloudflare',
  slack: 'slack',
  discord: 'discord',
  telegram: 'telegram',
  ntfy: 'ntfy',
  pushover: 'pushover',
  'ntfy-pushover': 'ntfy',
  plex: 'plex',
  tautulli: 'plex',
  'radarr-sonarr': 'radarr-sonarr',
  radarr: 'radarr-sonarr',
  sonarr: 'radarr-sonarr',
  lidarr: 'radarr-sonarr',
  overseerr: 'radarr-sonarr',
  seerr: 'radarr-sonarr',
  jellyfin: 'jellyfin',
  sonos: 'jellyfin',
  'jellyfin-sonos': 'jellyfin',
  evcc: 'evcc',
  tesla: 'tesla',
  tessie: 'tesla',
  'evcc-tesla': 'evcc',
  flightaware: 'flightaware',
  tripit: 'flightaware',
  flighty: 'flightaware',
  'flightaware-tripit': 'flightaware',
  transit: 'transit',
  gtfs: 'transit',
  'gtfs-transit': 'transit',
  shortcuts: 'shortcuts',
  ios: 'shortcuts',
  uber: 'shortcuts',
  lyft: 'shortcuts',
  'rideshare-shortcuts': 'shortcuts',
  'up-bank': 'up-bank',
  upbank: 'up-bank',
  up: 'up-bank',
  monzo: 'up-bank',
  wise: 'up-bank',
  stripe: 'stripe',
  strava: 'strava',
  'strava-health': 'strava',
  oura: 'strava',
  whoop: 'strava',
  'apple-health': 'strava',
  healthkit: 'strava',
};

export const NATIVE_WEBHOOK_PROVIDERS: readonly string[] = [
  'unifi-protect',
  'unifi-network',
  'home-assistant',
  'frigate',
  'smartthings',
  'philips-hue',
  'wazuh',
  'github',
  'gitlab',
  'forgejo',
  'keep',
  'alertmanager',
  'grafana',
  'uptime-kuma',
  'proxmox',
  'sentry',
  'linear',
  'vercel',
  'pagerduty',
  'n8n',
  'cloudflare',
  'slack',
  'discord',
  'telegram',
  'ntfy',
  'pushover',
  'plex',
  'radarr-sonarr',
  'jellyfin',
  'evcc',
  'tesla',
  'flightaware',
  'transit',
  'shortcuts',
  'up-bank',
  'stripe',
  'strava',
] as const;

export function getIntegrationCatalogEntry(id: string): IntegrationCatalogEntry | undefined {
  const norm = id.trim().toLowerCase().replace(/_/g, '-');
  return CATALOG_BY_ID.get(norm);
}

export function resolveWebhookProvider(providerId: string): string {
  const norm = providerId.trim().toLowerCase().replace(/_/g, '-');
  return PROVIDER_ALIASES[norm] ?? norm;
}

// ============================================================================
// Pure Defensive Parsing Helpers
// ============================================================================

const ZERO_DECIMAL_CURRENCIES = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'JPY',
  'KMF',
  'KRW',
  'MGA',
  'PYG',
  'RWF',
  'UGX',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asStr(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asNum(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function asBool(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes') return true;
    if (lower === 'false' || lower === '0' || lower === 'no') return false;
  }
  return null;
}

function firstStr(...values: unknown[]): string | null {
  for (const v of values) {
    const s = asStr(v);
    if (s !== null) return s;
  }
  return null;
}

function getHeader(
  headers: Record<string, string | string[] | undefined> | undefined,
  name: string,
): string | null {
  if (!headers) return null;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== target) continue;
    if (typeof v === 'string') return v.trim() || null;
    if (Array.isArray(v) && v.length > 0) return asStr(v[0]);
  }
  return null;
}

function humanizeSlug(raw: string): string {
  const cleaned = raw
    .replace(/^[a-z0-9_]+\./i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return raw;
  return cleaned.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

function extractHostFromUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

function normalizeSeverity(raw: string | null | undefined): 'critical' | 'high' | 'warning' | 'medium' {
  const lower = (raw ?? '').trim().toLowerCase();
  if (/crit|emerg|fatal|alert|p0|sev0|sev1|disaster|down|page/.test(lower)) return 'critical';
  if (/high|err|p1|sev2|major/.test(lower)) return 'high';
  if (/warn|p2|sev3|degrad|pending/.test(lower)) return 'warning';
  return 'medium';
}

function minutesSinceTimestamp(raw: unknown, nowMs: number): number | undefined {
  let tsMs: number | null = null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    tsMs = raw > 1e12 ? raw : raw * 1000;
  } else if (typeof raw === 'string' && raw.trim().length > 0) {
    const parsed = Date.parse(raw.trim());
    if (Number.isFinite(parsed)) tsMs = parsed;
  }
  if (tsMs === null || tsMs <= 0 || nowMs < tsMs) return undefined;
  return Math.max(0, Math.round((nowMs - tsMs) / 60_000));
}

function minorUnitsToMajor(amountMinor: number, currencyCode: string): number {
  const code = currencyCode.trim().toUpperCase();
  const abs = Math.abs(amountMinor);
  if (ZERO_DECIMAL_CURRENCIES.has(code)) return Math.round(abs);
  return Number((abs / 100).toFixed(2));
}

function parseBodyMaybeStringified(body: unknown): Record<string, unknown> | null {
  if (typeof body === 'string') {
    try {
      return asRecord(JSON.parse(body));
    } catch {
      return null;
    }
  }
  const obj = asRecord(body);
  if (!obj) return null;
  // Plex / Slack form-encoded relays sometimes wrap JSON inside a `payload` string field
  if (typeof obj.payload === 'string' && Object.keys(obj).length <= 2) {
    try {
      const inner = asRecord(JSON.parse(obj.payload));
      if (inner) return inner;
    } catch {
      // Keep original object
    }
  }
  return obj;
}

// ============================================================================
// Native Webhook Normalizers (30+ Real-World Providers)
// ============================================================================

function normalizeUnifiProtect(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const alarm = asRecord(body.alarm);
  const triggers = asArray(alarm?.triggers).map(asRecord).filter((t): t is Record<string, unknown> => t !== null);
  const conditions = asArray(alarm?.conditions).map(asRecord).filter((c): c is Record<string, unknown> => c !== null);

  const alarmName = firstStr(alarm?.name, body.name, body.title);
  const triggerKeys: string[] = [];
  for (const t of triggers) {
    const k = firstStr(t.key, t.type, t.smartDetectType);
    if (k) triggerKeys.push(k.toLowerCase());
  }
  for (const c of conditions) {
    const cond = asRecord(c.condition);
    const s = firstStr(cond?.source, c.source);
    if (s) triggerKeys.push(s.toLowerCase());
  }
  const topType = firstStr(body.eventType, body.type, body.trigger);
  if (topType) triggerKeys.push(topType.toLowerCase());

  const firstTrigger = triggers[0];
  const camera =
    firstStr(
      body.cameraName,
      body.deviceName,
      alarm?.camera,
      alarm?.deviceName,
      firstTrigger?.deviceName,
      body.camera,
      alarmName,
      firstTrigger?.device,
      body.device,
    ) ?? 'Front Door';

  const triggerValue = firstStr(firstTrigger?.value, body.visitor, body.message, body.detail);
  const joinedKeys = `${triggerKeys.join(' ')} ${(alarmName ?? '').toLowerCase()}`;

  if (/\bpackage\b/.test(joinedKeys)) {
    return {
      events: [
        {
          cardId: 'package_delivery',
          ttlMs: 20 * 60_000,
          notify: true,
          payload: {
            carrier: 'UniFi Protect',
            carrierOrVendor: 'UniFi Protect',
            itemLabel: alarmName || `Package at ${camera}`,
            status: 'at_door',
            dropLocation: camera,
            detail: triggerValue || `Package detected on ${camera}`,
            device: firstStr(firstTrigger?.device, body.device) ?? undefined,
            source: 'UniFi Protect',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  const isRing = /\b(?:ring|doorbell|chime)\b/.test(joinedKeys);
  const isVehicle = /\b(?:vehicle|car|license_plate|plate)\b/.test(joinedKeys);
  const isPerson = /\b(?:person|face|loitering|visitor)\b/.test(joinedKeys);
  const isAnimal = /\b(?:animal|pet|dog|cat)\b/.test(joinedKeys);

  let eventType = 'motion';
  let visitorLabel = triggerValue ?? '';
  if (isRing) {
    eventType = 'ring';
    visitorLabel = visitorLabel || 'Doorbell ring';
  } else if (isPerson) {
    eventType = 'person';
    visitorLabel = visitorLabel || 'Person detected';
  } else if (isVehicle) {
    eventType = 'person';
    visitorLabel = visitorLabel ? `Vehicle (${visitorLabel})` : 'Vehicle detected';
  } else if (isAnimal) {
    eventType = 'motion';
    visitorLabel = visitorLabel || 'Animal detected';
  } else {
    visitorLabel = visitorLabel || alarmName || 'Motion detected';
  }

  return {
    events: [
      {
        cardId: 'smart_doorbell',
        ttlMs: 5 * 60_000,
        notify: isRing || isPerson || isVehicle,
        payload: {
          camera,
          eventType,
          visitor: visitorLabel,
          source: 'UniFi Protect',
          canUnlock: true,
          device: firstStr(firstTrigger?.device, body.device) ?? undefined,
          alarmName: alarmName ?? undefined,
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeUnifiNetwork(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const alarm = asRecord(body.alarm);
  const eventKey = firstStr(body.key, body.event, body.event_type, alarm?.name) ?? '';
  const message =
    firstStr(body.msg, body.message, body.description, alarm?.message, body.title) ??
    (eventKey || 'UniFi Network event');
  const host =
    firstStr(body.device_name, body.ap_name, body.sw_name, body.gw_name, body.hostname, body.host, body.device) ??
    'UDM';
  const subsystem = firstStr(body.subsystem, body.site_name, body.site);

  const lower = `${eventKey} ${message}`.toLowerCase();
  if (/home_arrival|presence.*home/.test(lower)) {
    return {
      events: [
        {
          cardId: 'home_arrival',
          ttlMs: 20 * 60_000,
          notify: false,
          payload: {
            arrivedAtMs: nowMs,
            recommendedScene: 'Evening Relax',
            source: 'UniFi Network',
            detail: message,
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  const isCritical =
    /wan.*(?:down|fail\s*over|transition|lost|disconnect)|offline|lost_contact|ips|ids|threat|rogue|outage|critical/.test(lower);
  const severity = isCritical ? 'critical' : normalizeSeverity(firstStr(body.severity, body.level) ?? 'warning');

  return {
    events: [
      {
        cardId: 'server_alert',
        ttlMs: 25 * 60_000,
        notify: true,
        payload: {
          service: subsystem ? `UniFi ${subsystem}` : firstStr(alarm?.name, body.title) ?? 'UniFi Network',
          host,
          severity,
          metric: message,
          eventKey: eventKey || undefined,
          source: 'UniFi Network',
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeHomeAssistant(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const attrs = asRecord(body.attributes) ?? {};
  const explicitCardId = firstStr(body.cardId, body.card_id);
  const title = firstStr(body.title, body.friendly_name, attrs.friendly_name, body.name);
  const bodyText = firstStr(body.body, body.message, body.detail, body.summary);

  if (explicitCardId) {
    const classified = classifyContextIntake(
      {
        cardId: explicitCardId,
        app: 'Home Assistant',
        source: 'Home Assistant',
        title: title ?? undefined,
        body: bodyText ?? undefined,
        metadata: {
          ...attrs,
          ...body,
          source: 'Home Assistant',
        },
      },
      nowMs,
    );
    return {
      events: [
        {
          cardId: classified.cardId,
          payload: classified.payload,
          ttlMs: classified.ttlMs,
          notify: asBool(body.notify) ?? true,
        },
      ],
    };
  }

  const entityId = (firstStr(body.entity_id, body.entityId) ?? '').toLowerCase();
  const domain = (firstStr(body.domain) ?? (entityId.includes('.') ? entityId.split('.')[0]! : '')).toLowerCase();
  const state = (firstStr(body.state, body.new_state, body.status) ?? '').toLowerCase();
  const deviceClass = (firstStr(attrs.device_class, body.device_class) ?? '').toLowerCase();
  const friendlyName = title ?? (entityId ? humanizeSlug(entityId) : 'Home Assistant');
  const room = firstStr(body.room, body.area, attrs.area, attrs.room) ?? undefined;
  const combined = `${domain} ${entityId} ${friendlyName} ${deviceClass} ${bodyText ?? ''} ${state}`.toLowerCase();

  // 1. Locks & garage doors
  if (
    domain === 'lock' ||
    (domain === 'cover' && /garage|gate|door/.test(combined)) ||
    deviceClass === 'lock' ||
    deviceClass === 'garage_door'
  ) {
    const isClosedOrLocked = state === 'locked' || state === 'closed' || state === 'off';
    return {
      events: [
        {
          cardId: 'smart_lock_open',
          ttlMs: isClosedOrLocked ? 60_000 : 45 * 60_000,
          notify: !isClosedOrLocked,
          payload: {
            lockName: friendlyName,
            state: state === 'open' || state === 'opening' ? 'open' : isClosedOrLocked ? 'locked' : 'unlocked',
            locked: isClosedOrLocked,
            active: !isClosedOrLocked,
            unlockedMin: asNum(body.unlockedMin ?? attrs.unlocked_min) ?? 0,
            leftHome: asBool(body.leftHome ?? body.away) ?? undefined,
            source: 'Home Assistant',
            entityId: entityId || undefined,
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  // 2. Doorbell & entry cameras
  if (
    /doorbell|front_door|front door|porch.*(?:person|motion)|visitor|chime/.test(combined) &&
    (domain === 'binary_sensor' || domain === 'camera' || domain === 'event' || domain === 'button' || !domain)
  ) {
    return {
      events: [
        {
          cardId: 'smart_doorbell',
          ttlMs: 5 * 60_000,
          notify: true,
          payload: {
            camera: friendlyName,
            eventType: /ring|button|chime|doorbell/.test(combined) ? 'ring' : 'person',
            visitor: bodyText || (/ring|chime/.test(combined) ? 'Doorbell ring' : 'Person detected'),
            source: 'Home Assistant',
            canUnlock: true,
            entityId: entityId || undefined,
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  // 3. Washer / Dryer / Dishwasher appliance finished
  if (/washer|washing_machine|washing machine|dryer|tumble|dishwasher|laundry/.test(combined)) {
    return {
      events: [
        {
          cardId: 'washer_dryer_done',
          ttlMs: 60 * 60_000,
          notify: true,
          payload: {
            appliance: /dryer/.test(combined)
              ? 'Dryer'
              : /dishwasher/.test(combined)
                ? 'Dishwasher'
                : friendlyName || 'Washing Machine',
            cycle: bodyText || firstStr(attrs.cycle, attrs.program, state) || 'Cycle finished',
            room: room ?? 'Laundry',
            doneMinAgo: 0,
            source: 'Home Assistant',
            entityId: entityId || undefined,
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  // 4. EV Charger complete
  if (/ev_charg|evcc|wallbox|tesla|supercharg|charger.*(?:complete|done|full|stop)|charge_complete/.test(combined)) {
    const pct = asNum(body.batteryPct ?? attrs.battery_level ?? attrs.soc ?? state) ?? 80;
    return {
      events: [
        {
          cardId: 'ev_charge_complete',
          ttlMs: 45 * 60_000,
          notify: true,
          payload: {
            vehicleName: firstStr(body.vehicleName, attrs.vehicle, friendlyName) ?? 'EV',
            batteryPct: Math.max(0, Math.min(100, Math.round(pct))),
            targetPct: asNum(body.targetPct ?? attrs.charge_limit_soc) ?? undefined,
            chargerName: firstStr(body.chargerName, attrs.charger, room) ?? 'Home Charger',
            complete: true,
            detail: bodyText || 'Charging complete',
            source: 'Home Assistant',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  // 5. Person / Presence home arrival
  if ((domain === 'person' || domain === 'device_tracker') && state === 'home') {
    return {
      events: [
        {
          cardId: 'home_arrival',
          ttlMs: 20 * 60_000,
          notify: false,
          payload: {
            person: friendlyName,
            arrivedAtMs: nowMs,
            recommendedScene: firstStr(body.recommendedScene, attrs.recommended_scene) ?? 'Evening Relax',
            source: 'Home Assistant',
            entityId: entityId || undefined,
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  // 6. UPS / Homelab infrastructure telemetry via HA (e.g. Eaton 5PX UPS SNMP)
  if (/\bups\b|on_battery|power_loss|nas_health|server_alert/.test(combined)) {
    return {
      events: [
        {
          cardId: 'server_alert',
          ttlMs: 30 * 60_000,
          notify: true,
          payload: {
            service: friendlyName,
            host: firstStr(body.host, attrs.host) ?? 'Home Assistant',
            severity: /battery|critical|offline|down|fail/.test(combined) ? 'critical' : 'warning',
            metric: bodyText || `${friendlyName}: ${state || 'alert'}`,
            source: 'Home Assistant',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  // 7. Generic classifier fallback
  const classified = classifyContextIntake(
    {
      app: 'Home Assistant',
      source: 'Home Assistant',
      title: friendlyName,
      body: bodyText ?? (state ? `${friendlyName} is ${state}` : friendlyName),
      metadata: {
        entityId: entityId || undefined,
        domain: domain || undefined,
        state: state || undefined,
        room,
        ...attrs,
      },
    },
    nowMs,
  );
  return {
    events: [
      {
        cardId: classified.cardId,
        payload: classified.payload,
        ttlMs: classified.ttlMs,
        notify: asBool(body.notify) ?? true,
      },
    ],
  };
}

function normalizeFrigate(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const eventPhase = (firstStr(body.type) ?? 'new').toLowerCase();
  if (eventPhase === 'end') {
    return { events: [] };
  }

  const after = asRecord(body.after) ?? asRecord(body.before) ?? body;
  const label = (firstStr(after.label, body.label) ?? 'person').toLowerCase();
  const rawCamera = firstStr(after.camera, body.camera) ?? 'Front Door';
  const camera = humanizeSlug(rawCamera);
  const zones = asArray(after.entered_zones).map(asStr).filter((z): z is string => z !== null);
  const topScore = asNum(after.top_score ?? after.score);
  const subLabelRaw = after.sub_label;
  const subLabel = Array.isArray(subLabelRaw) ? asStr(subLabelRaw[0]) : asStr(subLabelRaw);

  if (label === 'package') {
    const zoneNote = zones.length > 0 ? humanizeSlug(zones[0]!) : camera;
    return {
      events: [
        {
          cardId: 'package_delivery',
          ttlMs: 25 * 60_000,
          notify: true,
          payload: {
            carrier: 'Frigate NVR',
            carrierOrVendor: 'Frigate NVR',
            itemLabel: subLabel ? `Package (${subLabel})` : `Package at ${camera}`,
            status: 'at_door',
            dropLocation: zoneNote,
            confidencePct: topScore !== null ? Math.round(topScore * 100) : undefined,
            source: 'Frigate NVR',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  const zoneSuffix = zones.length > 0 ? ` in ${humanizeSlug(zones[0]!)}` : '';
  const scoreSuffix = topScore !== null ? ` (${Math.round(topScore * 100)}%)` : '';
  const visitor = subLabel
    ? `${subLabel}${zoneSuffix}`
    : `${humanizeSlug(label)} detected${zoneSuffix}${scoreSuffix}`;

  return {
    events: [
      {
        cardId: 'smart_doorbell',
        ttlMs: 5 * 60_000,
        notify: label === 'person' || label === 'car' || label === 'vehicle',
        payload: {
          camera,
          eventType: label === 'person' ? 'person' : 'motion',
          visitor,
          label,
          zones,
          source: 'Frigate NVR',
          canUnlock: true,
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeSmartThings(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const capability = (firstStr(body.capability, body.type, body.eventType, body.kind) ?? '').toLowerCase();
  const device = firstStr(body.deviceName, body.device, body.label, body.title) ?? 'Smart Home';
  const value = (firstStr(body.value, body.state, body.status) ?? '').toLowerCase();
  const detail = firstStr(body.message, body.body, body.detail);
  const source = firstStr(body.source, body.provider, body.app) ?? (/ring/i.test(`${device} ${capability}`) ? 'Ring' : 'SmartThings');
  const combined = `${capability} ${device} ${value} ${detail ?? ''}`.toLowerCase();

  if (/lock|deadbolt|garage/.test(combined)) {
    const closed = value === 'locked' || value === 'closed';
    return {
      events: [
        {
          cardId: 'smart_lock_open',
          ttlMs: closed ? 60_000 : 45 * 60_000,
          notify: !closed,
          payload: {
            lockName: device,
            state: closed ? 'locked' : value.includes('open') ? 'open' : 'unlocked',
            locked: closed,
            active: !closed,
            source,
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  if (/washer|dryer|dishwasher|laundry|machineState|operatingState/.test(combined)) {
    return {
      events: [
        {
          cardId: 'washer_dryer_done',
          ttlMs: 60 * 60_000,
          notify: true,
          payload: {
            appliance: device,
            cycle: detail || 'Cycle finished',
            room: firstStr(body.room, body.location) ?? 'Laundry',
            doneMinAgo: 0,
            source,
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  return {
    events: [
      {
        cardId: 'smart_doorbell',
        ttlMs: 5 * 60_000,
        notify: true,
        payload: {
          camera: device,
          eventType: /ring|ding|button/.test(combined) ? 'ring' : 'person',
          visitor: detail || (/ring|ding/.test(combined) ? 'Doorbell ring' : 'Motion detected'),
          source,
          canUnlock: true,
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizePhilipsHue(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const scene = firstStr(body.scene, body.sceneName, body.name, body.title) ?? 'Evening Relax';
  const eventType = (firstStr(body.event, body.type, body.mode) ?? '').toLowerCase();
  const combined = `${scene} ${eventType} ${firstStr(body.body, body.message) ?? ''}`.toLowerCase();

  if (/sleep|bedtime|nightlight|wind.?down|goodnight/.test(combined)) {
    return {
      events: [
        {
          cardId: 'sleep_wind_down',
          ttlMs: 45 * 60_000,
          notify: false,
          payload: {
            bedtimeLabel: firstStr(body.bedtimeLabel, body.bedtime) ?? '23:00',
            bedtimeInMin: asNum(body.bedtimeInMin) ?? 20,
            source: 'Philips Hue',
            scene,
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  return {
    events: [
      {
        cardId: 'home_arrival',
        ttlMs: 20 * 60_000,
        notify: false,
        payload: {
          arrivedAtMs: nowMs,
          recommendedScene: scene,
          source: 'Philips Hue',
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeWazuh(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const rule = asRecord(body.rule);
  const agent = asRecord(body.agent);
  const level = asNum(rule?.level ?? body.level) ?? 8;
  const ruleDesc = firstStr(rule?.description, body.description, body.title, body.message) ?? 'Security alert';
  const ruleId = firstStr(rule?.id, body.rule_id);
  const agentName = firstStr(agent?.name, body.agent_name, body.hostname, body.host) ?? 'homelab';
  const severity = level >= 10 ? 'critical' : level >= 7 ? 'high' : 'warning';

  return {
    events: [
      {
        cardId: 'server_alert',
        ttlMs: 30 * 60_000,
        notify: level >= 7,
        payload: {
          service: ruleId ? `Wazuh #${ruleId}` : 'Wazuh SIEM',
          host: agentName,
          severity,
          metric: ruleDesc,
          ruleLevel: level,
          source: 'Wazuh',
          alertId: firstStr(body.id) ?? (ruleId ? `wazuh_${ruleId}_${agentName}` : undefined),
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeGitHub(
  body: Record<string, unknown>,
  headers: Record<string, string | string[] | undefined> | undefined,
  nowMs: number,
): NormalizedWebhookResult {
  let eventName = (getHeader(headers, 'x-github-event') ?? '').toLowerCase();
  if (!eventName) {
    if (body.zen && body.hook_id) eventName = 'ping';
    else if (body.workflow_run) eventName = 'workflow_run';
    else if (body.review && body.pull_request) eventName = 'pull_request_review';
    else if (body.pull_request) eventName = 'pull_request';
    else if (body.check_suite) eventName = 'check_suite';
    else if (body.check_run) eventName = 'check_run';
    else if (body.comment && body.issue) eventName = 'issue_comment';
    else if (body.commits && body.ref) eventName = 'push';
  }

  if (eventName === 'ping') {
    return { challengeResponse: { ok: true, pong: true }, events: [] };
  }

  const repoObj = asRecord(body.repository);
  const senderObj = asRecord(body.sender);
  const repo = firstStr(repoObj?.name, repoObj?.full_name, body.repo) ?? 'GitHub';
  const sender = firstStr(senderObj?.login, body.author) ?? '';
  const action = (firstStr(body.action) ?? '').toLowerCase();

  if (eventName === 'workflow_run') {
    const run = asRecord(body.workflow_run) ?? {};
    const conclusion = (firstStr(run.conclusion) ?? '').toLowerCase();
    const status = (firstStr(run.status) ?? '').toLowerCase();
    if (action && action !== 'completed' && !conclusion) {
      return { events: [] };
    }
    const failed = /fail|timed_out|action_required|cancelled/.test(conclusion);
    const passed = conclusion === 'success';
    const prs = asArray(run.pull_requests).map(asRecord).filter((p): p is Record<string, unknown> => p !== null);
    const headCommit = asRecord(run.head_commit);
    const workflow = firstStr(run.name, asRecord(body.workflow)?.name) ?? 'GitHub Actions';
    const prNumber = asNum(prs[0]?.number) ?? undefined;
    const prTitle =
      firstStr(run.display_title, headCommit?.message?.toString().split('\n')[0], workflow) ?? workflow;

    return {
      events: [
        {
          cardId: 'pr_ci_status',
          ttlMs: 45 * 60_000,
          notify: failed,
          payload: {
            repo,
            prNumber,
            prTitle,
            eventKind: failed ? 'ci_failed' : passed ? 'ci_passed' : status || 'ci_running',
            author: firstStr(asRecord(run.actor)?.login, sender) ?? undefined,
            workflow,
            branch: firstStr(run.head_branch) ?? undefined,
            conclusion: conclusion || status || undefined,
            source: 'GitHub',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  if (eventName === 'pull_request') {
    const pr = asRecord(body.pull_request) ?? {};
    const merged = asBool(pr.merged) === true;
    let eventKind = 'review_requested';
    let notify = true;
    if (action === 'closed' && merged) {
      eventKind = 'merged';
      notify = false;
    } else if (action === 'closed') {
      return { events: [] };
    } else if (action === 'synchronize' || action === 'edited') {
      notify = false;
    }
    return {
      events: [
        {
          cardId: 'pr_ci_status',
          ttlMs: 60 * 60_000,
          notify,
          payload: {
            repo,
            prNumber: asNum(pr.number ?? body.number) ?? undefined,
            prTitle: firstStr(pr.title) ?? 'Pull Request',
            eventKind,
            author: firstStr(asRecord(pr.user)?.login, sender) ?? undefined,
            reviewer: firstStr(asRecord(body.requested_reviewer)?.login) ?? undefined,
            source: 'GitHub',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  if (eventName === 'pull_request_review') {
    const pr = asRecord(body.pull_request) ?? {};
    const review = asRecord(body.review) ?? {};
    const reviewState = (firstStr(review.state) ?? 'commented').toLowerCase();
    const eventKind =
      reviewState === 'approved'
        ? 'approved'
        : reviewState === 'changes_requested'
          ? 'ci_failed'
          : 'review_requested';
    return {
      events: [
        {
          cardId: 'pr_ci_status',
          ttlMs: 45 * 60_000,
          notify: reviewState === 'changes_requested' || reviewState === 'approved',
          payload: {
            repo,
            prNumber: asNum(pr.number) ?? undefined,
            prTitle: firstStr(pr.title) ?? 'PR Review',
            eventKind,
            author: firstStr(asRecord(review.user)?.login, sender) ?? undefined,
            workflow: reviewState === 'changes_requested' ? 'Changes requested' : `Review ${reviewState}`,
            source: 'GitHub',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  if (eventName === 'check_suite' || eventName === 'check_run') {
    const check = asRecord(body.check_run) ?? asRecord(body.check_suite) ?? {};
    const conclusion = (firstStr(check.conclusion) ?? '').toLowerCase();
    if (!conclusion && action !== 'completed') return { events: [] };
    const failed = /fail|timed_out|action_required|cancelled/.test(conclusion);
    const prs = asArray(check.pull_requests).map(asRecord).filter((p): p is Record<string, unknown> => p !== null);
    const checkName = firstStr(check.name, asRecord(check.app)?.name) ?? 'CI Check';
    return {
      events: [
        {
          cardId: 'pr_ci_status',
          ttlMs: 45 * 60_000,
          notify: failed,
          payload: {
            repo,
            prNumber: asNum(prs[0]?.number) ?? undefined,
            prTitle: checkName,
            eventKind: failed ? 'ci_failed' : 'ci_passed',
            author: sender || undefined,
            workflow: checkName,
            source: 'GitHub',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  if (eventName === 'issue_comment') {
    const issue = asRecord(body.issue) ?? {};
    const comment = asRecord(body.comment) ?? {};
    return {
      events: [
        {
          cardId: 'pr_ci_status',
          ttlMs: 30 * 60_000,
          notify: true,
          payload: {
            repo,
            prNumber: asNum(issue.number) ?? undefined,
            prTitle: firstStr(issue.title) ?? 'Issue comment',
            eventKind: 'review_requested',
            author: firstStr(asRecord(comment.user)?.login, sender) ?? undefined,
            workflow: firstStr(comment.body)?.slice(0, 80) ?? 'New comment',
            source: 'GitHub',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  if (eventName === 'push') {
    const headCommit = asRecord(body.head_commit);
    const branch = (firstStr(body.ref) ?? '').replace(/^refs\/heads\//, '');
    return {
      events: [
        {
          cardId: 'pr_ci_status',
          ttlMs: 25 * 60_000,
          notify: false,
          payload: {
            repo,
            prTitle: firstStr(headCommit?.message)?.split('\n')[0] ?? `Push to ${branch || 'main'}`,
            eventKind: 'ci_passed',
            author: firstStr(asRecord(body.pusher)?.name, sender) ?? undefined,
            workflow: branch ? `push:${branch}` : 'push',
            source: 'GitHub',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  return { events: [] };
}

function normalizeGitLabOrForgejo(
  provider: string,
  body: Record<string, unknown>,
  headers: Record<string, string | string[] | undefined> | undefined,
  nowMs: number,
): NormalizedWebhookResult {
  const isGitLab =
    provider === 'gitlab' ||
    Boolean(getHeader(headers, 'x-gitlab-event')) ||
    typeof body.object_kind === 'string';

  if (isGitLab) {
    const kind = (firstStr(body.object_kind) ?? '').toLowerCase();
    const project = asRecord(body.project);
    const attrs = asRecord(body.object_attributes) ?? {};
    const user = asRecord(body.user);
    const repo = firstStr(project?.name, project?.path_with_namespace) ?? 'GitLab';
    const author = firstStr(user?.username, user?.name) ?? undefined;

    if (kind === 'pipeline') {
      const status = (firstStr(attrs.status) ?? '').toLowerCase();
      if (status === 'pending' || status === 'running' || status === 'created') {
        return { events: [] };
      }
      const failed = status === 'failed' || status === 'canceled';
      return {
        events: [
          {
            cardId: 'pr_ci_status',
            ttlMs: 45 * 60_000,
            notify: failed,
            payload: {
              repo,
              prNumber: asNum(attrs.iid ?? attrs.id) ?? undefined,
              prTitle: firstStr(asRecord(body.commit)?.title, attrs.ref) ?? `Pipeline #${String(attrs.id ?? '')}`,
              eventKind: failed ? 'ci_failed' : 'ci_passed',
              author,
              workflow: firstStr(attrs.ref) ? `GitLab CI (${firstStr(attrs.ref)})` : 'GitLab CI',
              source: 'GitLab',
              receivedAtMs: nowMs,
            },
          },
        ],
      };
    }

    if (kind === 'merge_request') {
      const mrAction = (firstStr(attrs.action) ?? 'open').toLowerCase();
      const state = (firstStr(attrs.state) ?? '').toLowerCase();
      const merged = mrAction === 'merge' || state === 'merged';
      const approved = mrAction === 'approved';
      return {
        events: [
          {
            cardId: 'pr_ci_status',
            ttlMs: 60 * 60_000,
            notify: !merged,
            payload: {
              repo,
              prNumber: asNum(attrs.iid) ?? undefined,
              prTitle: firstStr(attrs.title) ?? 'Merge Request',
              eventKind: merged ? 'merged' : approved ? 'approved' : 'review_requested',
              author,
              workflow: 'Merge Request',
              source: 'GitLab',
              receivedAtMs: nowMs,
            },
          },
        ],
      };
    }
  }

  // Forgejo / Gitea share GitHub-compatible webhook shapes with x-forgejo-event / x-gitea-event
  const forgeEvent = (
    getHeader(headers, 'x-forgejo-event') ??
    getHeader(headers, 'x-gitea-event') ??
    getHeader(headers, 'x-github-event') ??
    ''
  ).toLowerCase();
  const repoObj = asRecord(body.repository);
  const senderObj = asRecord(body.sender);
  const repo = firstStr(repoObj?.name, repoObj?.full_name) ?? 'Forgejo';
  const author = firstStr(senderObj?.login, senderObj?.username) ?? undefined;
  const pr = asRecord(body.pull_request);
  const action = (firstStr(body.action) ?? '').toLowerCase();

  if (pr || forgeEvent === 'pull_request' || forgeEvent === 'pull_request_review') {
    const merged = asBool(pr?.merged) === true;
    const review = asRecord(body.review);
    const reviewType = (firstStr(review?.type, action) ?? '').toLowerCase();
    const eventKind = merged
      ? 'merged'
      : /approved/.test(reviewType)
        ? 'approved'
        : /rejected|changes_requested/.test(reviewType)
          ? 'ci_failed'
          : 'review_requested';
    return {
      events: [
        {
          cardId: 'pr_ci_status',
          ttlMs: 60 * 60_000,
          notify: !merged,
          payload: {
            repo,
            prNumber: asNum(pr?.number ?? body.number) ?? undefined,
            prTitle: firstStr(pr?.title) ?? 'Pull Request',
            eventKind,
            author: firstStr(asRecord(pr?.user)?.login, author) ?? undefined,
            source: 'Forgejo',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  // Forgejo Actions workflow_run or commit status
  const run = asRecord(body.workflow_run);
  const statusVal = (firstStr(run?.conclusion, run?.status, body.state, body.status) ?? '').toLowerCase();
  const failed = /fail|error|cancel/.test(statusVal);
  const passed = /success|pass/.test(statusVal);
  return {
    events: [
      {
        cardId: 'pr_ci_status',
        ttlMs: 45 * 60_000,
        notify: failed,
        payload: {
          repo,
          prTitle:
            firstStr(run?.name, body.description, asRecord(body.head_commit)?.message, body.context) ??
            'Forgejo Action',
          eventKind: failed ? 'ci_failed' : passed ? 'ci_passed' : 'review_requested',
          author,
          workflow: firstStr(run?.name, body.context) ?? 'Forgejo Actions',
          source: 'Forgejo',
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeKeep(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const alert = asRecord(body.alert) ?? body;
  const labels = asRecord(alert.labels) ?? {};
  const status = (firstStr(alert.status, body.status) ?? 'firing').toLowerCase();
  const isResolved = status === 'resolved' || status === 'ok' || status === 'closed';

  const rawSource = alert.source;
  const origSource = Array.isArray(rawSource)
    ? asStr(rawSource[0])
    : asStr(rawSource);
  const sourceLabel = origSource && origSource.toLowerCase() !== 'keep' ? `Keep / ${origSource}` : 'Keep';

  const service =
    firstStr(alert.service, labels.service, alert.name, labels.alertname, body.name, body.title) ?? 'Homelab';
  const host =
    firstStr(alert.host, alert.hostname, labels.instance, labels.host, labels.node, body.host) ?? 'homelab';
  const metric =
    firstStr(alert.description, alert.message, alert.summary, body.description, body.message, alert.name) ??
    `${service} alert`;
  const severity = isResolved
    ? 'medium'
    : normalizeSeverity(firstStr(alert.severity, labels.severity, body.severity) ?? 'high');
  const firingMin = minutesSinceTimestamp(alert.startedAt ?? alert.lastReceived, nowMs);

  return {
    events: [
      {
        cardId: 'server_alert',
        ttlMs: isResolved ? 60_000 : 30 * 60_000,
        notify: !isResolved,
        payload: {
          service,
          host,
          severity,
          metric,
          source: sourceLabel,
          alertId: firstStr(alert.fingerprint, alert.id, body.id) ?? undefined,
          firingMin,
          status: isResolved ? 'resolved' : 'firing',
          resolved: isResolved,
          active: !isResolved,
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeAlertmanager(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const commonLabels = asRecord(body.commonLabels) ?? {};
  const commonAnnotations = asRecord(body.commonAnnotations) ?? {};
  const rawAlerts = asArray(body.alerts).map(asRecord).filter((a): a is Record<string, unknown> => a !== null);

  const alertsToProcess =
    rawAlerts.length > 0
      ? rawAlerts
      : [
          {
            status: firstStr(body.status) ?? 'firing',
            labels: commonLabels,
            annotations: commonAnnotations,
          },
        ];

  const events: NormalizedWebhookEvent[] = [];
  for (const alert of alertsToProcess) {
    const labels = { ...commonLabels, ...(asRecord(alert.labels) ?? {}) };
    const annotations = { ...commonAnnotations, ...(asRecord(alert.annotations) ?? {}) };
    const status = (firstStr(alert.status, body.status) ?? 'firing').toLowerCase();
    const isResolved = status === 'resolved';

    const service =
      firstStr(labels.service, labels.alertname, labels.job, body.receiver) ?? 'Prometheus Alert';
    const host = firstStr(labels.instance, labels.host, labels.node, labels.nodename, labels.cluster) ?? 'homelab';
    const metric =
      firstStr(annotations.summary, annotations.description, annotations.message, labels.alertname) ??
      `${service} ${status}`;
    const severity = isResolved
      ? 'medium'
      : normalizeSeverity(firstStr(labels.severity, labels.priority) ?? 'high');
    const firingMin = minutesSinceTimestamp(alert.startsAt, nowMs);

    events.push({
      cardId: 'server_alert',
      ttlMs: isResolved ? 60_000 : 30 * 60_000,
      notify: !isResolved,
      payload: {
        service,
        host,
        severity,
        metric,
        source: 'Alertmanager',
        alertId: firstStr(alert.fingerprint) ?? undefined,
        firingMin,
        status: isResolved ? 'resolved' : 'firing',
        resolved: isResolved,
        active: !isResolved,
        receivedAtMs: nowMs,
      },
    });
  }

  // Sort resolved before firing so single-slot consumers retain active firing alerts
  events.sort((a, b) => Number(Boolean(b.payload.resolved)) - Number(Boolean(a.payload.resolved)));
  return { events };
}

function normalizeGrafana(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const rawAlerts = asArray(body.alerts).map(asRecord).filter((a): a is Record<string, unknown> => a !== null);
  const topState = (firstStr(body.state, body.status) ?? 'firing').toLowerCase();
  const topResolved = topState === 'resolved' || topState === 'ok';
  const commonLabels = asRecord(body.commonLabels) ?? {};
  const commonAnnotations = asRecord(body.commonAnnotations) ?? {};

  if (rawAlerts.length > 0) {
    const events: NormalizedWebhookEvent[] = [];
    for (const alert of rawAlerts) {
      const labels = { ...commonLabels, ...(asRecord(alert.labels) ?? {}) };
      const annotations = { ...commonAnnotations, ...(asRecord(alert.annotations) ?? {}) };
      const status = (firstStr(alert.status, body.status) ?? 'firing').toLowerCase();
      const isResolved = status === 'resolved' || status === 'ok';
      const service =
        firstStr(labels.alertname, labels.rulename, body.ruleName, body.title) ?? 'Grafana Alert';
      const host = firstStr(labels.instance, labels.host, labels.node, labels.grafana_folder) ?? 'grafana';
      const metric =
        firstStr(annotations.summary, annotations.description, alert.valueString, body.message, body.title) ??
        `${service} ${status}`;
      const severity = isResolved
        ? 'medium'
        : normalizeSeverity(firstStr(labels.severity, labels.priority) ?? 'high');
      const firingMin = minutesSinceTimestamp(alert.startsAt, nowMs);

      events.push({
        cardId: 'server_alert',
        ttlMs: isResolved ? 60_000 : 30 * 60_000,
        notify: !isResolved,
        payload: {
          service,
          host,
          severity,
          metric,
          source: 'Grafana',
          alertId: firstStr(alert.fingerprint) ?? undefined,
          firingMin,
          status: isResolved ? 'resolved' : 'firing',
          resolved: isResolved,
          active: !isResolved,
          receivedAtMs: nowMs,
        },
      });
    }
    events.sort((a, b) => Number(Boolean(b.payload.resolved)) - Number(Boolean(a.payload.resolved)));
    return { events };
  }

  // Legacy Grafana alert format (`ruleName`, `state: 'alerting' | 'ok'`, `message`)
  const service = firstStr(body.ruleName, body.title) ?? 'Grafana Alert';
  const metric = firstStr(body.message, body.title) ?? `${service} (${topState})`;
  return {
    events: [
      {
        cardId: 'server_alert',
        ttlMs: topResolved ? 60_000 : 30 * 60_000,
        notify: !topResolved,
        payload: {
          service,
          host: firstStr(commonLabels.instance, commonLabels.host) ?? 'grafana',
          severity: topResolved ? 'medium' : topState === 'no_data' ? 'warning' : 'high',
          metric,
          source: 'Grafana',
          status: topResolved ? 'resolved' : 'firing',
          resolved: topResolved,
          active: !topResolved,
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeUptimeKuma(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const heartbeat = asRecord(body.heartbeat);
  const monitor = asRecord(body.monitor);
  const statusCode = asNum(heartbeat?.status);
  const monitorName = firstStr(monitor?.name, body.monitorName, body.title) ?? 'Monitor';
  const host =
    firstStr(monitor?.hostname, extractHostFromUrl(firstStr(monitor?.url)), monitor?.url) ?? monitorName;
  const msg = firstStr(heartbeat?.msg, body.msg, body.message) ?? (statusCode === 1 ? 'Service UP' : 'Service DOWN');

  // 3 = MAINTENANCE
  if (statusCode === 3) {
    return { events: [] };
  }

  // 1 = UP (recovered)
  if (statusCode === 1) {
    return {
      events: [
        {
          cardId: 'server_alert',
          ttlMs: 60_000,
          notify: false,
          payload: {
            service: monitorName,
            host,
            severity: 'medium',
            metric: `Recovered: ${msg}`,
            source: 'Uptime Kuma',
            alertId: monitor?.id !== undefined ? `kuma_${String(monitor.id)}` : undefined,
            status: 'up',
            resolved: true,
            active: false,
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  // 0 = DOWN (critical), 2 = PENDING (warning)
  const isPending = statusCode === 2;
  const durationSec = asNum(heartbeat?.duration);
  return {
    events: [
      {
        cardId: 'server_alert',
        ttlMs: 30 * 60_000,
        notify: !isPending,
        payload: {
          service: monitorName,
          host,
          severity: isPending ? 'warning' : 'critical',
          metric: msg,
          downMin: durationSec !== null && durationSec >= 60 ? Math.round(durationSec / 60) : undefined,
          source: 'Uptime Kuma',
          alertId: monitor?.id !== undefined ? `kuma_${String(monitor.id)}` : undefined,
          status: isPending ? 'pending' : 'down',
          resolved: false,
          active: true,
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeProxmox(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const fields = asRecord(body.fields) ?? {};
  const title = firstStr(body.title, body.subject, fields.type, body.type) ?? 'Proxmox VE Notification';
  const message = firstStr(body.message, body.body, body.summary, title) ?? title;
  const host =
    firstStr(body.hostname, body.node, fields.hostname, fields.node, body.host) ??
    (asNum(body.vmid ?? fields.vmid) !== null ? `VM ${String(body.vmid ?? fields.vmid)}` : 'proxmox');
  const rawSeverity = firstStr(body.severity, fields.severity, body.level);
  const inferred =
    rawSeverity ??
    (/error|fail|crit|battery|shutdown|degraded|offline/i.test(`${title} ${message}`)
      ? 'critical'
      : /warn/i.test(`${title} ${message}`)
        ? 'warning'
        : 'info');
  const severity =
    inferred.trim().toLowerCase() === 'error' ? 'critical' : normalizeSeverity(inferred);

  return {
    events: [
      {
        cardId: 'server_alert',
        ttlMs: 30 * 60_000,
        notify: severity === 'critical' || severity === 'high' || severity === 'warning',
        payload: {
          service: title,
          host,
          severity,
          metric: message,
          source: 'Proxmox VE',
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeSentry(
  body: Record<string, unknown>,
  headers: Record<string, string | string[] | undefined> | undefined,
  nowMs: number,
): NormalizedWebhookResult {
  const action = (firstStr(body.action) ?? 'triggered').toLowerCase();
  const isResolved = action === 'resolved' || action === 'ignored';
  const data = asRecord(body.data) ?? {};
  const issue = asRecord(data.issue) ?? asRecord(data.event) ?? asRecord(data.metric_alert) ?? {};
  const project = asRecord(issue.project) ?? asRecord(body.project);
  const service =
    firstStr(project?.name, project?.slug, body.project_name, body.project_slug) ?? 'Sentry';
  const title =
    firstStr(issue.title, body.message, data.description_text as unknown, issue.culprit, body.culprit) ??
    'Sentry Alert';
  const host =
    firstStr(issue.environment, body.environment, issue.culprit, body.culprit) ?? 'production';
  const level = firstStr(issue.level, body.level, getHeader(headers, 'sentry-hook-resource'));
  const severity = isResolved ? 'medium' : normalizeSeverity(level ?? 'error');

  return {
    events: [
      {
        cardId: 'server_alert',
        ttlMs: isResolved ? 60_000 : 30 * 60_000,
        notify: !isResolved,
        payload: {
          service,
          host,
          severity,
          metric: title,
          source: 'Sentry',
          alertId: firstStr(issue.id, issue.shortId, body.id) ?? undefined,
          resolved: isResolved,
          active: !isResolved,
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeLinear(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const eventType = (firstStr(body.type) ?? 'Issue').toLowerCase();
  const action = (firstStr(body.action) ?? 'create').toLowerCase();
  const data = asRecord(body.data) ?? {};
  const actor = asRecord(body.actor) ?? asRecord(data.user) ?? asRecord(data.creator) ?? asRecord(data.assignee);
  const author = firstStr(actor?.name, actor?.displayName, actor?.email) ?? 'Teammate';

  if (action === 'remove') {
    return { events: [] };
  }

  if (eventType === 'comment') {
    const issue = asRecord(data.issue);
    const identifier = firstStr(issue?.identifier, data.identifier) ?? 'Linear';
    const commentBody = firstStr(data.body, data.title) ?? 'Commented on an issue';
    return {
      events: [
        {
          cardId: 'slack_dm_mention',
          ttlMs: 25 * 60_000,
          notify: true,
          payload: {
            platform: 'Linear',
            sender: author,
            channel: identifier,
            isDm: false,
            isMention: true,
            urgent: /urgent|blocking|p0|asap/i.test(commentBody),
            message: commentBody,
            source: 'Linear',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  const identifier = firstStr(data.identifier) ?? '';
  const title = firstStr(data.title) ?? 'Linear Issue';
  const team = asRecord(data.team);
  const state = asRecord(data.state);
  const stateName = (firstStr(state?.name) ?? '').toLowerCase();
  const priority = asNum(data.priority);
  const numMatch = identifier.match(/-(\d+)$/);
  const issueNum = numMatch ? Number(numMatch[1]) : undefined;

  const isDone = /done|completed|merged/.test(stateName);
  const isUrgent = priority === 1;
  const eventKind = isDone ? 'ci_passed' : isUrgent ? 'ci_failed' : 'review_requested';

  return {
    events: [
      {
        cardId: 'pr_ci_status',
        ttlMs: 45 * 60_000,
        notify: !isDone,
        payload: {
          repo: firstStr(team?.name, team?.key) ?? 'Linear',
          prNumber: issueNum,
          prTitle: identifier ? `${identifier} ${title}` : title,
          eventKind,
          author,
          workflow: firstStr(state?.name) ?? `Linear ${action}`,
          source: 'Linear',
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeVercel(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const eventType = (firstStr(body.type) ?? '').toLowerCase();
  const payloadObj = asRecord(body.payload) ?? body;
  const deployment = asRecord(payloadObj.deployment) ?? payloadObj;
  const project = asRecord(payloadObj.project);
  const meta = asRecord(deployment.meta);

  const repo = firstStr(project?.name, deployment.name, meta?.githubCommitRepo) ?? 'Vercel';
  const commitMsg = firstStr(meta?.githubCommitMessage, deployment.url) ?? eventType;
  const author = firstStr(meta?.githubCommitAuthorLogin, meta?.githubCommitAuthorName) ?? undefined;

  if (/error|failed/.test(eventType)) {
    return {
      events: [
        {
          cardId: 'pr_ci_status',
          ttlMs: 45 * 60_000,
          notify: true,
          payload: {
            repo,
            prTitle: commitMsg,
            eventKind: 'ci_failed',
            author,
            workflow: 'Vercel Deploy',
            source: 'Vercel',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  return {
    events: [
      {
        cardId: 'pr_ci_status',
        ttlMs: 30 * 60_000,
        notify: false,
        payload: {
          repo,
          prTitle: commitMsg,
          eventKind: /succeeded|ready/.test(eventType) ? 'ci_passed' : 'review_requested',
          author,
          workflow: 'Vercel Deploy',
          source: 'Vercel',
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizePagerDutyOrHealthchecks(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  // PagerDuty v3 webhook (`event.event_type`, `event.data`)
  const pdEvent = asRecord(body.event);
  if (pdEvent) {
    const eventType = (firstStr(pdEvent.event_type) ?? '').toLowerCase();
    const data = asRecord(pdEvent.data) ?? {};
    const service = firstStr(asRecord(data.service)?.summary, data.service) ?? 'PagerDuty';
    const title = firstStr(data.title, data.summary) ?? 'Incident';
    const isResolved = /resolved/.test(eventType);
    return {
      events: [
        {
          cardId: 'server_alert',
          ttlMs: isResolved ? 60_000 : 45 * 60_000,
          notify: !isResolved,
          payload: {
            service,
            host: firstStr(asRecord(data.escalation_policy)?.summary) ?? 'PagerDuty',
            severity: isResolved ? 'medium' : firstStr(data.urgency) === 'low' ? 'warning' : 'critical',
            metric: title,
            source: 'PagerDuty',
            alertId: firstStr(data.id) ?? undefined,
            resolved: isResolved,
            active: !isResolved,
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  // Healthchecks.io / Opsgenie generic payload
  const status = (firstStr(body.status, body.action) ?? 'down').toLowerCase();
  const isResolved = status === 'up' || status === 'resolved' || status === 'close';
  const name = firstStr(body.name, body.check_name, asRecord(body.alert)?.message, body.title) ?? 'Healthcheck';
  return {
    events: [
      {
        cardId: 'server_alert',
        ttlMs: isResolved ? 60_000 : 30 * 60_000,
        notify: !isResolved,
        payload: {
          service: name,
          host: firstStr(body.tags, body.host) ?? 'healthchecks',
          severity: isResolved ? 'medium' : 'critical',
          metric: firstStr(body.message, body.body) ?? `${name} is ${status.toUpperCase()}`,
          source: 'Healthchecks',
          resolved: isResolved,
          active: !isResolved,
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeN8nOrJarvis(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const explicitCardId = firstStr(body.cardId, body.card_id);
  const title = firstStr(body.title, body.service, body.subject) ?? 'Jarvis / n8n';
  const message = firstStr(body.body, body.message, body.summary, body.metric) ?? title;

  if (explicitCardId) {
    return {
      events: [
        {
          cardId: explicitCardId,
          ttlMs: asNum(body.ttlMs) ?? 20 * 60_000,
          notify: asBool(body.notify) ?? true,
          payload: {
            ...body,
            title,
            body: message,
            source: firstStr(body.source) ?? 'n8n',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  const kind = (firstStr(body.kind, body.type, body.workflow) ?? '').toLowerCase();
  if (/t3|approval|agent/.test(kind)) {
    return {
      events: [
        {
          cardId: 't3_agent_needs_you',
          ttlMs: 30 * 60_000,
          notify: true,
          payload: {
            title,
            body: message,
            source: firstStr(body.source) ?? 'Jarvis / T3',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  if (/digest|morning/.test(kind)) {
    return {
      events: [
        {
          cardId: 'morning_brief',
          ttlMs: 4 * 3_600_000,
          notify: false,
          payload: {
            firstEventTitle: title,
            firstEventTimeLabel: firstStr(body.timeLabel) ?? '08:00 AM',
            meetingCount: asNum(body.count ?? body.meetingCount) ?? 1,
            summary: message,
            source: 'n8n',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  const classified = classifyContextIntake(
    {
      app: firstStr(body.app, body.source) ?? 'n8n',
      source: firstStr(body.source) ?? 'n8n',
      title,
      body: message,
      urgency: (firstStr(body.urgency, body.severity) as 'critical' | 'high' | 'normal' | 'low' | undefined),
      metadata: body,
    },
    nowMs,
  );
  return {
    events: [
      {
        cardId: classified.cardId,
        payload: classified.payload,
        ttlMs: classified.ttlMs,
        notify: asBool(body.notify) ?? true,
      },
    ],
  };
}

function normalizeCloudflare(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const data = asRecord(body.data) ?? {};
  const alertType = firstStr(body.alert_type, body.name, body.title) ?? 'Cloudflare Alert';
  const text = firstStr(body.text, body.message, data.description) ?? alertType;
  const host = firstStr(data.tunnel_name, data.zone_name, data.hostname, body.host) ?? 'cloudflare';
  const isResolved = /resolved|healthy|restored|recovered/i.test(`${alertType} ${text}`);

  return {
    events: [
      {
        cardId: 'server_alert',
        ttlMs: isResolved ? 60_000 : 30 * 60_000,
        notify: !isResolved,
        payload: {
          service: humanizeSlug(alertType),
          host,
          severity: isResolved ? 'medium' : 'critical',
          metric: text,
          source: firstStr(body.source) ?? 'Cloudflare',
          resolved: isResolved,
          active: !isResolved,
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeSlack(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  // Slack Events API handshake (`url_verification`)
  if (body.type === 'url_verification' && typeof body.challenge === 'string') {
    return {
      challengeResponse: { challenge: body.challenge },
      events: [],
    };
  }

  const ev = asRecord(body.event) ?? (body.type === 'app_mention' || body.type === 'message' ? body : null);
  if (!ev) {
    return { events: [] };
  }

  const evType = (firstStr(ev.type) ?? '').toLowerCase();
  const subtype = (firstStr(ev.subtype) ?? '').toLowerCase();
  if (subtype === 'message_deleted' || subtype === 'message_changed' || subtype === 'channel_join') {
    return { events: [] };
  }

  if (evType !== 'app_mention' && evType !== 'message') {
    return { events: [] };
  }

  const channelType = (firstStr(ev.channel_type) ?? '').toLowerCase();
  const isDm = channelType === 'im' || channelType === 'mpim' || asBool(ev.is_dm) === true;
  const isMention = evType === 'app_mention' || !isDm;
  const text = (firstStr(ev.text, body.text) ?? 'Mentioned you').replace(/<@[A-Z0-9]+>/g, '@you').trim();
  const sender = firstStr(ev.user_name, ev.username, ev.sender, ev.user) ?? 'Teammate';
  const rawChannel = firstStr(ev.channel_name, ev.channel);
  const channel = isDm ? 'DM' : rawChannel ? (rawChannel.startsWith('#') ? rawChannel : `#${rawChannel}`) : '#general';

  return {
    events: [
      {
        cardId: 'slack_dm_mention',
        ttlMs: 20 * 60_000,
        notify: true,
        payload: {
          platform: 'Slack',
          sender,
          channel,
          isDm,
          isMention,
          urgent: /urgent|asap|prod|down|outage/i.test(text),
          message: text,
          threadTs: firstStr(ev.thread_ts, ev.ts) ?? undefined,
          source: 'Slack',
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeDiscord(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const authorObj = asRecord(body.author);
  const sender = firstStr(authorObj?.global_name, authorObj?.username, body.username, body.sender) ?? 'Discord User';
  const content = firstStr(body.content, body.message, body.body) ?? 'Mentioned you';
  const isDm = asBool(body.is_dm ?? body.isDm) === true || !firstStr(body.guild_name, body.guild_id);
  const channel = isDm
    ? 'DM'
    : firstStr(body.channel_name, body.channel) ?? '#discord';

  return {
    events: [
      {
        cardId: 'slack_dm_mention',
        ttlMs: 15 * 60_000,
        notify: true,
        payload: {
          platform: 'Discord',
          sender,
          channel,
          isDm,
          isMention: !isDm,
          urgent: false,
          message: content,
          source: 'Discord',
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeTelegram(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const msg = asRecord(body.message) ?? asRecord(body.channel_post) ?? asRecord(body.edited_message);
  if (!msg) return { events: [] };

  const from = asRecord(msg.from);
  const chat = asRecord(msg.chat);
  const sender =
    firstStr(
      from?.first_name && from?.last_name ? `${String(from.first_name)} ${String(from.last_name)}` : null,
      from?.first_name,
      from?.username,
      chat?.title,
    ) ?? 'Telegram';
  const text = firstStr(msg.text, msg.caption) ?? 'New message';
  const chatType = (firstStr(chat?.type) ?? 'private').toLowerCase();

  if (chatType === 'group' || chatType === 'supergroup') {
    return {
      events: [
        {
          cardId: 'slack_dm_mention',
          ttlMs: 15 * 60_000,
          notify: true,
          payload: {
            platform: 'Telegram',
            sender,
            channel: firstStr(chat?.title) ?? 'Telegram Group',
            isDm: false,
            isMention: true,
            message: text,
            source: 'Telegram',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  return {
    events: [
      {
        cardId: 'incoming_text',
        ttlMs: 15 * 60_000,
        notify: true,
        payload: {
          sender,
          handle: firstStr(from?.username) ?? sender,
          body: text,
          channel: 'other',
          app: 'Telegram',
          source: 'Telegram',
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeNtfyOrPushover(
  provider: string,
  body: Record<string, unknown>,
  nowMs: number,
): NormalizedWebhookResult {
  const isPushover = provider === 'pushover';
  const ntfyEvent = (firstStr(body.event) ?? 'message').toLowerCase();
  if (!isPushover && (ntfyEvent === 'open' || ntfyEvent === 'keepalive' || ntfyEvent === 'poll_request')) {
    return { events: [] };
  }

  const topic = firstStr(body.topic, body.app, body.device) ?? (isPushover ? 'Pushover' : 'ntfy');
  const title = firstStr(body.title, topic) ?? (isPushover ? 'Pushover' : 'ntfy');
  const message = firstStr(body.message, body.body) ?? title;
  const priority = asNum(body.priority);
  const tags = asArray(body.tags).map(asStr).filter((t): t is string => t !== null);

  let urgency: 'critical' | 'high' | 'normal' | 'low' = 'normal';
  if (isPushover) {
    if (priority !== null && priority >= 2) urgency = 'critical';
    else if (priority === 1) urgency = 'high';
    else if (priority !== null && priority < 0) urgency = 'low';
  } else {
    if (priority !== null && priority >= 5) urgency = 'critical';
    else if (priority === 4) urgency = 'high';
    else if (priority !== null && priority <= 2) urgency = 'low';
  }

  const source = isPushover ? 'Pushover' : 'ntfy';
  const classified = classifyContextIntake(
    {
      app: firstStr(body.app, topic) ?? source,
      source,
      title,
      body: message,
      urgency,
      metadata: {
        provider: source,
        topic,
        priority: priority ?? undefined,
        tags: tags.length > 0 ? tags : undefined,
        ntfyId: firstStr(body.id) ?? undefined,
        click: firstStr(body.click, body.url) ?? undefined,
      },
    },
    nowMs,
  );

  return {
    events: [
      {
        cardId: classified.cardId,
        payload: {
          ...classified.payload,
          source,
          topic,
          tags: tags.length > 0 ? tags : undefined,
          priority: priority ?? undefined,
        },
        ttlMs: classified.ttlMs,
        notify: urgency === 'critical' || urgency === 'high' || classified.confidence >= 0.85,
      },
    ],
  };
}

function normalizeUpBank(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  // 1. Official Up Bank Australia API v1 Webhook (`data.type === 'webhook-events'`)
  const data = asRecord(body.data);
  const attrs = asRecord(data?.attributes);
  const upEventType = firstStr(attrs?.eventType);

  if (upEventType) {
    if (upEventType === 'PING') {
      return { challengeResponse: { ok: true, pong: true }, events: [] };
    }
    if (upEventType === 'TRANSACTION_DELETED') {
      return { events: [] };
    }

    // Look for embedded/included transaction object (or enriched `transaction` field)
    const included = asArray(body.included)
      .map(asRecord)
      .find((item) => item !== null && item.type === 'transactions');
    const txAttrs =
      asRecord(included?.attributes) ??
      asRecord(asRecord(body.transaction)?.attributes) ??
      asRecord(body.transaction) ??
      {};
    const amountObj = asRecord(txAttrs.amount);
    const currency = firstStr(amountObj?.currencyCode, txAttrs.currency, body.currency) ?? 'AUD';
    const rawVal = asNum(amountObj?.value);
    const baseUnits = asNum(amountObj?.valueInBaseUnits);
    const amount =
      rawVal !== null
        ? Math.abs(rawVal)
        : baseUnits !== null
          ? minorUnitsToMajor(baseUnits, currency)
          : asNum(body.amount);
    const cardMethod = asRecord(txAttrs.cardPurchaseMethod);
    const merchant =
      firstStr(txAttrs.description, txAttrs.rawText, body.merchant, body.title) ?? 'Up Bank Transaction';
    const cardLast4 = firstStr(cardMethod?.cardNumberSuffix, body.cardLast4) ?? undefined;
    const rawMethod = firstStr(cardMethod?.method) ?? 'Up Bank';
    const method = /contactless|apple/i.test(rawMethod) ? 'Apple Pay / Up' : 'Up Bank';
    const relTx = asRecord(asRecord(data?.relationships)?.transaction);
    const txId = firstStr(asRecord(relTx?.data)?.id, included?.id);

    return {
      events: [
        {
          cardId: 'expense_receipt',
          ttlMs: 25 * 60_000,
          notify: true,
          payload: {
            merchant,
            amount: amount ?? undefined,
            currency: currency.toUpperCase(),
            cardLast4,
            category: firstStr(txAttrs.message, body.category) ?? undefined,
            method,
            source: 'Up Bank',
            eventType: upEventType,
            transactionId: txId ?? undefined,
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  // 2. Monzo (`type: 'transaction.created'`, `data.amount` in minor units)
  if (body.type === 'transaction.created' && data) {
    const merchantObj = asRecord(data.merchant);
    const currency = firstStr(data.currency) ?? 'GBP';
    const minorAmt = asNum(data.amount);
    return {
      events: [
        {
          cardId: 'expense_receipt',
          ttlMs: 25 * 60_000,
          notify: true,
          payload: {
            merchant: firstStr(merchantObj?.name, data.description) ?? 'Monzo Charge',
            amount: minorAmt !== null ? minorUnitsToMajor(minorAmt, currency) : undefined,
            currency: currency.toUpperCase(),
            category: firstStr(merchantObj?.category, data.category) ?? undefined,
            method: 'Monzo Card',
            source: 'Monzo',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  // 3. Wise / Generic Bank Webhook JSON
  const currency = firstStr(body.currency, body.currencyCode, asRecord(body.data)?.currency) ?? 'AUD';
  const amount = asNum(body.amount ?? body.total ?? asRecord(body.data)?.amount);
  const merchant = firstStr(body.merchant, body.payee, body.description, body.title) ?? 'Card Payment';
  return {
    events: [
      {
        cardId: 'expense_receipt',
        ttlMs: 25 * 60_000,
        notify: true,
        payload: {
          merchant,
          amount: amount !== null ? Math.abs(amount) : undefined,
          currency: currency.toUpperCase(),
          cardLast4: firstStr(body.cardLast4, body.last4) ?? undefined,
          category: firstStr(body.category) ?? undefined,
          method: firstStr(body.method, body.source) ?? 'Bank Card',
          source: firstStr(body.source) ?? 'Bank',
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeStripe(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const eventType = (firstStr(body.type) ?? '').toLowerCase();
  const obj = asRecord(asRecord(body.data)?.object) ?? body;
  const currency = (firstStr(obj.currency) ?? 'USD').toUpperCase();
  const amountMinor = asNum(obj.amount_paid ?? obj.amount_received ?? obj.amount_due ?? obj.amount);
  const amountMajor = amountMinor !== null ? minorUnitsToMajor(amountMinor, currency) : undefined;
  const billingDetails = asRecord(obj.billing_details);
  const card = asRecord(asRecord(obj.payment_method_details)?.card);
  const customerLabel =
    firstStr(
      obj.description,
      billingDetails?.name,
      obj.customer_name,
      obj.customer_email,
      billingDetails?.email,
    ) ?? 'Stripe Payment';

  if (
    eventType === 'invoice.payment_failed' ||
    eventType === 'charge.failed' ||
    eventType === 'payment_intent.payment_failed'
  ) {
    const failureMsg =
      firstStr(obj.failure_message, asRecord(obj.last_payment_error)?.message) ?? 'Payment failed';
    const amtText = amountMajor !== undefined ? `${currency} ${amountMajor.toFixed(2)} - ` : '';
    return {
      events: [
        {
          cardId: 'server_alert',
          ttlMs: 30 * 60_000,
          notify: true,
          payload: {
            service: 'Stripe Billing',
            host: customerLabel,
            severity: 'high',
            metric: `${amtText}${failureMsg}`,
            source: 'Stripe',
            alertId: firstStr(body.id, obj.id) ?? undefined,
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  if (
    eventType === 'charge.succeeded' ||
    eventType === 'payment_intent.succeeded' ||
    eventType === 'invoice.paid' ||
    eventType === 'checkout.session.completed' ||
    !eventType
  ) {
    return {
      events: [
        {
          cardId: 'expense_receipt',
          ttlMs: 25 * 60_000,
          notify: true,
          payload: {
            merchant: customerLabel,
            amount: amountMajor,
            currency,
            cardLast4: firstStr(card?.last4) ?? undefined,
            method: card?.brand ? `Stripe ${humanizeSlug(String(card.brand))}` : 'Stripe',
            source: 'Stripe',
            stripeEventId: firstStr(body.id) ?? undefined,
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  return { events: [] };
}

function normalizePlexOrTautulli(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  // 1. Native Plex Media Server Webhook (`event`, `Metadata`, `Player`)
  const metadata = asRecord(body.Metadata);
  const player = asRecord(body.Player);
  const plexEvent = (firstStr(body.event, body.action) ?? '').toLowerCase();

  const isStopped = /stop|pause/.test(plexEvent);
  const isPlaying = !isStopped;

  if (metadata) {
    const mediaType = (firstStr(metadata.type) ?? 'track').toLowerCase();
    const title = firstStr(metadata.title) ?? 'Now Playing';
    const grandparent = firstStr(metadata.grandparentTitle);
    const parent = firstStr(metadata.parentTitle);
    const durationMs = asNum(metadata.duration);
    const viewOffsetMs = asNum(metadata.viewOffset);
    const durationSec = durationMs !== null ? Math.round(durationMs / 1000) : 0;
    const elapsedSec = viewOffsetMs !== null ? Math.round(viewOffsetMs / 1000) : 0;
    const playerTitle = firstStr(player?.title) ?? 'Plex';

    if (mediaType === 'track') {
      return {
        events: [
          {
            cardId: 'music_now_playing',
            ttlMs: isPlaying ? 15 * 60_000 : 60_000,
            notify: false,
            payload: {
              title,
              artist: grandparent ?? parent ?? 'Plex Music',
              album: parent ?? undefined,
              durationSec,
              elapsedSec,
              isPlaying,
              active: isPlaying,
              mediaType: 'music',
              sourceLabel: 'Plex',
              source: 'Plex',
              player: playerTitle,
              receivedAtMs: nowMs,
            },
          },
        ],
      };
    }

    return {
      events: [
        {
          cardId: 'podcast_chapter',
          ttlMs: isPlaying ? 45 * 60_000 : 60_000,
          notify: false,
          payload: {
            show: grandparent ?? parent ?? 'Plex',
            episode: title,
            chapter: parent && grandparent ? `${parent} - ${title}` : title,
            elapsedSec,
            durationSec,
            isPlaying,
            active: isPlaying,
            source: 'Plex',
            player: playerTitle,
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  // 2. Tautulli Webhook JSON (`action`, `media_type`, `title`, `artist_name`/`show_name`)
  const mediaType = (firstStr(body.media_type, body.mediaType) ?? 'track').toLowerCase();
  const title = firstStr(body.title, body.track_name) ?? 'Now Playing';
  const durationSec = asNum(body.duration_sec ?? body.duration) ?? 0;
  const progressPct = asNum(body.progress_percent);
  const elapsedSec =
    asNum(body.elapsed_sec ?? body.view_offset) ??
    (progressPct !== null && durationSec > 0 ? Math.round((progressPct / 100) * durationSec) : 0);

  if (mediaType === 'track' || mediaType === 'music') {
    return {
      events: [
        {
          cardId: 'music_now_playing',
          ttlMs: isPlaying ? 15 * 60_000 : 60_000,
          notify: false,
          payload: {
            title,
            artist: firstStr(body.artist_name, body.artist) ?? 'Plex Music',
            album: firstStr(body.album_name, body.album) ?? undefined,
            durationSec,
            elapsedSec,
            isPlaying,
            active: isPlaying,
            mediaType: 'music',
            sourceLabel: 'Tautulli',
            source: 'Tautulli',
            player: firstStr(body.player) ?? 'Plex',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  return {
    events: [
      {
        cardId: 'podcast_chapter',
        ttlMs: isPlaying ? 45 * 60_000 : 60_000,
        notify: false,
        payload: {
          show: firstStr(body.show_name, body.show, body.grandparent_title) ?? 'Plex',
          episode: title,
          chapter: firstStr(body.season_num && body.episode_num ? `S${String(body.season_num)}E${String(body.episode_num)} ${title}` : null, title) ?? title,
          elapsedSec,
          durationSec,
          isPlaying,
          active: isPlaying,
          source: 'Tautulli',
          player: firstStr(body.player) ?? 'Plex',
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeRadarrSonarr(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const eventType = (firstStr(body.eventType, body.notification_type) ?? '').toLowerCase();
  if (eventType === 'test') {
    return { challengeResponse: { ok: true }, events: [] };
  }

  const source = body.series
    ? 'Sonarr'
    : body.movie
      ? 'Radarr'
      : body.artist
        ? 'Lidarr'
        : body.notification_type
          ? 'Seerr'
          : 'Media Stack';

  if (eventType === 'healthissue' || eventType === 'health' || eventType === 'healthrestored') {
    const isResolved = eventType === 'healthrestored';
    return {
      events: [
        {
          cardId: 'server_alert',
          ttlMs: isResolved ? 60_000 : 30 * 60_000,
          notify: !isResolved,
          payload: {
            service: source,
            host: firstStr(body.instanceName) ?? source.toLowerCase(),
            severity: isResolved ? 'medium' : normalizeSeverity(firstStr(body.level) ?? 'warning'),
            metric: firstStr(body.message, body.wikiUrl) ?? `${source} health alert`,
            source,
            resolved: isResolved,
            active: !isResolved,
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  const series = asRecord(body.series);
  const episodes = asArray(body.episodes).map(asRecord).filter((e): e is Record<string, unknown> => e !== null);
  const movie = asRecord(body.movie);
  const ep = episodes[0];

  let headline = firstStr(body.subject, body.message) ?? `${source} update`;
  if (series) {
    const epTag =
      ep && ep.seasonNumber !== undefined && ep.episodeNumber !== undefined
        ? ` S${String(ep.seasonNumber).padStart(2, '0')}E${String(ep.episodeNumber).padStart(2, '0')}`
        : '';
    headline = `${firstStr(series.title) ?? 'Series'}${epTag} ready`;
  } else if (movie) {
    const yr = movie.year ? ` (${String(movie.year)})` : '';
    headline = `${firstStr(movie.title) ?? 'Movie'}${yr} ready`;
  }

  return {
    events: [
      {
        cardId: 'breaking_news_brief',
        ttlMs: 30 * 60_000,
        notify: false,
        payload: {
          headline,
          summary: firstStr(body.message, ep?.title) ?? `${eventType || 'download'} completed on ${source}`,
          source,
          category: 'media',
          forceShow: false,
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeJellyfin(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const notifType = (firstStr(body.NotificationType, body.event) ?? 'PlaybackStart').toLowerCase();
  const isPlaying = !/stop|pause/.test(notifType);
  const itemType = (firstStr(body.ItemType, body.mediaType) ?? 'Audio').toLowerCase();
  const title = firstStr(body.Name, body.title) ?? 'Now Playing';
  const runtimeTicks = asNum(body.RunTimeTicks);
  const posTicks = asNum(body.PlaybackPositionTicks);
  const durationSec = runtimeTicks !== null ? Math.round(runtimeTicks / 10_000_000) : asNum(body.durationSec) ?? 0;
  const elapsedSec = posTicks !== null ? Math.round(posTicks / 10_000_000) : asNum(body.elapsedSec) ?? 0;

  if (itemType === 'audio' || itemType === 'music' || itemType === 'track') {
    const artists = asArray(body.Artists).map(asStr).filter((a): a is string => a !== null);
    return {
      events: [
        {
          cardId: 'music_now_playing',
          ttlMs: isPlaying ? 15 * 60_000 : 60_000,
          notify: false,
          payload: {
            title,
            artist: artists.join(', ') || firstStr(body.Artist, body.AlbumArtist) || 'Jellyfin',
            album: firstStr(body.Album) ?? undefined,
            durationSec,
            elapsedSec,
            isPlaying,
            active: isPlaying,
            mediaType: 'music',
            sourceLabel: 'Jellyfin',
            source: 'Jellyfin',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  return {
    events: [
      {
        cardId: 'podcast_chapter',
        ttlMs: isPlaying ? 45 * 60_000 : 60_000,
        notify: false,
        payload: {
          show: firstStr(body.SeriesName, body.Album) ?? 'Jellyfin',
          episode: title,
          elapsedSec,
          durationSec,
          isPlaying,
          active: isPlaying,
          source: 'Jellyfin',
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeEvccOrTesla(
  provider: string,
  body: Record<string, unknown>,
  nowMs: number,
): NormalizedWebhookResult {
  const isTesla = provider === 'tesla' || Boolean(body.vehicle_name || body.battery_level || body.charge_limit_soc);
  const event = (firstStr(body.event, body.type, body.status) ?? 'charge_complete').toLowerCase();
  const vehicleName =
    firstStr(body.vehicleTitle, body.vehicle_name, body.vehicleName, body.vehicle, body.car) ??
    (isTesla ? 'Tesla' : 'EV');
  const batteryPct =
    asNum(body.vehicleSoc ?? body.battery_level ?? body.batteryPct ?? body.soc ?? body.percent) ?? 80;
  const targetPct =
    asNum(body.limitSoc ?? body.targetSoc ?? body.charge_limit_soc ?? body.targetPct) ?? batteryPct;
  const rangeKm = asNum(body.vehicleRange ?? body.rangeKm);
  const rangeMi = asNum(body.battery_range ?? body.rangeMi);
  const chargerName =
    firstStr(body.chargerName, body.charger_name, body.loadpoint, body.station, body.location) ??
    (isTesla ? 'Supercharger' : 'EVCC Wallbox');
  const idleFeeStartsInMin = asNum(body.idleFeeStartsInMin ?? body.idle_fee_starts_in_min);
  const idleFeePerMinUsd = asNum(body.idleFeePerMinUsd ?? body.idle_fee_per_min);
  const idleFeeWarning =
    asBool(body.idleFeeWarning ?? body.idle_fee_warning) ??
    (idleFeeStartsInMin !== null || /idle/i.test(`${event} ${firstStr(body.msg, body.message) ?? ''}`));

  const chargedKwh = asNum(body.chargedEnergy ?? body.energy_added);
  const detail =
    firstStr(body.msg, body.message, body.detail, body.title) ??
    (idleFeeWarning
      ? `Unplug soon to avoid idle fees at ${chargerName}`
      : chargedKwh !== null
        ? `Charged +${chargedKwh.toFixed(1)} kWh at ${chargerName}`
        : `Charging complete (${Math.round(batteryPct)}%)`);

  return {
    events: [
      {
        cardId: 'ev_charge_complete',
        ttlMs: 45 * 60_000,
        notify: true,
        payload: {
          vehicleName,
          batteryPct: Math.max(0, Math.min(100, Math.round(batteryPct))),
          targetPct: Math.max(1, Math.min(100, Math.round(targetPct))),
          rangeMi: rangeMi ?? undefined,
          rangeKm: rangeKm ?? undefined,
          chargerName,
          idleFeeWarning,
          idleFeeStartsInMin: idleFeeStartsInMin ?? undefined,
          idleFeePerMinUsd: idleFeePerMinUsd ?? undefined,
          complete: !/start/.test(event),
          detail,
          source: isTesla ? 'Tesla' : 'EVCC',
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeFlightAware(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const flightObj = asRecord(body.flight) ?? body;
  const eventCode = (firstStr(body.event_code, body.eventType, body.status) ?? '').toLowerCase();
  const flightNumber = firstStr(flightObj.ident_iata, flightObj.ident, body.flightNumber, body.flight) ?? 'Flight';
  const destination = firstStr(asRecord(flightObj.destination)?.city, asRecord(flightObj.destination)?.code, body.destination) ?? 'Destination';
  const gate = firstStr(flightObj.gate_origin, body.newGate, body.gate) ?? 'TBD';
  const terminal = firstStr(flightObj.terminal_origin, body.terminal) ?? undefined;
  const isGateOrDelay = /gate|delay|cancel|boarding/.test(eventCode) || Boolean(body.oldGate || body.delayMin);

  if (isGateOrDelay) {
    return {
      events: [
        {
          cardId: 'boarding_pass_gate_change',
          ttlMs: 90 * 60_000,
          notify: true,
          payload: {
            flightNumber,
            airline: firstStr(body.airline, flightObj.operator) ?? undefined,
            destination,
            terminal,
            oldGate: firstStr(body.oldGate, body.previousGate) ?? undefined,
            newGate: gate,
            delayMin: asNum(body.delayMin ?? flightObj.departure_delay) ?? 0,
            boardingInMin: asNum(body.boardingInMin) ?? 20,
            status: /delay/.test(eventCode) ? 'DELAYED' : 'GATE CHANGE',
            source: 'FlightAware',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  return {
    events: [
      {
        cardId: 'flight_gate',
        ttlMs: 90 * 60_000,
        notify: true,
        payload: {
          flight: flightNumber,
          destination,
          terminal,
          gate,
          boardsInMin: asNum(body.boardingInMin ?? body.boardsInMin) ?? 25,
          status: 'on_time',
          source: 'FlightAware',
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeTransit(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const isTraffic = Boolean(body.delayMin || body.routeName || /traffic|congestion/i.test(firstStr(body.type, body.title) ?? ''));
  if (isTraffic) {
    return {
      events: [
        {
          cardId: 'traffic_delay',
          ttlMs: 25 * 60_000,
          notify: true,
          payload: {
            routeName: firstStr(body.routeName, body.route, body.title) ?? 'Commute',
            destination: firstStr(body.destination) ?? undefined,
            delayMin: asNum(body.delayMin) ?? 12,
            cause: firstStr(body.cause, body.detail, body.message) ?? 'Heavy traffic ahead',
            source: 'Transit',
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  return {
    events: [
      {
        cardId: 'transit_departure',
        ttlMs: 15 * 60_000,
        notify: false,
        payload: {
          line: firstStr(body.line, body.route, body.title) ?? 'Transit',
          destination: firstStr(body.destination, body.headsign, body.detail) ?? 'City',
          departsInMin: asNum(body.departsInMin ?? body.etaMin) ?? 5,
          platform: firstStr(body.platform, body.stop) ?? undefined,
          source: 'GTFS',
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

function normalizeStravaOrHealth(body: Record<string, unknown>, nowMs: number): NormalizedWebhookResult {
  const source = firstStr(body.source, body.provider, body.app) ?? (body.object_type ? 'Strava' : 'Health');
  const eventType = (firstStr(body.type, body.object_type, body.metric) ?? '').toLowerCase();
  const hr = asNum(body.heartRateBpm ?? body.heart_rate ?? body.bpm ?? body.hr);
  const resting = asBool(body.resting ?? body.stressAlert) === true;

  // Resting HR / Stress alert (Oura / Whoop / Apple Health)
  if (resting || /stress|high_hr|hrv/.test(eventType) || (hr !== null && hr >= 100 && !/workout|run|ride|activity/.test(eventType))) {
    return {
      events: [
        {
          cardId: 'high_hr_stress',
          ttlMs: 20 * 60_000,
          notify: true,
          payload: {
            heartRateBpm: hr ?? 104,
            baselineBpm: asNum(body.baselineBpm ?? body.restingBaselineBpm) ?? 66,
            hrvMs: asNum(body.hrvMs ?? body.hrv) ?? undefined,
            sustainedMin: asNum(body.sustainedMin) ?? 10,
            resting: true,
            source,
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  // Sleep wind-down / readiness
  if (/sleep|bedtime/.test(eventType)) {
    return {
      events: [
        {
          cardId: 'sleep_wind_down',
          ttlMs: 45 * 60_000,
          notify: false,
          payload: {
            bedtimeLabel: firstStr(body.bedtimeLabel, body.bedtime) ?? '23:00',
            bedtimeInMin: asNum(body.bedtimeInMin) ?? 25,
            targetSleepHrs: asNum(body.targetSleepHrs) ?? 8,
            source,
            receivedAtMs: nowMs,
          },
        },
      ],
    };
  }

  // Strava Webhook (`object_type: 'activity'`, `aspect_type: 'create' | 'update'`) or active workout
  const updates = asRecord(body.updates) ?? {};
  const rawActivity = (firstStr(body.activityType, body.sport_type, updates.type) ?? 'run').toLowerCase();
  const activityType = /ride|cycl|bike/.test(rawActivity)
    ? 'cycle'
    : /weight|gym|strength|crossfit/.test(rawActivity)
      ? 'gym'
      : 'run';
  return {
    events: [
      {
        cardId: 'workout_pace',
        ttlMs: 30 * 60_000,
        notify: false,
        payload: {
          activityType,
          heartRateBpm: hr ?? 150,
          paceLabel: firstStr(body.paceLabel, body.pace, updates.title) ?? '5:00/km',
          elapsedMin: asNum(body.elapsedMin ?? body.moving_time_min) ?? 20,
          source,
          objectId: body.object_id !== undefined ? String(body.object_id) : undefined,
          receivedAtMs: nowMs,
        },
      },
    ],
  };
}

// ============================================================================
// Public Entrypoint: normalizeIntegrationWebhook
// ============================================================================

/**
 * Normalizes any third-party webhook JSON payload into zero or more ContextOS 50-card events
 * (plus optional handshake `challengeResponse`, such as Slack `url_verification`).
 */
export function normalizeIntegrationWebhook(
  providerId: string,
  body: unknown,
  headers?: Record<string, string | string[] | undefined>,
  nowMs = Date.now(),
): NormalizedWebhookResult {
  const parsed = parseBodyMaybeStringified(body);
  if (!parsed) {
    return { events: [] };
  }

  const provider = resolveWebhookProvider(providerId);

  switch (provider) {
    case 'unifi-protect':
      return normalizeUnifiProtect(parsed, nowMs);
    case 'unifi-network':
      return normalizeUnifiNetwork(parsed, nowMs);
    case 'home-assistant':
      return normalizeHomeAssistant(parsed, nowMs);
    case 'frigate':
      return normalizeFrigate(parsed, nowMs);
    case 'smartthings':
      return normalizeSmartThings(parsed, nowMs);
    case 'philips-hue':
      return normalizePhilipsHue(parsed, nowMs);
    case 'wazuh':
      return normalizeWazuh(parsed, nowMs);
    case 'github':
      return normalizeGitHub(parsed, headers, nowMs);
    case 'gitlab':
    case 'forgejo':
      return normalizeGitLabOrForgejo(provider, parsed, headers, nowMs);
    case 'keep':
      return normalizeKeep(parsed, nowMs);
    case 'alertmanager':
      return normalizeAlertmanager(parsed, nowMs);
    case 'grafana':
      return normalizeGrafana(parsed, nowMs);
    case 'uptime-kuma':
      return normalizeUptimeKuma(parsed, nowMs);
    case 'proxmox':
      return normalizeProxmox(parsed, nowMs);
    case 'sentry':
      return normalizeSentry(parsed, headers, nowMs);
    case 'linear':
      return normalizeLinear(parsed, nowMs);
    case 'vercel':
      return normalizeVercel(parsed, nowMs);
    case 'pagerduty':
      return normalizePagerDutyOrHealthchecks(parsed, nowMs);
    case 'n8n':
      return normalizeN8nOrJarvis(parsed, nowMs);
    case 'cloudflare':
      return normalizeCloudflare(parsed, nowMs);
    case 'slack':
      return normalizeSlack(parsed, nowMs);
    case 'discord':
      return normalizeDiscord(parsed, nowMs);
    case 'telegram':
      return normalizeTelegram(parsed, nowMs);
    case 'ntfy':
    case 'pushover':
      return normalizeNtfyOrPushover(provider, parsed, nowMs);
    case 'up-bank':
      return normalizeUpBank(parsed, nowMs);
    case 'stripe':
      return normalizeStripe(parsed, nowMs);
    case 'plex':
      return normalizePlexOrTautulli(parsed, nowMs);
    case 'radarr-sonarr':
      return normalizeRadarrSonarr(parsed, nowMs);
    case 'jellyfin':
      return normalizeJellyfin(parsed, nowMs);
    case 'evcc':
    case 'tesla':
      return normalizeEvccOrTesla(provider, parsed, nowMs);
    case 'flightaware':
      return normalizeFlightAware(parsed, nowMs);
    case 'transit':
      return normalizeTransit(parsed, nowMs);
    case 'strava':
      return normalizeStravaOrHealth(parsed, nowMs);
    case 'shortcuts':
    default: {
      const title = firstStr(parsed.title, parsed.subject, parsed.headline, parsed.name);
      const bodyText = firstStr(parsed.body, parsed.message, parsed.text, parsed.detail, parsed.summary);
      const explicitCardId = firstStr(parsed.cardId, parsed.card_id);
      if (!explicitCardId && !title && !bodyText) {
        return { events: [] };
      }
      const classified = classifyContextIntake(
        {
          cardId: explicitCardId ?? undefined,
          app: firstStr(parsed.app, parsed.source) ?? (provider || 'Webhook'),
          source: firstStr(parsed.source) ?? (provider || 'Webhook'),
          title: title ?? undefined,
          body: bodyText ?? undefined,
          sender: firstStr(parsed.sender, parsed.from) ?? undefined,
          handle: firstStr(parsed.handle) ?? undefined,
          metadata: parsed,
        },
        nowMs,
      );
      return {
        events: [
          {
            cardId: classified.cardId,
            payload: classified.payload,
            ttlMs: classified.ttlMs,
            notify: asBool(parsed.notify) ?? true,
          },
        ],
      };
    }
  }
}
