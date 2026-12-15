#!/usr/bin/env node
/**
 * Cross-platform local launcher for MarketFlow.
 *
 * - Prevents duplicate instances via server/data/.launcher.lock + /api/status probe
 * - Detects port conflicts on 8787 and falls back to the next free localhost port
 * - Builds dist/ automatically if missing
 * - Waits for backend readiness, then opens the user's default browser
 * - Supports --no-browser, --restart, and --port=<n>
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createOrderFlowServer } from '../server/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_DATA_DIR = path.join(ROOT, 'server', 'data');
const HOST = '127.0.0.1';

export function isPortFree(port, host = HOST) {
  return new Promise(resolve => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, host);
  });
}

export async function findAvailablePort(startPort = 8787, maxTries = 20, host = HOST) {
  for (let i = 0; i < maxTries; i++) {
    const port = startPort + i;
    if (await isPortFree(port, host)) return port;
  }
  throw new Error(`No free port found between ${startPort} and ${startPort + maxTries - 1}.`);
}

export async function probeOrderFlow(port, host = HOST) {
  try {
    const res = await fetch(`http://${host}:${port}/api/status`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;
    const json = await res.json();
    return typeof json.universe === 'number' && 'connectionState' in json ? json : null;
  } catch {
    return null;
  }
}

export function readLock(lockFile) {
  try {
    const parsed = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    return parsed && typeof parsed.port === 'number' ? parsed : null;
  } catch {
    return null;
  }
}

export function writeLock(lockFile, info) {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  fs.writeFileSync(lockFile, JSON.stringify({ ...info, startedAt: new Date().toISOString() }, null, 2));
}

export function removeLock(lockFile) {
  try { fs.rmSync(lockFile, { force: true }); } catch { /* ignore */ }
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

export function openBrowser(url) {
  if (process.platform === 'win32') {
    spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

export async function launchOrderFlow(options = {}) {
  if (!options.skipBuildCheck && !fs.existsSync(path.join(ROOT, 'node_modules', 'vite'))) {
    throw new Error('Dependencies are missing. Run install.bat (Windows), ./install.sh (macOS/Linux), or `npm run setup` first.');
  }
  const dataDir = options.dataDir ?? path.resolve(ROOT, process.env.MF_DATA_DIR || 'server/data');
  const lockFile = path.join(dataDir, '.launcher.lock');
  const preferredPort = Number(options.port ?? process.env.PORT) || 8787;
  const noBrowser = Boolean(options.noBrowser || process.env.CI);
  const restart = Boolean(options.restart);

  // Handle --restart by stopping an existing launcher instance
  const existingLock = readLock(lockFile);
  if (restart && existingLock && isPidAlive(existingLock.pid) && existingLock.pid !== process.pid) {
    console.log(`Stopping previous MarketFlow instance (PID ${existingLock.pid})...`);
    try { process.kill(existingLock.pid, 'SIGTERM'); } catch { /* ignore */ }
    for (let i = 0; i < 20 && isPidAlive(existingLock.pid); i++) {
      await new Promise(r => setTimeout(r, 150));
    }
    removeLock(lockFile);
  }

  // Duplicate instance check (automatically cleans up stale lockfiles from crashed processes)
  if (!restart && existingLock && isPidAlive(existingLock.pid)) {
    const running = await probeOrderFlow(existingLock.port);
    if (running) {
      const url = `http://${HOST}:${existingLock.port}/`;
      console.log(`MarketFlow is already running at ${url} (PID ${existingLock.pid}).`);
      if (!noBrowser) openBrowser(url);
      return { alreadyRunning: true, port: existingLock.port, url };
    }
    removeLock(lockFile);
  } else if (existingLock) {
    removeLock(lockFile);
  }

  // Port conflict detection: check if MarketFlow is already on preferredPort, else find next free port
  let port = preferredPort;
  if (!(await isPortFree(preferredPort))) {
    const already = await probeOrderFlow(preferredPort);
    if (already && !restart) {
      const url = `http://${HOST}:${preferredPort}/`;
      console.log(`MarketFlow is already running at ${url}.`);
      if (!noBrowser) openBrowser(url);
      return { alreadyRunning: true, port: preferredPort, url };
    }
    port = await findAvailablePort(preferredPort + 1);
    console.log(`Port ${preferredPort} is in use by another app. Starting MarketFlow on port ${port} instead.`);
  }

  // Build dist/ if missing
  if (!options.skipBuildCheck && !fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    console.log('Building MarketFlow for first run...');
    const res = process.platform === 'win32'
      ? spawnSync('cmd.exe', ['/d', '/s', '/c', 'npm.cmd', 'run', 'build'], { cwd: ROOT, stdio: 'inherit' })
      : spawnSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit' });
    if (res.status !== 0) throw new Error('Production build failed.');
  }

  const app = createOrderFlowServer({
    port,
    host: HOST,
    dataDir,
    ...options.serverOptions,
  });

  const boundPort = await app.start();
  const url = `http://${HOST}:${boundPort}/`;
  writeLock(lockFile, { pid: process.pid, port: boundPort, url });

  // Wait briefly for /api/status readiness
  for (let i = 0; i < 30; i++) {
    if (await probeOrderFlow(boundPort)) break;
    await new Promise(r => setTimeout(r, 100));
  }

  console.log(`\nMarketFlow is ready at ${url}`);
  console.log('Press Ctrl+C to stop MarketFlow.');
  if (!noBrowser) openBrowser(url);

  const stop = async () => {
    removeLock(lockFile);
    await app.close();
  };

  return { alreadyRunning: false, port: boundPort, url, app, stop };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const portArg = args.find(a => a.startsWith('--port='));
  const port = portArg ? Number(portArg.split('=')[1]) : undefined;
  const noBrowser = args.includes('--no-browser');
  const restart = args.includes('--restart');

  launchOrderFlow({ port, noBrowser, restart, dataDir: DEFAULT_DATA_DIR })
    .then(res => {
      if (res.alreadyRunning) process.exit(0);
      const shutdown = async () => {
        console.log('\nStopping MarketFlow...');
        await res.stop();
        process.exit(0);
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch(err => {
      console.error(`Failed to launch MarketFlow: ${err?.message || err}`);
      process.exit(1);
    });
}
