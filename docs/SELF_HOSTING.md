# Self-Hosting & Packaging Guide — Even ContextOS

Run your own private **ContextOS Relay** on a Mac, Linux server, Raspberry Pi, or cloud VPS in ~5 minutes, connect your accounts and feeds through the built-in `/connect` portal, and pack a clean personal `.ehpk` bundle for Even Realities G2 without ever modifying committed files.

---

## Prerequisites

- **Node.js 20+** (Node 22 LTS recommended) & `npm`
- **HTTPS domain** reachable from your phone (Even Realities App requires HTTPS/WSS for Dashboard Widgets and network whitelist permissions):
  - **Easiest:** [Tailscale Funnel](https://tailscale.com/kb/1223/funnel) (`https://<machine>.<tailnet>.ts.net` — zero port forwarding, automatic TLS, already matched by the public `app.json` wildcard `https://*.ts.net`!)
  - **Custom domain:** Caddy or Nginx reverse proxy with Let's Encrypt TLS (e.g., `https://contextos.example.com`)

---

## 1. Clone, Install & Build

```bash
git clone https://github.com/tootster/even-contextos.git
cd even-contextos
npm install
npm run build
```

Verify the full test suite passes:

```bash
npx vitest run
```

---

## 2. Start ContextOS Relay

Run the Relay on port `8787` (adjust `--public-url`, `--lat`/`--lon` for zero-account Open-Meteo rain radar, and `--token` if exposing publicly):

```bash
node packages/relay/dist/cli.js \
  --host 0.0.0.0 \
  --port 8787 \
  --public-url https://your-relay.example.com \
  --state ~/.config/contextos/state.json \
  --connectors-path ~/.config/contextos/connectors.json \
  --lat 37.7749 \
  --lon -122.4194
```

### Common CLI Flags & Environment Variables

| Flag | Env Var | Purpose |
|---|---|---|
| `--port` | `PORT` / `CONTEXTOS_RELAY_PORT` | HTTP + WebSocket listen port (default `8787`). |
| `--host` | `HOST` | Bind interface (default `0.0.0.0`). |
| `--public-url` | `CONTEXTOS_PUBLIC_URL` | External HTTPS origin used for OAuth redirect URIs & `/connect` display. |
| `--token` | `CONTEXTOS_AUTH_TOKEN` | Bearer token for remote clients (optional if protected by private Tailnet/proxy). |
| `--control-token` | `CONTEXTOS_CONTROL_TOKEN` | Separate higher-privilege token for mutation endpoints (optional). |
| `--allow-ips` | `CONTEXTOS_ALLOW_IPS` | Comma-separated IP allowlist (e.g. `127.0.0.1,::1`). |
| `--state` | `CONTEXTOS_STATE_PATH` | Persist 14-state HSMM, Place Graph & Bandit weights across restarts. |
| `--connectors-path` | `CONTEXTOS_CONNECTORS_PATH` | Persist OAuth tokens, feeds, and connector config (default `~/.config/contextos/connectors.json`). |
| `--t3-summary-url` | `CONTEXTOS_T3_SUMMARY_URL` | Optional `/g2/summary` bridge URL (e.g. `http://127.0.0.1:8796/g2/summary`). |
| `--lat` / `--lon` | `CONTEXTOS_LAT` / `CONTEXTOS_LON` | Default coordinates for zero-config Open-Meteo weather, rain ETA, UV & sunset cards. |

Verify it's healthy:

```bash
curl -s http://127.0.0.1:8787/health
```

---

## 3. Expose Over HTTPS

### Option A: Tailscale Funnel (Fastest — Zero Config TLS)

```bash
tailscale funnel --bg 8787
```

Your Relay is now live at `https://<your-machine>.<your-tailnet>.ts.net` (with automatic WebSocket support for `wss://`). Pass that URL to `--public-url`.

### Option B: Caddy (Automatic Let's Encrypt on Custom Domain)

```caddyfile
contextos.example.com {
    reverse_proxy 127.0.0.1:8787
}
```

### Option C: Nginx (WebSocket + HTTPS Proxy)

```nginx
server {
    listen 443 ssl http2;
    server_name contextos.example.com;

    # ssl_certificate / ssl_certificate_key managed by Certbot

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

---

## 4. Connect Accounts, T3 Code & Universal Feeds (`/connect`)

Open `https://your-relay.example.com/connect` in Safari or Chrome on your phone or laptop:

1. **Zero-Setup Ambient** is already live (Rain ETA, UV, Golden Hour, Breaking News, Travel FX, Focus Shield).
2. **T3 Code Agents:** Auto-discovers a local `t3` server (`127.0.0.1:3773`), or paste any remote T3 URL + pairing code to enable integrated 60Hz transcript reading and 1-tap approvals.
3. **Universal News, RSS & X / Social Feeds:**
   - Paste **any** RSS 2.0, Atom, JSON Feed, website/blog, Substack, or YouTube channel URL (auto-discovers the feed).
   - Add `@handle`, `x:search:query`, `x:list:id` (configure an optional X API v2 Bearer Token, RSSHub URL, or push tweets via `POST /api/webhooks/x`).
   - Add `topic:Even Realities`, `bsky:handle.bsky.social`, `@user@mastodon.social`, `gh:owner/repo`, `r/subreddit`, 1-tap Starter Packs, or bulk-import OPML.
   - Feeds rotate cleanly on your Even OS 2.5.0 Dashboard Widget and Home dock every **5 minutes** (configurable 1–60m).
4. **1-Tap OAuth Connectors:** Optionally connect Spotify (PKCE adaptive poller), Google Calendar/Gmail, GitHub, or Slack.

---

## 5. Pack Public vs. Personal `.ehpk` Builds

ContextOS uses `scripts/pack.mjs` so you can build a personalized `.ehpk` with your own Even Hub `package_id`, network `whitelist`, default Relay URL, and Dashboard Widget endpoints **without ever modifying tracked git files**.

### Public Build (Default `*.ts.net` Whitelist)

```bash
node scripts/pack.mjs
# or: npm run pack:ehpk
```

Outputs `packages/g2-hud-plugin/build/even-contextos.ehpk` (gitignored) using the committed `packages/g2-hud-plugin/app.json` (`io.github.tootster.contextos`).

### Personal / Self-Hosted Build (`--personal`)

1. Create a local, **gitignored** `.env.personal.local` in the repository root:

   ```env
   CONTEXTOS_PACKAGE_ID=com.example.contextos
   CONTEXTOS_RELAY_URL=https://contextos.example.com
   # Optional comma-separated additional whitelist origins:
   # CONTEXTOS_EXTRA_WHITELIST=https://your-t3.example.com
   ```

2. Pack your personal `.ehpk`:

   ```bash
   node scripts/pack.mjs --personal
   # or: npm run pack:ehpk:personal
   ```

   `scripts/pack.mjs --personal`:
   - Compiles `@contextos/g2-hud-plugin` with `VITE_CONTEXTOS_RELAY_URL` injected into the bundle.
   - Stages a temporary personal `build/app.json` (with your `package_id` and derived `https://` + `wss://` whitelist) and patches the staged `widget/manifest.json` endpoints (`data.endpoint` & `notify.endpoint`).
   - Packs `packages/g2-hud-plugin/build/even-contextos.ehpk` via `@evenrealities/evenhub-cli@0.3.1` and cleans up temporary staging files.
   - Leaves `git status` **100% clean**!

3. Upload `packages/g2-hud-plugin/build/even-contextos.ehpk` to the Even Hub Developer Portal (or sideload via Even Hub CLI), then enable the **ContextOS** widget in **Even App → Dashboard → Add Widget**.

---

## 6. Optional: Mac Continuity & G2 4-Mic Dictation

To add automatic Mac frontmost-app detection, desk call detection (Zoom/Meet/Slack), universal macOS Now Playing controls, and **1-click G2 4-Mic → Mac cursor dictation**:

```bash
node packages/desktop-agent/dist/cli.js \
  --relay ws://127.0.0.1:8787/ws \
  --host-name "MacBook Pro"
```

Pass `--relay wss://your-relay.example.com/ws --token <token>` if the Relay runs on a different host.

---

## 7. Optional: Interactive G2 Lens Studio & iOS 26 Companion

- **Browser Optical Simulator (`576×288` + R1 Ring + Live Eval Runner):**
  ```bash
  npm run dev:studio
  ```
- **Native iOS 26 Companion (`Swift 6`, CoreMotion/CoreLocation/EventKit, ANCS `<1s` notifications):**
  ```bash
  open packages/ios-companion/ContextOS.xcodeproj
  ```
