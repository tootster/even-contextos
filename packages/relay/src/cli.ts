#!/usr/bin/env node
import os from 'node:os';
import path from 'node:path';
import { ContextOSRelayServer } from './server.js';

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

async function main(): Promise<void> {
  const portRaw = parseArg('--port') ?? process.env.PORT ?? process.env.CONTEXTOS_RELAY_PORT ?? '8787';
  const port = Number.isFinite(Number(portRaw)) ? Number(portRaw) : 8787;
  const host = parseArg('--host') ?? process.env.HOST ?? '0.0.0.0';
  const statePath = parseArg('--state') ?? process.env.CONTEXTOS_STATE_PATH;
  const authToken = parseArg('--token') ?? process.env.CONTEXTOS_AUTH_TOKEN;
  const controlToken = parseArg('--control-token') ?? process.env.CONTEXTOS_CONTROL_TOKEN;
  const allowIpsRaw = parseArg('--allow-ips') ?? process.env.CONTEXTOS_ALLOW_IPS;
  const allowedIps = allowIpsRaw
    ? allowIpsRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined;
  const t3SummaryUrl = parseArg('--t3-summary-url') ?? process.env.CONTEXTOS_T3_SUMMARY_URL ?? null;
  const latRaw = parseArg('--lat') ?? process.env.CONTEXTOS_LAT;
  const lonRaw = parseArg('--lon') ?? process.env.CONTEXTOS_LON;
  const defaultLat = latRaw !== undefined && Number.isFinite(Number(latRaw)) ? Number(latRaw) : undefined;
  const defaultLon = lonRaw !== undefined && Number.isFinite(Number(lonRaw)) ? Number(lonRaw) : undefined;
  const publicBaseUrl = parseArg('--public-url') ?? process.env.CONTEXTOS_PUBLIC_URL;
  const connectorsPath =
    parseArg('--connectors-path') ??
    process.env.CONTEXTOS_CONNECTORS_PATH ??
    path.join(os.homedir(), '.config', 'contextos', 'connectors.json');

  const server = new ContextOSRelayServer({
    port,
    host,
    statePath,
    authToken,
    controlToken,
    allowedIps,
    t3SummaryUrl,
    defaultLat,
    defaultLon,
    publicBaseUrl,
    connectorsPath,
    spotify: {
      accessToken: parseArg('--spotify-token') ?? process.env.SPOTIFY_ACCESS_TOKEN,
      refreshToken: process.env.SPOTIFY_REFRESH_TOKEN,
      clientId: process.env.SPOTIFY_CLIENT_ID,
    },
  });

  const info = await server.start();
  console.log(`[ContextOS Relay] Listening on ${info.baseUrl}`);
  console.log(`[ContextOS Relay] WebSocket:       ${info.wsUrl}`);
  console.log(`[ContextOS Relay] Widget data:     GET  ${info.baseUrl}/api/widget/data`);
  console.log(`[ContextOS Relay] Widget notify:   POST ${info.baseUrl}/api/widget/notify`);
  console.log(`[ContextOS Relay] Connect portal:  GET  ${publicBaseUrl ?? info.baseUrl}/connect`);
  console.log(`[ContextOS Relay] Integrations:    GET  ${publicBaseUrl ?? info.baseUrl}/api/integrations`);
  console.log(`[ContextOS Relay] Shortcut hook:   POST ${info.baseUrl}/api/webhooks/shortcut`);
  if (statePath) {
    console.log(`[ContextOS Relay] State file:      ${statePath}`);
  }

  let shuttingDown = false;
  const shutdown = async (sig: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[ContextOS Relay] Received ${sig}, shutting down cleanly...`);
    await server.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[ContextOS Relay] Fatal error:', err);
  process.exit(1);
});
