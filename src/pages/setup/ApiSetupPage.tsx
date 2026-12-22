import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeSlash, Key, PlugsConnected, Pulse, ShieldCheck, Trash } from '@phosphor-icons/react';
import { PageContainer, WorkspaceLayout } from '@/components/layout/WorkspaceLayout';
import { Button } from '@/components/ui/Button';
import { SelectMenu } from '@/components/ui/SelectMenu';
import {
  deleteConfig,
  feedStatus,
  fetchConfig,
  saveConfig,
  testConfig,
  type ConnectionState,
  type ConnectionTestResult,
  type DataKind,
  type FeedStatus,
  type PublicConfig,
} from '@/pages/market-flow/feed';
import './api-setup.css';

type SourceChoice = 'demo' | 'api';
type ApiProfile = 'upstox' | 'http';

const PROFILE_OPTIONS: readonly { value: ApiProfile; label: string }[] = [
  { value: 'upstox', label: 'Daily Access Token (Native v2/v3 Profile)' },
  { value: 'http', label: 'Custom HTTP / JSON Feed (Normalized Bridge)' },
];

const DATA_KIND_OPTIONS: readonly { value: DataKind; label: string }[] = [
  { value: 'live', label: 'Live market feed' },
  { value: 'delayed', label: 'Delayed feed' },
  { value: 'recorded', label: 'Recorded replay' },
  { value: 'reconstructed', label: 'Reconstructed archive' },
  { value: 'simulated', label: 'Simulated test feed' },
];

interface FieldMapForm {
  dataPath: string;
  expiriesKey: string;
  spotKey: string;
  prevCloseKey: string;
  strikesKey: string;
  strikeKey: string;
  callKey: string;
  putKey: string;
  ltpKey: string;
  oiKey: string;
  prevOiKey: string;
  volumeKey: string;
  ivKey: string;
  deltaKey: string;
  futuresMonthsKey: string;
  futuresDateKey: string;
  candlesKey: string;
}

const EMPTY_FIELD_MAP: FieldMapForm = {
  dataPath: '', expiriesKey: '', spotKey: '', prevCloseKey: '',
  strikesKey: '', strikeKey: '', callKey: '', putKey: '',
  ltpKey: '', oiKey: '', prevOiKey: '', volumeKey: '', ivKey: '', deltaKey: '',
  futuresMonthsKey: '', futuresDateKey: '', candlesKey: '',
};

function statusLabelFor(state: ConnectionState, dataKind?: DataKind): { text: string; tone: 'ok' | 'warn' | 'err' | 'muted' } {
  if (state === 'connected' && dataKind === 'simulated') return { text: 'Simulated test data', tone: 'warn' };
  if (state === 'connected' && dataKind === 'delayed') return { text: 'Delayed data', tone: 'warn' };
  switch (state) {
    case 'not_configured': return { text: 'Not connected', tone: 'muted' };
    case 'connecting': return { text: 'Connecting…', tone: 'warn' };
    case 'connected': return { text: 'Connected', tone: 'ok' };
    case 'demo_mode': return { text: 'Demo active (simulated)', tone: 'warn' };
    case 'market_closed': return { text: 'Connected (market closed)', tone: 'ok' };
    case 'token_expired': return { text: 'Credentials expired', tone: 'err' };
    case 'invalid_credentials': return { text: 'Invalid credentials', tone: 'err' };
    case 'rate_limited': return { text: 'Rate limited', tone: 'warn' };
    case 'data_unavailable': return { text: 'Data unavailable', tone: 'warn' };
    case 'connection_failed': return { text: 'Connection failed', tone: 'err' };
    default: return { text: 'Not connected', tone: 'muted' };
  }
}

function formatGreeksCapability(g?: string | boolean): string {
  if (g === 'simulated_model') return 'Simulated Black-Scholes';
  if (g === 'vendor' || g === true) return 'Supplied + model higher-order';
  if (g === 'model_fallback') return 'Model-derived estimates';
  return 'Optional (provider-dependent)';
}

function formatOiCapability(oi?: string | boolean): string {
  if (oi === 'simulated') return 'Simulated';
  if (oi === 'eod_archive') return 'EOD exchange archive';
  if (oi === 'recorded') return 'Recorded snapshot';
  if (oi === true) return 'Observed';
  if (oi === 'optional') return 'Depends on feed';
  return 'Unavailable';
}

export function ApiSetupPage() {
  const navigate = useNavigate();
  const formHeadingRef = useRef<HTMLHeadingElement>(null);

  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [status, setStatus] = useState<FeedStatus | null>(null);

  const [choice, setChoice] = useState<SourceChoice>('demo');
  const [profile, setProfile] = useState<ApiProfile>('upstox');

  const [accessToken, setAccessToken] = useState('');
  const [showAccessToken, setShowAccessToken] = useState(false);

  const [httpBaseUrl, setHttpBaseUrl] = useState('');
  const [httpLabel, setHttpLabel] = useState('Compatible HTTP Feed');
  const [httpDataKind, setHttpDataKind] = useState<DataKind>('live');
  const [httpToken, setHttpToken] = useState('');
  const [showHttpToken, setShowHttpToken] = useState(false);
  const [httpHeaders, setHttpHeaders] = useState('');
  const [httpRps, setHttpRps] = useState(10);
  const [httpExpiriesPath, setHttpExpiriesPath] = useState('/expiries/{symbol}');
  const [httpChainPath, setHttpChainPath] = useState('/chain/{symbol}?expiry={expiry}');
  const [httpFuturesPath, setHttpFuturesPath] = useState('/futures/{symbol}?session={session}');
  const [fieldMap, setFieldMap] = useState<FieldMapForm>(EMPTY_FIELD_MAP);

  const [fieldErrors, setFieldErrors] = useState<{ token?: string; baseUrl?: string; headers?: string }>({});
  const [busy, setBusy] = useState<'demo' | 'test' | 'save' | 'disconnect' | 'reconnect' | 'delete' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [testSample, setTestSample] = useState<ConnectionTestResult['sample'] | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err' | 'warn'; text: string } | null>(null);

  const syncState = (cfg: PublicConfig | null, st: FeedStatus | null) => {
    if (cfg) {
      setConfig(cfg);
      if (cfg.providerId === 'upstox' || cfg.providerId === 'http') {
        setProfile(cfg.providerId);
        if (cfg.configured || cfg.hasUpstoxToken || cfg.hasHttpToken || Boolean(cfg.http?.baseUrl)) {
          setChoice('api');
        }
      } else if (cfg.configured && cfg.providerId === 'demo') {
        setChoice('demo');
      }
      setHttpBaseUrl(cfg.http.baseUrl || '');
      setHttpExpiriesPath(cfg.http.expiriesPath || '/expiries/{symbol}');
      setHttpChainPath(cfg.http.chainPath || '/chain/{symbol}?expiry={expiry}');
      setHttpFuturesPath(cfg.http.futuresPath || '/futures/{symbol}?session={session}');
      setHttpRps(cfg.http.rps || 10);
      setHttpLabel(cfg.http.label || 'Compatible HTTP Feed');
      setHttpDataKind(cfg.http.dataKind || 'live');
      setFieldMap({ ...EMPTY_FIELD_MAP, ...(cfg.http.fieldMap ?? {}) });
    }
    if (st) setStatus(st);
  };

  useEffect(() => {
    let active = true;
    void Promise.all([fetchConfig().catch(() => null), feedStatus(true)]).then(([cfg, st]) => {
      if (active) syncState(cfg, st);
    });
    return () => { active = false; };
  }, []);

  const currentState: ConnectionState = status?.connectionState ?? 'not_configured';
  const badge = statusLabelFor(currentState, status?.provider?.dataKind);
  const locked = Boolean(config?.envOverride);
  const isDemoActive = Boolean(status?.configured && status.provider?.id === 'demo');
  const isApiActive = Boolean(status?.configured && status.provider && status.provider.id !== 'demo');

  const hasSavedApi = Boolean(
    config?.hasUpstoxToken
    || config?.hasHttpToken
    || config?.hasHttpHeaders
    || (config?.providerId === 'http' && config?.http?.baseUrl)
    || (config?.providerId === 'upstox' && config?.configured),
  );

  const savedApiProfile: ApiProfile | null = config?.hasUpstoxToken || config?.providerId === 'upstox'
    ? 'upstox'
    : config?.hasHttpToken || config?.http?.baseUrl || config?.providerId === 'http'
      ? 'http'
      : null;

  const validateForm = (): Record<string, unknown> | null => {
    const errors: { token?: string; baseUrl?: string; headers?: string } = {};
    if (profile === 'upstox') {
      const tok = accessToken.trim();
      if (!tok && !config?.hasUpstoxToken) {
        errors.token = 'Enter an access token before testing or saving.';
      }
      setFieldErrors(errors);
      if (Object.keys(errors).length) return null;
      return {
        providerId: 'upstox',
        ...(tok ? { upstoxToken: tok } : {}),
      };
    }

    const base = httpBaseUrl.trim();
    if (!base) {
      errors.baseUrl = 'Enter an API base URL (HTTPS or localhost).';
    } else {
      try {
        const u = new URL(base);
        const isLocal = u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1';
        if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLocal)) {
          errors.baseUrl = 'Remote endpoints must use https://. Plain http:// is allowed only for localhost.';
        }
      } catch {
        errors.baseUrl = 'Enter a valid URL (for example http://127.0.0.1:9000 or https://api.example.com).';
      }
    }

    const rawHeaders = httpHeaders.trim();
    if (rawHeaders) {
      try {
        const parsed = JSON.parse(rawHeaders);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          errors.headers = 'Additional headers must be a JSON object.';
        }
      } catch {
        errors.headers = 'Additional headers must be valid JSON.';
      }
    }

    setFieldErrors(errors);
    if (Object.keys(errors).length) return null;

    const compactMap = Object.fromEntries(
      Object.entries(fieldMap).map(([k, v]) => [k, v.trim()]).filter(([, v]) => Boolean(v)),
    );
    return {
      providerId: 'http',
      http: {
        baseUrl: base,
        expiriesPath: httpExpiriesPath.trim() || '/expiries/{symbol}',
        chainPath: httpChainPath.trim() || '/chain/{symbol}?expiry={expiry}',
        futuresPath: httpFuturesPath.trim() || '/futures/{symbol}?session={session}',
        rps: Math.max(1, Math.min(50, Number(httpRps) || 10)),
        label: httpLabel.trim() || 'Compatible HTTP Feed',
        dataKind: httpDataKind,
        ...(Object.keys(compactMap).length ? { fieldMap: compactMap } : { fieldMap: null }),
      },
      ...(httpToken.trim() ? { httpToken: httpToken.trim() } : {}),
      ...(rawHeaders ? { httpHeaders: rawHeaders } : {}),
    };
  };

  const handleStartDemo = async () => {
    if (isDemoActive) {
      navigate('/overview');
      return;
    }
    setBusy('demo');
    setFeedback(null);
    try {
      const saved = await saveConfig({ providerId: 'demo' });
      setConfig(saved);
      setChoice('demo');
      setStatus(await feedStatus(true));
      navigate('/overview');
    } catch (err) {
      setFeedback({ tone: 'err', text: String(err instanceof Error ? err.message : err) });
    } finally {
      setBusy(null);
    }
  };

  const handleSelectApiCard = () => {
    setChoice('api');
    setFeedback(null);
    requestAnimationFrame(() => formHeadingRef.current?.focus?.());
  };

  const handleTest = async () => {
    const payload = validateForm();
    if (!payload) return;
    setBusy('test');
    setFeedback(null);
    setTestSample(null);
    try {
      const res = await testConfig(payload);
      setTestSample(res.sample ?? null);
      if (res.ok) {
        setFeedback({ tone: 'ok', text: res.message });
      } else {
        setFeedback({ tone: res.connectionState === 'rate_limited' || res.connectionState === 'data_unavailable' ? 'warn' : 'err', text: res.message });
      }
    } catch (err) {
      setFeedback({ tone: 'err', text: String(err instanceof Error ? err.message : err) });
    } finally {
      setBusy(null);
    }
  };

  const handleSaveAndConnect = async () => {
    const payload = validateForm();
    if (!payload) return;
    setBusy('save');
    setFeedback(null);
    try {
      const saved = await saveConfig(payload);
      setAccessToken('');
      setHttpToken('');
      setHttpHeaders('');
      setConfig(saved);
      const st = await feedStatus(true);
      setStatus(st);
      setFeedback({ tone: 'ok', text: 'API configuration saved locally. Market data is now connecting.' });
    } catch (err) {
      setFeedback({ tone: 'err', text: String(err instanceof Error ? err.message : err) });
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnect = async () => {
    setBusy('disconnect');
    setFeedback(null);
    try {
      const targetProfile = savedApiProfile ?? profile;
      const updated = await saveConfig({ configured: false, providerId: targetProfile });
      setConfig(updated);
      setStatus(await feedStatus(true));
      setFeedback({ tone: 'warn', text: 'Disconnected from active market feed. Saved credentials remain stored locally.' });
    } catch (err) {
      setFeedback({ tone: 'err', text: String(err instanceof Error ? err.message : err) });
    } finally {
      setBusy(null);
    }
  };

  const handleReconnect = async () => {
    if (!savedApiProfile) return;
    setBusy('reconnect');
    setFeedback(null);
    try {
      const updated = await saveConfig({ configured: true, providerId: savedApiProfile });
      setConfig(updated);
      setChoice('api');
      setProfile(savedApiProfile);
      setStatus(await feedStatus(true));
      setFeedback({ tone: 'ok', text: 'Reconnected using your locally saved API configuration.' });
    } catch (err) {
      setFeedback({ tone: 'err', text: String(err instanceof Error ? err.message : err) });
    } finally {
      setBusy(null);
    }
  };

  const handleDeleteConfirmed = async () => {
    setBusy('delete');
    setFeedback(null);
    try {
      const cleared = await deleteConfig();
      setConfig(cleared);
      setAccessToken('');
      setHttpToken('');
      setHttpHeaders('');
      setTestSample(null);
      setConfirmDelete(false);
      setStatus(await feedStatus(true));
      setFeedback({ tone: 'ok', text: 'Saved API credentials and configuration have been deleted from this computer.' });
    } catch (err) {
      setFeedback({ tone: 'err', text: String(err instanceof Error ? err.message : err) });
    } finally {
      setBusy(null);
    }
  };

  const caps = status?.capabilities;
  const sourceSummary = useMemo(() => {
    if (!status?.configured || !status.provider) return 'No active data connection';
    if (status.provider.id === 'demo') return 'Demo Mode · simulated market data';
    const kind = status.provider.dataKind ?? 'live';
    const kindLabel = kind === 'simulated' ? 'simulated' : kind === 'delayed' ? 'delayed' : kind === 'recorded' ? 'recorded' : kind === 'reconstructed' ? 'reconstructed' : 'live';
    const count = status.supportedUniverse != null ? ` · ${status.supportedUniverse} F&O instruments` : '';
    return `Your Own API (${kindLabel})${count}`;
  }, [status]);

  return (
    <WorkspaceLayout
      title="API Connection"
      description="Choose how you want to access market data."
    >
      <PageContainer variant="readable">
        <div className="api-page">
          {/* Compact Connection Status & Progressive-Disclosure Capabilities */}
          <section className="api-status-card" aria-label="Connection status">
            <div className="api-status-top">
              <span className="api-status-indicator">
                <i className={`api-status-dot is-${badge.tone}`} aria-hidden="true" />
                <span>Status: {badge.text}</span>
              </span>
              <span className="api-status-meta">{sourceSummary}</span>
            </div>
            {status?.lastError?.message && currentState !== 'connected' && currentState !== 'demo_mode' && currentState !== 'market_closed' && (
              <div className="api-banner is-err" role="alert">
                {status.lastError.message}
              </div>
            )}
            {(caps || testSample) && (
              <details className="api-details">
                <summary>Detected feed capabilities</summary>
                <div className="api-caps-grid" style={{ borderTop: 'none', paddingTop: 8 }} aria-label="Detected feed capabilities">
                  {caps ? (
                    <>
                      <span>Exchanges: <b>{caps.exchanges.length ? caps.exchanges.join(', ') : 'Unavailable'}</b></span>
                      <span>Stock F&amp;O: <b>{caps.stockCount > 0 ? `${caps.stockCount}` : 'No'}</b></span>
                      <span>Index F&amp;O: <b>{caps.indexCount > 0 ? `${caps.indexCount}` : 'No'}</b></span>
                      <span>Options: <b>{caps.options ? 'Yes' : 'No'}</b></span>
                      <span>Futures: <b>{caps.futures ? 'Yes' : 'No'}</b></span>
                      <span>Candles: <b>{caps.candles === 'reconstructed' ? 'Reconstructed 1m' : caps.candles === 'simulated' ? 'Simulated 1m' : caps.candles ? 'Observed 1m' : 'No'}</b></span>
                      <span>Open Interest: <b>{formatOiCapability(caps.openInterest)}</b></span>
                      <span>Greeks: <b>{formatGreeksCapability(caps.greeks)}</b></span>
                    </>
                  ) : testSample && (
                    <>
                      <span>Test sample: <b>{testSample.symbol} ({testSample.strikes} strikes)</b></span>
                      <span>Open Interest: <b>{testSample.hasOi ? 'Detected' : 'Not detected'}</b></span>
                      <span>Greeks: <b>{testSample.hasGreeks ? 'Supplied' : 'Model estimates'}</b></span>
                    </>
                  )}
                </div>
              </details>
            )}
          </section>

        {locked && (
          <div className="api-banner is-warn" role="alert">
            Data source is currently controlled by an environment variable or startup flag. Restart normally without overrides to change connection settings here.
          </div>
        )}

        {/* Exactly Two Equal-Sized Source Cards */}
        <section className="api-source-grid" aria-label="Data source options">
          <article className={`api-source-card${choice === 'demo' ? ' is-selected' : ''}`}>
            <div className="api-source-card__head">
              <span className="api-source-card__icon" aria-hidden="true">
                <Pulse size={16} weight="bold" />
              </span>
              <h2 className="api-source-card__title">Demo Mode</h2>
            </div>
            <p className="api-source-card__desc">
              Explore MarketFlow using simulated market data. No API credentials required.
            </p>
            <div className="api-source-card__foot">
              <Button
                size="S"
                intent={isDemoActive || (choice === 'demo' && !isApiActive) ? 'primary' : 'secondary'}
                onClick={() => void handleStartDemo()}
                disabled={Boolean(busy) || (locked && !isDemoActive)}
              >
                {busy === 'demo' ? 'Starting…' : isDemoActive ? 'Open Overview' : 'Start Demo'}
              </Button>
            </div>
          </article>

          <article className={`api-source-card${choice === 'api' ? ' is-selected' : ''}`}>
            <div className="api-source-card__head">
              <span className="api-source-card__icon" aria-hidden="true">
                <PlugsConnected size={16} weight="bold" />
              </span>
              <h2 className="api-source-card__title">Your Own API</h2>
            </div>
            <p className="api-source-card__desc">
              Connect your compatible broker or market-data API using your own credentials.
            </p>
            <div className="api-source-card__foot">
              <Button
                size="S"
                intent="secondary"
                onClick={handleSelectApiCard}
                disabled={locked && isDemoActive}
              >
                Configure API
              </Button>
            </div>
          </article>
        </section>

        {/* Your Own API Configuration Workflow */}
        {choice === 'api' && (
          <section className="api-form-card" aria-label="Your Own API configuration">
            <div className="api-card-head">
              <div>
                <h2 ref={formHeadingRef} tabIndex={-1}>Configure Your Own API</h2>
                <p className="api-card-sub">
                  Different market-data APIs use different authentication and response schemas. Choose a supported connection profile or connect a normalized JSON bridge.
                </p>
              </div>
            </div>

            <div className="api-fields">
              <div className="api-field">
                <span className="api-field__label">API connection type</span>
                <SelectMenu<ApiProfile>
                  ariaLabel="API connection type"
                  value={profile}
                  onChange={next => {
                    setProfile(next);
                    setFieldErrors({});
                    setFeedback(null);
                  }}
                  options={PROFILE_OPTIONS}
                  minWidth={280}
                  disabled={locked}
                />
              </div>

              {profile === 'upstox' && (
                <>
                  <ol className="api-steps">
                    <li>Open your compatible broker API portal and generate today&apos;s OAuth access token.</li>
                    <li>Paste the access token below and click <b>Test Connection</b> to verify access.</li>
                    <li>Click <b>Save &amp; Connect</b>. Unsupported APIs require selecting the Custom HTTP / JSON Feed bridge above.</li>
                  </ol>
                  <div className="api-field">
                    <label htmlFor="api-access-token">
                      Access token {config?.hasUpstoxToken && '(saved locally — enter a new value to replace)'}
                    </label>
                    <div className="api-input-row">
                      <input
                        id="api-access-token"
                        className="api-input"
                        type={showAccessToken ? 'text' : 'password'}
                        value={accessToken}
                        aria-invalid={Boolean(fieldErrors.token)}
                        onChange={e => {
                          setAccessToken(e.target.value);
                          if (fieldErrors.token) setFieldErrors(prev => ({ ...prev, token: undefined }));
                        }}
                        placeholder={config?.hasUpstoxToken ? '•••••••••••••••• (saved)' : 'Paste your daily API access token'}
                        autoComplete="off"
                      />
                      <Button size="S" intent="secondary" onClick={() => setShowAccessToken(s => !s)}>
                        {showAccessToken ? <EyeSlash size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                        <span>{showAccessToken ? 'Hide' : 'Show'}</span>
                      </Button>
                    </div>
                    {fieldErrors.token && <p className="api-field__error" role="alert">{fieldErrors.token}</p>}
                  </div>
                </>
              )}

              {profile === 'http' && (
                <>
                  <div className="api-grid-2">
                    <div className="api-field">
                      <label htmlFor="api-base-url">API base URL</label>
                      <input
                        id="api-base-url"
                        className="api-input"
                        type="url"
                        value={httpBaseUrl}
                        aria-invalid={Boolean(fieldErrors.baseUrl)}
                        onChange={e => {
                          setHttpBaseUrl(e.target.value);
                          if (fieldErrors.baseUrl) setFieldErrors(prev => ({ ...prev, baseUrl: undefined }));
                        }}
                        placeholder="http://127.0.0.1:9000 or https://..."
                      />
                      {fieldErrors.baseUrl && <p className="api-field__error" role="alert">{fieldErrors.baseUrl}</p>}
                    </div>
                    <div className="api-field">
                      <label htmlFor="api-display-name">Connection name</label>
                      <input
                        id="api-display-name"
                        className="api-input"
                        type="text"
                        value={httpLabel}
                        onChange={e => setHttpLabel(e.target.value)}
                        placeholder="Compatible HTTP Feed"
                      />
                    </div>
                  </div>

                  <div className="api-grid-2">
                    <div className="api-field">
                      <span className="api-field__label">Data freshness</span>
                      <SelectMenu<DataKind>
                        ariaLabel="Data freshness"
                        value={httpDataKind}
                        onChange={setHttpDataKind}
                        options={DATA_KIND_OPTIONS}
                      />
                    </div>
                    <div className="api-field">
                      <label htmlFor="api-bearer-token">
                        Access token (optional{config?.hasHttpToken ? ' — saved locally' : ''})
                      </label>
                      <div className="api-input-row">
                        <input
                          id="api-bearer-token"
                          className="api-input"
                          type={showHttpToken ? 'text' : 'password'}
                          value={httpToken}
                          onChange={e => setHttpToken(e.target.value)}
                          placeholder={config?.hasHttpToken ? '•••••••• (saved)' : 'Optional bearer token'}
                          autoComplete="off"
                        />
                        <Button size="S" intent="secondary" onClick={() => setShowHttpToken(s => !s)}>
                          {showHttpToken ? <EyeSlash size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                          <span>{showHttpToken ? 'Hide' : 'Show'}</span>
                        </Button>
                      </div>
                    </div>
                  </div>

                  <details className="api-details">
                    <summary>Connection settings, additional headers &amp; response mapping (Optional)</summary>
                    <div className="api-details__body">
                      <div className="api-grid-2">
                        <div className="api-field">
                          <label htmlFor="api-rps">Rate limit (requests / sec)</label>
                          <input
                            id="api-rps"
                            className="api-input"
                            type="number"
                            min={1}
                            max={50}
                            value={httpRps}
                            onChange={e => setHttpRps(Math.max(1, Math.min(50, Number(e.target.value) || 10)))}
                          />
                        </div>
                        <div className="api-field">
                          <label htmlFor="api-extra-headers">
                            Additional headers JSON (optional{config?.hasHttpHeaders ? ' — saved' : ''})
                          </label>
                          <input
                            id="api-extra-headers"
                            className="api-input"
                            type="password"
                            value={httpHeaders}
                            aria-invalid={Boolean(fieldErrors.headers)}
                            onChange={e => {
                              setHttpHeaders(e.target.value);
                              if (fieldErrors.headers) setFieldErrors(prev => ({ ...prev, headers: undefined }));
                            }}
                            placeholder='{"x-api-key": "..."}'
                            autoComplete="off"
                          />
                          {fieldErrors.headers && <p className="api-field__error" role="alert">{fieldErrors.headers}</p>}
                        </div>
                      </div>
                      <div className="api-grid-2">
                        <div className="api-field">
                          <label htmlFor="api-path-expiries">Expiries endpoint template</label>
                          <input id="api-path-expiries" className="api-input" type="text" value={httpExpiriesPath} onChange={e => setHttpExpiriesPath(e.target.value)} />
                        </div>
                        <div className="api-field">
                          <label htmlFor="api-path-chain">Option chain endpoint template</label>
                          <input id="api-path-chain" className="api-input" type="text" value={httpChainPath} onChange={e => setHttpChainPath(e.target.value)} />
                        </div>
                      </div>
                      <div className="api-grid-2">
                        <div className="api-field">
                          <label htmlFor="api-path-futures">Futures endpoint template</label>
                          <input id="api-path-futures" className="api-input" type="text" value={httpFuturesPath} onChange={e => setHttpFuturesPath(e.target.value)} />
                        </div>
                        <div className="api-field">
                          <label htmlFor="api-fm-data">Payload wrapper path (e.g. data.result)</label>
                          <input id="api-fm-data" className="api-input" type="text" value={fieldMap.dataPath} onChange={e => setFieldMap(m => ({ ...m, dataPath: e.target.value }))} placeholder="Auto" />
                        </div>
                      </div>
                      <div className="api-grid-2">
                        <div className="api-field">
                          <label htmlFor="api-fm-expiries">Expiries array key</label>
                          <input id="api-fm-expiries" className="api-input" type="text" value={fieldMap.expiriesKey} onChange={e => setFieldMap(m => ({ ...m, expiriesKey: e.target.value }))} placeholder="expiries" />
                        </div>
                        <div className="api-field">
                          <label htmlFor="api-fm-spot">Spot price key</label>
                          <input id="api-fm-spot" className="api-input" type="text" value={fieldMap.spotKey} onChange={e => setFieldMap(m => ({ ...m, spotKey: e.target.value }))} placeholder="spot" />
                        </div>
                      </div>
                      <div className="api-grid-2">
                        <div className="api-field">
                          <label htmlFor="api-fm-prev-close">Previous close key</label>
                          <input id="api-fm-prev-close" className="api-input" type="text" value={fieldMap.prevCloseKey} onChange={e => setFieldMap(m => ({ ...m, prevCloseKey: e.target.value }))} placeholder="prevClose" />
                        </div>
                        <div className="api-field">
                          <label htmlFor="api-fm-strikes">Strikes array key</label>
                          <input id="api-fm-strikes" className="api-input" type="text" value={fieldMap.strikesKey} onChange={e => setFieldMap(m => ({ ...m, strikesKey: e.target.value }))} placeholder="strikes" />
                        </div>
                      </div>
                      <div className="api-grid-2">
                        <div className="api-field">
                          <label htmlFor="api-fm-strike">Strike value key</label>
                          <input id="api-fm-strike" className="api-input" type="text" value={fieldMap.strikeKey} onChange={e => setFieldMap(m => ({ ...m, strikeKey: e.target.value }))} placeholder="strike" />
                        </div>
                        <div className="api-field">
                          <label htmlFor="api-fm-ltp">Last price (LTP) key</label>
                          <input id="api-fm-ltp" className="api-input" type="text" value={fieldMap.ltpKey} onChange={e => setFieldMap(m => ({ ...m, ltpKey: e.target.value }))} placeholder="ltp" />
                        </div>
                      </div>
                      <div className="api-grid-2">
                        <div className="api-field">
                          <label htmlFor="api-fm-call">Call leg key</label>
                          <input id="api-fm-call" className="api-input" type="text" value={fieldMap.callKey} onChange={e => setFieldMap(m => ({ ...m, callKey: e.target.value }))} placeholder="call" />
                        </div>
                        <div className="api-field">
                          <label htmlFor="api-fm-put">Put leg key</label>
                          <input id="api-fm-put" className="api-input" type="text" value={fieldMap.putKey} onChange={e => setFieldMap(m => ({ ...m, putKey: e.target.value }))} placeholder="put" />
                        </div>
                      </div>
                      <div className="api-grid-2">
                        <div className="api-field">
                          <label htmlFor="api-fm-oi">Open interest (OI) key</label>
                          <input id="api-fm-oi" className="api-input" type="text" value={fieldMap.oiKey} onChange={e => setFieldMap(m => ({ ...m, oiKey: e.target.value }))} placeholder="oi" />
                        </div>
                        <div className="api-field">
                          <label htmlFor="api-fm-prev-oi">Previous OI key</label>
                          <input id="api-fm-prev-oi" className="api-input" type="text" value={fieldMap.prevOiKey} onChange={e => setFieldMap(m => ({ ...m, prevOiKey: e.target.value }))} placeholder="prevOi" />
                        </div>
                      </div>
                      <div className="api-grid-2">
                        <div className="api-field">
                          <label htmlFor="api-fm-volume">Volume key</label>
                          <input id="api-fm-volume" className="api-input" type="text" value={fieldMap.volumeKey} onChange={e => setFieldMap(m => ({ ...m, volumeKey: e.target.value }))} placeholder="volume" />
                        </div>
                        <div className="api-field">
                          <label htmlFor="api-fm-iv">Implied volatility (IV) key</label>
                          <input id="api-fm-iv" className="api-input" type="text" value={fieldMap.ivKey} onChange={e => setFieldMap(m => ({ ...m, ivKey: e.target.value }))} placeholder="iv" />
                        </div>
                      </div>
                      <div className="api-grid-2">
                        <div className="api-field">
                          <label htmlFor="api-fm-delta">Delta key</label>
                          <input id="api-fm-delta" className="api-input" type="text" value={fieldMap.deltaKey} onChange={e => setFieldMap(m => ({ ...m, deltaKey: e.target.value }))} placeholder="delta" />
                        </div>
                        <div className="api-field">
                          <label htmlFor="api-fm-futures-months">Futures months array key</label>
                          <input id="api-fm-futures-months" className="api-input" type="text" value={fieldMap.futuresMonthsKey} onChange={e => setFieldMap(m => ({ ...m, futuresMonthsKey: e.target.value }))} placeholder="months" />
                        </div>
                      </div>
                      <div className="api-grid-2">
                        <div className="api-field">
                          <label htmlFor="api-fm-futures-date">Futures expiry date key</label>
                          <input id="api-fm-futures-date" className="api-input" type="text" value={fieldMap.futuresDateKey} onChange={e => setFieldMap(m => ({ ...m, futuresDateKey: e.target.value }))} placeholder="date" />
                        </div>
                        <div className="api-field">
                          <label htmlFor="api-fm-candles">Futures candles array key</label>
                          <input id="api-fm-candles" className="api-input" type="text" value={fieldMap.candlesKey} onChange={e => setFieldMap(m => ({ ...m, candlesKey: e.target.value }))} placeholder="candles" />
                        </div>
                      </div>
                    </div>
                  </details>
                </>
              )}
            </div>

            {feedback && (
              <div className={`api-banner is-${feedback.tone}`} role={feedback.tone === 'err' ? 'alert' : 'status'}>
                {feedback.text}
              </div>
            )}

            <div className="api-actions">
              <Button size="S" intent="secondary" onClick={() => void handleTest()} disabled={Boolean(busy) || locked}>
                <Key size={16} aria-hidden="true" />
                <span>{busy === 'test' ? 'Testing…' : 'Test Connection'}</span>
              </Button>
              <Button size="S" intent="primary" onClick={() => void handleSaveAndConnect()} disabled={Boolean(busy) || locked}>
                <span>{busy === 'save' ? 'Saving…' : 'Save & Connect'}</span>
              </Button>
              {isApiActive && (
                <Button size="S" intent="secondary" onClick={() => navigate('/overview')}>
                  Open Overview
                </Button>
              )}
            </div>

            <div className="api-privacy">
              <p style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <ShieldCheck size={16} aria-hidden="true" />
                <span>Your credentials are stored locally on your computer and used only for your configured API connection.</span>
              </p>
              <details>
                <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Storage &amp; transport details</summary>
                <p style={{ marginTop: 6 }}>
                  Credentials are saved locally in an encrypted file using a machine-local key, never placed in browser localStorage, URLs, or API status responses, and sent only over HTTPS (or explicit localhost bridges) with HTTP redirects blocked to prevent token forwarding.
                </p>
              </details>
            </div>
          </section>
        )}

        {/* Separate Connection Management (Only when API config / saved credentials exist) */}
        {(hasSavedApi || isApiActive) && !locked && (
          <section className="api-manage-card" aria-label="Saved API management">
            <div className="api-card-head">
              <div>
                <h2>Manage Saved API Connection</h2>
                <p className="api-card-sub">
                  Pause your active connection without erasing saved credentials, reconnect later, or permanently delete saved credentials.
                </p>
              </div>
            </div>
            <div className="api-actions">
              {!isApiActive && savedApiProfile && (
                <Button size="S" intent="secondary" onClick={() => void handleReconnect()} disabled={Boolean(busy)}>
                  {busy === 'reconnect' ? 'Reconnecting…' : 'Reconnect Saved API'}
                </Button>
              )}
              {isApiActive && (
                <Button size="S" intent="secondary" onClick={() => void handleDisconnect()} disabled={Boolean(busy)}>
                  {busy === 'disconnect' ? 'Disconnecting…' : 'Disconnect'}
                </Button>
              )}
              {!confirmDelete && (
                <Button size="S" intent="secondary" onClick={() => setConfirmDelete(true)} disabled={Boolean(busy)}>
                  <Trash size={16} aria-hidden="true" />
                  <span>Delete saved credentials</span>
                </Button>
              )}
            </div>
            {confirmDelete && (
              <div className="api-confirm-row" role="alertdialog" aria-label="Confirm credential deletion">
                <span>Permanently delete saved API credentials and configuration from this computer?</span>
                <Button size="S" intent="primary" onClick={() => void handleDeleteConfirmed()} disabled={busy === 'delete'}>
                  {busy === 'delete' ? 'Deleting…' : 'Confirm Delete'}
                </Button>
                <Button size="S" intent="secondary" onClick={() => setConfirmDelete(false)} disabled={busy === 'delete'}>
                  Cancel
                </Button>
              </div>
            )}
          </section>
        )}
        </div>
      </PageContainer>
    </WorkspaceLayout>
  );
}
