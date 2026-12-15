import { useEffect, useRef, useState } from 'react';
import { clearRequestCache } from '@/lib/requestCache';
import { getLatestTradingSessionDate, isMarketSessionTime } from '@/lib/marketSession';
import type { Underlying } from '@/lib/underlyings';
import { combineMonths, type FuturesMonth, type FuturesSeries } from '../options-scanner/futuresModel';
import { parseMarketFile, type ContractMarket } from '../options-scanner/contractScanModel';

/**
 * The page's data, all from its own server (server/index.mjs), whichever
 * provider feeds it: the market file every minute, and each underlying's
 * futures. Nothing here knows which broker (or the demo) is behind it.
 */

const API = (import.meta.env.VITE_API_BASE || '').replace(/\/$/, '');

export type DataKind = 'live' | 'delayed' | 'recorded' | 'reconstructed' | 'simulated';

export type ConnectionState =
  | 'not_configured'
  | 'connecting'
  | 'connected'
  | 'invalid_credentials'
  | 'token_expired'
  | 'rate_limited'
  | 'market_closed'
  | 'connection_failed'
  | 'data_unavailable'
  | 'demo_mode';

export interface FeedStatus {
  configured?: boolean;
  connectionState?: ConnectionState;
  provider: { id: string; label: string; alwaysLive: boolean; dataKind?: DataKind } | null;
  ready: boolean;
  /** The session the server's provider is on: today's, or a recorded day being replayed. */
  session?: string;
  market?: { at: number; date: string; series: number } | null;
  lastBuild?: { at: number; series: number; failed: number } | null;
  lastError: { at?: number; message: string } | null;
  universe?: number;
  supportedUniverse?: number;
  dynamicInstruments?: boolean;
  capabilities?: {
    exchanges: string[];
    stockCount: number;
    indexCount: number;
    options: boolean;
    futures: boolean;
    candles: 'observed' | 'reconstructed' | 'simulated' | boolean;
    openInterest: boolean | 'optional' | 'simulated' | 'recorded' | 'eod_archive';
    greeks: 'vendor' | 'simulated_model' | 'model_fallback' | 'optional' | boolean;
  } | null;
}

export interface PublicConfig {
  configured: boolean;
  providerId: string;
  hasUpstoxToken: boolean;
  hasHttpToken: boolean;
  hasHttpHeaders: boolean;
  envOverride?: boolean;
  connectionState?: ConnectionState;
  http: {
    baseUrl: string;
    expiriesPath: string;
    chainPath: string;
    futuresPath: string;
    rps: number;
    label: string;
    dataKind: DataKind;
    fieldMap?: Record<string, string> | null;
  };
}

export interface ProviderSpec {
  id: string;
  name: string;
  category: 'primary' | 'advanced';
  connectable: boolean;
  adapterStatus: 'implemented' | 'not_implemented';
  verificationStatus: 'verified_local' | 'mock_tested' | 'live_verified';
  requiresSecret: boolean;
  secretLabel: string | null;
  exchanges: string[];
  dataKindDefault: DataKind;
  rateLimitSummary: string;
  subscriptionNote: string;
  capabilities: Record<string, boolean | string>;
  description: string;
}

export interface BrokerEvaluationEntry {
  id: string;
  name: string;
  connectable: false;
  adapterStatus: 'not_implemented';
  authModel: string;
  rateLimit: string;
  subscription: string;
  notes: string;
  customHttpBridgePossible: boolean;
}

export interface ProvidersCatalogResponse {
  activeProviderId: string | null;
  connectionState: ConnectionState;
  providers: ProviderSpec[];
  brokerEvaluation: BrokerEvaluationEntry[];
}

export interface ConnectionTestResult {
  ok: boolean;
  connectionState: ConnectionState;
  message: string;
  sample?: { symbol: string; spot: number; strikes: number; expiry: string; hasOi?: boolean; hasGreeks?: boolean; hasIv?: boolean };
}

let statusPromise: Promise<FeedStatus | null> | null = null;
/** Which provider is behind the server; read once per visit (or refreshed after config changes). */
export function feedStatus(force = false): Promise<FeedStatus | null> {
  if (force) statusPromise = null;
  statusPromise ??= fetch(`${API}/api/status`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
  return statusPromise;
}

const CONFIG_HEADERS = {
  'Content-Type': 'application/json',
  'X-Requested-With': 'OrderFlow',
};

export async function fetchProviders(): Promise<ProvidersCatalogResponse> {
  const res = await fetch(`${API}/api/providers`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Providers ${res.status}`);
  return res.json();
}

export async function fetchConfig(): Promise<PublicConfig> {
  const res = await fetch(`${API}/api/config`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Config ${res.status}`);
  return res.json();
}

export async function testConfig(payload: Record<string, unknown>): Promise<ConnectionTestResult> {
  const res = await fetch(`${API}/api/config/test`, {
    method: 'POST',
    headers: CONFIG_HEADERS,
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Test failed (${res.status})`);
  return body;
}

export async function saveConfig(payload: Record<string, unknown>): Promise<PublicConfig> {
  const res = await fetch(`${API}/api/config`, {
    method: 'PUT',
    headers: CONFIG_HEADERS,
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Save failed (${res.status})`);
  statusPromise = null;
  clearRequestCache();
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('orderflow:provider-changed'));
  return body;
}

export async function deleteConfig(): Promise<PublicConfig> {
  const res = await fetch(`${API}/api/config`, {
    method: 'DELETE',
    headers: { 'X-Requested-With': 'OrderFlow' },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Delete failed (${res.status})`);
  statusPromise = null;
  clearRequestCache();
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('orderflow:provider-changed'));
  return body;
}

export function useFeedStatus(): FeedStatus | null {
  const [status, setStatus] = useState<FeedStatus | null>(null);
  useEffect(() => { let live = true; void feedStatus().then(s => { if (live) setStatus(s); }); return () => { live = false; }; }, []);
  return status;
}

/** True while the numbers can move: in market hours, or always for a provider that is always live (the demo). */
const moving = (status: FeedStatus | null) => Boolean(status?.provider?.alwaysLive) || isMarketSessionTime(Date.now());
const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';

export async function fetchMarket(signal?: AbortSignal): Promise<ContractMarket | null> {
  const res = await fetch(`${API}/api/market`, { cache: 'no-store', signal });
  if (!res.ok) throw new Error(res.status === 503 ? ((await res.json().catch(() => null))?.error ?? 'The market is still loading.') : `Market ${res.status}`);
  return parseMarketFile(await res.json());
}

export async function fetchMarketMinute(date: string, minute: string): Promise<ContractMarket | null> {
  const res = await fetch(`${API}/api/market/${date}/${minute}`);
  return res.ok ? parseMarketFile(await res.json()) : null;
}

export async function fetchFutures(symbol: string, session: string): Promise<FuturesSeries | null> {
  const res = await fetch(`${API}/api/futures/${encodeURIComponent(symbol)}?session=${session}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Futures ${symbol}: ${res.status}`);
  const body = await res.json() as { months: FuturesMonth[] };
  return combineMonths(symbol, body.months ?? []);
}

export async function fetchFuturesBatchRaw(symbols: readonly string[], session: string): Promise<{ results: Map<string, FuturesMonth[] | null>; failed: Set<string> }> {
  const res = await fetch(`${API}/api/futures?symbols=${symbols.map(encodeURIComponent).join(',')}&session=${session}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Futures batch: ${res.status}`);
  const body = await res.json() as { results?: Record<string, FuturesMonth[] | null>; failed?: string[] };
  const results = new Map<string, FuturesMonth[] | null>();
  const failed = new Set<string>(body.failed ?? []);
  for (const symbol of symbols) {
    if (failed.has(symbol)) continue;
    results.set(symbol, body.results?.[symbol] ?? null);
  }
  return { results, failed };
}

export async function fetchFuturesBatch(symbols: readonly string[], session: string): Promise<{ results: Map<string, FuturesSeries | null>; failed: Set<string> }> {
  const { results: raw, failed } = await fetchFuturesBatchRaw(symbols, session);
  const results = new Map<string, FuturesSeries | null>();
  for (const [symbol, months] of raw) {
    results.set(symbol, months ? combineMonths(symbol, months) : null);
  }
  return { results, failed };
}

/** The market file, read again every minute while the numbers can move. */
export function useMarketFeed() {
  const status = useFeedStatus();
  const [market, setMarket] = useState<ContractMarket | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => {
    const controller = new AbortController();
    fetchMarket(controller.signal)
      .then(next => {
        if (!next) return;
        setError(null);
        // A file from an earlier session is not today's board; a reading older than the one held is ignored.
        if (next.date < (statusRef.current?.session ?? getLatestTradingSessionDate(new Date()))) return;
        setMarket(current => (current && next.at <= current.at ? current : next));
      })
      .catch(err => { if (!controller.signal.aborted) setError(String(err?.message ?? err)); });
    return () => controller.abort();
  }, [tick]);

  useEffect(() => {
    const onProviderChange = () => {
      setMarket(null);
      setError(null);
      setTick(t => t + 1);
    };
    window.addEventListener('orderflow:provider-changed', onProviderChange);
    return () => window.removeEventListener('orderflow:provider-changed', onProviderChange);
  }, []);

  useEffect(() => {
    // Until the first file arrives, ask every five seconds; then once a minute while the numbers move.
    const timer = window.setInterval(() => {
      if (!visible()) return;
      if (!market || moving(statusRef.current)) setTick(value => value + 1);
    }, market ? 60_000 : 5_000);
    return () => window.clearInterval(timer);
  }, [market]);

  return { market, loading: !market, error, status, rescan: () => setTick(value => value + 1) };
}

const BATCH_SIZE = 20;
const BATCH_WORKERS = 3;

/** Each underlying's futures: read in batches (NIFTY first), and again every minute or two while the numbers move. */
export function useFuturesFeed(symbols: readonly string[], enabled: boolean, status: FeedStatus | null) {
  const [series, setSeries] = useState<ReadonlyMap<string, FuturesSeries | null>>(new Map());
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [done, setDone] = useState(0);
  const [tick, setTick] = useState(0);
  // The provider's session: today's, or the recorded day it replays.
  const session = status?.session ?? getLatestTradingSessionDate(new Date());
  const key = symbols.join(',');
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => {
    const onProviderChange = () => {
      setSeries(new Map());
      setFailed(new Set());
      setDone(0);
      setTick(t => t + 1);
    };
    window.addEventListener('orderflow:provider-changed', onProviderChange);
    return () => window.removeEventListener('orderflow:provider-changed', onProviderChange);
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    const every = statusRef.current?.provider?.alwaysLive ? 60_000 : 120_000;
    const timer = window.setInterval(() => { if (visible() && moving(statusRef.current)) setTick(value => value + 1); }, every);
    return () => window.clearInterval(timer);
  }, [enabled, status]);

  useEffect(() => {
    if (!enabled || !symbols.length) return undefined;
    let cancelled = false;
    // Put NIFTY in its own leading batch so the reference line lands immediately, then chunk the rest.
    const batches: string[][] = [];
    let start = 0;
    if (symbols[0] === 'NIFTY') { batches.push(['NIFTY']); start = 1; }
    for (let i = start; i < symbols.length; i += BATCH_SIZE) batches.push(symbols.slice(i, i + BATCH_SIZE));
    let cursor = 0;
    if (tick === 0) setDone(0);
    const readBatch = async (batch: string[]) => {
      try {
        const { results, failed: batchFailed } = await fetchFuturesBatch(batch, session);
        if (cancelled) return;
        setSeries(current => {
          const next = new Map(current);
          for (const [sym, val] of results) next.set(sym, val);
          return next;
        });
        setFailed(current => {
          let changed = false;
          const next = new Set(current);
          for (const sym of batch) {
            const isFail = batchFailed.has(sym);
            if (isFail && !next.has(sym)) { next.add(sym); changed = true; }
            else if (!isFail && next.has(sym)) { next.delete(sym); changed = true; }
          }
          return changed ? next : current;
        });
      } catch {
        // Fallback to single-symbol reads if batch endpoint is unavailable.
        await Promise.all(batch.map(async symbol => {
          let result: FuturesSeries | null = null;
          let ok = true;
          try { result = await fetchFutures(symbol, session); } catch { ok = false; }
          if (cancelled) return;
          if (ok || tick === 0) setSeries(current => new Map(current).set(symbol, result));
          setFailed(current => {
            if (ok ? !current.has(symbol) : current.has(symbol)) return current;
            const next = new Set(current);
            if (ok) next.delete(symbol); else next.add(symbol);
            return next;
          });
        }));
      }
      if (!cancelled && tick === 0) setDone(value => value + batch.length);
    };
    const worker = async () => { while (cursor < batches.length && !cancelled) await readBatch(batches[cursor++]); };
    void Promise.all(Array.from({ length: Math.min(BATCH_WORKERS, batches.length) }, worker));
    return () => { cancelled = true; };
    // `key` stands for the symbol list.
  }, [key, enabled, session, tick]);

  return { series, failed, read: tick === 0 ? Math.min(done, symbols.length) : symbols.length, total: symbols.length, session };
}

export type { Underlying };
