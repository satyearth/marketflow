import fs from 'node:fs';
import path from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Underlying } from '@/services/underlyings';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { SelectMenu } from '@/components/ui/SelectMenu';
import { installUiTooltips } from '@/services/uiTooltips';
import { MaxPainChart, OiBarChart, OiChangeChart, VolumeChart } from '@/pages/option-chain/OptionChainCharts';
import type { OptionChainSnapshot } from '@/pages/option-chain/optionChainModel';

const mocks = vi.hoisted(() => ({
  feedStatus: vi.fn(),
  useMarketFlow: vi.fn(),
}));

vi.mock('@/pages/market-flow/feed', async importOriginal => {
  const actual = await importOriginal<typeof import('@/pages/market-flow/feed')>();
  return { ...actual, feedStatus: mocks.feedStatus };
});

vi.mock('@/pages/market-flow/useMarketFlow', () => ({
  useMarketFlow: mocks.useMarketFlow,
}));

import { AppShell } from '@/components/layout/AppShell';
import { OiAnalyticsPage } from '@/pages/open-interest/OiAnalyticsPage';

const sampleUniverse: Underlying[] = [
  { symbol: 'NIFTY', name: 'Nifty 50', apiKey: 'NSE:NIFTY50', lot: 75, kind: 'index', exch: 'NSE', supported: true },
];

const sampleChain: OptionChainSnapshot = {
  symbol: 'NIFTY',
  kind: 'index',
  expiry: '2026-11-26',
  lot: 75,
  spot: 25000,
  spotPrevClose: 24900,
  atmStrike: 25000,
  at: Date.parse('2026-10-30T11:30:00+05:30'),
  rows: [
    {
      strike: 25000,
      isAtm: true,
      call: {
        ltp: 110,
        prevClose: 100,
        change: 10,
        changePct: 10,
        oi: 150_000,
        prevOi: 100_000,
        oiChange: 50_000,
        oiChangePct: 50,
        volume: 2_500_000,
        avgPrice: 108,
        iv: 14.5,
        ivSource: 'model',
        bid: 109,
        ask: 111,
        bidQty: 75,
        askQty: 75,
        moneyness: 'ATM',
        delta: 0.5,
        gamma: 0.001,
        theta: -12,
        vega: 10,
        rho: 5,
        greeksSource: 'model',
      },
      put: {
        ltp: 100,
        prevClose: 105,
        change: -5,
        changePct: -4.76,
        oi: 200_000,
        prevOi: 250_000,
        oiChange: -50_000,
        oiChangePct: -20,
        volume: 1_250_000,
        avgPrice: 102,
        iv: 15.2,
        ivSource: 'model',
        bid: 99,
        ask: 101,
        bidQty: 75,
        askQty: 75,
        moneyness: 'ATM',
        delta: -0.5,
        gamma: 0.001,
        theta: -11,
        vega: 10,
        rho: -5,
        greeksSource: 'model',
      },
    },
  ],
  summary: {
    oiPcr: 1.33,
    volPcr: 0.5,
    totalCallOi: 150_000,
    totalPutOi: 200_000,
    totalCallOiChange: 50_000,
    totalPutOiChange: -50_000,
    totalCallVolume: 2_500_000,
    totalPutVolume: 1_250_000,
    highestCallOi: [{ strike: 25000, oi: 150_000, oiChange: 50_000 }],
    highestPutOi: [{ strike: 25000, oi: 200_000, oiChange: -50_000 }],
    highestCallOiAdd: { strike: 25000, oiChange: 50_000 },
    highestPutOiAdd: null,
    highestOiReduction: { strike: 25000, side: 'PE', oiChange: -50_000 },
    maxPain: { strike: 25000, totalPayout: 1_500_000, curve: [{ strike: 25000, totalPayout: 1_500_000, callPayout: 750_000, putPayout: 750_000 }] },
    support: 25000,
    resistance: 25000,
    atmStrike: 25000,
    atmStraddlePremium: 210,
    impliedMovePct: 0.84,
    meanCallIv: 14.5,
    meanPutIv: 15.2,
    ivSkew: 0.7,
    partial: false,
  },
};

function Boom({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) throw new Error('Simulated chart crash');
  return <div>Healthy view</div>;
}

beforeEach(() => {
  localStorage.clear();
  mocks.feedStatus.mockResolvedValue({
    configured: true,
    connectionState: 'demo_mode',
    provider: { id: 'demo', label: 'Demo market', alwaysLive: true, dataKind: 'simulated' },
    ready: true,
    lastError: null,
  });
  mocks.useMarketFlow.mockReturnValue({
    flow: null,
    market: null,
    loading: false,
    error: null,
    provider: { id: 'demo', label: 'Demo market', dataKind: 'simulated' },
    futuresRead: 0,
    futuresTotal: 0,
    rescan: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Phase 2 UI reliability & accessibility', () => {
  it('ErrorBoundary catches render errors and recovers via Go to Overview', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onGoOverview = vi.fn();

    const { rerender } = render(
      <ErrorBoundary onGoOverview={onGoOverview} resetKey="/broken">
        <Boom shouldThrow />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Simulated chart crash');
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeInTheDocument();

    rerender(
      <ErrorBoundary onGoOverview={onGoOverview} resetKey="/overview">
        <Boom shouldThrow={false} />
      </ErrorBoundary>,
    );
    expect(screen.getByText('Healthy view')).toBeInTheDocument();

    rerender(
      <ErrorBoundary onGoOverview={onGoOverview} resetKey="/broken-again">
        <Boom shouldThrow />
      </ErrorBoundary>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Go to Overview' }));
    expect(onGoOverview).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();
  });

  it('defines .ui-tip CSS matching uiTooltips.ts and removes dead tokens / stale Button tokens', () => {
    const dsPath = path.resolve(process.cwd(), 'src/styles/design-system.css');
    const btnPath = path.resolve(process.cwd(), 'src/components/ui/Button.css');
    const ds = fs.readFileSync(dsPath, 'utf8');
    const btn = fs.readFileSync(btnPath, 'utf8');

    expect(ds).toMatch(/\.ui-tip\s*\{/);
    expect(ds).toMatch(/\.ui-tip\.is-open\s*\{/);
    expect(ds).toMatch(/\.ui-tip__label\s*\{/);
    expect(ds).toMatch(/\.ui-tip__keys\s*\{/);
    expect(ds).not.toMatch(/^\s*--bg:/m);
    expect(ds).not.toMatch(/^\s*--brand-500:/m);
    expect(ds).not.toMatch(/^\s*--shadow-sm:/m);

    expect(btn).not.toContain('#C80E7D');
    expect(btn).not.toContain('--shadow-2');
    expect(btn).not.toContain('--shadow-smooth-L1');
    expect(btn).not.toContain('--chip-surface-unselected');
    expect(btn).not.toContain('--chip-stroke-unselected');
    expect(btn).not.toContain('--toast-negative-bg');
    expect(btn).not.toContain('--ui-positive-strong');

    const cleanupTip = installUiTooltips(document);
    expect(document.querySelector('.ui-tip')).toBeInTheDocument();
    cleanupTip();
  });

  it('SelectMenu skips disabled options during ArrowDown and ArrowUp navigation', () => {
    const onChange = vi.fn();
    const options = [
      { value: 'a', label: 'Alpha' },
      { value: 'b', label: 'Beta (disabled)', disabled: true },
      { value: 'c', label: 'Gamma' },
    ];
    const { rerender } = render(
      <SelectMenu
        ariaLabel="Choose mode"
        value="a"
        onChange={onChange}
        options={options}
      />,
    );

    const trigger = screen.getByRole('combobox', { name: 'Choose mode' });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('c');

    onChange.mockClear();
    rerender(
      <SelectMenu
        ariaLabel="Choose mode"
        value="c"
        onChange={onChange}
        options={options}
      />,
    );
    fireEvent.keyDown(trigger, { key: 'ArrowUp' });
    fireEvent.keyDown(trigger, { key: 'ArrowUp' });
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('a');
  });

  it('OptionChainCharts respects compact vs lakh oiUnit', () => {
    const { rerender, container } = render(
      <>
        <OiBarChart chain={sampleChain} oiUnit="lakh" />
        <OiChangeChart chain={sampleChain} oiUnit="lakh" />
        <VolumeChart chain={sampleChain} oiUnit="lakh" />
        <MaxPainChart chain={sampleChain} oiUnit="lakh" />
      </>,
    );
    expect(container.textContent).toContain('2.00L');
    expect(container.textContent).toContain('25.00L');
    expect(container.textContent).toContain('15.00L');

    rerender(
      <>
        <OiBarChart chain={sampleChain} oiUnit="compact" />
        <OiChangeChart chain={sampleChain} oiUnit="compact" />
        <VolumeChart chain={sampleChain} oiUnit="compact" />
        <MaxPainChart chain={sampleChain} oiUnit="compact" />
      </>,
    );
    expect(container.textContent).toContain('200.0K');
    expect(container.textContent).toContain('2.50M');
    expect(container.textContent).toContain('1.50M');
  });

  it('OiAnalyticsPage renders an explicit empty-state row when visible is empty', async () => {
    render(
      <MemoryRouter>
        <OiAnalyticsPage universe={sampleUniverse} />
      </MemoryRouter>,
    );

    const emptyCell = await screen.findByRole('cell', { name: 'No instruments match the current filters.' });
    expect(emptyCell).toHaveAttribute('colSpan', '10');
    await waitFor(() => expect(mocks.feedStatus).toHaveBeenCalled());
  });

  it('AppShell mobile drawer exposes role="dialog", aria-modal, closes on Escape, and restores focus', async () => {
    render(
      <MemoryRouter>
        <AppShell title="Overview">
          <div>Content</div>
        </AppShell>
      </MemoryRouter>,
    );

    const trigger = screen.getByRole('button', { name: 'Open navigation menu' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Navigation menu' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const closeBtn = screen.getByRole('button', { name: 'Close navigation menu' });
    await waitFor(() => expect(closeBtn).toHaveFocus());

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Navigation menu' })).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
    await waitFor(() => expect(mocks.feedStatus).toHaveBeenCalled());
  });
});
