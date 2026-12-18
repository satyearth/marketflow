import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Underlying } from '@/services/underlyings';

const mocks = vi.hoisted(() => ({
  feedStatus: vi.fn(),
  fetchOptionChain: vi.fn(),
}));

vi.mock('@/pages/market-flow/feed', async importOriginal => {
  const actual = await importOriginal<typeof import('@/pages/market-flow/feed')>();
  return { ...actual, feedStatus: mocks.feedStatus };
});

vi.mock('@/pages/option-chain/optionChain', () => ({
  fetchOptionChain: mocks.fetchOptionChain,
}));

import { OptionChainPage } from '@/pages/option-chain/OptionChainPage';

const universe: Underlying[] = [
  { symbol: 'NIFTY', name: 'Nifty 50', apiKey: 'NSE:NIFTY50', lot: 75, kind: 'index', exch: 'NSE', supported: true },
  { symbol: 'SENSEX', name: 'BSE Sensex', apiKey: 'BSE:SENSEX', lot: 20, kind: 'index', exch: 'BSE', supported: true },
  { symbol: 'RELIANCE', name: 'Reliance', apiKey: 'NSE:RELIANCE', lot: 500, kind: 'stock', exch: 'NSE', sector: 'oil-gas', supported: true },
  { symbol: 'SUZLON', name: 'Suzlon Energy', apiKey: 'NSE:SUZLON', lot: 8000, kind: 'stock', exch: 'NSE', sector: 'power-utilities', supported: true },
  { symbol: 'OLDIDX', name: 'Unsupported Index', apiKey: 'BSE:OLDIDX', lot: 50, kind: 'index', exch: 'BSE', supported: false, hasOptions: false },
];

const AT = Date.parse('2026-10-30T11:30:00+05:30');
const mkQuote = (strike: number, side: 'CE' | 'PE', ltp: number, oi: number) => ({
  strike, side, ltp, prevClose: ltp * 0.9, oi, prevOi: oi * 0.9, volume: 1000, prevVolumeLots: null,
  avgPrice: ltp, iv: 15, bid: ltp - 1, ask: ltp + 1, bidQty: 75, askQty: 75, dayHigh: ltp + 2, dayLow: ltp - 2, lastTradeAt: AT, delta: null,
});

beforeEach(() => {
  localStorage.clear();
  mocks.feedStatus.mockResolvedValue({
    configured: true,
    connectionState: 'demo_mode',
    provider: { id: 'demo', label: 'Demo market', alwaysLive: true, dataKind: 'simulated' },
    ready: true,
    lastError: null,
  });
  mocks.fetchOptionChain.mockResolvedValue({
    symbol: 'NIFTY',
    session: '2026-10-30',
    expiries: ['2026-11-26', '2026-12-31'],
    expiry: '2026-11-26',
    series: {
      symbol: 'NIFTY', kind: 'index', expiry: '2026-11-26', lot: 75, lotSource: 'catalogue',
      at: AT, spot: 25000, spotPrevClose: 24900, atm: 25000,
      quotes: [
        mkQuote(24900, 'CE', 180, 10_000), mkQuote(24900, 'PE', 60, 80_000),
        mkQuote(25000, 'CE', 110, 50_000), mkQuote(25000, 'PE', 100, 50_000),
        mkQuote(25100, 'CE', 65, 90_000), mkQuote(25100, 'PE', 160, 12_000),
      ],
    },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('OptionChainPage', () => {
  it('labels a connected test feed as simulated in the sidebar', async () => {
    mocks.feedStatus.mockResolvedValue({
      configured: true, connectionState: 'connected', ready: true,
      provider: { id: 'http', label: 'Test fixture', dataKind: 'simulated' },
    });
    render(<MemoryRouter><OptionChainPage universe={universe} /></MemoryRouter>);
    const connection = await screen.findByTitle('Test fixture · Simulated feed');
    expect(connection).toHaveAttribute('href', '/setup');
    expect(connection).toHaveTextContent(/Test fixture\s*Simulated feed/);
    expect(connection).not.toHaveTextContent(/Live/);
  });

  it('offers an explicit switch when the saved symbol is missing on the new provider', async () => {
    localStorage.setItem('orderFlow:optionChainPrefs:v1', JSON.stringify({ symbol: 'SBIN' }));
    render(<MemoryRouter><OptionChainPage universe={universe} /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('SBIN options are not available');
    expect(screen.getByRole('combobox', { name: 'Select underlying symbol' })).toHaveTextContent('SBIN');
    expect(mocks.fetchOptionChain).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Switch to NIFTY' }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(mocks.fetchOptionChain).toHaveBeenCalledWith('NIFTY', undefined, expect.objectContaining({ exch: 'NSE' }));
  });

  it('renders complete-chain summary, strike table, columns toggle, strike detail, and charts', async () => {
    render(<MemoryRouter><OptionChainPage universe={universe} /></MemoryRouter>);
    await waitFor(() => expect(screen.getByText(/OI Put-Call Ratio/)).toBeInTheDocument());

    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText('Calls (CE)')).toBeInTheDocument();
    expect(screen.getByText('Puts (PE)')).toBeInTheDocument();
    expect(screen.getByText(/Simulated Black-Scholes Greeks/)).toBeInTheDocument();
    expect(screen.getByText(/straddle ÷ spot/)).toBeInTheDocument();
    expect(screen.queryByText(/1σ est\./)).not.toBeInTheDocument();

    // Open strike detail drawer on row click
    fireEvent.click(screen.getByText(/25000 ATM/));
    expect(screen.getByText(/Strike 25000/)).toBeInTheDocument();

    // Switch to Charts & Analytics tab and check Max Pain
    fireEvent.click(screen.getByRole('tab', { name: 'Charts & Analytics' }));
    expect(screen.getByText(/Max Pain: 25000/)).toBeInTheDocument();

    // Switch to Payoff Calculator tab and check Payoff Diagram
    fireEvent.click(screen.getByRole('tab', { name: /Payoff Calculator/ }));
    expect(await screen.findByText(/Expiry Payoff Diagram/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Option Chain/ }));

    // Toggle column menu
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    expect(screen.getByRole('group', { name: 'Column visibility' })).toBeInTheDocument();

    // Open advanced filters and filter to BSE F&O -> verify SENSEX loads while NIFTY is excluded
    fireEvent.click(screen.getByRole('button', { name: /Filters/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'BSE F&O' }));
    const combo = screen.getByRole('combobox', { name: 'Select underlying symbol' });
    fireEvent.click(combo);
    let optionValues = screen.getAllByRole('option').map(o => o.getAttribute('data-value'));
    expect(optionValues).toContain('SENSEX');
    expect(optionValues).not.toContain('NIFTY');
    fireEvent.click(combo); // close
    await waitFor(() => expect(mocks.fetchOptionChain).toHaveBeenCalledWith('SENSEX', undefined, expect.any(Object)));

    // Filter strictly to Nifty 50 Stocks and verify NIFTY index is excluded
    fireEvent.click(screen.getByRole('radio', { name: 'All F&O' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Nifty 50 Stocks' }));
    fireEvent.click(combo);
    optionValues = screen.getAllByRole('option').map(o => o.getAttribute('data-value'));
    expect(optionValues).toContain('RELIANCE');
    expect(optionValues).not.toContain('SUZLON');
    expect(optionValues).not.toContain('NIFTY');
    fireEvent.click(combo);
    await waitFor(() => expect(mocks.fetchOptionChain).toHaveBeenCalledWith('RELIANCE', undefined, expect.any(Object)));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh' })).not.toBeDisabled());
  });
});
