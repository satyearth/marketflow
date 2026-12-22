import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowsClockwise, DownloadSimple, SlidersHorizontal } from '@phosphor-icons/react';
import { ChartCard, PageContainer, TableContainer, Toolbar, WorkspaceLayout } from '@/components/layout/WorkspaceLayout';
import { Button } from '@/components/ui/Button';
import { CapsuleSegmented } from '@/components/ui/CapsuleSegmented';
import { SelectMenu } from '@/components/ui/SelectMenu';
import { SymbolMark } from '@/components/ui/SymbolMark';
import {
  filterInstruments,
  sectorOptionsOf,
  summarizeInstrumentAvailability,
  type ExchangeFilter,
  type InstrumentGroup,
} from '@/domain/instrumentFilters';
import { getLatestTradingSessionDate } from '@/domain/marketSession';
import { usePreferences } from '@/services/preferences';
import { getThemeDirectory, type Underlying } from '@/services/underlyings';
import { clockOf } from '@/pages/market-flow/marketFlowModel';
import { MINUTE } from '@/pages/market-flow/flowChartModel';
import { fmtOiUnit, fmtPrice, fmtQuote, fmtSignedDiff, fmtSignedPct } from '@/domain/formatters';
import { fetchFuturesBatchRaw, useMarketFeed } from '@/pages/market-flow/feed';
import { candlesFromCloses } from '@/pages/market-flow/diagramModel';
import type { FuturesMonth } from '@/domain/futuresModel';
import { buildUpWord } from '@/domain/scannerWords';
import {
  buildFuturesSummary,
  futuresToCsv,
  type FuturesContractRow,
  type FuturesRolloverSummary,
} from './futuresAnalyticsModel';

interface FuturesPageProps {
  universe: Underlying[];
}

type ContractPick = 'all' | '0' | '1' | '2';
type SortKey = 'symbol' | 'price_chg' | 'basis_pct' | 'carry' | 'oi_chg';

const SORT_OPTIONS: readonly { value: SortKey; label: string }[] = [
  { value: 'price_chg', label: '|Price Chg%| ↓' },
  { value: 'oi_chg', label: 'OI Chg% ↓' },
  { value: 'basis_pct', label: 'Basis% ↓' },
  { value: 'carry', label: 'Ann. Carry% ↓' },
  { value: 'symbol', label: 'Symbol A–Z' },
];

export function FuturesPage({ universe }: FuturesPageProps) {
  const [params] = useSearchParams();
  const prefs = usePreferences();
  const { market, loading: marketLoading, error: marketError, status, rescan } = useMarketFeed();
  const [exchange, setExchange] = useState<ExchangeFilter>(prefs.defaultExchange);
  const [group, setGroup] = useState<InstrumentGroup>(prefs.defaultGroup);
  const [sectorFilter, setSectorFilter] = useState<string>('all');
  const [monthPick, setMonthPick] = useState<ContractPick>('0');
  const [selectedMonth, setSelectedMonth] = useState(0);
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('price_chg');
  const [showFilters, setShowFilters] = useState(false);
  const [monthsMap, setMonthsMap] = useState<Map<string, FuturesMonth[] | null>>(new Map());
  const [loadingFutures, setLoadingFutures] = useState(false);
  const [futuresTick, setFuturesTick] = useState(0);
  const [selectedSymbol, setSelectedSymbol] = useState<string>(() => params.get('symbol')?.toUpperCase() || prefs.defaultSymbol || 'NIFTY');
  const selectedSymbolRef = useRef(selectedSymbol);
  selectedSymbolRef.current = selectedSymbol;
  const paramSymbol = params.get('symbol')?.toUpperCase() || '';

  useEffect(() => {
    if (paramSymbol) setSelectedSymbol(paramSymbol);
  }, [paramSymbol]);

  const sectorLabels = useMemo(() => {
    const raw = getThemeDirectory()?.sectors ?? {};
    return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v.label])) as Record<string, string>;
  }, []);

  const availability = useMemo(() => summarizeInstrumentAvailability(universe, 'futures'), [universe]);
  const sectorOptions = useMemo(() => sectorOptionsOf(universe, sectorLabels), [universe, sectorLabels]);

  const scopedUniverse = useMemo(
    () => filterInstruments(universe, {
      exchange,
      group,
      sector: sectorFilter,
      onlySupported: true,
      contractKind: 'futures',
    }),
    [universe, exchange, group, sectorFilter],
  );

  const session = status?.session ?? getLatestTradingSessionDate(new Date());

  useEffect(() => {
    if (!market || !scopedUniverse.length) return undefined;
    let cancelled = false;
    setLoadingFutures(true);
    const controller = new AbortController();
    const rawSyms = scopedUniverse.map(u => u.symbol);
    const preferred = selectedSymbolRef.current;
    const syms = preferred && rawSyms.includes(preferred)
      ? [preferred, ...rawSyms.filter(s => s !== preferred)]
      : rawSyms;
    const batches: string[][] = [];
    for (let i = 0; i < syms.length; i += 20) batches.push(syms.slice(i, i + 20));
    let cursor = 0;
    const worker = async () => {
      while (cursor < batches.length && !cancelled) {
        const batch = batches[cursor++];
        try {
          const { results } = await fetchFuturesBatchRaw(batch, session, controller.signal);
          if (cancelled) return;
          setMonthsMap(prev => {
            const next = new Map(prev);
            for (const [s, m] of results) next.set(s, m);
            return next;
          });
        } catch {
          if (cancelled) return;
          setMonthsMap(prev => {
            const next = new Map(prev);
            for (const symbol of batch) next.set(symbol, null);
            return next;
          });
        }
      }
    };
    void Promise.all([worker(), worker()]).finally(() => { if (!cancelled) setLoadingFutures(false); });
    return () => { cancelled = true; controller.abort(); };
  }, [market, scopedUniverse, session, futuresTick]);

  const handleRefresh = () => {
    rescan();
    setFuturesTick(t => t + 1);
  };

  const summaries = useMemo(() => {
    if (!market) return [] as FuturesRolloverSummary[];
    const out: FuturesRolloverSummary[] = [];
    for (const u of scopedUniverse) {
      const sLabel = sectorLabels[u.sector ?? ''] ?? 'Other';
      const sum = buildFuturesSummary(u, sLabel, market, monthsMap.get(u.symbol));
      if (sum) out.push(sum);
    }
    return out;
  }, [market, scopedUniverse, sectorLabels, monthsMap]);

  const unavailableFutures = useMemo(() => {
    const out: string[] = [];
    for (const u of scopedUniverse) {
      const m = monthsMap.get(u.symbol);
      if (m && m.length === 0) out.push(u.symbol);
    }
    return out;
  }, [scopedUniverse, monthsMap]);

  const failedCount = scopedUniverse.filter(u => monthsMap.get(u.symbol) === null).length;
  const visibleRows = useMemo(() => {
    const q = search.trim().toUpperCase();
    const rows: FuturesContractRow[] = [];
    for (const sum of summaries) {
      for (const c of sum.contracts) {
        if (monthPick !== 'all' && String(c.monthIndex) !== monthPick) continue;
        if (sectorFilter !== 'all' && c.sector !== sectorFilter) continue;
        if (q && !c.symbol.includes(q) && !c.name.toUpperCase().includes(q)) continue;
        rows.push(c);
      }
    }
    rows.sort((a, b) => {
      if (sortKey === 'price_chg') return Math.abs(b.priceChangePct ?? 0) - Math.abs(a.priceChangePct ?? 0);
      if (sortKey === 'basis_pct') return (b.basisPct ?? -Infinity) - (a.basisPct ?? -Infinity);
      if (sortKey === 'carry') return (b.annualizedCarryPct ?? -Infinity) - (a.annualizedCarryPct ?? -Infinity);
      if (sortKey === 'oi_chg') return (b.oiChangePct ?? -Infinity) - (a.oiChangePct ?? -Infinity);
      return a.symbol.localeCompare(b.symbol) || a.monthIndex - b.monthIndex;
    });
    return rows;
  }, [summaries, monthPick, sectorFilter, search, sortKey]);

  const selectedSummary = useMemo(
    () => {
      const visible = visibleRows.find(r => r.symbol === selectedSymbol) ?? visibleRows[0];
      return summaries.find(s => s.symbol === visible?.symbol) ?? null;
    },
    [summaries, selectedSymbol, visibleRows],
  );

  const exportCsv = () => {
    const csv = futuresToCsv(visibleRows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `futures-${session}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeAdvCount = (exchange !== prefs.defaultExchange ? 1 : 0)
    + (group !== prefs.defaultGroup ? 1 : 0)
    + (sectorFilter !== 'all' ? 1 : 0);

  return (
    <WorkspaceLayout
      title="Futures"
      description="Near, next, and far contracts, spot basis, annualized carry, and multi-month OI rollover."
    >
      <PageContainer variant="analytical">
        <Toolbar
          ariaLabel="Futures filters"
          right={
            <>
              <Button size="S" intent="secondary" onClick={handleRefresh} disabled={marketLoading || loadingFutures}>
                <ArrowsClockwise size={16} aria-hidden="true" />
                <span>{loadingFutures ? 'Syncing…' : 'Refresh'}</span>
              </Button>
              <Button size="S" intent="secondary" onClick={exportCsv} disabled={!visibleRows.length}>
                <DownloadSimple size={16} aria-hidden="true" />
                <span>Export CSV</span>
              </Button>
            </>
          }
        >
          <input
            type="search"
            className="an-input"
            placeholder="Search symbol…"
            aria-label="Search futures symbol"
            value={search}
            onChange={e => setSearch(e.target.value)}
            style={{ width: 168 }}
          />
          <div className="mf-capsule-scroll">
            <CapsuleSegmented<ContractPick>
              ariaLabel="Contract month"
              groupId="fut-month"
              size="page"
              value={monthPick}
              onChange={setMonthPick}
              options={[{ value: '0', label: 'Near' }, { value: '1', label: 'Next' }, { value: '2', label: 'Far' }, { value: 'all', label: 'All Months' }]}
            />
          </div>
          <SelectMenu<SortKey>
            ariaLabel="Sort futures"
            value={sortKey}
            onChange={setSortKey}
            options={SORT_OPTIONS}
            minWidth={146}
          />
          <button
            type="button"
            className="an-toggle-btn"
            aria-expanded={showFilters}
            aria-pressed={showFilters || activeAdvCount > 0}
            onClick={() => setShowFilters(v => !v)}
          >
            <SlidersHorizontal size={15} aria-hidden="true" />
            <span>{activeAdvCount > 0 ? `Filters (${activeAdvCount})` : 'Filters'}</span>
          </button>
        </Toolbar>

        {showFilters && (
          <Toolbar ariaLabel="Advanced futures filters">
            <div className="mf-capsule-scroll">
              <CapsuleSegmented<ExchangeFilter>
                ariaLabel="Exchange"
                groupId="fut-exch"
                size="page"
                value={exchange}
                onChange={setExchange}
                options={[{ value: 'ALL', label: 'All F&O' }, { value: 'NSE', label: 'NSE F&O' }, { value: 'BSE', label: 'BSE F&O' }]}
              />
            </div>
            <div className="mf-capsule-scroll">
              <CapsuleSegmented<InstrumentGroup>
                ariaLabel="Instrument group"
                groupId="fut-group"
                size="page"
                value={group}
                onChange={g => { setGroup(g); if (g === 'indices') setSectorFilter('all'); }}
                options={[
                  { value: 'all', label: 'All' },
                  { value: 'indices', label: 'Indices' },
                  { value: 'stocks', label: 'Stocks' },
                  { value: 'nifty50', label: 'Nifty 50 Stocks', title: 'Nifty 50 constituent stocks only (excludes NIFTY index)' },
                ]}
              />
            </div>
            <SelectMenu<string>
              ariaLabel="Filter by sector"
              value={sectorFilter}
              disabled={group === 'indices'}
              minWidth={164}
              options={[
                { value: 'all', label: 'All sectors' },
                ...sectorOptions.map(s => ({ value: s.id, label: `${s.label} (${s.count})` })),
              ]}
              onChange={sec => { setSectorFilter(sec); if (sec !== 'all' && group === 'indices') setGroup('stocks'); }}
            />
          </Toolbar>
        )}

        <section className="an-status-row" aria-label="Futures data coverage">
          <span>
            Source: <b>{status?.provider?.label ?? 'Loading…'}</b>
            {status?.provider ? ` (${status.provider.dataKind ?? 'live'})` : ''}
          </span>
          <span className="an-status-row__sep" aria-hidden="true">·</span>
          <span>Session <b>{session}</b></span>
          <span className="an-status-row__sep" aria-hidden="true">·</span>
          <span><b>{summaries.length}</b> underlyings loaded · <b>{visibleRows.length}</b> contracts shown ({availability.indices} indices, {availability.stocks} stocks eligible)</span>
          {availability.unsupported > 0 && (
            <>
              <span className="an-status-row__sep" aria-hidden="true">·</span>
              <span>Unsupported: <b>{availability.unsupported}</b></span>
            </>
          )}
          {failedCount > 0 && <span role="status">Futures unavailable for {failedCount} instruments. Refresh to retry.</span>}
          {unavailableFutures.length > 0 && (
            <>
              <span className="an-status-row__sep" aria-hidden="true">·</span>
              <span>No listed futures: {unavailableFutures.slice(0, 6).join(', ')}{unavailableFutures.length > 6 ? '…' : ''}</span>
            </>
          )}
          <span className="an-status-row__sep" aria-hidden="true">·</span>
          <span>Volume shown when supplied by provider (N/A otherwise).</span>
        </section>

        {marketError && <div className="an-card" role="alert"><p className="an-down" style={{ margin: 0 }}>{marketError}</p></div>}

        {/* Selected Instrument Term Structure, Candlestick & Rollover Analysis */}
        {selectedSummary && (() => {
          const exch = universe.find(u => u.symbol === selectedSummary.symbol)?.exch;
          return (
            <section className="an-charts-grid is-two-col" aria-label={`${selectedSummary.symbol} futures analysis`}>
              <FuturesCandlesCard month={monthPick === 'all' ? selectedMonth : Number(monthPick)} summary={selectedSummary} exch={exch} marketAt={market?.at ?? null} />
              <FuturesRolloverCard summary={selectedSummary} exch={exch} oiUnit={prefs.oiUnit} />
            </section>
          );
        })()}

        {/* Futures Scanner Table */}
        <TableContainer ariaLabel="Futures scanner table">
          <table className="an-table">
            <thead>
              <tr>
                <th className="is-left">Symbol</th>
                <th className="is-left">Contract</th>
                <th>Expiry</th>
                <th>DTE</th>
                <th>Lot</th>
                <th>Futures</th>
                <th>Spot</th>
                <th>Chg%</th>
                <th>Basis</th>
                <th>Basis%</th>
                <th>Carry (Ann.)</th>
                <th>OI</th>
                <th>OI Chg%</th>
                <th>Vol</th>
                <th className="is-left">Build-up</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map(r => (
                <tr key={`${r.symbol}-${r.expiry}`} tabIndex={0}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                  onClick={() => { setSelectedSymbol(r.symbol); setSelectedMonth(r.monthIndex); }} style={{ cursor: 'pointer' }}>
                  <td className="is-left"><b>{r.symbol}</b></td>
                  <td className="is-left">{r.monthLabel}</td>
                  <td>{r.expiry}</td>
                  <td>{r.daysToExpiry}d</td>
                  <td>{r.lot}</td>
                  <td>{r.price != null ? fmtQuote(r.price, r.kind) : '—'}</td>
                  <td>{fmtQuote(r.spot, r.kind)}</td>
                  <td className={(r.priceChangePct ?? 0) > 0 ? 'an-up' : (r.priceChangePct ?? 0) < 0 ? 'an-down' : 'an-muted'}>
                    {fmtSignedPct(r.priceChangePct, 2)}
                  </td>
                  <td>{r.basis != null ? fmtSignedDiff(r.basis, r.kind) : '—'}</td>
                  <td>{fmtSignedPct(r.basisPct, 2)}</td>
                  <td>{r.annualizedCarryPct != null ? `${r.annualizedCarryPct.toFixed(1)}%` : '—'}</td>
                  <td>{r.oi != null ? fmtOiUnit(r.oi, prefs.oiUnit) : '—'}</td>
                  <td>{fmtSignedPct(r.oiChangePct, 1)}</td>
                  <td title={r.volume == null ? 'Volume unavailable from provider' : undefined}>
                    {r.volume != null ? fmtOiUnit(r.volume, prefs.oiUnit) : <span className="an-muted">N/A</span>}
                  </td>
                  <td className="is-left">{r.buildUp ? buildUpWord(r.buildUp) : '—'}</td>
                </tr>
              ))}
              {visibleRows.length === 0 && (
                <tr><td colSpan={15} className="is-center an-muted">{marketLoading || loadingFutures ? 'Loading futures…' : 'No matching futures contracts.'}</td></tr>
              )}
            </tbody>
          </table>
        </TableContainer>
      </PageContainer>
    </WorkspaceLayout>
  );
}

function FuturesCandlesCard({ summary, exch, marketAt, month }: { month: number; summary: FuturesRolloverSummary; exch?: string; marketAt: number | null }) {
  const near = summary.contracts[month] ?? summary.contracts[0];
  const candles = useMemo(() => (near?.candles.length ? candlesFromCloses(near.candles, near.candles.length > 120 ? 5 : 2) : []), [near]);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const W = 540;
  const H = 216;
  const P = { t: 16, r: 76, b: 26, l: 12 };
  if (!near || candles.length < 2) {
    return (
      <ChartCard title={`${summary.symbol} ${near?.monthLabel ?? ''}-Month Futures`}>
        <p className="an-note">Insufficient intraday candles to render chart.</p>
      </ChartCard>
    );
  }
  const loRaw = Math.min(...candles.map(c => c.low), near.spot);
  const hiRaw = Math.max(...candles.map(c => c.high), near.spot);
  const pad = Math.max(0.05, (hiRaw - loRaw) * 0.08);
  const lo = loRaw - pad;
  const hi = hiRaw + pad;
  const span = Math.max(0.05, hi - lo);
  const pw = W - P.l - P.r;
  const ph = H - P.t - P.b;
  const cw = pw / candles.length;
  const y = (p: number) => P.t + (1 - (p - lo) / span) * ph;
  const x = (i: number) => P.l + i * cw + cw / 2;
  const midPrice = (lo + hi) / 2;
  const hovered = hoverIdx != null ? candles[hoverIdx] ?? null : null;
  const prefix = near.kind === 'index' ? '' : '₹';

  return (
    <ChartCard
      ariaLabel={`${summary.symbol} ${near.monthLabel.toLowerCase()}-month futures candlestick chart`}
      title={
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <SymbolMark symbol={summary.symbol} kind={near.kind} exch={exch} variant="card" showTitle={false} />
          <span>{summary.symbol} {near.monthLabel} Future ({near.expiry})</span>
        </span>
      }
      description={
        <>
          Spot {fmtQuote(near.spot, near.kind)}{marketAt ? ` (as of ${clockOf(marketAt)} IST)` : ''} · {near.basisKind === 'premium' ? 'Premium' : near.basisKind === 'discount' ? 'Discount' : 'Par'} {fmtSignedDiff(near.basis, near.kind)} ({fmtSignedPct(near.basisPct, 2)}) · Bars grouped from minute closes through {clockOf(candles[candles.length - 1].at + MINUTE)} IST
        </>
      }
      headerRight={hovered ? (
        <span className="mf-hover-readout">
          {clockOf(hovered.at)} · C {fmtQuote(hovered.close, near.kind)}
        </span>
      ) : undefined}
    >
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label={`${summary.symbol} futures candlesticks`}
        onPointerLeave={() => setHoverIdx(null)}
        style={{ display: 'block' }}
      >
        {/* Horizontal Price Guide Grid */}
        {[hi, midPrice, lo].map((lv, idx) => (
          <g key={idx}>
            <line x1={P.l} x2={W - P.r + 4} y1={y(lv)} y2={y(lv)} stroke="var(--line)" strokeWidth="0.8" />
            <text x={W - P.r + 8} y={y(lv) + 3.5} fontSize="10" fill="var(--text-muted)">{prefix}{fmtPrice(lv)}</text>
          </g>
        ))}
        {/* Spot Reference Baseline */}
        <line x1={P.l} x2={W - P.r + 4} y1={y(near.spot)} y2={y(near.spot)} stroke="var(--accent)" strokeDasharray="3 3" strokeWidth="1" />
        <text
          x={W - P.r + 8}
          y={(() => {
            const sy = y(near.spot) + 3.5;
            const loY = y(lo) + 3.5;
            const midY = y(midPrice) + 3.5;
            const hiY = y(hi) + 3.5;
            if (Math.abs(sy - loY) < 12) return loY - 12;
            if (Math.abs(sy - midY) < 12) return midY - 12;
            if (Math.abs(sy - hiY) < 12) return hiY + 12;
            return sy;
          })()}
          fontSize="9.5"
          fontWeight="600"
          fill="var(--accent)"
        >
          Spot
        </text>

        {candles.map((c, i) => {
          const up = c.close >= c.open;
          const color = up ? 'var(--flow-up-ink)' : 'var(--flow-down-ink)';
          return (
            <g
              key={c.at}
              onPointerEnter={() => setHoverIdx(i)}
              style={{ cursor: 'crosshair' }}
            >
              <rect x={i * cw + P.l} y={P.t} width={cw} height={ph} fill="transparent" />
              <line x1={x(i)} x2={x(i)} y1={y(c.high)} y2={y(c.low)} stroke={color} strokeWidth="1" />
              <rect
                x={x(i) - Math.max(0.8, cw * 0.32)}
                y={y(Math.max(c.open, c.close))}
                width={Math.max(1.6, cw * 0.64)}
                height={Math.max(1, Math.abs(y(c.open) - y(c.close)))}
                fill={color}
                opacity={hoverIdx === i ? 1 : 0.88}
              />
            </g>
          );
        })}

        {/* IST Time Ticks */}
        <text x={P.l} y={H - 6} fontSize="10" fill="var(--text-muted)">{clockOf(candles[0].at)}</text>
        <text x={P.l + pw / 2} y={H - 6} textAnchor="middle" fontSize="10" fill="var(--text-muted)">
          {clockOf(candles[Math.floor(candles.length / 2)].at)}
        </text>
        <text x={W - P.r} y={H - 6} textAnchor="end" fontSize="10" fill="var(--text-muted)">
          {clockOf(candles[candles.length - 1].at + MINUTE)}
        </text>
      </svg>
    </ChartCard>
  );
}

function FuturesRolloverCard({ summary, exch, oiUnit }: { summary: FuturesRolloverSummary; exch?: string; oiUnit: 'lakh' | 'compact' }) {
  const maxOi = Math.max(1, ...summary.contracts.map(c => c.oi ?? 0));
  const kind = summary.contracts[0]?.kind ?? 'stock';
  return (
    <ChartCard
      ariaLabel={`${summary.symbol} rollover and term structure`}
      title={
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <SymbolMark symbol={summary.symbol} kind={kind} exch={exch} variant="card" showTitle={false} />
          <span>{summary.symbol} Multi-Month OI &amp; Rollover</span>
        </span>
      }
      description={
        <>
          Active OI share = (Next + Far OI) &divide; Combined active months OI ({fmtOiUnit(summary.totalOi, oiUnit)}) · Contract distribution, not executed rollover volume
        </>
      }
      headerRight={
        <span className="an-badge is-up" style={{ fontSize: 12 }}>
          Next+Far: {summary.rolloverSharePct != null ? `${summary.rolloverSharePct.toFixed(1)}%` : '—'}
        </span>
      }
    >
      <div style={{ display: 'grid', gap: 12 }}>
        {summary.contracts.map(c => {
          const pct = c.oi != null ? (c.oi / maxOi) * 100 : 0;
          return (
            <div key={c.expiry} style={{ display: 'grid', gap: 5 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, fontSize: 13 }}>
                <span><b>{c.monthLabel}</b> · {c.expiry} ({c.daysToExpiry}d)</span>
                <span className="num">
                  {c.price != null ? fmtQuote(c.price, c.kind) : '—'} · OI {fmtOiUnit(c.oi, oiUnit)} ({fmtSignedPct(c.oiChangePct, 1)})
                </span>
              </div>
              <div style={{ height: 8, borderRadius: 4, background: 'var(--surface-sunken)', overflow: 'hidden' }}>
                <div style={{ width: `${pct}%`, height: '100%', background: c.monthIndex === 0 ? 'var(--accent)' : 'var(--flow-up)' }} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--text-muted)' }}>
                <span>Basis: {c.basis != null ? `${fmtSignedDiff(c.basis, c.kind)} (${fmtSignedPct(c.basisPct, 2)})` : '—'}</span>
                <span>Ann. Carry: {c.annualizedCarryPct != null ? `${c.annualizedCarryPct.toFixed(1)}%` : '—'}</span>
              </div>
            </div>
          );
        })}
      </div>
    </ChartCard>
  );
}
