# MarketFlow Security Model & Policy

## Local-First Security Architecture

MarketFlow runs privately on the user's own device (`HOST=127.0.0.1` by default) and implements defense-in-depth across credential storage, local HTTP endpoints, outbound provider requests, CSV exports, and logo resolution:

- **Encrypted Credential Storage (`server/configStore.mjs`):** Saved API tokens and custom HTTP headers are encrypted at rest with AES-256-GCM in `server/data/config.enc.json` using an auto-generated random key in `server/data/.config.key` (`0o600` file permissions on POSIX). Credentials are never placed in browser `localStorage`, URLs, logs, frontend bundles, Git commits, or `/api/config` responses (`toPublic()` returns boolean flags only).
- **Local Configuration Route Protections (`server/index.mjs`):**
  - Loopback-only default host binding (`127.0.0.1`).
  - `Host` header validation rejecting DNS-rebinding attempts from foreign hostnames.
  - Strict `Origin` / `Referer` checks plus mandatory `X-Requested-With: OrderFlow` header on state-changing `PUT`/`POST`/`DELETE /api/config*` routes.
  - Optional constant-time SHA-256 HTTP Basic Auth (`MF_BASIC_AUTH=user:password`, minimum 8-character password) and CSP (`default-src 'self'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Opener-Policy: same-origin`, `Referrer-Policy: no-referrer`, and `Permissions-Policy`.
- **Outbound HTTP / Provider Security (`server/providers/http.mjs`, `upstox.mjs`):**
  - HTTPS enforced for all remote API endpoints (`http://` allowed only for loopback bridges).
  - Embedded URL credentials blocked; link-local, cloud metadata, and unspecified IP hosts (`169.254.*`, `0.0.0.0`, `::`, `fe80:*`, `metadata.google.internal`) blocked unconditionally against SSRF.
  - `redirect: 'manual'` blocks 3xx redirects so tokens/headers cannot be forwarded to another origin.
  - `parseSafeHeaders()` enforces strict JSON object structure, HTTP header name grammar, forbidden hop-by-hop/prototype-pollution keys (`__proto__`, `constructor`, `prototype`, `Host`, `Content-Length`, `Transfer-Encoding`), and CR/LF header-injection rejection.
  - `redactErrorText()` scrubs bearer tokens, query tokens, and configured secrets from error states and logs.
- **Logo Cache Hardening (`server/logos.mjs`):** Fetches only from `https://api.dharun.dev` without any broker credentials, blocks redirects, validates image magic bytes & payload bounds (`<= 256 KB`), strips/rejects active SVG content (`<script>`, `<foreignObject>`, DTDs, inline `on*` handlers, external URLs), and serves cached SVGs with `Content-Security-Policy: sandbox; default-src 'none'`.
- **CSV Formula Neutralization (`src/domain/csv.ts`):** All Option Chain, Futures, and Open Interest CSV exports escape leading `=`, `+`, `-`, `@`, `\t`, and `\r` characters per RFC-4180 + formula-injection mitigation.

## Threat Model & Known Limitations

- **Same-User OS File Access:** Both `config.enc.json` and `.config.key` reside locally under `server/data/` rather than an interactive OS keychain prompt. This prevents accidental plaintext leakage into Git/cloud-synced configs or browser storage, but does **not** protect secrets if malicious software runs under the same OS user account.
- **Optional Remote Exposure:** If a user overrides `HOST=0.0.0.0`, always set a strong `MF_BASIC_AUTH` and terminate TLS behind a trusted reverse proxy.
- **Calendar Horizon:** `NSE_HOLIDAYS` (`src/domain/marketSession.ts`) is mapped through 2027 (with weekends still filtered automatically post-2027) and must be updated annually against exchange circulars.

## Reporting a Vulnerability

Please report security issues privately through GitHub (**Security -> Report a vulnerability**) rather than opening a public issue. Include reproduction steps and affected components (`server/`, `src/`, or providers) so a fix can be verified cleanly.
