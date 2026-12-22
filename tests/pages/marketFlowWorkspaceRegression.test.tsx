import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { findAdvisoryPhrase } from '@/domain/marketVocabulary';
import { FlowStatus } from '@/pages/market-flow/FlowStatus';
import { MarketFlowWorkspace } from '@/pages/market-flow/MarketFlowWorkspace';
import type { FlowCheck, FlowSector, FlowStock, MarketFlow } from '@/pages/market-flow/marketFlowModel';

const OPEN = Date.parse('2026-10-09T09:15:00+05:30');
const MINUTE = 60_000;
const checks = (pass: Array<boolean | null>): FlowCheck[] =>
  pass.map((p, i) => ({
    id: (['fresh', 'spot', 'hour', 'options', 'sector'] as const)[i],
    label: `Check ${i + 1}`,
    pass: p,
    note: `note ${i + 1}`,
  }));

function stock(symbol: string, side: 'bullish' | 'bearish', rank: number, over: Partial<FlowStock> = {}): FlowStock {
  const up = side === 'bullish';
  return {
    symbol,
    name: `${symbol} Industries Limited of India`,
    kind: 'stock',
    sector: 'fin',
    sectorLabel: 'Financial Services',
    lot: 100,
    expiry: '2026-10-27',
    spot: 1000,
    prevClose: 990,
    spotChangePct: up ? 1 : -1,
    fut: {
      from: null,
      to: OPEN + 30 * MINUTE,
      price: 1010,
      priceFrom: 1000,
      priceChange: up ? 10 : -10,
      priceChangePct: up ? 1 : -1,
      oi: 2_500_000,
      oiFrom: 2_000_000,
      oiChange: 500_000,
      oiChangePct: 25,
      buildUp: up ? 'LONG_BUILD' : 'SHORT_BUILD',
      contractDate: '2026-10-27',
      months: ['2026-10-27'],
    },
    futDay: null,
    futHour: null,
    futQuarter: null,
    futures: 'read',
    changePct: up ? 1.5 : -1.5,
    source: 'futures',
    oiChangePct: 12.5,
    buildUp: up ? 'LONG_BUILD' : 'SHORT_BUILD',
    side,
    options: { putOi: 1, callOi: 1, putOiAdded: 1, callOiAdded: 0, pcr: 1 },
    support: { strike: 980, oi: 500_000, oiChange: 1, distancePct: -2 },
    support2: null,
    resistance: { strike: 1040, oi: 400_000, oiChange: 1, distancePct: 4 },
    resistance2: null,
    zone: { low: 995, high: 1005, from: OPEN + 5 * MINUTE, to: OPEN + 20 * MINUTE, oiAdded: 120_000 },
    zoneNote: null,
    profile: [
      { strike: 980, put: 500_000, call: 10_000 },
      { strike: 1000, put: 200_000, call: 200_000 },
      { strike: 1040, put: 5_000, call: 400_000 },
    ],
    checks: checks([true, true, false, null, true]),
    strength: 0.7,
    rank,
    candles: Array.from({ length: 30 }, (_, i) => ({
      at: OPEN + i * MINUTE,
      close: 1000 + i * (up ? 0.4 : -0.4),
      oi: 2_000_000 + i * 1000,
    })),
    ...over,
  };
}

function build(bull: number, bear: number, over: Partial<MarketFlow> = {}): MarketFlow {
  const bullish = Array.from({ length: bull }, (_, i) => stock(i === 0 ? 'BAJAJ-AUTO' : `UP${i + 1}`, 'bullish', i + 1));
  const bearish = Array.from({ length: bear }, (_, i) => stock(`DOWN${i + 1}`, 'bearish', i + 1));
  const sectors: FlowSector[] = [{
    id: 'fin',
    label: 'Financial Services',
    count: bull + bear,
    bullish: bull,
    bearish: bear,
    rangebound: 0,
    unread: 0,
    lean: 'mixed',
    changePct: 0.4,
    symbols: [...bullish, ...bearish].map(s => s.symbol),
  }];
  return {
    asOf: OPEN + 60 * MINUTE,
    date: '2026-10-09',
    window: 'day',
    floorPct: 0.5,
    stocks: [...bullish, ...bearish],
    sectors,
    bullish,
    bearish,
    rangebound: [],
    unread: [],
    buckets: { LONG_BUILD: bullish, SHORT_BUILD: bearish, SHORT_COVER: [], LONG_UNWIND: [] },
    featured: { bullish: bullish.slice(0, 2), bearish: bearish.slice(0, 2) },
    futures: { read: bull + bear, unavailable: 0, failed: 0, pending: 0, total: bull + bear, latestAt: OPEN + 30 * MINUTE },
    provisional: false,
    ...over,
  };
}

const workspace = (
  flow: MarketFlow | null,
  over: Partial<React.ComponentProps<typeof MarketFlowWorkspace>> = {},
) => (
  <MemoryRouter>
    <MarketFlowWorkspace
      flow={flow}
      at={flow ? OPEN + 60 * MINUTE : null}
      loading={!flow}
      error={null}
      provider={null}
      connectionState={null}
      futuresRead={flow ? flow.futures.read : 0}
      futuresTotal={flow ? flow.futures.total : 0}
      onRescan={() => undefined}
      {...over}
    />
  </MemoryRouter>
);

beforeAll(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 1400,
    height: 800,
    top: 0,
    left: 0,
    right: 1400,
    bottom: 800,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
});
afterEach(cleanup);

describe('MarketFlowWorkspace regression', () => {
  it('uses the true minus for negative moves and avoids advisory phrasing', () => {
    const { container } = render(workspace(build(3, 2)));
    const downRegion = screen.getByRole('region', { name: 'Bearish Flow (2)' });
    expect(within(downRegion).getAllByText('−1.50%').length).toBeGreaterThan(0);
    expect(findAdvisoryPhrase(container.textContent ?? '')).toBeNull();
    expect(container.textContent).not.toMatch(/\bpick|R:R|\brisk\b|\btrade\b/i);
  });

  it('keeps pending futures honest without fabricating candles or build-up', () => {
    const base = build(2, 1, {
      featured: { bullish: [], bearish: [] },
      futures: { read: 0, unavailable: 0, failed: 0, pending: 3, total: 3, latestAt: null },
      provisional: true,
    });
    const pendingFlow: MarketFlow = {
      ...base,
      bullish: base.bullish.map(s => ({
        ...s,
        fut: null,
        futDay: null,
        futures: 'pending',
        buildUp: null,
        oiChangePct: null,
        candles: [],
        zone: null,
        checks: [],
      })),
      bearish: base.bearish.map(s => ({
        ...s,
        fut: null,
        futDay: null,
        futures: 'pending',
        buildUp: null,
        oiChangePct: null,
        candles: [],
        zone: null,
        checks: [],
      })),
    };
    pendingFlow.stocks = [...pendingFlow.bullish, ...pendingFlow.bearish];

    render(workspace(pendingFlow, { futuresRead: 0, futuresTotal: 3 }));
    expect(screen.getByText('Updating futures 0/3')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /BAJAJ-AUTO/ }));
    const drawer = screen.getByRole('complementary', { name: 'BAJAJ-AUTO instrument details' });
    expect(within(drawer).getByText('Loading futures candles…')).toBeInTheDocument();
    expect(within(drawer).queryByRole('img', { name: 'BAJAJ-AUTO intraday futures candles' })).toBeNull();
    expect(within(drawer).queryByText('Long build-up')).toBeNull();
  });

  it('shows a plain empty message when a flow side has no instruments', () => {
    render(workspace(build(0, 3)));
    const bullish = screen.getByRole('region', { name: 'Bullish Flow (0)' });
    expect(within(bullish).getByText('No matching instruments in this group.')).toBeInTheDocument();
  });

  it('opens the detail drawer, steps between instruments, and closes on Escape', () => {
    render(workspace(build(3, 2)));
    const bearish = screen.getByRole('region', { name: 'Bearish Flow (2)' });
    const meter = within(bearish).getAllByRole('img', { name: 'Conviction: 3 of 4' })[0];
    expect(meter.querySelectorAll('i')).toHaveLength(5);

    fireEvent.click(within(bearish).getByRole('button', { name: /DOWN1/ }));
    const drawer = screen.getByRole('complementary', { name: 'DOWN1 instrument details' });
    expect(drawer).toBeInTheDocument();

    fireEvent.click(within(drawer).getByRole('button', { name: 'Next instrument' }));
    expect(screen.getByRole('complementary', { name: 'DOWN2 instrument details' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Previous instrument' }));
    expect(screen.getByRole('complementary', { name: 'DOWN1 instrument details' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('complementary', { name: 'DOWN1 instrument details' })).toBeNull();
  });

  it('renders loading skeletons before any flow data is read', () => {
    const { container } = render(workspace(null));
    expect(screen.getByRole('status')).toHaveTextContent('Loading the market…');
    expect(container.querySelectorAll('.mf-ws-skeleton').length).toBeGreaterThanOrEqual(1);
  });
});

describe('the status line', () => {
  const base = { loading: false, futuresRead: 124, futuresTotal: 124, onRescan: () => undefined };
  const flow = build(53, 71);

  it('says how the market split and of how many, and the time the board stands for', () => {
    render(<FlowStatus {...base} flow={flow} at={OPEN + 60 * MINUTE} now={OPEN + 3 * 60 * MINUTE} />);
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('53 up · 0 flat · 71 down of 124');
    expect(status.textContent).toContain('As of 9 Oct, 10:15 · futures to 09:45');
    expect(status.textContent).not.toContain('earlier session');
  });

  it('marks the counts as updating while futures load, and says how many failed once done', () => {
    const { rerender } = render(
      <FlowStatus {...base} flow={{ ...flow, provisional: true }} at={OPEN} futuresRead={84} futuresTotal={124} now={OPEN} />,
    );
    expect(screen.getByRole('status')).toHaveClass('is-updating');
    expect(screen.getByText(/Updating · futures 84 of 124/)).toBeInTheDocument();
    rerender(
      <FlowStatus {...base} flow={{ ...flow, futures: { ...flow.futures, failed: 3 } }} at={OPEN} now={OPEN} />,
    );
    expect(screen.getByText('3 could not load')).toBeInTheDocument();
  });

  it('says when the file is from an earlier session', () => {
    render(<FlowStatus {...base} flow={flow} at={OPEN + 60 * MINUTE} now={Date.parse('2026-10-13T10:00:00+05:30')} />);
    expect(screen.getByText('an earlier session')).toHaveClass('mf-status__aged');
  });

  it("says it is loading, passes on the server's error, and offers to try again", () => {
    const { rerender } = render(<FlowStatus {...base} flow={null} at={null} loading />);
    expect(screen.getByText('Loading the market…')).toBeInTheDocument();
    rerender(<FlowStatus {...base} flow={null} at={null} loading error="Provider failed to start: Set UPSTOX_ACCESS_TOKEN." />);
    expect(screen.getByText(/Set UPSTOX_ACCESS_TOKEN/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('names the source, and distinguishes simulated, recorded, reconstructed, delayed, live, and unavailable data', () => {
    const { rerender } = render(
      <FlowStatus
        {...base}
        flow={flow}
        at={OPEN}
        now={OPEN}
        provider={{ id: 'demo', label: 'Demo market', alwaysLive: true, dataKind: 'simulated' }}
      />,
    );
    expect(screen.getByText('Demo market · simulated')).toHaveClass('is-demo');
    rerender(
      <FlowStatus
        {...base}
        flow={flow}
        at={OPEN}
        now={OPEN}
        provider={{ id: 'upstox', label: 'Upstox', alwaysLive: false, dataKind: 'live' }}
      />,
    );
    expect(screen.getByText('Upstox · live')).not.toHaveClass('is-demo');
    rerender(
      <FlowStatus
        {...base}
        flow={flow}
        at={OPEN}
        now={Date.parse('2026-11-04T10:00:00+05:30')}
        provider={{ id: 'recorded', label: 'Recorded 30 Oct 2026', alwaysLive: true, dataKind: 'recorded' }}
      />,
    );
    expect(screen.getByText('Recorded 30 Oct 2026 · recorded replay')).toBeInTheDocument();
    expect(screen.queryByText(/an earlier session/)).toBeNull();
    rerender(
      <FlowStatus
        {...base}
        flow={flow}
        at={OPEN}
        now={Date.parse('2026-11-04T10:00:00+05:30')}
        provider={{ id: 'archive', label: 'NSE archive 6 Nov 2026', alwaysLive: true, dataKind: 'reconstructed' }}
      />,
    );
    expect(screen.getByText('NSE archive 6 Nov 2026 · reconstructed 1m')).toHaveClass('is-demo');
    rerender(
      <FlowStatus
        {...base}
        flow={flow}
        at={OPEN}
        now={OPEN}
        provider={{ id: 'http', label: 'Broker', alwaysLive: false, dataKind: 'delayed' }}
      />,
    );
    expect(screen.getByText('Broker · delayed')).toBeInTheDocument();
    rerender(
      <FlowStatus
        {...base}
        flow={flow}
        at={OPEN}
        now={OPEN}
        provider={null}
        connectionState="data_unavailable"
      />,
    );
    expect(screen.getByText('Data unavailable')).toBeInTheDocument();
  });
});
