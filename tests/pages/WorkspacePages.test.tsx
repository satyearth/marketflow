import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Underlying } from '@/services/underlyings';
import type { MarketFlow } from '@/pages/market-flow/marketFlowModel';

const mockFlowState = vi.hoisted(() => ({ flow: null as MarketFlow | null }));

vi.mock('@/pages/market-flow/useMarketFlow', () => ({
  useMarketFlow: () => ({
    flow: mockFlowState.flow,
    market: { at: Date.parse('2026-12-14T11:00:00+05:30'), date: '2026-12-14', series: [] },
    loading: false,
    error: null,
    provider: { id: 'demo', label: 'Demo market', alwaysLive: true, dataKind: 'simulated' },
    connectionState: 'demo_mode',
    futuresRead: 2,
    futuresTotal: 2,
    rescan: vi.fn(),
  }),
}));

vi.mock('@/pages/market-flow/feed', async importOriginal => {
  const actual = await importOriginal<typeof import('@/pages/market-flow/feed')>();
  return {
    ...actual,
    feedStatus: vi.fn().mockResolvedValue({
      configured: true,
      connectionState: 'demo_mode',
      provider: { id: 'demo', label: 'Demo market', alwaysLive: true, dataKind: 'simulated' },
      ready: true,
      lastError: null,
    }),
  };
});

import { HelpPage } from '@/pages/help/HelpPage';
import { OverviewPage } from '@/pages/overview/OverviewPage';
import { SectorsPage } from '@/pages/sectors/SectorsPage';
import { SettingsPage } from '@/pages/settings/SettingsPage';

const sampleUniverse: Underlying[] = [
  { symbol: 'NIFTY', name: 'Nifty 50', apiKey: 'NSE:NIFTY50', lot: 65, kind: 'index', exch: 'NSE', supported: true },
  { symbol: 'SENSEX', name: 'BSE Sensex', apiKey: 'BSE:SENSEX', lot: 20, kind: 'index', exch: 'BSE', supported: true },
  { symbol: 'RELIANCE', name: 'Reliance Industries', apiKey: 'NSE:RELIANCE', lot: 500, kind: 'stock', exch: 'NSE', sector: 'oil-gas', supported: true },
];

mockFlowState.flow = {
  asOf: 1, date: '2026-12-14', window: 'day', floorPct: 0.5,
  stocks: [
    {
      symbol: 'NIFTY', name: 'Nifty 50', kind: 'index', sector: 'index', sectorLabel: 'Indices', lot: 65, expiry: '2026-12-29',
      spot: 26500, prevClose: 26450, spotChangePct: 0.19, fut: null, futDay: null, futHour: null, futQuarter: null,
      futures: 'read', changePct: 0.19, source: 'futures', oiChangePct: 2.1, buildUp: 'LONG_BUILD', side: 'rangebound',
      options: { putOi: 1000, callOi: 900, putOiAdded: 100, callOiAdded: 50, pcr: 1.11 },
      support: null, support2: null, resistance: null, resistance2: null, zone: null, profile: [], zoneNote: null,
      checks: [], strength: 0.4, rank: null, candles: [],
    },
    {
      symbol: 'RELIANCE', name: 'Reliance', kind: 'stock', sector: 'oil-gas', sectorLabel: 'Oil & Gas', lot: 500, expiry: '2026-12-29',
      spot: 1400, prevClose: 1380, spotChangePct: 1.45, fut: null, futDay: null, futHour: null, futQuarter: null,
      futures: 'read', changePct: 1.45, source: 'futures', oiChangePct: 5.2, buildUp: 'LONG_BUILD', side: 'bullish',
      options: { putOi: 5000, callOi: 4000, putOiAdded: 300, callOiAdded: 100, pcr: 1.25 },
      support: null, support2: null, resistance: null, resistance2: null, zone: null, profile: [], zoneNote: null,
      checks: [], strength: 0.8, rank: 1, candles: [],
    },
  ],
  sectors: [{ id: 'oil-gas', label: 'Oil & Gas', count: 1, bullish: 1, bearish: 0, rangebound: 0, unread: 0, lean: 'bullish', changePct: 1.45, symbols: ['RELIANCE'] }],
  bullish: [], bearish: [], rangebound: [], unread: [],
  buckets: { LONG_BUILD: [], SHORT_BUILD: [], SHORT_COVER: [], LONG_UNWIND: [] },
  featured: { bullish: [], bearish: [] },
  futures: { read: 2, unavailable: 0, failed: 0, pending: 0, total: 2, latestAt: 1 },
  provisional: false,
};

afterEach(cleanup);

describe('Phase 5 & 6 Workspace Pages', () => {
  it('renders Overview with independent index cards, breadth, movers, and sidebar navigation', async () => {
    render(
      <MemoryRouter initialEntries={['/overview']}>
        <Routes>
          <Route path="/overview" element={<OverviewPage universe={sampleUniverse} />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'Overview' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText(/Demo market/).length).toBeGreaterThan(0));
    expect(screen.getByText('SENSEX')).toBeInTheDocument();
    expect(screen.getByText('Market Direction Breadth')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Help' })).toBeInTheDocument();
  });

  it('renders Sectors drilldown cleanly, separates Index Derivatives when toggled, and resets filters', async () => {
    const prevSectors = mockFlowState.flow!.sectors;
    mockFlowState.flow!.sectors = [
      ...prevSectors,
      { id: 'index', label: 'Indices', count: 1, bullish: 0, bearish: 0, rangebound: 1, unread: 0, lean: 'rangebound', changePct: 0.19, symbols: ['NIFTY'] },
    ];
    try {
      render(
        <MemoryRouter initialEntries={['/sectors']}>
          <Routes>
            <Route path="/sectors" element={<SectorsPage universe={sampleUniverse} />} />
          </Routes>
        </MemoryRouter>,
      );
      expect(screen.getByRole('heading', { name: 'Sectors' })).toBeInTheDocument();
      await waitFor(() => expect(screen.getAllByText(/Demo market/).length).toBeGreaterThan(0));
      expect(screen.getByText('Oil & Gas')).toBeInTheDocument();
      expect(screen.getByText('RELIANCE')).toBeInTheDocument();
      // Indices are separated by default when Include Indices is off
      expect(screen.queryByRole('option', { name: /Index Derivatives/ })).not.toBeInTheDocument();

      // Toggle Include Indices -> reveals Separate Group · Index Derivatives cleanly without mixing into stock sectors
      fireEvent.click(screen.getByRole('button', { name: 'Include Indices' }));
      const idxOption = screen.getByRole('option', { name: /Index Derivatives/ });
      fireEvent.click(idxOption);
      expect(screen.getByRole('heading', { name: /Index Derivatives \(1\)/ })).toBeInTheDocument();
      expect(screen.getByText(/26,500\.00 pts/)).toBeInTheDocument();

      // Toggle Median method explanation
      fireEvent.click(screen.getByRole('button', { name: /Median method/ }));
      expect(screen.getByRole('note')).toHaveTextContent(/equal-weighted statistical median/i);

      // Search non-matching sector -> empty state + Reset restores
      fireEvent.change(screen.getByLabelText('Search sector'), { target: { value: 'ZZZZ' } });
      expect(screen.getByText(/No sectors match the current filter criteria/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
      expect(screen.getByText('Oil & Gas')).toBeInTheDocument();
      expect(screen.queryByRole('option', { name: /Index Derivatives/ })).not.toBeInTheDocument();
    } finally {
      mockFlowState.flow!.sectors = prevSectors;
    }
  });

  it('updates and resets Settings preferences locally with confirmation without touching secrets', async () => {
    localStorage.setItem('unrelated-custom-key', 'keep-me');
    render(
      <MemoryRouter initialEntries={['/settings']}>
        <Routes>
          <Route path="/settings" element={<SettingsPage universe={sampleUniverse} />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getAllByText(/Demo market/).length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole('radio', { name: 'Compact' }));
    expect(document.documentElement.dataset.density).toBe('compact');
    expect(screen.getByText('Saved locally')).toBeInTheDocument();

    // Reset Preferences requires explicit confirmation before clearing
    fireEvent.click(screen.getByRole('button', { name: 'Reset Preferences' }));
    expect(document.documentElement.dataset.density).toBe('compact');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Reset' }));
    expect(document.documentElement.dataset.density).toBe('comfortable');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.getItem('unrelated-custom-key')).toBe('keep-me');
  });

  it('filters Help topics interactively in plain English without broker-specific branding', async () => {
    render(
      <MemoryRouter initialEntries={['/help']}>
        <Routes>
          <Route path="/help" element={<HelpPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getAllByText(/Demo market/).length).toBeGreaterThan(0));
    expect(screen.queryByText(/Upstox/i)).not.toBeInTheDocument();
    expect(screen.getByText(/MarketFlow is intended for market analysis, education, and learning/)).toBeInTheDocument();

    const input = screen.getByLabelText('Search help topics');
    fireEvent.change(input, { target: { value: 'Max Pain' } });
    expect(screen.getByText('Option Chain, PCR, Max Pain, and Support / Resistance Heuristics')).toBeInTheDocument();
    expect(screen.getByText('1 topic shown')).toBeInTheDocument();

    // Category filter & empty state + Reset
    fireEvent.change(input, { target: { value: 'nonexistent-xyz' } });
    expect(screen.getByText(/No help topics matched/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reset search & category' }));
    expect(screen.getByText('13 topics shown')).toBeInTheDocument();
  });
});
