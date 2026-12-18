// @vitest-environment node
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkNodeVersion } from '../../scripts/install.mjs';
import { findAvailablePort, isPortFree, launchOrderFlow, probeOrderFlow, readLock, writeLock } from '../../scripts/launch.mjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'of-launch-'));
afterAll(() => { fs.rmSync(tmpDir, { recursive: true, force: true }); });

describe('Phase 2: Installer & Local Launcher', () => {
  it('validates Node.js >= 22.18.0 requirement', () => {
    expect(checkNodeVersion('22.18.0').ok).toBe(true);
    expect(checkNodeVersion('24.19.0').ok).toBe(true);
    expect(checkNodeVersion('22.17.9').ok).toBe(false);
    expect(checkNodeVersion('20.11.0').ok).toBe(false);
  });

  it('detects occupied ports and falls back to the next free localhost port', async () => {
    const startPort = await findAvailablePort(28780, 20);
    const blocker = net.createServer();
    const busyPort = await new Promise<number>(resolve => {
      blocker.listen(startPort, '127.0.0.1', () => {
        const addr = blocker.address() as net.AddressInfo;
        resolve(addr.port);
      });
    });
    try {
      expect(await isPortFree(busyPort)).toBe(false);
      const fallback = await findAvailablePort(busyPort, 10);
      expect(fallback).toBeGreaterThan(busyPort);
      expect(await isPortFree(fallback)).toBe(true);
    } finally {
      await new Promise<void>(resolve => blocker.close(() => resolve()));
    }
  });

  it('launches, passes readiness check, prevents duplicate instances, and cleans up lockfile on stop', async () => {
    // Find a free ephemeral port to avoid interfering with any running server
    const testPort = await findAvailablePort(18787, 20);
    const first = await launchOrderFlow({
      port: testPort,
      dataDir: tmpDir,
      noBrowser: true,
      skipBuildCheck: true,
      serverOptions: { env: {}, log: () => {} },
    });
    expect(first.alreadyRunning).toBe(false);
    expect(first.port).toBe(testPort);

    try {
      const status = await probeOrderFlow(testPort);
      expect(status).not.toBeNull();
      expect(status.connectionState).toBe('not_configured');
      expect(readLock(path.join(tmpDir, '.launcher.lock'))?.port).toBe(testPort);

      // Second launch detects duplicate instance and returns alreadyRunning: true
      const dup = await launchOrderFlow({
        port: testPort,
        dataDir: tmpDir,
        noBrowser: true,
        skipBuildCheck: true,
      });
      expect(dup.alreadyRunning).toBe(true);
      expect(dup.port).toBe(testPort);
    } finally {
      await first.stop?.();
    }
    expect(readLock(path.join(tmpDir, '.launcher.lock'))).toBeNull();
  });

  it('only honors a stop request for this launcher instance and releases its port', async () => {
    const port = await findAvailablePort(18930);
    const started = await launchOrderFlow({
      port, dataDir: tmpDir, noBrowser: true, skipBuildCheck: true,
      serverOptions: { env: {}, log: () => {} },
    });
    const file = path.join(tmpDir, '.launcher.lock');
    try {
      const lock = readLock(file);
      expect(lock.instanceId).toBeTruthy();
      writeLock(file, { ...lock, stopRequested: 'other-instance' });
      await new Promise(resolve => setTimeout(resolve, 650));
      expect((await probeOrderFlow(port))?.instanceId).toBe(lock.instanceId);
      writeLock(file, { ...lock, stopRequested: lock.instanceId });
      await expect.poll(() => readLock(file), { timeout: 4000 }).toBeNull();
      expect(await isPortFree(port)).toBe(true);
    } finally {
      await started.stop?.();
    }
  });

  it('recovers automatically from a stale lockfile left by a dead PID', async () => {
    const staleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'of-stale-'));
    try {
      const stalePort = await findAvailablePort(18820, 20);
      writeLock(path.join(staleDir, '.launcher.lock'), { pid: 999_999_999, port: stalePort, url: `http://127.0.0.1:${stalePort}/` });
      const launched = await launchOrderFlow({
        port: stalePort,
        dataDir: staleDir,
        noBrowser: true,
        skipBuildCheck: true,
        serverOptions: { env: {}, log: () => {} },
      });
      expect(launched.alreadyRunning).toBe(false);
      expect(launched.port).toBe(stalePort);
      expect(readLock(path.join(staleDir, '.launcher.lock'))?.pid).toBe(process.pid);
      await launched.stop?.();
      expect(readLock(path.join(staleDir, '.launcher.lock'))).toBeNull();
    } finally {
      fs.rmSync(staleDir, { recursive: true, force: true });
    }
  });
});
