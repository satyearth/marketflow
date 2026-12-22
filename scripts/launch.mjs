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
import { randomUUID } from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createOrderFlowServer } from '../server/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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
      redirect: 'error',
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

const ALLOWED_BROWSER_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function validateLocalBrowserUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) throw new Error('Browser URL must be a non-empty string.');
  if (/[\s\0-\x1f\x7f"%&|<>^`$;()]/u.test(rawUrl)) {
    throw new Error('Browser URL contains disallowed characters.');
  }
  let parsed;
  try { parsed = new URL(rawUrl); } catch { throw new Error('Browser URL is invalid.'); }
  if (parsed.protocol !== 'http:') throw new Error('Browser URL must use http://.');
  if (parsed.username || parsed.password) throw new Error('Browser URL must not contain credentials.');
  if (!ALLOWED_BROWSER_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error('Browser URL must target a loopback host (127.0.0.1, localhost, or ::1).');
  }
  const portMatch = rawUrl.match(/^http:\/\/(?:\[[^\]]+\]|[^/:?#]+):(\d+)(?:[/?#]|$)/i);
  if (!portMatch) throw new Error('Browser URL must specify an explicit integer port.');
  const port = Number(portMatch[1]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Browser URL port must be an integer between 1 and 65535.');
  }
  return rawUrl;
}

export function openBrowser(url) {
  const safeUrl = validateLocalBrowserUrl(url);
  if (process.platform === 'win32') {
    spawn('cmd.exe', ['/c', 'start', '', safeUrl], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [safeUrl], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [safeUrl], { detached: true, stdio: 'ignore' }).unref();
  }
}

export async function launchOrderFlow(options = {}) {
  if (!options.skipBuildCheck && !fs.existsSync(path.join(ROOT, 'node_modules', 'vite'))) {
    throw new Error('Dependencies are missing. Run install.bat (Windows), sh install.sh (macOS/Linux), or `npm run setup` first.');
  }
  const dataDir = options.dataDir ?? path.resolve(ROOT, process.env.MF_DATA_DIR || 'server/data');
  const lockFile = path.join(dataDir, '.launcher.lock');
  const rawPort = options.port !== undefined ? options.port : process.env.PORT;
  const preferredPort = rawPort === undefined || rawPort === '' ? 8787 : Number(rawPort);
  const noBrowser = Boolean(options.noBrowser || process.env.CI);
  const restart = Boolean(options.restart);
  if (!Number.isInteger(preferredPort) || preferredPort < 1 || preferredPort > 65535) throw new Error('Invalid localhost port.');

  // Handle --restart by stopping an existing launcher instance
  const existingLock = readLock(lockFile);
  if (restart && existingLock && isPidAlive(existingLock.pid) && existingLock.pid !== process.pid) {
    // A PID may have been recycled after a crash. Match this launcher's random
    // instance id and PID against the currently listening process before restart.
    const status = await probeOrderFlow(existingLock.port);
    if (!existingLock.instanceId || status?.instanceId !== existingLock.instanceId || status.pid !== existingLock.pid) {
      throw new Error('Cannot verify the running MarketFlow instance. Stop it in its own terminal before restarting.');
    }
    console.log(`Stopping previous MarketFlow instance (PID ${existingLock.pid})...`);
    // SIGTERM forcibly terminates Node on Windows. Ask the verified owner to close its server.
    writeLock(lockFile, { ...existingLock, stopRequested: existingLock.instanceId });
    for (let i = 0; i < 50 && isPidAlive(existingLock.pid); i++) {
      await new Promise(r => setTimeout(r, 150));
    }
    if (isPidAlive(existingLock.pid)) throw new Error('Previous launcher did not stop. Close its terminal before restarting.');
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

  const instanceId = randomUUID();
  const app = createOrderFlowServer({
    instanceId,
    port,
    host: HOST,
    dataDir,
    ...options.serverOptions,
  });

  const boundPort = await app.start();
  const url = `http://${HOST}:${boundPort}/`;
  writeLock(lockFile, { instanceId, pid: process.pid, port: boundPort, url });

  // Wait briefly for /api/status readiness
  for (let i = 0; i < 30; i++) {
    if (await probeOrderFlow(boundPort)) break;
    await new Promise(r => setTimeout(r, 100));
  }

  console.log(`\nMarketFlow is ready at ${url}`);
  console.log('Press Ctrl+C to stop MarketFlow.');
  if (!noBrowser) openBrowser(url);

  let stopping;
  const stop = () => {
    stopping ??= (async () => {
      fs.unwatchFile(lockFile, checkStop);
      await app.close();
      if (readLock(lockFile)?.instanceId === instanceId) removeLock(lockFile);
    })();
    return stopping;
  };
  function checkStop() {
    const lock = readLock(lockFile);
    if (lock?.instanceId === instanceId && lock.stopRequested === instanceId) void stop();
  }
  fs.watchFile(lockFile, { interval: 500, persistent: false }, checkStop);
  checkStop();

  return { alreadyRunning: false, port: boundPort, url, app, stop };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const portArg = args.find(a => a.startsWith('--port='));
  const port = portArg ? Number(portArg.split('=')[1]) : undefined;
  const noBrowser = args.includes('--no-browser');
  const restart = args.includes('--restart');

  launchOrderFlow({ port, noBrowser, restart })
    .then(res => {
      if (res.alreadyRunning) return;
      const shutdown = async () => {
        console.log('\nStopping MarketFlow...');
        await res.stop();
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch(err => {
      console.error(`Failed to launch MarketFlow: ${err?.message || err}`);
      process.exitCode = 1;
    });
}
