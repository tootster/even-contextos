import type { ConnectorStatusItem } from './connectorStore.js';
import type { CustomFeedSource, FeedPresetDefinition, UniversalFeedSnapshot } from './feedEngine.js';
import { INTEGRATION_CATALOG, type IntegrationCatalogEntry } from './integrationCatalog.js';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface ConnectPortalParams {
  publicBaseUrl: string;
  connectors: ConnectorStatusItem[];
  icsUrl: string | null;
  fxPair: { base: string; quote: string } | null;
  desktopHostName: string | null;
  activeCardTitle: string;
  t3Status?: { connected: boolean; serverLabel: string; ask: number; run: number; origin: string };
  socialConfig?: { xHandles: string[]; rssUrls: string[]; bskyHandles: string[]; hasXBearerToken: boolean; mode: string; count: number };
  universalFeed?: {
    config: {
      sources: CustomFeedSource[];
      refreshMinutes: number;
      rotationMinutes: number;
      rssHubBaseUrl?: string;
      hasXBearerToken: boolean;
    };
    snapshot: UniversalFeedSnapshot | null;
    presets: FeedPresetDefinition[];
  };
  bannerMessage?: string | null;
  bannerError?: string | null;
}

/**
 * Renders the sleek Even-aesthetic 1-Tap Connect Portal (`GET /connect`).
 * Opens cleanly in Mobile Safari on iPhone so Google/Spotify/GitHub/Slack OAuth works
 * with zero WKWebView `disallowed_useragent` blocks, and lets any user paste an iCal `.ics`
 * URL or configure OAuth Client IDs in 30 seconds without touching a terminal.
 */
export function renderConnectPortalHtml(params: ConnectPortalParams): string {
  const oauthProviders = params.connectors.filter((c) => c.category === 'oauth');
  const connectedCount = oauthProviders.filter((c) => c.connected).length;

  const bannerHtml = params.bannerError
    ? `<div class="banner err">${escapeHtml(params.bannerError)}</div>`
    : params.bannerMessage
      ? `<div class="banner ok">${escapeHtml(params.bannerMessage)}</div>`
      : '';

  const uFeed = params.universalFeed;
  const feedSources = uFeed?.config.sources ?? [];
  const feedHealthMap = new Map((uFeed?.snapshot?.health ?? []).map((h) => [h.sourceId, h]));
  const totalFeedItems = uFeed?.snapshot?.items.length ?? params.socialConfig?.count ?? 0;
  const activeFeedCount = feedSources.filter((s) => s.enabled).length;
  const refreshMin = uFeed?.config.refreshMinutes ?? 5;
  const rotationMin = uFeed?.config.rotationMinutes ?? 5;

  const feedRowsHtml = feedSources
    .map((src) => {
      const h = feedHealthMap.get(src.id);
      const statusText = !src.enabled
        ? 'OFF'
        : h?.lastError
          ? 'SETUP'
          : h
            ? `LIVE · ${h.itemCount}`
            : 'SYNCING';
      const statusOn = src.enabled && !h?.lastError && (h?.itemCount ?? 0) > 0;
      return `
      <div style="border-top:1px solid rgba(255,255,255,0.07);padding-top:8px;display:flex;flex-direction:column;gap:4px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:6px;min-width:0;">
            <strong style="font-size:13px;">${escapeHtml(src.label)}</strong>
            <span class="chip">${escapeHtml(src.kind.replace(/_/g, ' '))}</span>
            <span class="pill ${statusOn ? 'on' : ''}">${escapeHtml(statusText)}</span>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn ghost" style="padding:4px 9px;font-size:11px;" onclick="toggleFeedSource('${escapeHtml(src.id)}')">${src.enabled ? 'Pause' : 'Enable'}</button>
            <button class="btn ghost" style="padding:4px 9px;font-size:11px;color:var(--err);" onclick="removeFeedSource('${escapeHtml(src.id)}')">Remove</button>
          </div>
        </div>
        <div class="card-sub" style="word-break:break-all;margin-top:0;">${escapeHtml(src.target)}</div>
        ${h?.lastError && src.enabled ? `<div class="err-inline">${escapeHtml(h.lastError)}</div>` : ''}
      </div>`;
    })
    .join('');

  const presetsHtml = (uFeed?.presets ?? [])
    .map(
      (p) =>
        `<button class="btn ghost" style="padding:5px 10px;font-size:11.5px;" title="${escapeHtml(p.description)}" onclick="applyFeedPreset('${escapeHtml(p.id)}')">+ ${escapeHtml(p.name)}</button>`,
    )
    .join('');

  const oauthCardsHtml = oauthProviders
    .map((c) => {
      const chips = c.unlocksCards
        .slice(0, 5)
        .map((id) => `<span class="chip">${escapeHtml(id.replace(/_/g, ' '))}</span>`)
        .join('');

      const actionBtn = c.connected
        ? `<button class="btn ghost" onclick="disconnectProvider('${c.id}')">Disconnect</button>`
        : c.configuredForOAuth && c.connectUrl
          ? `<a class="btn primary" href="${escapeHtml(c.connectUrl)}">1-Tap Connect</a>`
          : `<button class="btn primary" onclick="toggleConfig('${c.id}')">Set Up Connect</button>`;

      const tokenHint =
        c.id === 'github'
          ? 'Or paste a GitHub Personal Access Token (notifications + repo read):'
          : c.id === 'slack'
            ? 'Or paste a Slack User OAuth Token:'
            : null;

      return `
      <div class="card ${c.connected ? 'connected' : ''}">
        <div class="card-top">
          <div>
            <div class="card-title">
              <span>${escapeHtml(c.name)}</span>
              <span class="pill ${c.connected ? 'on' : ''}">${c.connected ? 'CONNECTED' : c.configuredForOAuth ? 'READY' : 'SETUP'}</span>
            </div>
            <div class="card-sub">${escapeHtml(c.accountLabel ? `${c.accountLabel} · ${c.description}` : c.description)}</div>
          </div>
          <div class="card-actions">${actionBtn}</div>
        </div>
        <div class="chips">${chips}</div>
        ${c.lastError ? `<div class="err-inline">${escapeHtml(c.lastError)}</div>` : ''}
        <div class="cfg-panel" id="cfg-${c.id}" style="display:none;">
          <div class="cfg-label">OAuth App Credentials (Redirect URI: <code>${escapeHtml(params.publicBaseUrl)}/api/oauth/${c.id}/callback</code>)</div>
          <div class="cfg-row">
            <input id="cid-${c.id}" placeholder="Client ID" />
            ${c.id === 'spotify' ? '' : `<input id="csec-${c.id}" type="password" placeholder="Client Secret" />`}
            <button class="btn primary" onclick="saveOAuthApp('${c.id}')">Save &amp; Connect</button>
          </div>
          ${
            tokenHint
              ? `<div class="cfg-label" style="margin-top:10px;">${escapeHtml(tokenHint)}</div>
                 <div class="cfg-row">
                   <input id="tok-${c.id}" type="password" placeholder="Paste access token..." />
                   <button class="btn ghost" onclick="saveDirectToken('${c.id}')">Save Token</button>
                 </div>`
              : ''
          }
        </div>
      </div>`;
    })
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>ContextOS · 1-Tap Connections</title>
<style>
  :root {
    --bg: #050807;
    --surface: #0b110e;
    --border: rgba(77, 255, 155, 0.16);
    --border-hi: rgba(77, 255, 155, 0.45);
    --green: #4dff9b;
    --text: #eef5f1;
    --muted: #8ea398;
    --err: #ff6b7a;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 20px 16px 48px;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif;
    line-height: 1.45;
  }
  .shell { max-width: 640px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
  header { display: flex; justify-content: space-between; align-items: center; padding-bottom: 6px; }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 18px; letter-spacing: -0.01em; }
  .dot { width: 10px; height: 10px; border-radius: 2px; background: var(--green); box-shadow: 0 0 12px var(--green); }
  .status-pill { font-size: 12px; font-family: ui-monospace, monospace; color: var(--green); background: rgba(77,255,155,0.1); border: 1px solid var(--border-hi); padding: 4px 10px; border-radius: 999px; }
  .hero { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 14px 16px; }
  .hero h1 { margin: 0 0 4px; font-size: 16px; font-weight: 700; }
  .hero p { margin: 0; font-size: 13px; color: var(--muted); }
  .banner { padding: 10px 14px; border-radius: 10px; font-size: 13px; font-weight: 600; }
  .banner.ok { background: rgba(77,255,155,0.12); border: 1px solid var(--border-hi); color: var(--green); }
  .banner.err { background: rgba(255,107,122,0.12); border: 1px solid rgba(255,107,122,0.4); color: var(--err); }
  .section-label { font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); padding: 4px 2px 0; }
  .card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
  .card.connected { border-color: var(--border-hi); }
  .card-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
  .card-title { display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: 700; }
  .card-sub { font-size: 12.5px; color: var(--muted); margin-top: 2px; }
  .pill { font-size: 10px; font-weight: 700; font-family: ui-monospace, monospace; padding: 2px 7px; border-radius: 4px; background: rgba(255,255,255,0.06); color: var(--muted); }
  .pill.on { background: rgba(77,255,155,0.18); color: var(--green); }
  .chips { display: flex; flex-wrap: wrap; gap: 5px; }
  .chip { font-size: 10.5px; font-family: ui-monospace, monospace; padding: 2px 7px; border-radius: 5px; background: rgba(77,255,155,0.06); color: #9ad8b6; border: 1px solid rgba(77,255,155,0.12); }
  .btn { appearance: none; border: 1px solid var(--border); border-radius: 9px; padding: 8px 13px; font-size: 12.5px; font-weight: 700; cursor: pointer; text-decoration: none; white-space: nowrap; display: inline-flex; align-items: center; justify-content: center; }
  .btn.primary { background: var(--green); color: #03150b; border-color: var(--green); }
  .btn.ghost { background: transparent; color: var(--text); }
  .cfg-panel { border-top: 1px solid rgba(255,255,255,0.07); padding-top: 10px; display: flex; flex-direction: column; gap: 8px; }
  .cfg-label { font-size: 11.5px; color: var(--muted); word-break: break-all; }
  .cfg-label code { color: var(--green); font-size: 11px; }
  .cfg-row { display: flex; gap: 8px; flex-wrap: wrap; }
  input { flex: 1 1 160px; background: #050807; border: 1px solid rgba(255,255,255,0.14); border-radius: 8px; padding: 9px 10px; color: var(--text); font-size: 13px; }
  input:focus { outline: none; border-color: var(--green); }
  .err-inline { font-size: 11.5px; color: var(--err); }
</style>
</head>
<body>
  <div class="shell">
    <header>
      <div class="brand"><span class="dot"></span><span>ContextOS</span></div>
      <span class="status-pill">${connectedCount} OAuth · 18 Auto</span>
    </header>

    ${bannerHtml}

    <div class="hero">
      <h1>1-Tap Consumer Connections</h1>
      <p>Connect your accounts directly in Safari. Cards update automatically on your built-in Even G2 Dashboard Widget anywhere on cellular — Mac desktop helper is 100% optional.</p>
    </div>

    <div class="section-label">Zero-Setup Ambient (Always Active)</div>
    <div class="card connected">
      <div class="card-top">
        <div>
          <div class="card-title"><span>Ambient Intelligence</span><span class="pill on">AUTO ON</span></div>
          <div class="card-sub">Live on G2 now: <strong>${escapeHtml(params.activeCardTitle)}</strong> · No account required.</div>
        </div>
      </div>
      <div class="chips">
        <span class="chip">rain shift</span>
        <span class="chip">uv air quality</span>
        <span class="chip">sunset golden hour</span>
        <span class="chip">breaking news</span>
        <span class="chip">travel fx</span>
        <span class="chip">walk route</span>
        <span class="chip">focus shield</span>
        <span class="chip">low battery</span>
      </div>
    </div>

    <div class="section-label">Integrated T3 Code &amp; Live X / Twitter Feed</div>
    <div class="card ${params.t3Status?.connected ? 'connected' : ''}">
      <div class="card-top">
        <div>
          <div class="card-title"><span>T3 Code Agents (Built Directly into ContextOS)</span><span class="pill ${params.t3Status?.connected ? 'on' : ''}">${params.t3Status?.connected ? 'LIVE' : 'PAIR'}</span></div>
          <div class="card-sub">${
            params.t3Status?.connected
              ? `Connected to <strong>${escapeHtml(params.t3Status.serverLabel)}</strong> · ${params.t3Status.ask} waiting, ${params.t3Status.run} running. Browse threads, read 60Hz transcripts &amp; approve directly inside ContextOS.`
              : 'Auto-connects locally on a T3 machine, or paste any T3 server URL &amp; pairing code below.'
          }</div>
        </div>
      </div>
      <div class="cfg-row">
        <input id="t3OriginInput" type="url" placeholder="https://your-t3.example.com" value="${escapeHtml(params.t3Status?.origin ?? '')}" />
        <input id="t3CodeInput" placeholder="Pairing code (optional if local)" style="max-width:200px" />
        <button class="btn primary" onclick="pairT3()">Pair T3</button>
      </div>
    </div>

    <div class="card connected">
      <div class="card-top">
        <div>
          <div class="card-title"><span>Universal News, RSS &amp; X / Social Feed</span><span class="pill on">${activeFeedCount} FEEDS · ${totalFeedItems} LIVE · ${rotationMin}m</span></div>
          <div class="card-sub">Hook up <strong>anything</strong> — any RSS/Atom/JSON Feed URL, plain website/Substack/YouTube URL (auto-discovers RSS), X/Twitter (<code>@handle</code>, <code>x:search:query</code>, <code>x:list:id</code>), <code>topic:AI agents</code>, <code>bsky:handle</code>, <code>@user@mastodon.social</code>, <code>gh:owner/repo</code>, or <code>r/subreddit</code>. Rotates cleanly on your G2 Dashboard every ${rotationMin} min.</div>
        </div>
      </div>

      <div class="cfg-row" style="margin-top:4px;">
        <input id="feedAddInput" placeholder="Paste RSS/Atom/site/YouTube URL, @karpathy, topic:Even Realities, bsky:verge.bsky.social, gh:oven-sh/bun..." />
        <input id="feedAddLabel" placeholder="Badge (opt)" style="max-width:115px" />
        <button class="btn primary" onclick="addFeedSource()">+ Add Feed</button>
      </div>

      <div class="cfg-label">1-Tap Starter Packs:</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        ${presetsHtml}
      </div>

      <div style="display:flex;flex-direction:column;gap:8px;margin-top:4px;max-height:320px;overflow-y:auto;padding-right:4px;">
        ${feedRowsHtml || '<div class="card-sub">No feeds configured yet — add any RSS URL, X handle, or starter pack above.</div>'}
      </div>

      <div class="cfg-panel" style="margin-top:4px;">
        <div class="cfg-label"><strong>X / Twitter &amp; 5-Min Rotation Settings</strong> — Works with X API v2 Bearer Token, self-hosted RSSHub, rss.app/OpenRSS URLs (paste above), or webhook push to <code>POST ${escapeHtml(params.publicBaseUrl)}/api/webhooks/x</code> or <code>/api/webhooks/feed</code>.</div>
        <div class="cfg-row">
          <input id="feedXBearer" type="password" placeholder="${uFeed?.config.hasXBearerToken ? 'X API v2 Bearer Token saved (leave blank to keep)' : 'Optional: X API v2 Bearer Token (powers @handles, search, lists)'}" />
        </div>
        <div class="cfg-row">
          <input id="feedRssHub" type="url" placeholder="Optional: RSSHub base URL (e.g. https://rsshub.example.com)" value="${escapeHtml(uFeed?.config.rssHubBaseUrl ?? '')}" />
          <input id="feedRotMin" type="number" min="1" max="60" placeholder="Rotate (min)" value="${rotationMin}" style="max-width:105px" title="Widget headline rotation interval (minutes)" />
          <input id="feedRefMin" type="number" min="1" max="60" placeholder="Refresh (min)" value="${refreshMin}" style="max-width:110px" title="Feed fetch refresh interval (minutes)" />
          <button class="btn primary" onclick="saveFeedSettings()">Save Settings</button>
        </div>
        <details style="margin-top:4px;">
          <summary class="cfg-label" style="cursor:pointer;">Bulk Import OPML (Feedly / NetNewsWire / Reeder / Inoreader)</summary>
          <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px;">
            <textarea id="feedOpmlInput" rows="3" placeholder="Paste OPML XML here..." style="width:100%;background:#050807;border:1px solid rgba(255,255,255,0.14);border-radius:8px;padding:8px;color:var(--text);font-family:ui-monospace,monospace;font-size:12px;"></textarea>
            <div><button class="btn ghost" onclick="importOpml()">Import OPML Feeds</button></div>
          </div>
        </details>
      </div>
    </div>

    <div class="section-label">1-Tap Account Connections (Works Anywhere on Cellular)</div>
    ${oauthCardsHtml}

    <div class="section-label">Instant Calendar &amp; Travel Feeds (Zero OAuth Needed)</div>
    <div class="card ${params.icsUrl ? 'connected' : ''}">
      <div class="card-top">
        <div>
          <div class="card-title"><span>iCloud / Google / Outlook Calendar (.ics)</span><span class="pill ${params.icsUrl ? 'on' : ''}">${params.icsUrl ? 'SYNCED' : 'OPTIONAL'}</span></div>
          <div class="card-sub">Paste any private iCalendar (.ics / webcal://) URL for instant meeting, RSVP &amp; birthday cards.</div>
        </div>
      </div>
      <div class="cfg-row">
        <input id="icsUrlInput" type="url" placeholder="https://calendar.google.com/calendar/ical/.../basic.ics" value="${escapeHtml(params.icsUrl ?? '')}" />
        <button class="btn primary" onclick="saveIcsUrl()">Save Feed</button>
      </div>
    </div>

    <div class="card ${params.fxPair ? 'connected' : ''}">
      <div class="card-top">
        <div>
          <div class="card-title"><span>Travel Currency Watch</span><span class="pill ${params.fxPair ? 'on' : ''}">${params.fxPair ? escapeHtml(`${params.fxPair.base}/${params.fxPair.quote}`) : 'AUTO'}</span></div>
          <div class="card-sub">Zero-key live ECB rates via Frankfurter. Set a pair when travelling abroad.</div>
        </div>
      </div>
      <div class="cfg-row">
        <input id="fxBase" placeholder="Base (e.g. AUD)" value="${escapeHtml(params.fxPair?.base ?? 'AUD')}" style="max-width:120px" />
        <input id="fxQuote" placeholder="Quote (e.g. JPY)" value="${escapeHtml(params.fxPair?.quote ?? 'JPY')}" style="max-width:120px" />
        <button class="btn primary" onclick="saveFxPair()">Set FX Pair</button>
      </div>
    </div>

    <div class="section-label">Optional Mac Power-User Customization</div>
    <div class="card ${params.desktopHostName ? 'connected' : ''}">
      <div class="card-top">
        <div>
          <div class="card-title"><span>Mac Desktop Agent</span><span class="pill ${params.desktopHostName ? 'on' : ''}">${params.desktopHostName ? 'ONLINE' : 'OPTIONAL'}</span></div>
          <div class="card-sub">${
            params.desktopHostName
              ? `Connected to ${escapeHtml(params.desktopHostName)} — adds local YouTube Music art, Voice-to-Cursor dictation, and optional --watch-notifications mirroring.`
              : 'Not required! Run only if you want local Mac YouTube Music controls, Voice-to-Cursor dictation, or Mac/iPhone Mirroring notifications.'
          }</div>
        </div>
      </div>
    </div>

    <div class="section-label">Plug-and-Play Integration Pool (${INTEGRATION_CATALOG.length} Services)</div>
    <div class="card">
      <div class="card-top">
        <div>
          <div class="card-title"><span>HomeLab, UniFi, DevOps &amp; Consumer Webhooks</span><span class="pill on">${INTEGRATION_CATALOG.length} READY</span></div>
          <div class="card-sub">Point any service below at its native ContextOS webhook URL — no custom glue scripts needed.</div>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;max-height:380px;overflow-y:auto;padding-right:4px;">
        ${INTEGRATION_CATALOG.filter((item: IntegrationCatalogEntry) => Boolean(item.webhookPath))
          .map(
            (item: IntegrationCatalogEntry) => `
          <div style="border-top:1px solid rgba(255,255,255,0.06);padding-top:8px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <strong style="font-size:13px;">${escapeHtml(item.name)}</strong>
              <span class="pill">${escapeHtml(item.category.replace(/_/g, ' '))}</span>
            </div>
            <div class="card-sub" style="margin-top:2px;">${escapeHtml(item.setupSummary)}</div>
            <div class="cfg-label" style="margin-top:3px;"><code>POST ${escapeHtml(params.publicBaseUrl)}${escapeHtml(item.webhookPath ?? '')}</code></div>
          </div>`,
          )
          .join('')}
      </div>
    </div>
  </div>

  <script>
    function toggleConfig(id) {
      const el = document.getElementById('cfg-' + id);
      if (el) el.style.display = el.style.display === 'none' ? 'flex' : 'none';
    }
    async function saveOAuthApp(provider) {
      const clientId = (document.getElementById('cid-' + provider)?.value || '').trim();
      const clientSecret = (document.getElementById('csec-' + provider)?.value || '').trim();
      if (!clientId) return alert('Enter a Client ID first');
      const res = await fetch('/api/connectors/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, clientId, clientSecret: clientSecret || undefined })
      });
      const data = await res.json();
      if (data.ok && data.connectUrl) {
        window.location.href = data.connectUrl;
      } else {
        window.location.reload();
      }
    }
    async function saveDirectToken(provider) {
      const accessToken = (document.getElementById('tok-' + provider)?.value || '').trim();
      if (!accessToken) return alert('Paste a token first');
      await fetch('/api/connectors/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, accessToken })
      });
      window.location.reload();
    }
    async function disconnectProvider(provider) {
      await fetch('/api/connectors/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider })
      });
      window.location.reload();
    }
    async function saveIcsUrl() {
      const url = (document.getElementById('icsUrlInput')?.value || '').trim();
      await fetch('/api/connectors/ics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url })
      });
      window.location.reload();
    }
    async function saveFxPair() {
      const base = (document.getElementById('fxBase')?.value || 'AUD').trim().toUpperCase();
      const quote = (document.getElementById('fxQuote')?.value || 'JPY').trim().toUpperCase();
      await fetch('/api/connectors/fx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base, quote })
      });
      window.location.reload();
    }
    async function pairT3() {
      const origin = (document.getElementById('t3OriginInput')?.value || '').trim();
      const code = (document.getElementById('t3CodeInput')?.value || '').trim();
      if (!origin || !code) return alert('Enter both your T3 server URL and pairing code');
      const res = await fetch('/api/t3/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin, code })
      });
      const data = await res.json();
      if (!data.ok) return alert(data.error || 'T3 pairing failed');
      window.location.reload();
    }
    async function addFeedSource() {
      const input = (document.getElementById('feedAddInput')?.value || '').trim();
      const label = (document.getElementById('feedAddLabel')?.value || '').trim();
      if (!input) return alert('Paste any RSS URL, website, YouTube channel, @xhandle, topic:..., bsky:..., or gh:owner/repo');
      const res = await fetch('/api/feeds/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input, label: label || undefined })
      });
      const data = await res.json();
      if (!data.ok) return alert(data.error || 'Could not add feed');
      window.location.reload();
    }
    async function toggleFeedSource(id) {
      await fetch('/api/feeds/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
      });
      window.location.reload();
    }
    async function removeFeedSource(id) {
      await fetch('/api/feeds/' + encodeURIComponent(id), { method: 'DELETE' });
      window.location.reload();
    }
    async function applyFeedPreset(presetId) {
      const res = await fetch('/api/feeds/preset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ presetId })
      });
      const data = await res.json();
      if (!data.ok) return alert(data.error || 'Could not apply starter pack');
      window.location.reload();
    }
    async function saveFeedSettings() {
      const xBearerToken = (document.getElementById('feedXBearer')?.value || '').trim();
      const rssHubBaseUrl = (document.getElementById('feedRssHub')?.value || '').trim();
      const rotationMinutes = Number(document.getElementById('feedRotMin')?.value || 5);
      const refreshMinutes = Number(document.getElementById('feedRefMin')?.value || 5);
      const payload = { rssHubBaseUrl, rotationMinutes, refreshMinutes };
      if (xBearerToken) payload.xBearerToken = xBearerToken;
      const res = await fetch('/api/feeds/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!data.ok) return alert(data.error || 'Could not save feed settings');
      window.location.reload();
    }
    async function importOpml() {
      const opml = (document.getElementById('feedOpmlInput')?.value || '').trim();
      if (!opml) return alert('Paste OPML XML first');
      const res = await fetch('/api/feeds/opml', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ opml })
      });
      const data = await res.json();
      if (!data.ok) return alert(data.error || 'Could not import OPML');
      window.location.reload();
    }
  </script>
</body>
</html>`;
}
