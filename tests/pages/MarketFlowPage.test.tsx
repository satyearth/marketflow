import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Underlying } from '@/services/underlyings';
import type { MarketFlow } from '@/pages/market-flow/marketFlowModel';

const hook = vi.hoisted(() => ({ flow: null as MarketFlow | null, universe: [] as string[], window: 'day', scope: 'all' }));
vi.mock('@/pages/market-flow/useMarketFlow', () => ({
  useMarketFlow: (universe: Array<{ symbol: string }>, settings: { window: string; scope: string }) => {
    hook.universe = universe.map(item => item.symbol);
    hook.window = settings.window;
    hook.scope = settings.scope;
    return {
      flow: hook.flow,
      market: hook.flow ? { at: Date.parse('2026-10-09T10:15:00+05:30') } : null,
      loading: !hook.flow,
      error: null,
      provider: null,
      connectionState: null,
      futuresRead: 0,
      futuresTotal: 0,
      session: null,
      rescan: () => undefined,
    };
  },
}));

import { MarketFlowPage } from '@/pages/market-flow/MarketFlowPage';

const sampleStock = (symbol: string, side: 'bullish' | 'bearish', rank: number) => ({
  symbol,
  name: `${symbol} Ltd`,
  kind: 'stock' as const,
  sector: 'energy',
  sectorLabel: 'Energy',
  lot: 500,
  expiry: '2026-10-27',
  spot: 1000,
  prevClose: 990,
  spotChangePct: side === 'bullish' ? 1.5 : -1.5,
  fut: null,
  futDay: null,
  futHour: null,
  futQuarter: null,
  futures: 'read' as const,
  changePct: side === 'bullish' ? 1.5 : -1.5,
  source: 'futures' as const,
  oiChangePct: 5.2,
  buildUp: (side === 'bullish' ? 'LONG_BUILD' : 'SHORT_BUILD') as 'LONG_BUILD' | 'SHORT_BUILD',
  side,
  options: { putOi: 1000, callOi: 900, putOiAdded: 100, callOiAdded: 50, pcr: 1.11 },
  support: { strike: 980, oi: 500000, oiChange: 10000, distancePct: -2 },
  support2: null,
  resistance: { strike: 1040, oi: 450000, oiChange: 10000, distancePct: 4 },
  resistance2: null,
  zone: null,
  profile: [],
  zoneNote: null,
  checks: [{ id: 'fresh' as const, label: 'Fresh', pass: true, note: 'On time' }],
  strength: 0.8,
  rank,
  candles: [],
});

const empty: MarketFlow = {
  asOf: 0, date: '2026-10-09', window: 'day', floorPct: 0.5, stocks: [], sectors: [], bullish: [], bearish: [], rangebound: [], unread: [],
  buckets: { LONG_BUILD: [], SHORT_BUILD: [], SHORT_COVER: [], LONG_UNWIND: [] }, featured: { bullish: [], bearish: [] },
  futures: { read: 0, unavailable: 0, failed: 0, pending: 0, total: 0, latestAt: null }, provisional: false,
};

const nifty = { symbol: 'NIFTY', name: 'Nifty 50', apiKey: 'NSE:NIFTY50', lot: 65, kind: 'index', exch: 'NSE' } as Underlying;
const reliance = { symbol: 'RELIANCE', name: 'Reliance', apiKey: 'NSE:RELIANCE', lot: 500, kind: 'stock', exch: 'NSE' } as Underlying;
const suzlon = { symbol: 'SUZLON', name: 'Suzlon', apiKey: 'NSE:SUZLON', lot: 8000, kind: 'stock', exch: 'NSE' } as Underlying;
const page = (universe: Underlying[] = []) => render(<MemoryRouter><MarketFlowPage universe={universe} /></MemoryRouter>);

beforeEach(() => { localStorage.clear(); hook.flow = empty; });
afterEach(cleanup);

describe('MarketFlowPage', () => {
  it('renders breadth summary, interactive flow view tiles, table view toggle, and detail drawer', () => {
    const bull = sampleStock('RELIANCE', 'bullish', 1);
    const bear = sampleStock('SUZLON', 'bearish', 1);
    hook.flow = {
      ...empty,
      stocks: [bull, bear],
      bullish: [bull],
      bearish: [bear],
      sectors: [{ id: 'energy', label: 'Energy', count: 2, bullish: 1, bearish: 1, rangebound: 0, unread: 0, lean: 'mixed', changePct: 0.2, symbols: ['RELIANCE', 'SUZLON'] }],
    };
    page([nifty, reliance, suzlon]);
    expect(screen.getByRole('region', { name: 'Bullish Flow (1)' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Bearish Flow (1)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /RELIANCE/ }));
    expect(screen.getByRole('complementary', { name: 'RELIANCE instrument details' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Table View' }));
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('offers timeframe, asset scope, and universe switches, and remembers them', () => {
    const view = page([nifty, reliance, suzlon]);
    expect(hook.universe).toEqual(['NIFTY', 'RELIANCE', 'SUZLON']);
    expect(hook.window).toBe('day');
    expect(hook.scope).toBe('all');

    fireEvent.click(screen.getByRole('radio', { name: '1h' }));
    expect(hook.window).toBe('1h');
    expect(view.container.querySelector('.ui-flow')).toHaveAttribute('data-window', '1h');
    expect(localStorage.getItem('orderFlow:window:v1')).toBe('1h');

    fireEvent.click(screen.getByRole('radio', { name: 'Stocks' }));
    expect(hook.scope).toBe('stocks');
    expect(localStorage.getItem('orderFlow:scope:v1')).toBe('stocks');

    fireEvent.click(screen.getByRole('radio', { name: 'Nifty 50' }));
    expect(hook.universe).toEqual(['NIFTY', 'RELIANCE']);
    expect(localStorage.getItem('orderFlow:universe:v1')).toBe('nifty50');

    // Selecting Indices disables stock-only Nifty 50 filter rather than silently breaking index discovery
    fireEvent.click(screen.getByRole('radio', { name: 'Indices' }));
    expect(screen.getByRole('radio', { name: 'Nifty 50' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'All Exchanges' })).toBeInTheDocument();
  });

  it('distinguishes 50 stocks + 1 index in Nifty 50 scope and separates Indices from equity sectors', () => {
    const idxStock = { ...sampleStock('NIFTY', 'bullish', 1), kind: 'index' as const, sector: 'index', sectorLabel: 'Indices' };
    const eq1 = sampleStock('RELIANCE', 'bullish', 2);
    const eq2 = { ...sampleStock('TECHM', 'bearish', 1), sector: 'it', sectorLabel: 'IT' };
    localStorage.setItem('orderFlow:universe:v1', 'nifty50');
    hook.flow = {
      ...empty,
      stocks: [idxStock, eq1, eq2],
      bullish: [idxStock, eq1],
      bearish: [eq2],
      sectors: [
        { id: 'energy', label: 'Energy', count: 1, bullish: 1, bearish: 0, rangebound: 0, unread: 0, lean: 'bullish', changePct: 1.5, symbols: ['RELIANCE'] },
        { id: 'it', label: 'IT', count: 1, bullish: 0, bearish: 1, rangebound: 0, unread: 0, lean: 'bearish', changePct: -1.5, symbols: ['TECHM'] },
        { id: 'index', label: 'Indices', count: 1, bullish: 1, bearish: 0, rangebound: 0, unread: 0, lean: 'bullish', changePct: 1.5, symbols: ['NIFTY'] },
      ],
    };
    page([nifty, reliance, suzlon]);
    expect(screen.getByRole('status')).toHaveTextContent('Nifty 50 scope: 2 stocks + 1 index');
    expect(screen.getByText(/Indices median \(1\):/)).toBeInTheDocument();
    const sectorTrigger = screen.getByRole('combobox', { name: 'Sector filter' });
    fireEvent.click(sectorTrigger);
    const sectorMenu = screen.getByRole('listbox', { name: 'Sector filter' });
    expect(sectorMenu).toHaveTextContent('Energy');
    expect(sectorMenu).not.toHaveTextContent('Indices');
  });

  it('shows loading skeletons and status text while nothing is read', () => {
    hook.flow = null;
    const { container } = page();
    expect(screen.getByRole('status')).toHaveTextContent('Loading the market…');
    expect(container.querySelectorAll('.mf-ws-skeleton').length).toBeGreaterThanOrEqual(1);
  });
});
