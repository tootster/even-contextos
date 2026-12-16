#!/usr/bin/env node
/**
 * ContextOS Even Hub (.ehpk) Packager
 *
 * Public mode (default):
 *   node scripts/pack.mjs
 *   Builds packages/g2-hud-plugin and packs using the committed public app.json
 *   and public/widget/manifest.json into packages/g2-hud-plugin/build/even-contextos.ehpk.
 *
 * Personal / Self-Hosted mode:
 *   node scripts/pack.mjs --personal
 *   Reads gitignored .env.personal.local (or env vars CONTEXTOS_PACKAGE_ID and
 *   CONTEXTOS_RELAY_URL), builds with VITE_CONTEXTOS_RELAY_URL injected, stages a
 *   temporary build/app.json + build/dist-stage/widget/manifest.json, and packs
 *   packages/g2-hud-plugin/build/even-contextos.ehpk WITHOUT modifying any
 *   committed source or manifest files.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const PLUGIN_DIR = path.join(REPO_ROOT, 'packages', 'g2-hud-plugin');
const BUILD_DIR = path.join(PLUGIN_DIR, 'build');
const DEFAULT_OUT = path.join(BUILD_DIR, 'even-contextos.ehpk');
const DEFAULT_PERSONAL_ENV = path.join(REPO_ROOT, '.env.personal.local');

function printHelp() {
  console.log(`Usage: node scripts/pack.mjs [options]

Options:
  --personal           Load overrides from .env.personal.local (gitignored)
  --env <file>         Custom env file to load (implies --personal)
  --out <path>         Output .ehpk path (default: packages/g2-hud-plugin/build/even-contextos.ehpk)
  --skip-build         Skip Vite/TypeScript build of @contextos/g2-hud-plugin
  -h, --help           Show this help

Personal env variables (.env.personal.local):
  CONTEXTOS_PACKAGE_ID       Your Even Hub package ID (e.g. com.example.contextos)
  CONTEXTOS_RELAY_URL        Your public HTTPS Relay URL (e.g. https://contextos.example.com)
  CONTEXTOS_EXTRA_WHITELIST  Optional comma-separated extra network whitelist URLs
`);
}

function parseArgs(argv) {
  const opts = {
    personal: false,
    envFile: DEFAULT_PERSONAL_ENV,
    outPath: DEFAULT_OUT,
    skipBuild: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--personal') {
      opts.personal = true;
    } else if (arg === '--env') {
      const next = argv[i + 1];
      if (!next) throw new Error('--env requires a file path');
      opts.personal = true;
      opts.envFile = path.resolve(REPO_ROOT, next);
      i += 1;
    } else if (arg === '--out' || arg === '-o') {
      const next = argv[i + 1];
      if (!next) throw new Error(`${arg} requires an output path`);
      opts.outPath = path.resolve(REPO_ROOT, next);
      i += 1;
    } else if (arg === '--skip-build') {
      opts.skipBuild = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

function parseEnvFile(filePath) {
  const vars = {};
  if (!fs.existsSync(filePath)) return vars;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    vars[key] = val;
  }
  return vars;
}

function normalizeRelayUrl(raw) {
  const trimmed = raw.trim().replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid CONTEXTOS_RELAY_URL: "${raw}"`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`CONTEXTOS_RELAY_URL must use https:// or http:// (got "${parsed.protocol}")`);
  }
  const httpOrigin = parsed.origin;
  const wsOrigin = `${parsed.protocol === 'https:' ? 'wss:' : 'ws:'}//${parsed.host}`;
  const baseUrl = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  return { baseUrl, httpOrigin, wsOrigin };
}

function runCmd(cmd, args, options = {}) {
  execFileSync(cmd, args, {
    stdio: 'inherit',
    ...options,
  });
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  fs.mkdirSync(BUILD_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(opts.outPath), { recursive: true });

  const baseAppJsonPath = path.join(PLUGIN_DIR, 'app.json');
  const baseAppJson = JSON.parse(fs.readFileSync(baseAppJsonPath, 'utf8'));

  if (!opts.personal) {
    console.log('[pack] Mode: PUBLIC (committed app.json + public widget manifest)');
    if (!opts.skipBuild) {
      const env = { ...process.env };
      delete env.VITE_CONTEXTOS_RELAY_URL;
      runCmd('npm', ['run', 'build', '--workspace=@contextos/g2-hud-plugin'], {
        cwd: REPO_ROOT,
        env,
      });
    }
    runCmd(
      'npx',
      [
        '--yes',
        '@evenrealities/evenhub-cli@0.3.1',
        'pack',
        baseAppJsonPath,
        path.join(PLUGIN_DIR, 'dist'),
        '-o',
        opts.outPath,
      ],
      { cwd: PLUGIN_DIR },
    );
    const stat = fs.statSync(opts.outPath);
    console.log(
      `[pack] OK (PUBLIC) — package_id=${baseAppJson.package_id} -> ${path.relative(REPO_ROOT, opts.outPath)} (${(stat.size / 1024).toFixed(1)} KB)`,
    );
    return;
  }

  // Personal / self-hosted mode
  const fileVars = parseEnvFile(opts.envFile);
  const merged = { ...fileVars, ...process.env };
  const packageId = (merged.CONTEXTOS_PACKAGE_ID || '').trim();
  const relayUrlRaw = (merged.CONTEXTOS_RELAY_URL || '').trim();
  const extraWhitelistRaw = (merged.CONTEXTOS_EXTRA_WHITELIST || '').trim();

  if (!packageId || !relayUrlRaw) {
    throw new Error(
      `--personal requires CONTEXTOS_PACKAGE_ID and CONTEXTOS_RELAY_URL in ${path.relative(REPO_ROOT, opts.envFile)} (or environment).`,
    );
  }

  const { baseUrl, httpOrigin, wsOrigin } = normalizeRelayUrl(relayUrlRaw);
  const extraWhitelist = extraWhitelistRaw
    ? extraWhitelistRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const whitelist = Array.from(new Set([httpOrigin, wsOrigin, ...extraWhitelist]));

  console.log(`[pack] Mode: PERSONAL (env: ${path.relative(REPO_ROOT, opts.envFile)})`);
  console.log(`[pack] package_id: ${packageId}`);
  console.log(`[pack] relay_url:  ${baseUrl}`);
  console.log(`[pack] whitelist:  ${whitelist.join(', ')}`);

  if (!opts.skipBuild) {
    runCmd('npm', ['run', 'build', '--workspace=@contextos/g2-hud-plugin'], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        VITE_CONTEXTOS_RELAY_URL: baseUrl,
      },
    });
  }

  const stageAppPath = path.join(BUILD_DIR, 'app.json');
  const stageIconPath = path.join(BUILD_DIR, 'icon.png');
  const stageDistDir = path.join(BUILD_DIR, 'dist-personal-stage');

  try {
    // 1. Stage temporary personal build/app.json + icon.png beside it
    const personalAppJson = structuredClone(baseAppJson);
    personalAppJson.package_id = packageId;
    if (Array.isArray(personalAppJson.permissions)) {
      for (const perm of personalAppJson.permissions) {
        if (perm && perm.name === 'network') {
          perm.whitelist = whitelist;
        }
      }
    }
    fs.writeFileSync(stageAppPath, `${JSON.stringify(personalAppJson, null, 2)}\n`, 'utf8');

    const srcIconPath = path.join(PLUGIN_DIR, 'icon.png');
    if (fs.existsSync(srcIconPath)) {
      fs.copyFileSync(srcIconPath, stageIconPath);
    }

    // 2. Stage copy of dist/ and patch dist/widget/manifest.json without touching committed files
    fs.rmSync(stageDistDir, { recursive: true, force: true });
    fs.cpSync(path.join(PLUGIN_DIR, 'dist'), stageDistDir, { recursive: true });

    const stageWidgetManifestPath = path.join(stageDistDir, 'widget', 'manifest.json');
    if (fs.existsSync(stageWidgetManifestPath)) {
      const widgetManifest = JSON.parse(fs.readFileSync(stageWidgetManifestPath, 'utf8'));
      const dataUrl = `${baseUrl}/api/widget/data`;
      const notifyUrl = `${baseUrl}/api/widget/notify`;
      if (widgetManifest.data && typeof widgetManifest.data === 'object') {
        widgetManifest.data.endpoint = dataUrl;
        if (widgetManifest.data.request && typeof widgetManifest.data.request === 'object') {
          widgetManifest.data.request.url = dataUrl;
        }
      }
      if (widgetManifest.notify && typeof widgetManifest.notify === 'object') {
        widgetManifest.notify.endpoint = notifyUrl;
      }
      fs.writeFileSync(stageWidgetManifestPath, `${JSON.stringify(widgetManifest, null, 2)}\n`, 'utf8');
    }

    // 3. Pack staged personal bundle
    runCmd(
      'npx',
      [
        '--yes',
        '@evenrealities/evenhub-cli@0.3.1',
        'pack',
        stageAppPath,
        stageDistDir,
        '-o',
        opts.outPath,
      ],
      { cwd: BUILD_DIR },
    );

    const stat = fs.statSync(opts.outPath);
    console.log(
      `[pack] OK (PERSONAL) — package_id=${packageId} -> ${path.relative(REPO_ROOT, opts.outPath)} (${(stat.size / 1024).toFixed(1)} KB)`,
    );
  } finally {
    fs.rmSync(stageDistDir, { recursive: true, force: true });
    fs.rmSync(stageAppPath, { force: true });
    fs.rmSync(stageIconPath, { force: true });
  }
}

try {
  main();
} catch (err) {
  console.error(`[pack] ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
