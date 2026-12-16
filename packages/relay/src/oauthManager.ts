import crypto from 'node:crypto';
import type { CalendarEventItem } from '@contextos/core';
import {
  ConnectorStore,
  type ConnectorProviderId,
  type ConnectorStatusItem,
  type StoredOAuthTokens,
} from './connectorStore.js';
import type { SpotifyTokenBundle } from './spotifyPoller.js';

export type OAuthProviderKey = 'google' | 'spotify' | 'github' | 'slack';

export interface EmailMessageSummary {
  id: string;
  from: string;
  subject: string;
  snippet: string;
  receivedAtMs: number;
  isUnread: boolean;
  isImportant: boolean;
}

export interface ExtractedCardCandidate {
  cardId: string;
  payload: Record<string, unknown>;
  ttlMs: number;
  confidence: number;
}

export interface OAuthManagerCallbacks {
  onCalendarEvents: (events: CalendarEventItem[], source: string) => void;
  onContextEvent: (cardId: string, payload: Record<string, unknown>, ttlMs: number) => void;
  onSpotifyTokens: (bundle: Partial<SpotifyTokenBundle>) => void;
  extractEmailCards?: (emails: EmailMessageSummary[], nowMs: number) => ExtractedCardCandidate[];
}

interface PendingOAuthSession {
  provider: OAuthProviderKey;
  verifier: string;
  redirectUri: string;
  createdAtMs: number;
}

const PROVIDER_META: Record<
  OAuthProviderKey,
  { name: string; description: string; unlocksCards: string[] }
> = {
  google: {
    name: 'Google (Calendar + Gmail)',
    description: 'Meetings, invites, flights, gate changes, hotels, deliveries & VIP mail',
    unlocksCards: [
      'meeting_imminent',
      'calendar_invite',
      'flight_gate',
      'boarding_pass_gate_change',
      'hotel_checkin',
      'package_delivery',
      'expense_receipt',
      'vip_email',
    ],
  },
  spotify: {
    name: 'Spotify',
    description: 'Live Now Playing, album art, podcast chapters & instant R1 Skip/Pause anywhere',
    unlocksCards: ['music_now_playing', 'podcast_chapter'],
  },
  github: {
    name: 'GitHub',
    description: 'Pull request reviews requested, CI workflow failures & build passes',
    unlocksCards: ['pr_ci_status'],
  },
  slack: {
    name: 'Slack',
    description: 'Direct messages & @mentions on the go',
    unlocksCards: ['slack_dm_mention'],
  },
};

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = base64Url(crypto.randomBytes(32));
  const challenge = base64Url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

/**
 * Consumer 1-Tap OAuth 2.0 + PKCE Connector Manager.
 * Handles authorization URLs, callbacks, token refresh, and lightweight background polling
 * for Google (Calendar + Gmail), Spotify (PKCE), GitHub, and Slack.
 */
export class OAuthConnectorManager {
  public readonly store: ConnectorStore;
  private readonly cb: OAuthManagerCallbacks;
  private readonly pendingStates = new Map<string, PendingOAuthSession>();
  private readonly lastSyncAtMs = new Map<ConnectorProviderId, number>();
  private readonly lastError = new Map<ConnectorProviderId, string | null>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private nowFn: () => number;

  constructor(options: {
    store?: ConnectorStore;
    callbacks: OAuthManagerCallbacks;
    nowFn?: () => number;
  }) {
    this.store = options.store ?? new ConnectorStore();
    this.cb = options.callbacks;
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  start(): void {
    // Hydrate Spotify poller immediately if previously connected
    const spTokens = this.store.getTokens('spotify');
    const spApp = this.store.getOAuthApp('spotify');
    if (spTokens) {
      this.cb.onSpotifyTokens({
        accessToken: spTokens.accessToken,
        refreshToken: spTokens.refreshToken,
        expiresAtMs: spTokens.expiresAtMs,
        clientId: spApp?.clientId,
      });
    }

    if (!this.pollTimer) {
      void this.syncAllConnected();
      this.pollTimer = setInterval(() => {
        void this.syncAllConnected();
      }, 120_000);
      this.pollTimer.unref?.();
    }
  }

  stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  getStatuses(publicBaseUrl: string): ConnectorStatusItem[] {
    const cleanBase = publicBaseUrl.replace(/\/+$/, '');
    const oauthList: ConnectorStatusItem[] = (['google', 'spotify', 'github', 'slack'] as const).map(
      (id) => {
        const meta = PROVIDER_META[id];
        const app = this.store.getOAuthApp(id);
        const tok = this.store.getTokens(id);
        return {
          id,
          name: meta.name,
          description: meta.description,
          category: 'oauth',
          connected: Boolean(tok?.accessToken),
          configuredForOAuth: Boolean(app?.clientId),
          accountLabel: tok?.accountLabel ?? null,
          unlocksCards: meta.unlocksCards,
          lastSyncAtMs: this.lastSyncAtMs.get(id) ?? null,
          lastError: this.lastError.get(id) ?? null,
          connectUrl: app?.clientId ? `${cleanBase}/api/oauth/${id}/start` : null,
        };
      },
    );

    const icsUrl = this.store.getIcsCalendarUrl();
    const fxPair = this.store.getTravelFxPair();

    oauthList.push(
      {
        id: 'ics_calendar',
        name: 'Calendar Feed (.ics)',
        description: 'Apple iCloud, Google, or Outlook private iCal feed',
        category: 'instant_feed',
        connected: Boolean(icsUrl),
        configuredForOAuth: true,
        accountLabel: icsUrl ? new URL(icsUrl.replace(/^webcal:\/\//i, 'https://')).hostname : null,
        unlocksCards: ['meeting_imminent', 'calendar_invite', 'birthday_reminder', 'morning_brief'],
        lastSyncAtMs: this.lastSyncAtMs.get('ics_calendar') ?? null,
        lastError: this.lastError.get('ics_calendar') ?? null,
        connectUrl: `${cleanBase}/connect`,
      },
      {
        id: 'travel_fx',
        name: 'Travel Currency (ECB)',
        description: 'Zero-key live exchange rates via Frankfurter',
        category: 'zero_setup',
        connected: Boolean(fxPair),
        configuredForOAuth: true,
        accountLabel: fxPair ? `${fxPair.base} -> ${fxPair.quote}` : 'Auto on travel',
        unlocksCards: ['currency_travel'],
        lastSyncAtMs: this.lastSyncAtMs.get('travel_fx') ?? null,
        lastError: this.lastError.get('travel_fx') ?? null,
        connectUrl: `${cleanBase}/connect`,
      },
    );

    return oauthList;
  }

  markFeedSync(id: ConnectorProviderId, err: string | null = null): void {
    if (!err) this.lastSyncAtMs.set(id, this.nowFn());
    this.lastError.set(id, err);
  }

  /** Builds the provider's OAuth 2.0 (+ PKCE S256) authorization URL for Safari redirect. */
  buildAuthorizeUrl(provider: OAuthProviderKey, publicBaseUrl: string): { url: string; state: string } {
    const app = this.store.getOAuthApp(provider);
    if (!app?.clientId) {
      throw new Error(`OAuth Client ID not configured for ${provider}`);
    }

    const nowMs = this.nowFn();
    for (const [k, v] of this.pendingStates.entries()) {
      if (nowMs - v.createdAtMs > 10 * 60_000) this.pendingStates.delete(k);
    }

    const state = base64Url(crypto.randomBytes(18));
    const { verifier, challenge } = createPkcePair();
    const redirectUri = `${publicBaseUrl.replace(/\/+$/, '')}/api/oauth/${provider}/callback`;

    this.pendingStates.set(state, {
      provider,
      verifier,
      redirectUri,
      createdAtMs: nowMs,
    });

    if (provider === 'google') {
      const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      u.searchParams.set('client_id', app.clientId);
      u.searchParams.set('redirect_uri', redirectUri);
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('access_type', 'offline');
      u.searchParams.set('prompt', 'consent');
      u.searchParams.set(
        'scope',
        'https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/gmail.readonly email',
      );
      u.searchParams.set('code_challenge', challenge);
      u.searchParams.set('code_challenge_method', 'S256');
      u.searchParams.set('state', state);
      return { url: u.toString(), state };
    }

    if (provider === 'spotify') {
      const u = new URL('https://accounts.spotify.com/authorize');
      u.searchParams.set('client_id', app.clientId);
      u.searchParams.set('redirect_uri', redirectUri);
      u.searchParams.set('response_type', 'code');
      u.searchParams.set(
        'scope',
        'user-read-playback-state user-modify-playback-state user-read-currently-playing',
      );
      u.searchParams.set('code_challenge', challenge);
      u.searchParams.set('code_challenge_method', 'S256');
      u.searchParams.set('state', state);
      return { url: u.toString(), state };
    }

    if (provider === 'github') {
      const u = new URL('https://github.com/login/oauth/authorize');
      u.searchParams.set('client_id', app.clientId);
      u.searchParams.set('redirect_uri', redirectUri);
      u.searchParams.set('scope', 'notifications read:user');
      u.searchParams.set('state', state);
      return { url: u.toString(), state };
    }

    // Slack
    const u = new URL('https://slack.com/oauth/v2/authorize');
    u.searchParams.set('client_id', app.clientId);
    u.searchParams.set('redirect_uri', redirectUri);
    u.searchParams.set('user_scope', 'channels:history,im:history,users:read');
    u.searchParams.set('state', state);
    return { url: u.toString(), state };
  }

  /** Exchanges an OAuth callback `code` + `state` for access/refresh tokens and starts syncing. */
  async handleCallback(
    provider: OAuthProviderKey,
    code: string,
    state: string,
  ): Promise<StoredOAuthTokens> {
    const pending = this.pendingStates.get(state);
    if (!pending || pending.provider !== provider) {
      throw new Error('Invalid or expired OAuth state');
    }
    this.pendingStates.delete(state);

    const app = this.store.getOAuthApp(provider);
    if (!app?.clientId) {
      throw new Error(`OAuth app missing for ${provider}`);
    }

    const nowMs = this.nowFn();
    let tokenResp: Record<string, unknown>;

    if (provider === 'google') {
      const form = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: app.clientId,
        redirect_uri: pending.redirectUri,
        code_verifier: pending.verifier,
      });
      if (app.clientSecret) form.set('client_secret', app.clientSecret);
      const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form,
      });
      tokenResp = (await res.json()) as Record<string, unknown>;
      if (!res.ok || typeof tokenResp.access_token !== 'string') {
        throw new Error(String(tokenResp.error_description ?? tokenResp.error ?? 'Google token exchange failed'));
      }
    } else if (provider === 'spotify') {
      const form = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: app.clientId,
        redirect_uri: pending.redirectUri,
        code_verifier: pending.verifier,
      });
      if (app.clientSecret) form.set('client_secret', app.clientSecret);
      const res = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form,
      });
      tokenResp = (await res.json()) as Record<string, unknown>;
      if (!res.ok || typeof tokenResp.access_token !== 'string') {
        throw new Error(String(tokenResp.error_description ?? tokenResp.error ?? 'Spotify token exchange failed'));
      }
    } else if (provider === 'github') {
      const res = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          client_id: app.clientId,
          client_secret: app.clientSecret ?? '',
          code,
          redirect_uri: pending.redirectUri,
        }),
      });
      tokenResp = (await res.json()) as Record<string, unknown>;
      if (!res.ok || typeof tokenResp.access_token !== 'string') {
        throw new Error(String(tokenResp.error_description ?? tokenResp.error ?? 'GitHub token exchange failed'));
      }
    } else {
      const form = new URLSearchParams({
        client_id: app.clientId,
        client_secret: app.clientSecret ?? '',
        code,
        redirect_uri: pending.redirectUri,
      });
      const res = await fetch('https://slack.com/api/oauth.v2.access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form,
      });
      const slackJson = (await res.json()) as {
        ok?: boolean;
        error?: string;
        authed_user?: { access_token?: string; scope?: string };
        team?: { name?: string };
      };
      if (!slackJson.ok || !slackJson.authed_user?.access_token) {
        throw new Error(slackJson.error ?? 'Slack token exchange failed');
      }
      tokenResp = {
        access_token: slackJson.authed_user.access_token,
        scope: slackJson.authed_user.scope,
        account_label: slackJson.team?.name,
      };
    }

    const expiresIn = typeof tokenResp.expires_in === 'number' ? tokenResp.expires_in : null;
    const stored: StoredOAuthTokens = {
      accessToken: String(tokenResp.access_token),
      ...(typeof tokenResp.refresh_token === 'string' ? { refreshToken: tokenResp.refresh_token } : {}),
      ...(expiresIn !== null ? { expiresAtMs: nowMs + expiresIn * 1_000 } : {}),
      ...(typeof tokenResp.scope === 'string' ? { scope: tokenResp.scope } : {}),
      ...(typeof tokenResp.account_label === 'string' ? { accountLabel: tokenResp.account_label } : {}),
      connectedAtMs: nowMs,
    };

    this.store.setTokens(provider, stored);
    this.lastError.set(provider, null);

    if (provider === 'spotify') {
      this.cb.onSpotifyTokens({
        accessToken: stored.accessToken,
        refreshToken: stored.refreshToken,
        expiresAtMs: stored.expiresAtMs,
        clientId: app.clientId,
      });
    } else {
      void this.syncProvider(provider);
    }

    return stored;
  }

  /** Saves a direct Personal Access Token (e.g. GitHub PAT or Slack token) and triggers sync. */
  saveDirectToken(provider: OAuthProviderKey, accessToken: string, accountLabel?: string): void {
    const stored: StoredOAuthTokens = {
      accessToken: accessToken.trim(),
      accountLabel: accountLabel?.trim() || `${provider} token`,
      connectedAtMs: this.nowFn(),
    };
    this.store.setTokens(provider, stored);
    this.lastError.set(provider, null);
    if (provider === 'spotify') {
      this.cb.onSpotifyTokens({ accessToken: stored.accessToken });
    } else {
      void this.syncProvider(provider);
    }
  }

  async syncAllConnected(): Promise<void> {
    await Promise.allSettled([
      this.syncProvider('google'),
      this.syncProvider('github'),
    ]);
  }

  async syncProvider(provider: OAuthProviderKey): Promise<void> {
    const tokens = this.store.getTokens(provider);
    if (!tokens?.accessToken) return;

    try {
      if (provider === 'google') {
        const accessToken = await this.ensureFreshGoogleToken(tokens);
        await this.syncGoogleCalendar(accessToken);
        await this.syncGoogleGmail(accessToken);
        this.lastSyncAtMs.set('google', this.nowFn());
        this.lastError.set('google', null);
      } else if (provider === 'github') {
        await this.syncGitHubNotifications(tokens.accessToken);
        this.lastSyncAtMs.set('github', this.nowFn());
        this.lastError.set('github', null);
      }
    } catch (err) {
      this.lastError.set(provider, err instanceof Error ? err.message : String(err));
    }
  }

  private async ensureFreshGoogleToken(tokens: StoredOAuthTokens): Promise<string> {
    const nowMs = this.nowFn();
    if (!tokens.expiresAtMs || tokens.expiresAtMs - nowMs > 60_000 || !tokens.refreshToken) {
      return tokens.accessToken;
    }
    const app = this.store.getOAuthApp('google');
    if (!app?.clientId) return tokens.accessToken;

    const form = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
      client_id: app.clientId,
    });
    if (app.clientSecret) form.set('client_secret', app.clientSecret);

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
    });
    if (!res.ok) return tokens.accessToken;
    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (data.access_token) {
      const updated: StoredOAuthTokens = {
        ...tokens,
        accessToken: data.access_token,
        expiresAtMs: data.expires_in ? nowMs + data.expires_in * 1_000 : tokens.expiresAtMs,
      };
      this.store.setTokens('google', updated);
      return updated.accessToken;
    }
    return tokens.accessToken;
  }

  private async syncGoogleCalendar(accessToken: string): Promise<void> {
    const nowMs = this.nowFn();
    const timeMin = new Date(nowMs - 30 * 60_000).toISOString();
    const timeMax = new Date(nowMs + 24 * 3_600_000).toISOString();
    const url =
      `https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime` +
      `&timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}&maxResults=12`;

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) throw new Error(`Google Calendar HTTP ${res.status}`);
    const data = (await res.json()) as {
      items?: Array<{
        id?: string;
        summary?: string;
        location?: string;
        description?: string;
        start?: { dateTime?: string; date?: string };
        end?: { dateTime?: string; date?: string };
        organizer?: { displayName?: string; email?: string };
        attendees?: Array<{ self?: boolean; responseStatus?: string }>;
      }>;
    };

    const calEvents: CalendarEventItem[] = [];
    for (const item of data.items ?? []) {
      const startIso = item.start?.dateTime ?? item.start?.date;
      const endIso = item.end?.dateTime ?? item.end?.date;
      if (!startIso || !item.summary) continue;
      const startMs = Date.parse(startIso);
      const endMs = endIso ? Date.parse(endIso) : startMs + 30 * 60_000;
      if (!Number.isFinite(startMs)) continue;

      const selfAttendee = item.attendees?.find((a) => a.self);
      if (selfAttendee?.responseStatus === 'needsAction') {
        this.cb.onContextEvent(
          'calendar_invite',
          {
            title: item.summary,
            organizer: item.organizer?.displayName || item.organizer?.email || 'Organizer',
            when: new Date(startMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            receivedAtMs: nowMs,
          },
          60 * 60_000,
        );
      }

      if (/birthday/i.test(item.summary)) {
        this.cb.onContextEvent(
          'birthday_reminder',
          {
            person: item.summary.replace(/['’]s\s+birthday|birthday/gi, '').trim() || item.summary,
            detail: 'Birthday today',
            receivedAtMs: nowMs,
          },
          12 * 3_600_000,
        );
      }

      if (item.start?.dateTime) {
        const isVirtual = Boolean(item.location && /https?:\/\/|zoom|meet\.google|teams/i.test(item.location));
        calEvents.push({
          id: item.id ?? `gcal_${startMs}`,
          title: item.summary,
          startMs,
          endMs: Number.isFinite(endMs) ? endMs : startMs + 30 * 60_000,
          isAllDay: false,
          status: 'confirmed',
          selfResponse:
            selfAttendee?.responseStatus === 'declined'
              ? 'declined'
              : selfAttendee?.responseStatus === 'tentative'
                ? 'tentative'
                : selfAttendee?.responseStatus === 'needsAction'
                  ? 'pending'
                  : 'accepted',
          availability: 'busy',
          attendees: [],
          isExternal: false,
          ...(item.location ? { locationText: item.location } : {}),
          ...(isVirtual && item.location ? { conferenceUrl: item.location } : {}),
          ...(item.description ? { aiBrief: item.description.slice(0, 80) } : {}),
        });
      }
    }

    this.cb.onCalendarEvents(calEvents, 'google-calendar');
  }

  private async syncGoogleGmail(accessToken: string): Promise<void> {
    if (!this.cb.extractEmailCards) return;
    const nowMs = this.nowFn();
    const listUrl =
      'https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=8&q=' +
      encodeURIComponent('newer_than:1d in:inbox');
    const listRes = await fetch(listUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!listRes.ok) return;
    const listJson = (await listRes.json()) as { messages?: Array<{ id?: string }> };
    const ids = (listJson.messages ?? []).map((m) => m.id).filter((x): x is string => Boolean(x)).slice(0, 6);
    if (ids.length === 0) return;

    const emails: EmailMessageSummary[] = [];
    await Promise.all(
      ids.map(async (id) => {
        const msgRes = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`,
          { headers: { Authorization: `Bearer ${accessToken}` } },
        );
        if (!msgRes.ok) return;
        const m = (await msgRes.json()) as {
          id?: string;
          snippet?: string;
          internalDate?: string;
          labelIds?: string[];
          payload?: { headers?: Array<{ name?: string; value?: string }> };
        };
        const hdr = (name: string) =>
          m.payload?.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? '';
        const labels = m.labelIds ?? [];
        emails.push({
          id: m.id ?? id,
          from: hdr('From'),
          subject: hdr('Subject'),
          snippet: m.snippet ?? '',
          receivedAtMs: m.internalDate ? Number(m.internalDate) : nowMs,
          isUnread: labels.includes('UNREAD'),
          isImportant: labels.includes('IMPORTANT'),
        });
      }),
    );

    const extracted = this.cb.extractEmailCards(emails, nowMs);
    for (const card of extracted) {
      this.cb.onContextEvent(card.cardId, card.payload, card.ttlMs);
    }
  }

  private async syncGitHubNotifications(accessToken: string): Promise<void> {
    const nowMs = this.nowFn();
    const res = await fetch('https://api.github.com/notifications?per_page=8', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'ContextOS-Relay/1.5',
      },
    });
    if (!res.ok) throw new Error(`GitHub API HTTP ${res.status}`);
    const items = (await res.json()) as Array<{
      id?: string;
      unread?: boolean;
      reason?: string;
      updated_at?: string;
      repository?: { full_name?: string; name?: string };
      subject?: { title?: string; type?: string };
    }>;

    const top = items.find(
      (n) =>
        n.unread &&
        (n.reason === 'review_requested' ||
          n.reason === 'ci_activity' ||
          n.reason === 'mention' ||
          n.subject?.type === 'PullRequest'),
    );
    if (!top) return;

    const repo = top.repository?.name || top.repository?.full_name || 'GitHub';
    const title = top.subject?.title || 'Pull Request';
    const status =
      top.reason === 'ci_activity'
        ? /fail/i.test(title)
          ? 'failed'
          : 'passed'
        : 'review';
    this.cb.onContextEvent(
      'pr_ci_status',
      {
        repo,
        title,
        summary: title,
        status,
        reason: top.reason ?? 'review',
        receivedAtMs: top.updated_at ? Date.parse(top.updated_at) || nowMs : nowMs,
      },
      30 * 60_000,
    );
  }
}
