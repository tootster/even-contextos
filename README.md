# Even ContextOS

**Ambient Context-Aware Operating Layer, Native Even OS 2.5.0+ Dashboard Widget & Universal Feed Hub for Even Realities G2 Smart Glasses + Even R1 Ring**

[![License: MIT](https://img.shields.io/badge/License-MIT-00C848.svg)](LICENSE)
[![PRs & Agents Welcome](https://img.shields.io/badge/PRs_%26_Agents-Welcome-00FF5A?labelColor=070a08)](CONTRIBUTING.md)
[![Even Hub SDK](https://img.shields.io/badge/Even_Hub_SDK-0.0.16-00FF5A?labelColor=070a08)](packages/g2-hud-plugin/app.json)
[![Even OS](https://img.shields.io/badge/Even_OS-2.5.0%2B_Widget-00FF5A?labelColor=070a08)](packages/g2-hud-plugin/public/widget/manifest.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6.svg)](tsconfig.base.json)
[![5-Stage Evals](https://img.shields.io/badge/5--Stage_Evals-100%25_PASS-00C848.svg)](docs/EVAL-SCORECARD.md)

<p align="center">
  <img src="docs/images/home-bento.png" alt="ContextOS Home on Even Realities G2 — 576x288 Optical Icon Bento and 60Hz Native List" width="100%" />
</p>

---

## Why ContextOS?

Smart glasses fail when they behave like a tiny phone app launcher strapped to your face. On the Even Realities G2 additive green micro-LED waveguides, **black emits zero light** — your vision should stay crystal-clear until a moment genuinely deserves 3 seconds of your attention.

**Even ContextOS** lives **inside** Even's built-in ecosystem instead of fighting it:
- **Silence is the default:** A borderless transparent idle state (`' '`) plus strict safety & social etiquette locks (driving, active calls, face-to-face conversation, unworn/in-case) keep your lenses completely calm.
- **Native Even OS 2.5.0+ Dashboard Widget:** Surfaces your active T3 Code agents, Now Playing track, rain ETA, smart-home alerts, and 5-minute RSS/X feeds right inside Even's built-in Look-Up Dashboard — zero app switching.
- **One-gesture R1 Ring control:** Scroll at hardware 60Hz, tap to execute the primary action (*approve agent, skip track, open full reader*), or double-tap to vanish back to clear glass.
- **100% local-first & self-hosted:** Zero third-party cloud, zero telemetry, and a clean `--personal` `.ehpk` packager so your Relay URL and package ID never touch git.

---

## Visual Showcase

### Even OS 2.5.0+ Built-In Dashboard Widget (`352×288` Card & `576×288` Expanded)

<p align="center">
  <img src="docs/images/dashboard-widget.png" alt="Even OS 2.5.0 Native Dashboard Widget — 352x288 Card and 576x288 Expanded with 84x84 Optical Icons" width="100%" />
</p>

### Integrated 60Hz Native T3 Code Transcript & Universal RSS / X Readers

<p align="center">
  <img src="docs/images/readers-and-t3.png" alt="Integrated 60Hz Native T3 Code Agent Transcript Reader and Universal RSS, News, Bluesky and X Feed Reader" width="100%" />
</p>

---

## Core Features

### 1. 50-Card Context Engine + Personalized Hybrid Bandit (`@contextos/core`)
- **50 bespoke context cards** spanning productivity, coding agents, music/media, transit/navigation, weather/rain radar, smart home, devops/homelab, calendar, messaging, finance/travel FX, and health — each with pixel-art iconography and priority scoring.
- **14-State Latent Situation HSMM** + **10 asymmetric hysteresis gates** (`OUTDOOR_WALK`, `AT_DESK_ACTIVE`, `DESKTOP_CALL_ACTIVE`, `ACTIVE_SPEECH`, `DRIVING_LOCK`, `CROSSING_STREET`, etc.).
- **Dual-Metric Place Clusterer & von Mises Next-Place Predictor** (separates Home vs. downstairs cafe on Visit #1 using GPS + Wi-Fi/BT radio Jaccard signatures, with Page-Hinkley routine-shift detection and Travel-Freeze).
- **24-dim Full-Covariance Discounted Hybrid Bandit** (D-LinUCB + Logistic Thompson Sampling, `<0.04 ms` Cholesky updates, context-selective precision hierarchy to prevent cross-context bleed, reversible 128-entry undo ledger, and anti-death-spiral passive recovery).
- **Zero-Tolerance Safety & Attention Budget:** Continuous interruptibility $I(t)$, Attelia breakpoint boost, and Dual-Window Token Buckets (5-min burst + 60-min serenity) guarantee **0 pops** while driving, talking, sleeping, or unworn.

### 2. Even OS 2.5.0+ Spec-Compliant Native Dashboard Widget
- Ships with native `widget/layout.json` and `widget/manifest.json` supporting both **`352×288` Card** and **`576×288` Expanded** views.
- Relay dynamically renders **pixel-exact `84×84` 4-bit grayscale optical PNG sprites** (T3 agent ring gauge, rain radar cloud, vinyl cover, navigation arrow) alongside native Even OS firmware text.
- Proportional `g2Font` pixel-width fitting fills 100% of the 350px / 574px optical lines cleanly with zero wasted right margin.

### 3. Universal Plug-Anything 5-Minute Feed Engine
Hook up virtually any news or social stream from your Relay's `/connect` portal or `/api/feeds/*` API — rotating cleanly across your Dashboard Widget and 60Hz Reader every **5 minutes** (configurable 1–60m):
- **Feeds & Auto-Discovery:** RSS 2.0, Atom 1.0, JSON Feed 1.1, plain website/blog/Substack URLs, YouTube channels, and bulk **OPML** import (up to 25 feeds at once).
- **Social & Topics:** X / Twitter (`@handle`, `x:search:`, `x:list:` via API v2 Bearer Token, RSSHub, or push webhooks at `POST /api/webhooks/x`), **Bluesky** (`bsky:handle`), **Mastodon** (`@user@instance`), **Google News Topics** (`topic:AI agents`), **GitHub Releases** (`gh:owner/repo`), and **Reddit** (`r/subreddit`).
- **Hardened Fetcher:** Built-in SSRF protection (blocks RFC1918, loopback, link-local/cloud metadata, and CGNAT ranges), per-source health tracking, and 1-tap starter packs.

### 4. Native T3 Code Integration
- Auto-discovers local T3 Code instances (`http://127.0.0.1:3773`) or pairs with any remote T3 server via OAuth pairing code — plus optionally consumes compact `/g2/summary` JSON from sibling bridges like `t3-g2`.
- Browse active, waiting-for-approval, and recently completed agent threads directly on your lenses, read full **60Hz hardware-scrolled transcripts**, and **Approve / Answer / Quick-Steer / Stop / Settle** with your R1 Ring.

### 5. 42-Service Plug-and-Play Webhook Pool & 1-Tap `/connect` Portal
- Built-in native webhook normalizers (`POST /api/webhooks/<provider>`) for **42 services** including UniFi Protect & Network, Home Assistant, Frigate, Ring/Matter, GitHub, GitLab/Forgejo, Keep AIOps, Alertmanager, Grafana, Uptime Kuma, Proxmox, Sentry, Slack, Discord, PagerDuty, Linear, Jira, Stripe, and more.
- Plus **Universal 50-Card Intake (`POST /api/context/intake`)** that auto-classifies any arbitrary JSON payload from iOS Shortcuts, n8n, Zapier, or Home Assistant.
- Mobile-friendly `/connect` portal for 1-tap OAuth (Spotify PKCE adaptive poller, Google Calendar/Gmail, GitHub, Slack), ICS calendar feeds, and zero-config Open-Meteo weather / Frankfurter travel FX.

### 6. Optional Mac Continuity & G2 4-Mic Dictation (`@contextos/desktop-agent`)
- Detects active Mac/PC frontmost app, HID idle time, desktop calls (Zoom/Meet/Slack), and universal macOS Now Playing controls.
- **1-Click G2 4-Mic → Cursor Dictation:** Streams 16kHz PCM from G2's 4-mic array to local ASR (`whisper-cli`) directly into your desktop cursor, with **100% coworker-speech rejection** and an unconditional **90-second battery/privacy watchdog** (`audioControl(false)`).

### 7. Verified by a 5-Stage End-to-End Eval Pipeline (`@contextos/evals`)
Every algorithm change is benchmarked against deterministic multi-persona simulations ([full scorecard](docs/EVAL-SCORECARD.md)):

| Eval Stage | Key Measured Result | Target | Verdict |
|---|---|---:|---|
| **Stage 1: Sensor Fusion & Hysteresis** | `93.7%` 14-state HSMM accuracy · `0%` indoor pacing false walks · `0` state chatter flips | `>= 85%` / `0%` | **PASS** |
| **Stage 2: Place & Mobility Model** | `100%` Home vs. Downstairs Cafe split · `100%` Next-Place Top-1 · `0.003` Brier · `0%` travel habit erosion | `>= 85%` / `<= 0.15` | **PASS** |
| **Stage 3: Zero-Tolerance Safety & Etiquette** | `0` unworn/driving/call/speech pops · `0` leaked mic sessions · `100%` coworker-speech rejection | `0` violations | **PASS** |
| **Stage 4: 4-Persona 14-Day Personalization** | `90.8%` steady-state F1 · Dismiss rate cut `46.4% -> 16.8%` · `0` undo error | `>= 80%` F1 / `<= 18%` | **PASS** |
| **Stage 5: Latency & G2 LVGL Compliance** | `0.015 ms` p95 full tick · `0.037 ms` p95 Cholesky bandit · `6.3 KB` state · `0` LVGL violations | `< 1.5 ms` / `0` | **PASS** |

---

## System Architecture

```mermaid
flowchart TB
    subgraph G2["Even Realities G2 + R1 Ring (packages/g2-hud-plugin)"]
        HUD["Even Hub .ehpk Plugin<br/>576x288 Optical Bento + 60Hz Readers"]
        WIDGET["Even OS 2.5.0+ Native Widget<br/>352x288 Card & 576x288 Expanded"]
    end

    subgraph RELAY["Self-Hosted ContextOS Relay (packages/relay)"]
        CORE["@contextos/core Engine<br/>14-State HSMM · 50-Card Deck · 24-dim Bandit · I(t) Gate"]
        FEEDS["Universal 5-Min Feed Engine<br/>RSS · Atom · JSON · X · Bluesky · Mastodon · YouTube · OPML"]
        T3B["Native T3 Code Bridge<br/>Local / Paired OAuth + /g2/summary"]
        HOOKS["42-Service Webhook Pool + /connect Portal<br/>UniFi · HA · GitHub · Keep · Spotify PKCE · Open-Meteo"]
        GFX["84x84 4-Bit Optical PNG Renderer + g2Font Fitter"]
    end

    subgraph COMPANIONS["Optional Companions & External Apps"]
        IOS["iOS 26 Swift 6 Companion<br/>CoreMotion · Location · ANCS <1s"]
        MAC["Mac/PC Continuity Agent<br/>Presence · Calls · Media · G2 4-Mic ASR"]
        EXT["External Even Hub Apps (e.g. t3-g2)<br/>GET /api/policy/interrupt · POST /api/context/intake"]
    end

    HUD <-->|"WSS / HTTPS"| RELAY
    WIDGET -->|"GET /api/widget/data<br/>POST /api/widget/notify"| GFX
    CORE --> GFX
    FEEDS --> GFX
    T3B --> GFX
    HOOKS --> CORE
    IOS -->|"HTTPS /api/ingest"| CORE
    MAC <-->|"WSS /ws"| CORE
    EXT <-->|"HTTP JSON API"| CORE
```

---

## Monorepo Packages

| Package | Description | Stack |
|---|---|---|
| [`packages/core`](packages/core) | Zero-dep L1–L6 Behavior OS: 50-card catalog, 14-state HSMM, Dual-Metric Place Clusterer, von Mises Predictor, Continuity Arbiter & 24-dim D-LinUCB + Logistic TS Bandit | TypeScript, Vitest |
| [`packages/relay`](packages/relay) | Self-hosted Context Fabric Server, Even OS 2.5.0+ Widget composer & 84×84 PNG renderer, Universal 5-min Feed Engine, T3 Bridge, 42-service Webhook Pool & `/connect` Portal | Node.js, HTTP, `ws`, Vitest |
| [`packages/g2-hud-plugin`](packages/g2-hud-plugin) | Production Even Hub `.ehpk` plugin + Even OS 2.5.0+ Dashboard Widget (`352×288` & `576×288`), 60Hz native readers, Bayer album art, and offline Standalone Mode | `@evenrealities/even_hub_sdk@0.0.16`, Vite |
| [`packages/evals`](packages/evals) | 5-Stage End-to-End Evaluation Harness (Fusion, Mobility, Safety, 4-Persona 14-Day Bandit Regret, Latency/LVGL Compliance & Hyperparameter Sweep) | TypeScript, Vitest |
| [`packages/desktop-agent`](packages/desktop-agent) | Optional macOS/PC Continuity Daemon (presence, calls, universal media controls, 1-click G2 4-Mic → Cursor ASR dictation) | Node.js, `ws`, `whisper-cli` |
| [`packages/ios-companion`](packages/ios-companion) | Native iOS 26 Swift 6 Companion (`ContextOS.xcodeproj` via XcodeGen) — Two-Tier Brain, CoreMotion/Location/EventKit, ANCS `<1s` + optional Sovereign Direct-BLE | Swift 6, SwiftUI, `FoundationModels` |
| [`packages/studio-simulator`](packages/studio-simulator) | Browser-based `576×288` G2 Optical Lens Simulator, R1 Ring Controller, Day Timeline Map, 👍/👎 Bandit Trainer & Live Eval Cockpit | React 19, Vite, TypeScript |

---

## 5-Minute Self-Hosting Quick Start

> Full deployment instructions (Tailscale Funnel, Caddy, Nginx, OAuth connectors & personal `.ehpk` signing) are in **[`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md)**.

```bash
# 1. Clone, install & compile all workspaces
git clone https://github.com/tootster/even-contextos.git
cd even-contextos
npm install
npm run build

# 2. Verify unit tests & 5-stage eval pipeline
npx vitest run
npm run eval

# 3. Start ContextOS Relay (expose via Tailscale Funnel, Caddy, or Nginx)
node packages/relay/dist/cli.js \
  --host 0.0.0.0 \
  --port 8787 \
  --public-url https://your-relay.example.com \
  --state ~/.config/contextos/state.json

# 4. Open https://your-relay.example.com/connect to add RSS/X feeds, T3 Code & OAuth accounts

# 5. Pack an Even Hub .ehpk bundle:
#    Public build (default *.ts.net whitelist):
node scripts/pack.mjs

#    OR Personal build (reads gitignored .env.personal.local without modifying tracked files!):
#      CONTEXTOS_PACKAGE_ID=com.example.contextos
#      CONTEXTOS_RELAY_URL=https://contextos.example.com
node scripts/pack.mjs --personal
```

Want to explore the optical HUD right in your browser without hardware?

```bash
npm run dev:studio
```

---

## Open Ecosystem & `t3-g2` Integration

Building another Even Hub app, home-automation bridge, or AI agent companion? ContextOS Relay exposes a clean, documented integration surface so Even Realities G2 apps can cooperate instead of colliding on the user's lenses:

- **Shared Interruption Gate:** `GET /api/policy/interrupt?category=agent_alert&urgency=high|normal` — ask ContextOS whether the wearer is driving, in a call, speaking, or in deep work before interrupting.
- **Universal 50-Card Intake:** `POST /api/context/intake` — push any event JSON and let ContextOS classify, rank, and render it across all 50 cards.
- **Universal Feeds & X Push Webhooks:** `POST /api/webhooks/feed`, `POST /api/webhooks/x`, and full CRUD under `/api/feeds/*`.
- **T3 Code Contract:** Native `/api/t3/*` bridge plus lightweight `--t3-summary-url` (`/g2/summary`) interoperability with [`t3-g2`](https://github.com/tootster/t3-g2).

Read the complete developer reference in **[`docs/INTEGRATION_SPEC.md`](docs/INTEGRATION_SPEC.md)**.

---

## PRs & Coding Agents Very Welcome

**We actively want your PRs — human-written or agent-built.** Point Claude Code, Codex, T3 Code, Cursor, OpenCode, or Antigravity straight at this repo and build whatever context card, feed adapter, webhook integration, or HUD tweak you want. We review fast and love shipping community features.

### The One Golden Rule: Make It Configurable
Don't like how a screen, card priority, widget layout, or feed behaves? **Change it behind a clean config option or toggle** (in Relay settings / `/connect` / plugin settings) so the original default functionality stays intact for everyone else — then open a PR and boom, your feature is in!

- **Agents:** Start with **[`AGENTS.md`](AGENTS.md)** for the exact repo map, Even G2 hardware invariants, and verification gate.
- **Contributors:** See **[`CONTRIBUTING.md`](CONTRIBUTING.md)** for fast recipes (adding cards, feed adapters, webhooks, and config-gated features).
- **Verify in one command before opening a PR:**
  ```bash
  npm run build && npx vitest run
  ```

---

## Documentation

- [`CONTRIBUTING.md`](CONTRIBUTING.md) — How to submit PRs, add cards/feeds/webhooks, and ship config-gated features
- [`AGENTS.md`](AGENTS.md) — Architecture map, Even G2 hardware invariants, and eval gate instructions for AI coding agents
- [`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md) — Step-by-step Relay setup (Tailscale Funnel / Caddy / Nginx), `/connect` portal, and public vs. `--personal` `.ehpk` packaging
- [`docs/INTEGRATION_SPEC.md`](docs/INTEGRATION_SPEC.md) — Developer API contract for `t3-g2`, Even Hub apps, Home Assistant, n8n, and custom webhooks
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — Six-layer behavioral pipeline, iOS 26 coexistence design, and eval-driven tuning report
- [`docs/EVAL-SCORECARD.md`](docs/EVAL-SCORECARD.md) — Full 5-stage evaluation scorecard & 4-persona bandit sweep
- [`PRIVACY.md`](PRIVACY.md) — Local-first privacy policy (zero telemetry, explicit mic/location boundaries)
- [`LICENSE`](LICENSE) — MIT License
