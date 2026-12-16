import { describe, expect, it } from 'vitest';
import {
  filterInstruments,
  getEligibleIndices,
  isNifty50Constituent,
  sectorOptionsOf,
  summarizeInstrumentAvailability,
} from '@/domain/instrumentFilters';
import type { Underlying } from '@/services/underlyings';

const sampleUniverse: Underlying[] = [
  { symbol: 'NIFTY', name: 'Nifty 50', apiKey: 'NSE:NIFTY50', lot: 65, kind: 'index', exch: 'NSE', supported: true },
  { symbol: 'BANKNIFTY', name: 'Nifty Bank', apiKey: 'NSE:BANKNIFTY', lot: 30, kind: 'index', exch: 'NSE', supported: true },
  { symbol: 'FINNIFTY', name: 'Nifty Financial Services', apiKey: 'NSE:FINNIFTY', lot: 60, kind: 'index', exch: 'NSE', supported: true },
  { symbol: 'MIDCPNIFTY', name: 'Nifty Midcap Select', apiKey: 'NSE:MIDCPNIFTY', lot: 120, kind: 'index', exch: 'NSE', supported: true },
  { symbol: 'NIFTYNXT50', name: 'Nifty Next 50', apiKey: 'NSE:NIFTYNXT50', lot: 25, kind: 'index', exch: 'NSE', supported: true },
  { symbol: 'SENSEX', name: 'BSE Sensex', apiKey: 'BSE:SENSEX', lot: 20, kind: 'index', exch: 'BSE', supported: true },
  { symbol: 'BANKEX', name: 'BSE Bankex', apiKey: 'BSE:BANKEX', lot: 30, kind: 'index', exch: 'BSE', supported: true },
  { symbol: 'RELIANCE', name: 'Reliance Industries', apiKey: 'NSE:RELIANCE', lot: 500, kind: 'stock', exch: 'NSE', sector: 'oil-gas', supported: true },
  { symbol: 'SUZLON', name: 'Suzlon Energy', apiKey: 'NSE:SUZLON', lot: 8000, kind: 'stock', exch: 'NSE', sector: 'power-utilities', supported: true },
  { symbol: 'BSEFO_UNSUP', name: 'Unsupported Co', apiKey: 'BSE:UNSUP', lot: 100, kind: 'stock', exch: 'BSE', sector: 'other', supported: false },
];

describe('src/domain/instrumentFilters.ts', () => {
  it('separates NIFTY index cleanly from Nifty 50 constituent stocks', () => {
    expect(isNifty50Constituent(sampleUniverse[0])).toBe(false); // NIFTY is an index, NOT a constituent stock
    expect(isNifty50Constituent(sampleUniverse[7])).toBe(true);  // RELIANCE is a Nifty 50 constituent stock
    expect(isNifty50Constituent(sampleUniverse[8])).toBe(false); // SUZLON is F&O non-Nifty-50 stock

    const n50 = filterInstruments(sampleUniverse, { exchange: 'ALL', group: 'nifty50', sector: 'all', onlySupported: true });
    expect(n50.map(u => u.symbol)).toEqual(['RELIANCE']);
  });

  it('supports All F&O, NSE F&O, BSE F&O, Indices, Stocks, Sector-wise, and unsupported filtering', () => {
    const allSupported = filterInstruments(sampleUniverse, { exchange: 'ALL', group: 'all', sector: 'all', onlySupported: true });
    expect(allSupported).toHaveLength(9); // SUZLON included; unsupported excluded

    const nse = filterInstruments(sampleUniverse, { exchange: 'NSE', group: 'all', sector: 'all', onlySupported: true });
    expect(nse.map(u => u.symbol)).toContain('NIFTYNXT50');
    expect(nse.map(u => u.symbol)).not.toContain('SENSEX');

    const bse = filterInstruments(sampleUniverse, { exchange: 'BSE', group: 'all', sector: 'all', onlySupported: true });
    expect(bse.map(u => u.symbol)).toEqual(['SENSEX', 'BANKEX']);

    const indices = getEligibleIndices(filterInstruments(sampleUniverse, { exchange: 'ALL', group: 'indices', sector: 'all', onlySupported: true }));
    expect(indices.map(u => u.symbol)).toEqual(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'NIFTYNXT50', 'SENSEX', 'BANKEX']);

    const powerSector = filterInstruments(sampleUniverse, { exchange: 'ALL', group: 'all', sector: 'power-utilities', onlySupported: true });
    expect(powerSector.map(u => u.symbol)).toEqual(['SUZLON']);

    const secOpts = sectorOptionsOf(sampleUniverse, { 'oil-gas': 'Oil & Gas', 'power-utilities': 'Power & Utilities' });
    expect(secOpts.map(s => s.id)).toContain('power-utilities');

    const avail = summarizeInstrumentAvailability(sampleUniverse, 'any');
    expect(avail.supported).toBe(9);
    expect(avail.unsupported).toBe(1);
    expect(avail.unsupportedSymbols).toEqual(['BSEFO_UNSUP']);
  });
});
