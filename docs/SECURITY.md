# Security and local data

## Local boundary

The launcher binds to 127.0.0.1. Keep it local. The server checks Host to reduce DNS rebinding risk. Configuration writes require origin checks and `X-Requested-With: OrderFlow`. Preserve the existing header value for client compatibility. Browser protections include CSP, frame denial, MIME sniffing prevention and a no-referrer policy.

If overriding the standalone server's host, restrict network access, set strong `MF_BASIC_AUTH` credentials and terminate TLS at a trusted proxy. The server requires a password of at least eight characters when Basic Auth is enabled.

## Credentials

Enter credentials only on the local `/setup` page. Never include secrets in chat, screenshots, bug reports, URLs, browser storage or Git.

`server/configStore.mjs` encrypts saved configuration with AES-256-GCM. The default files are `server/data/config.enc.json` and `server/data/.config.key`. Both use owner-only permissions on POSIX. Protect the entire directory and its backups. Software running as the same user can access both files.

Public configuration reports credential presence without returning secret values. Use `redactErrorText()` for provider errors. Disconnect pauses the feed and retains credentials. Deletion removes the local configuration. Revoke compromised tokens with the provider.

## External requests and exports

- The HTTP adapter requires HTTPS outside loopback. Preserve checks for embedded credentials, metadata, unspecified and link-local addresses. Block redirects to prevent forwarding authentication. `parseSafeHeaders()` rejects unsafe keys, invalid names and line breaks.
- `server/logos.mjs` checks the bundled manifest and disk cache first. Missing logos can trigger requests to `api.dharun.dev` without broker credentials. Set `MF_LOGO_REMOTE=0` to disable this. Preserve payload limits, image format checks, SVG filtering and sandbox headers. Missing images fall back to monograms.
- Use `csvCell()` in `src/domain/csv.ts` to quote fields and neutralize spreadsheet formulas.

## Reporting

Report vulnerabilities privately to the maintainer. Use GitHub's **Security** tab if private reporting is available. Include affected components and reproduction steps with synthetic data. Keep sensitive details out of public issues.
