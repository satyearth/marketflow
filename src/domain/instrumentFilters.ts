import { NIFTY_50 } from '@/pages/market-flow/nifty50';
import type { Underlying } from '@/services/underlyings';

/**
 * Shared instrument discovery & multi-facet filtering helpers for Phases 3 & 4.
 *
 * Strictly separates Index F&O (e.g. `NIFTY`, `BANKNIFTY`, `FINNIFTY`,
 * `MIDCPNIFTY`, `NIFTYNXT50`, `SENSEX`, `BANKEX`) from `Nifty 50 constituents`
 * (the 50 index member stocks) and never hardcodes a fixed instrument count.
 */

export type ExchangeFilter = 'ALL' | 'NSE' | 'BSE';
export type InstrumentGroup = 'all' | 'indices' | 'stocks' | 'nifty50';

export interface InstrumentFilterCriteria {
  exchange: ExchangeFilter;
  group: InstrumentGroup;
  sector: string; // 'all' or sector id
  search?: string;
  onlySupported?: boolean;
  contractKind?: 'any' | 'options' | 'futures';
}

export const MAJOR_INDEX_ORDER = [
  'NIFTY',
  'BANKNIFTY',
  'FINNIFTY',
  'MIDCPNIFTY',
  'NIFTYNXT50',
  'SENSEX',
  'BANKEX',
  'SENSEX50',
  'FOCIT',
] as const;

const NIFTY_50_SET = new Set<string>(NIFTY_50);
const INDEX_RANK = new Map<string, number>(MAJOR_INDEX_ORDER.map((s, i) => [s, i]));

/** True strictly for NIFTY 50 constituent STOCKS (never true for the NIFTY index itself). */
export function isNifty50Constituent(u: Pick<Underlying, 'symbol' | 'kind'>): boolean {
  return u.kind === 'stock' && NIFTY_50_SET.has(u.symbol);
}

export function isInstrumentSupported(
  u: Underlying,
  contractKind: 'any' | 'options' | 'futures' = 'any',
): boolean {
  if (u.supported === false) return false;
  if (contractKind === 'options' && u.hasOptions === false) return false;
  if (contractKind === 'futures' && u.hasFutures === false) return false;
  return true;
}

export function matchesInstrumentFilter(
  u: Underlying,
  criteria: InstrumentFilterCriteria,
): boolean {
  if ((criteria.onlySupported ?? true) && !isInstrumentSupported(u, criteria.contractKind ?? 'any')) {
    return false;
  }
  if (criteria.exchange !== 'ALL' && u.exch.toUpperCase() !== criteria.exchange) {
    return false;
  }
  if (criteria.group === 'indices' && u.kind !== 'index') return false;
  if (criteria.group === 'stocks' && u.kind !== 'stock') return false;
  if (criteria.group === 'nifty50' && !isNifty50Constituent(u)) return false;

  if (criteria.sector !== 'all') {
    if (criteria.sector === 'index') {
      if (u.kind !== 'index') return false;
    } else if (u.kind !== 'stock' || (u.sector ?? 'other') !== criteria.sector) {
      return false;
    }
  }

  const q = criteria.search?.trim().toUpperCase();
  if (q && !u.symbol.toUpperCase().includes(q) && !u.name.toUpperCase().includes(q)) {
    return false;
  }
  return true;
}

export function filterInstruments(
  list: readonly Underlying[],
  criteria: InstrumentFilterCriteria,
): Underlying[] {
  return list.filter(u => matchesInstrumentFilter(u, criteria));
}

export function getEligibleIndices(list: readonly Underlying[]): Underlying[] {
  return list
    .filter(u => u.kind === 'index')
    .sort((a, b) => {
      const ra = INDEX_RANK.get(a.symbol) ?? 999;
      const rb = INDEX_RANK.get(b.symbol) ?? 999;
      return ra - rb || a.symbol.localeCompare(b.symbol);
    });
}

export function sectorOptionsOf(
  list: readonly Underlying[],
  labels: Record<string, string>,
): Array<{ id: string; label: string; count: number }> {
  const counts = new Map<string, number>();
  for (const u of list) {
    if (u.kind !== 'stock') continue;
    const sec = u.sector ?? 'other';
    counts.set(sec, (counts.get(sec) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([id, count]) => ({ id, label: labels[id] ?? (id === 'other' ? 'Other' : id), count }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function summarizeInstrumentAvailability(
  list: readonly Underlying[],
  contractKind: 'any' | 'options' | 'futures' = 'any',
) {
  let supported = 0;
  let unsupported = 0;
  let indices = 0;
  let stocks = 0;
  let nse = 0;
  let bse = 0;
  const unsupportedSymbols: string[] = [];

  for (const u of list) {
    if (isInstrumentSupported(u, contractKind)) {
      supported++;
      if (u.kind === 'index') indices++;
      else stocks++;
      if (u.exch.toUpperCase() === 'BSE') bse++;
      else nse++;
    } else {
      unsupported++;
      unsupportedSymbols.push(u.symbol);
    }
  }

  return { total: list.length, supported, unsupported, indices, stocks, nse, bse, unsupportedSymbols };
}
