import { sharedFetch } from '@/lib/requestCache';
import { parseMarketFile, type ContractSeries } from '../options-scanner/contractScanModel';

const API = (import.meta.env.VITE_API_BASE || '').replace(/\/$/, '');

export interface ChainApiResponse {
  symbol: string;
  session: string;
  expiries: string[];
  expiry: string | null;
  series: ContractSeries | null;
}

export async function fetchOptionChain(
  symbol: string,
  expiry?: string,
  opts: { force?: boolean; signal?: AbortSignal; exch?: string } = {},
): Promise<ChainApiResponse> {
  const qs = new URLSearchParams();
  if (expiry) qs.set('expiry', expiry);
  if (opts.exch) qs.set('exch', opts.exch);
  const query = qs.toString();
  const url = `${API}/api/chain/${encodeURIComponent(symbol)}${query ? `?${query}` : ''}`;
  const res = opts.force
    ? await fetch(url, { cache: 'no-store', signal: opts.signal })
    : await sharedFetch(url, { signal: opts.signal }, { ttlMs: 5_000 });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error ?? `Option chain error (${res.status})`);
  }
  const body = await res.json() as {
    symbol: string;
    session: string;
    expiries: string[];
    expiry: string | null;
    series: unknown;
  };
  let parsedSeries: ContractSeries | null = null;
  if (body.series) {
    const wrapped = parseMarketFile({
      schema: 1,
      t: Date.now(),
      date: body.session || '2026-01-01',
      series: [body.series],
      minutes: [],
      ladders: {},
    });
    parsedSeries = wrapped?.series[0] ?? null;
  }
  return {
    symbol: body.symbol,
    session: body.session,
    expiries: body.expiries ?? [],
    expiry: body.expiry ?? null,
    series: parsedSeries,
  };
}
