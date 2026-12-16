# Privacy Policy — Even ContextOS

**Effective Date:** December 2026  
**Project:** Even ContextOS (`io.github.tootster.contextos`)  
**Repository:** https://github.com/tootster/even-contextos

Even ContextOS is a **local-first, self-hosted, open-source** ambient operating layer for Even Realities G2 smart glasses and the Even R1 ring. Your personal context, habits, feeds, and credentials stay strictly under your own control.

---

## 1. Zero Third-Party Telemetry or Analytics

- Even ContextOS collects **zero** analytics, crash telemetry, advertising identifiers, or behavioral tracking data.
- There is **no** central ContextOS cloud service operated by the maintainers. When you connect the Even Hub G2 plugin or Dashboard Widget, it communicates exclusively with the **ContextOS Relay URL you configure** (or runs completely offline in Standalone Mode).

---

## 2. Permissions & How They Are Used

Even ContextOS requests only the permissions strictly required for optional glasses features:

| Permission | Purpose | When Active |
|---|---|---|
| **Network (`network`)** | Connects the G2 plugin and Even OS 2.5.0 Dashboard Widget to **your own** self-hosted ContextOS Relay (HTTPS / WSS) for live context cards, music controls, T3 Code threads, and 5-minute RSS/X feeds. | Only when a Relay URL is configured and reachable. |
| **Location (`location`)** | Provides local weather/rain alerts, walking navigation cards, and on-device place arrival detection when running standalone on G2. | Only when enabled on-device; coordinates are never sent to maintainers or third-party ad networks. Weather queries (when enabled on your Relay) send rounded coordinates only to Open-Meteo (`api.open-meteo.com`). |
| **G2 Microphone (`g2-microphone`)** | Powers optional hands-free voice replies and live G2 4-mic dictation to your own desktop cursor. | **Explicit user action only** (e.g., tapping Voice Reply or Dictate to Mac). Strictly bounded by an automatic 90-second battery/privacy watchdog that unconditionally closes the mic (`audioControl(false)`) on completion, timeout, disconnect, or unworn state. Audio is never recorded to third-party servers. |

---

## 3. OAuth Tokens, Webhooks & Local Storage

- Any optional OAuth tokens (e.g., Spotify, Google Calendar/Gmail, GitHub, Slack), X/Twitter bearer tokens, custom RSS/OPML subscriptions, or T3 Code pairing credentials that you configure through your Relay's `/connect` portal are stored **exclusively on the machine running your own Relay** (for example `~/.config/contextos/connectors.json`, with restrictive filesystem permissions).
- The G2 HUD plugin stores only your Relay URL, optional pair token, and UI/calibration preferences in local WebView / Even Hub storage (`getStorage` / `localStorage`).
- All 50-card personalization state (14-state situation model, place graph, and 24-dim bandit weights) is stored locally on your own Relay/device (`state.json`) and never leaves your infrastructure.

---

## 4. External Services Contacted by Your Self-Hosted Relay

Depending on which optional features **you** explicitly enable on your self-hosted Relay, your Relay server may fetch public or authenticated data directly from:

- **Open-Meteo** (weather / rain / UV / sunset) and **Frankfurter** (travel FX rates) — zero-account public APIs.
- **Feed sources you subscribe to** — RSS 2.0, Atom, JSON Feed, Bluesky, Mastodon, YouTube RSS, GitHub Releases, Google News RSS, or X API v2 / RSSHub if configured.
- **OAuth & webhook providers you connect** — Spotify, Google, GitHub, Slack, T3 Code, Home Assistant, UniFi, or any custom webhook you point at your Relay.

No data is ever proxied through servers owned by the Even ContextOS authors.

---

## 5. Data Deletion & Revocation

You have 100% control over all stored data at any time:

- **Disconnect an account:** Open `<your-relay>/connect` and click **Disconnect** (or call `POST /api/connectors/disconnect`), which immediately deletes stored credentials from your Relay.
- **Erase all learned behavior & config:** Delete `state.json`, `connectors.json`, and `t3-credential.json` from your Relay host, and clear app settings inside the Even Hub plugin.
- **Revoke hardware permissions:** Disable `location` or `g2-microphone` anytime in the Even Realities mobile app or iOS/Android system settings.

---

## 6. Contact

For privacy questions or security reports regarding the open-source codebase, please open an issue at:  
https://github.com/tootster/even-contextos/issues
