import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CustomFeedSource, UniversalFeedConfig } from './feedEngine.js';

export type ConnectorProviderId = 'google' | 'spotify' | 'github' | 'slack' | 'ics_calendar' | 'travel_fx';

export interface OAuthAppCredentials {
  clientId: string;
  clientSecret?: string;
}

export interface StoredOAuthTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAtMs?: number;
  scope?: string;
  accountLabel?: string;
  connectedAtMs: number;
}

export interface StoredSocialFeedConfig {
  xBearerToken?: string;
  xHandles: string[];
  rssUrls: string[];
  bskyHandles: string[];
}

export interface ConnectorStoreState {
  version: 1;
  oauthApps: Partial<Record<'google' | 'spotify' | 'github' | 'slack', OAuthAppCredentials>>;
  tokens: Partial<Record<'google' | 'spotify' | 'github' | 'slack', StoredOAuthTokens>>;
  icsCalendarUrl: string | null;
  travelFxPair: { base: string; quote: string } | null;
  socialFeed?: StoredSocialFeedConfig;
  universalFeed?: UniversalFeedConfig;
}

export interface ConnectorStatusItem {
  id: ConnectorProviderId;
  name: string;
  description: string;
  category: 'zero_setup' | 'oauth' | 'instant_feed';
  connected: boolean;
  configuredForOAuth: boolean;
  accountLabel: string | null;
  unlocksCards: string[];
  lastSyncAtMs: number | null;
  lastError: string | null;
  connectUrl: string | null;
}

const DEFAULT_STORE_PATH = path.join(os.homedir(), '.config', 'contextos', 'connectors.json');

function emptyState(): ConnectorStoreState {
  return {
    version: 1,
    oauthApps: {},
    tokens: {},
    icsCalendarUrl: null,
    travelFxPair: null,
  };
}

/**
 * Durable 0600-permission JSON store for user OAuth tokens, public PKCE client IDs,
 * and instant feed configs (iCal `.ics` URL, Travel FX pair).
 * Works identically for self-hosted users AND cloud multi-tenant Relay deployments.
 */
export class ConnectorStore {
  private readonly filePath: string | null;
  private state: ConnectorStoreState;

  constructor(filePath: string | null = DEFAULT_STORE_PATH) {
    this.filePath = filePath;
    this.state = emptyState();
    this.load();
    this.hydrateEnvDefaults();
  }

  private load(): void {
    if (!this.filePath) return;
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<ConnectorStoreState>;
      if (parsed && parsed.version === 1) {
        this.state = {
          version: 1,
          oauthApps: parsed.oauthApps ?? {},
          tokens: parsed.tokens ?? {},
          icsCalendarUrl: typeof parsed.icsCalendarUrl === 'string' ? parsed.icsCalendarUrl : null,
          travelFxPair:
            parsed.travelFxPair &&
            typeof parsed.travelFxPair.base === 'string' &&
            typeof parsed.travelFxPair.quote === 'string'
              ? { base: parsed.travelFxPair.base.toUpperCase(), quote: parsed.travelFxPair.quote.toUpperCase() }
              : null,
          socialFeed: parsed.socialFeed
            ? {
                ...(typeof parsed.socialFeed.xBearerToken === 'string' && parsed.socialFeed.xBearerToken.trim()
                  ? { xBearerToken: parsed.socialFeed.xBearerToken.trim() }
                  : {}),
                xHandles: Array.isArray(parsed.socialFeed.xHandles)
                  ? parsed.socialFeed.xHandles.filter((s): s is string => typeof s === 'string')
                  : [],
                rssUrls: Array.isArray(parsed.socialFeed.rssUrls)
                  ? parsed.socialFeed.rssUrls.filter((s): s is string => typeof s === 'string')
                  : [],
                bskyHandles: Array.isArray(parsed.socialFeed.bskyHandles)
                  ? parsed.socialFeed.bskyHandles.filter((s): s is string => typeof s === 'string')
                  : [],
              }
            : undefined,
          universalFeed:
            parsed.universalFeed && Array.isArray(parsed.universalFeed.sources)
              ? {
                  sources: parsed.universalFeed.sources.filter(
                    (s): s is CustomFeedSource =>
                      Boolean(s && typeof s.id === 'string' && typeof s.kind === 'string' && typeof s.target === 'string'),
                  ),
                  refreshMinutes:
                    typeof parsed.universalFeed.refreshMinutes === 'number'
                      ? Math.max(1, Math.min(60, Math.round(parsed.universalFeed.refreshMinutes)))
                      : 5,
                  rotationMinutes:
                    typeof parsed.universalFeed.rotationMinutes === 'number'
                      ? Math.max(1, Math.min(60, Math.round(parsed.universalFeed.rotationMinutes)))
                      : 5,
                  ...(typeof parsed.universalFeed.xBearerToken === 'string' && parsed.universalFeed.xBearerToken.trim()
                    ? { xBearerToken: parsed.universalFeed.xBearerToken.trim() }
                    : {}),
                  ...(typeof parsed.universalFeed.rssHubBaseUrl === 'string' && parsed.universalFeed.rssHubBaseUrl.trim()
                    ? { rssHubBaseUrl: parsed.universalFeed.rssHubBaseUrl.trim() }
                    : {}),
                }
              : undefined,
        };
      }
    } catch {
      this.state = emptyState();
    }
  }

  private hydrateEnvDefaults(): void {
    const envPairs: Array<['google' | 'spotify' | 'github' | 'slack', string, string]> = [
      ['google', 'CONTEXTOS_GOOGLE_CLIENT_ID', 'CONTEXTOS_GOOGLE_CLIENT_SECRET'],
      ['spotify', 'CONTEXTOS_SPOTIFY_CLIENT_ID', 'CONTEXTOS_SPOTIFY_CLIENT_SECRET'],
      ['github', 'CONTEXTOS_GITHUB_CLIENT_ID', 'CONTEXTOS_GITHUB_CLIENT_SECRET'],
      ['slack', 'CONTEXTOS_SLACK_CLIENT_ID', 'CONTEXTOS_SLACK_CLIENT_SECRET'],
    ];
    for (const [provider, idKey, secKey] of envPairs) {
      const envId = process.env[idKey]?.trim() || process.env[idKey.replace('CONTEXTOS_', '')]?.trim();
      const envSec = process.env[secKey]?.trim() || process.env[secKey.replace('CONTEXTOS_', '')]?.trim();
      if (envId && !this.state.oauthApps[provider]?.clientId) {
        this.state.oauthApps[provider] = {
          clientId: envId,
          ...(envSec ? { clientSecret: envSec } : {}),
        };
      }
    }
    const envIcs = process.env.CONTEXTOS_ICS_URL?.trim();
    if (envIcs && !this.state.icsCalendarUrl) {
      this.state.icsCalendarUrl = envIcs;
    }
  }

  private save(): void {
    if (!this.filePath) return;
    try {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmp = `${this.filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, this.filePath);
    } catch {
      // Non-fatal in read-only test environments
    }
  }

  getOAuthApp(provider: 'google' | 'spotify' | 'github' | 'slack'): OAuthAppCredentials | null {
    const app = this.state.oauthApps[provider];
    return app?.clientId ? { ...app } : null;
  }

  setOAuthApp(provider: 'google' | 'spotify' | 'github' | 'slack', creds: OAuthAppCredentials): void {
    this.state.oauthApps[provider] = {
      clientId: creds.clientId.trim(),
      ...(creds.clientSecret?.trim() ? { clientSecret: creds.clientSecret.trim() } : {}),
    };
    this.save();
  }

  getTokens(provider: 'google' | 'spotify' | 'github' | 'slack'): StoredOAuthTokens | null {
    const tok = this.state.tokens[provider];
    return tok?.accessToken ? { ...tok } : null;
  }

  setTokens(provider: 'google' | 'spotify' | 'github' | 'slack', tokens: StoredOAuthTokens): void {
    this.state.tokens[provider] = { ...tokens };
    this.save();
  }

  disconnect(provider: ConnectorProviderId): void {
    if (provider === 'ics_calendar') {
      this.state.icsCalendarUrl = null;
    } else if (provider === 'travel_fx') {
      this.state.travelFxPair = null;
    } else {
      delete this.state.tokens[provider];
    }
    this.save();
  }

  getIcsCalendarUrl(): string | null {
    return this.state.icsCalendarUrl;
  }

  setIcsCalendarUrl(url: string | null): void {
    this.state.icsCalendarUrl = url?.trim() || null;
    this.save();
  }

  getTravelFxPair(): { base: string; quote: string } | null {
    return this.state.travelFxPair ? { ...this.state.travelFxPair } : null;
  }

  setTravelFxPair(pair: { base: string; quote: string } | null): void {
    this.state.travelFxPair = pair
      ? { base: pair.base.trim().toUpperCase(), quote: pair.quote.trim().toUpperCase() }
      : null;
    this.save();
  }

  getSocialFeedConfig(): StoredSocialFeedConfig | null {
    if (!this.state.socialFeed) return null;
    return {
      ...(this.state.socialFeed.xBearerToken ? { xBearerToken: this.state.socialFeed.xBearerToken } : {}),
      xHandles: [...this.state.socialFeed.xHandles],
      rssUrls: [...this.state.socialFeed.rssUrls],
      bskyHandles: [...this.state.socialFeed.bskyHandles],
    };
  }

  setSocialFeedConfig(cfg: StoredSocialFeedConfig | null): void {
    this.state.socialFeed = cfg
      ? {
          ...(cfg.xBearerToken?.trim() ? { xBearerToken: cfg.xBearerToken.trim() } : {}),
          xHandles: [...cfg.xHandles],
          rssUrls: [...cfg.rssUrls],
          bskyHandles: [...cfg.bskyHandles],
        }
      : undefined;
    this.save();
  }

  getUniversalFeedConfig(): UniversalFeedConfig | null {
    if (!this.state.universalFeed) return null;
    return {
      sources: this.state.universalFeed.sources.map((s) => ({ ...s })),
      refreshMinutes: this.state.universalFeed.refreshMinutes,
      rotationMinutes: this.state.universalFeed.rotationMinutes,
      ...(this.state.universalFeed.xBearerToken ? { xBearerToken: this.state.universalFeed.xBearerToken } : {}),
      ...(this.state.universalFeed.rssHubBaseUrl ? { rssHubBaseUrl: this.state.universalFeed.rssHubBaseUrl } : {}),
    };
  }

  setUniversalFeedConfig(cfg: UniversalFeedConfig | null): void {
    this.state.universalFeed = cfg
      ? {
          sources: cfg.sources.map((s) => ({ ...s })),
          refreshMinutes: Math.max(1, Math.min(60, Math.round(cfg.refreshMinutes))),
          rotationMinutes: Math.max(1, Math.min(60, Math.round(cfg.rotationMinutes))),
          ...(cfg.xBearerToken?.trim() ? { xBearerToken: cfg.xBearerToken.trim() } : {}),
          ...(cfg.rssHubBaseUrl?.trim() ? { rssHubBaseUrl: cfg.rssHubBaseUrl.trim() } : {}),
        }
      : undefined;
    this.save();
  }
}
