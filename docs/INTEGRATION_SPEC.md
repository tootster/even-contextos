# Even ContextOS — External App & Ecosystem Integration Spec

ContextOS Relay (`packages/relay`) exposes clean, stable HTTP + JSON APIs so other Even Hub smart-glasses apps (such as [`t3-g2`](https://github.com/tootster/t3-g2)), home-automation hubs (Home Assistant, n8n, Node-RED), mobile shortcuts (iOS Shortcuts, Tasker), and agent orchestrators can share **interruptibility awareness**, **50-card context classification**, **universal 5-minute feeds**, and **T3 Code agent state**.

---

## Authentication Model

- **Loopback (`127.0.0.1` / `::1`):** Trusted for local sibling processes on the same machine (for example, `GET /api/policy/interrupt` from a co-located Even Hub bridge).
- **Remote HTTPS / Tailscale clients:** When the Relay is started with `--token <secret>` (`CONTEXTOS_AUTH_TOKEN`), pass `Authorization: Bearer <token>` on requests (and `--control-token` / `CONTEXTOS_CONTROL_TOKEN` for privileged mutations if configured separately).
- **IP Allowlist:** Optional `--allow-ips <ip1,ip2>` (`CONTEXTOS_ALLOW_IPS`) restricts non-public endpoints to trusted reverse proxies or Tailscale peers.

---

## 1. Shared Interruption Gate (`GET /api/policy/interrupt`)

Before popping a card, toast, or Even OS 2.5.0 widget notification onto a wearer's lenses, external Even Hub apps can query ContextOS's live **Interruptibility $I(t)$ & Safety Gate**.

### Request

```http
GET /api/policy/interrupt?category=agent_alert&urgency=normal
```

| Query Param | Values | Default | Description |
|---|---|---|---|
| `category` | Any string (e.g. `agent_alert`, `incoming_message`, `ci_failure`, `feed`) | `agent_alert` | Caller-defined event category for logging/auditing. |
| `urgency` | `critical` \| `high` \| `normal` \| `low` | `normal` | Event urgency tier. `critical` always bypasses soft suppression; `low` defers during `DEEP_WORK`; `normal`/`low` defer during `IN_MEETING` or `IN_CONVERSATION`; `SLEEPING` and `DRIVING` suppress all non-critical alerts. |

### Response (`200 OK`, `Cache-Control: no-store`)

```json
{
  "allow": false,
  "deferSec": 180,
  "situation": "IN_CONVERSATION",
  "confidence": 0.92,
  "interruptibility": 0.3,
  "reason": "Deferring normal alert during IN_CONVERSATION"
}
```

| Field | Type | Description |
|---|---|---|
| `allow` | `boolean` | `true` if safe and socially appropriate to surface on the G2 lenses now. |
| `deferSec` | `number` | Suggested backoff in seconds before re-checking (`0` when `allow: true`). |
| `situation` | `string` | Current dominant state from the 14-state HSMM (`DEEP_WORK`, `IN_MEETING`, `IN_CONVERSATION`, `OUTDOOR_WALK`, `DRIVING`, `SLEEPING`, etc.). |
| `confidence` | `number` | Posterior confidence (`0.00`–`1.00`). |
| `interruptibility` | `number` | Continuous interruptibility score $I(t) \in [0.05, 0.85]$. |
| `reason` | `string` | Human-readable audit explanation. |

### Example (`t3-g2` / Agent Bridge)

```bash
curl -s "http://127.0.0.1:8787/api/policy/interrupt?category=t3_approval&urgency=high"
```

---

## 2. Universal 50-Card Intake Classifier (`POST /api/context/intake`)

Send **any** loosely structured event from iOS Shortcuts, Home Assistant, UniFi Protect, n8n, Zapier, or custom scripts. ContextOS automatically classifies it into the best matching card out of all **50 built-in context cards**, evaluates it against the live ranked deck + $I(t)$ gate, updates the Even OS 2.5.0 Dashboard Widget, and optionally queues a push notification.

### Inspect the Full 50-Card Catalog

```http
GET /api/context/cards
```

Returns `{ total: 50, winner, rankedDeck, interruptibility, activeEventIds, catalog }`.

### Push an Event

```http
POST /api/context/intake
Content-Type: application/json
```

```json
{
  "app": "UniFi Protect",
  "title": "Front Door",
  "body": "Person detected at porch camera",
  "urgency": "high"
}
```

Optional explicit override fields: `cardId` (any valid card ID from `GET /api/context/cards`), `ttlSec`, `sender`, `handle`, `channel`, and arbitrary `payload` metadata.

### Response (`200 OK`)

```json
{
  "ok": true,
  "classified": {
    "cardId": "smart_doorbell",
    "ttlMs": 180000,
    "payload": {
      "app": "UniFi Protect",
      "title": "Front Door",
      "body": "Person detected at porch camera"
    }
  },
  "winner": {
    "id": "smart_doorbell",
    "title": "Front Door",
    "score": 0.94
  },
  "notifyQueued": true,
  "widget": {
    "tileLeft": "<base64-84x84-png>",
    "leftMeta": "...",
    "tileRight": "<base64-84x84-png>",
    "rightMeta": "...",
    "activeDetails": "...",
    "newsFeed": "...",
    "wideStatus": "...",
    "wideBody": "..."
  }
}
```

### Native 42-Service Webhook Pool

ContextOS also exposes zero-glue native parsers at `POST /api/webhooks/<provider>` (inspect all 42 supported integrations via `GET /api/integrations`), covering UniFi Protect/Network, Home Assistant, Frigate, Ring/Matter, GitHub, GitLab/Forgejo, Keep AIOps, Alertmanager, Grafana, Uptime Kuma, Proxmox, Sentry, Slack, Discord, PagerDuty, Linear, Jira, Stripe, Flights/Delivery, and more.

---

## 3. Universal Feed & X / Social Webhooks & API

ContextOS includes a **Plug-Anything 5-Minute Feed Engine** supporting RSS 2.0, Atom 1.0, JSON Feed 1.1, HTML auto-discovery (blogs, Substack, YouTube channels), X/Twitter (API v2 Bearer Token, RSSHub, or push webhook), Bluesky, Mastodon, Google News `topic:` queries, GitHub Releases (`gh:owner/repo`), Reddit (`r/subreddit`), and OPML import.

### Manage Feeds Programmatically (`/api/feeds/*`)

| Endpoint | Method | Body / Query | Description |
|---|---|---|---|
| `/api/feeds` | `GET` | `?refresh=1` (optional) | Returns `{ ok, config, presets, snapshot }` with per-source health and latest normalized items. |
| `/api/feeds/add` | `POST` | `{ "input": "https://example.com/feed.xml", "label": "Blog", "category": "tech" }` | Smart-builds & auto-discovers RSS/Atom/YouTube/X/Bluesky/Mastodon/GitHub/Topic sources. |
| `/api/feeds/toggle` | `POST` | `{ "id": "src_id", "enabled": true }` | Enable or pause a feed source. |
| `/api/feeds/:id` | `DELETE` | — | Remove a feed source. |
| `/api/feeds/settings` | `POST` | `{ "refreshMinutes": 5, "rotationMinutes": 5, "xBearerToken": "...", "rssHubBaseUrl": "https://..." }` | Tune refresh/rotation cadence (1–60m) and optional X / RSSHub settings. |
| `/api/feeds/preset` | `POST` | `{ "presetId": "ai_tech" }` | Apply a 1-tap starter pack (see `presets` from `GET /api/feeds`). |
| `/api/feeds/opml` | `POST` | `{ "opml": "<opml>...</opml>" }` | Bulk-import up to 25 RSS/Atom feeds from OPML XML. |

### Push Custom Feed Items (`POST /api/webhooks/feed`)

Push any custom breaking headline, newsletter digest, or automation output from n8n, IFTTT, Zapier, or Shortcuts directly into the 5-minute G2 Dashboard Widget & 60Hz Reader:

```http
POST /api/webhooks/feed
Content-Type: application/json
```

```json
{
  "source": "Verge",
  "title": "Even Realities G2 unlocks custom RSS, Atom & X live feeds",
  "summary": "Users can stream any RSS feed, YouTube channel, or X handle directly onto the waveguide.",
  "url": "https://example.com/article",
  "category": "tech"
}
```

### Push Live X / Twitter Posts (`POST /api/webhooks/x`)

Also aliased at `POST /api/webhooks/twitter` — ideal when pushing filtered tweets from IFTTT, Zapier, or n8n without needing an X API v2 developer plan:

```http
POST /api/webhooks/x
Content-Type: application/json
```

```json
{
  "author": "Andrej Karpathy",
  "handle": "@karpathy",
  "text": "Tiny local models are finally feeling instant on-device."
}
```

Returns `{ ok: true, post, widget }` and broadcasts live updates over WebSocket to connected G2 clients.

---

## 4. T3 Code Summary & Native Bridge Contract

ContextOS integrates with T3 Code in two complementary ways:

### A. Lightweight Summary Feed (`/g2/summary`)

Start the Relay with `--t3-summary-url http://127.0.0.1:8796/g2/summary` (or `CONTEXTOS_T3_SUMMARY_URL`) to consume the compact summary contract exposed by [`t3-g2`](https://github.com/tootster/t3-g2) or compatible agent bridges:

```json
{
  "ask": 1,
  "run": 2,
  "fresh": 1,
  "failed": 0,
  "line": "1 need you · 2 active",
  "needs": [
    {
      "title": "Deploy Relay v2.3",
      "wants": "Approve build & promote beta?"
    }
  ],
  "asOf": "2026-12-16T12:00:00.000Z"
}
```

### B. Full Native T3 Bridge (`/api/t3/*`)

ContextOS Relay also includes `T3NativeBridge` (`packages/relay/src/t3Bridge.ts`), which auto-discovers a local T3 Code server (`http://127.0.0.1:3773`) or pairs with any remote T3 server via OAuth pairing code — powering the integrated 60Hz T3 Transcript Reader and R1 Ring actions directly inside ContextOS:

| Endpoint | Method | Body | Description |
|---|---|---|---|
| `/api/t3/threads` | `GET` | `?refresh=1` (opt) | Returns `T3BridgeSnapshot`: `{ connected, canOperate, origin, serverLabel, counts, threads, recentlyCompleted, usage, fetchedAtMs }`. |
| `/api/t3/pair` | `POST` | `{ "origin": "https://your-t3.example.com", "code": "PAIR-CODE" }` | Pair Relay with a remote T3 server using a pairing code. |
| `/api/t3/pair` | `DELETE` | — | Disconnect paired T3 credentials. |
| `/api/t3/threads/:id` | `GET` | — | Fetch full `T3ThreadDetail` (`thread`, `messages`, `pending` approval/question prompt, `activeStep`, `readerText`). |
| `/api/t3/threads/:id/respond` | `POST` | `{ "requestId": "...", "decision": "accept" }` or `{ "requestId": "...", "answers": { ... } }` | Approve/reject a pending runtime permission or answer an agent question from the G2 glasses. |
| `/api/t3/threads/:id/message` | `POST` | `{ "text": "Focus on test coverage next." }` | Send a quick-steer message to an active thread. |
| `/api/t3/threads/:id/stop` | `POST` | `{}` | Stop an active running thread. |
| `/api/t3/threads/:id/settle` | `POST` | `{}` | Mark a finished thread settled/acknowledged. |

---

## 5. Even OS 2.5.0 Dashboard Widget Endpoints

The bundled widget manifest (`packages/g2-hud-plugin/public/widget/manifest.json`) binds directly to two Relay endpoints:

- **`GET /api/widget/data`**: Returns `tileLeft` (`84×84` 4-bit PNG base64), `leftMeta`, `tileRight` (`84×84` 4-bit PNG base64), `rightMeta`, `activeDetails`, `newsFeed`, `wideStatus`, and `wideBody`.
- **`POST /api/widget/notify`**: Polled by Even OS (`interval: 60s`). Returns `{ "notification": { "available": false } }` or `{ "notification": { "available": true, "id": "...", "title": "...", "description": "..." } }` after passing ContextOS's $I(t)$ gate and per-recipient deduplication.
