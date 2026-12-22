/**
 * Encrypted local configuration store for MarketFlow.
 *
 * Credentials (e.g. Upstox access token, HTTP bearer token, HTTP headers) are
 * encrypted at rest using AES-256-GCM with a local machine-scoped key file
 * (`<dataDir>/.config.key`, 0600 on POSIX). Secrets are NEVER written to
 * browser localStorage, URLs, logs, or returned in API responses.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const FILE_NAME = 'config.enc.json';
const KEY_NAME = '.config.key';

const DEFAULT_CONFIG = {
  configured: false,
  providerId: 'demo',
  http: {
    baseUrl: '',
    expiriesPath: '/expiries/{symbol}',
    chainPath: '/chain/{symbol}?expiry={expiry}',
    futuresPath: '/futures/{symbol}?session={session}',
    rps: 10,
    label: 'Custom HTTP API',
    dataKind: 'live',
    fieldMap: null,
  },
  secrets: {},
};

function getOrCreateKey(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const keyPath = path.join(dir, KEY_NAME);
  try {
    const raw = fs.readFileSync(keyPath, 'utf8').trim();
    const buf = Buffer.from(raw, 'hex');
    if (buf.length === 32 && raw.length === 64) return buf;
    throw new Error('Invalid configuration key. Restore your original key before saving.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    if (fs.existsSync(path.join(dir, FILE_NAME))) throw new Error('Missing configuration key. Restore it before saving.');
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, key.toString('hex'), { mode: 0o600, flag: 'wx' });
  return key;
}

function encryptSecrets(secrets, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plain = JSON.stringify(secrets ?? {});
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: enc.toString('base64'),
  };
}

function decryptSecrets(payload, key) {
  if (!payload?.iv || !payload?.tag || !payload?.data) throw new Error('Invalid encrypted configuration.');
  try {
    const tag = Buffer.from(payload.tag, 'base64');
    if (tag.length !== 16) throw new Error('Invalid authentication tag length.');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(payload.iv, 'base64'), { authTagLength: 16 });
    decipher.setAuthTag(tag);
    const dec = Buffer.concat([decipher.update(Buffer.from(payload.data, 'base64')), decipher.final()]);
    const parsed = JSON.parse(dec.toString('utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    throw new Error('Cannot decrypt the saved configuration. Restore the matching key and file.');
  }
}

export function createConfigStore(dataDir) {
  const filePath = path.join(dataDir, FILE_NAME);

  function load() {
    if (!fs.existsSync(filePath)) return structuredClone(DEFAULT_CONFIG);
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      const key = getOrCreateKey(dataDir);
      const secrets = decryptSecrets(raw.encryptedSecrets, key);
      return {
        configured: Boolean(raw.configured),
        providerId: typeof raw.providerId === 'string' ? raw.providerId : 'demo',
        http: { ...DEFAULT_CONFIG.http, ...(raw.http ?? {}) },
        secrets,
      };
    } catch {
      // Fail closed. Never connect using a corrupt or unauthenticated configuration.
      return { ...structuredClone(DEFAULT_CONFIG), unreadable: true };
    }
  }

  function save(next) {
    const key = getOrCreateKey(dataDir);
    const current = load();
    if (current.unreadable) throw new Error('Restore or explicitly delete the unreadable configuration first.');
    const secrets = {
      upstoxToken: next.secrets?.upstoxToken !== undefined ? next.secrets.upstoxToken : current.secrets.upstoxToken,
      httpToken: next.secrets?.httpToken !== undefined ? next.secrets.httpToken : current.secrets.httpToken,
      httpHeaders: next.secrets?.httpHeaders !== undefined ? next.secrets.httpHeaders : current.secrets.httpHeaders,
    };
    // Remove empty/deleted keys cleanly
    for (const k of Object.keys(secrets)) {
      if (!secrets[k]) delete secrets[k];
    }
    const merged = {
      configured: next.configured ?? true,
      providerId: next.providerId || 'demo',
      http: { ...DEFAULT_CONFIG.http, ...(next.http ?? current.http) },
      secrets,
    };
    const disk = {
      schema: 1,
      configured: merged.configured,
      providerId: merged.providerId,
      http: merged.http,
      encryptedSecrets: encryptSecrets(merged.secrets, key),
      updatedAt: new Date().toISOString(),
    };
    fs.mkdirSync(dataDir, { recursive: true });
    const temp = filePath + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(disk, null, 2), { mode: 0o600 });
    fs.renameSync(temp, filePath);
    return merged;
  }

  function clear() {
    fs.rmSync(filePath, { force: true });
    return structuredClone(DEFAULT_CONFIG);
  }

  /** Public view safe to send to the browser: never includes secret values. */
  function toPublic(cfg = load()) {
    return {
      configured: Boolean(cfg.configured),
      providerId: cfg.providerId,
      hasUpstoxToken: Boolean(cfg.secrets?.upstoxToken),
      hasHttpToken: Boolean(cfg.secrets?.httpToken),
      hasHttpHeaders: Boolean(cfg.secrets?.httpHeaders),
      http: { ...cfg.http },
    };
  }

  return { load, save, clear, toPublic };
}

/** Build an isolated env overlay for createProvider() without mutating process.env. */
export function providerEnvFromConfig(cfg, baseEnv = process.env) {
  const env = { ...baseEnv };
  env.MF_PROVIDER = cfg.providerId || 'demo';
  if (cfg.secrets?.upstoxToken) env.UPSTOX_ACCESS_TOKEN = cfg.secrets.upstoxToken;
  else delete env.UPSTOX_ACCESS_TOKEN;

  if (cfg.http?.baseUrl) env.MF_HTTP_BASE_URL = cfg.http.baseUrl;
  if (cfg.http?.expiriesPath) env.MF_HTTP_EXPIRIES = cfg.http.expiriesPath;
  if (cfg.http?.chainPath) env.MF_HTTP_CHAIN = cfg.http.chainPath;
  if (cfg.http?.futuresPath) env.MF_HTTP_FUTURES = cfg.http.futuresPath;
  if (cfg.http?.rps) env.MF_HTTP_RPS = String(cfg.http.rps);
  if (cfg.http?.label) env.MF_HTTP_LABEL = cfg.http.label;
  if (cfg.http?.dataKind) env.MF_HTTP_DATA_KIND = cfg.http.dataKind;
  if (cfg.http?.fieldMap && typeof cfg.http.fieldMap === 'object') env.MF_HTTP_FIELD_MAP = JSON.stringify(cfg.http.fieldMap);
  else delete env.MF_HTTP_FIELD_MAP;

  if (cfg.secrets?.httpToken) env.MF_HTTP_TOKEN = cfg.secrets.httpToken;
  else delete env.MF_HTTP_TOKEN;
  if (cfg.secrets?.httpHeaders) env.MF_HTTP_HEADERS = cfg.secrets.httpHeaders;
  else delete env.MF_HTTP_HEADERS;

  return env;
}
