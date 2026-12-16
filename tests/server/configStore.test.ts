// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createConfigStore, providerEnvFromConfig } from '../../server/configStore.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'of-cfg-'));
afterAll(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('server/configStore.mjs', () => {
  it('starts unconfigured, encrypts secrets at rest, and never exposes them in toPublic()', () => {
    const store = createConfigStore(dir);
    expect(store.load().configured).toBe(false);

    const secret = 'super-secret-upstox-token-12345';
    const saved = store.save({
      configured: true,
      providerId: 'upstox',
      secrets: { upstoxToken: secret },
    });
    expect(saved.configured).toBe(true);

    // Raw file on disk must NOT contain plaintext secret
    const rawDisk = fs.readFileSync(path.join(dir, 'config.enc.json'), 'utf8');
    expect(rawDisk).not.toContain(secret);

    // Public view must NOT contain secret value
    const pub = store.toPublic(saved);
    expect(pub.hasUpstoxToken).toBe(true);
    expect(JSON.stringify(pub)).not.toContain(secret);

    // Restart persistence: new store instance on same directory decrypts secret
    const reloaded = createConfigStore(dir).load();
    expect(reloaded.providerId).toBe('upstox');
    expect(reloaded.secrets.upstoxToken).toBe(secret);

    const env = providerEnvFromConfig(reloaded, {});
    expect(env.MF_PROVIDER).toBe('upstox');
    expect(env.UPSTOX_ACCESS_TOKEN).toBe(secret);

    // Replace and delete
    store.save({ configured: true, providerId: 'demo', secrets: { upstoxToken: '' } });
    expect(store.toPublic().hasUpstoxToken).toBe(false);
    store.clear();
    expect(store.load().configured).toBe(false);
  });
});
