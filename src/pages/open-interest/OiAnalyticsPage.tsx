import { useMemo, useState } from 'react';
import { ArrowsClockwise, DownloadSimple, SlidersHorizontal } from '@phosphor-icons/react';
import { ChartCard, PageContainer, TableContainer, Toolbar, WorkspaceLayout } from '@/components/layout/WorkspaceLayout';
import { Button } from '@/components/ui/Button';
import { CapsuleSegmented } from '@/components/ui/CapsuleSegmented';
import { SelectMenu } from '@/components/ui/SelectMenu';
import { SymbolMark } from '@/components/ui/SymbolMark';
import {
  filterInstruments,
  summarizeInstrumentAvailability,
  type ExchangeFilter,
  type InstrumentGroup,
} from '@/domain/instrumentFilters';
import { usePreferences } from '@/services/preferences';
import type { Underlying } from '@/services/underlyings';
import { fmtOiUnit, fmtPrice, fmtQuote, fmtSignedPct } from '@/domain/formatters';
import { DEFAULT_FLOW_SETTINGS, type FlowScope, type FlowSettings, type FlowStock, type FlowWindow } from '@/pages/market-flow/marketFlowModel';
import { useMarketFlow } from '@/pages/market-flow/useMarketFlow';
import { buildUpWord } from '@/domain/scannerWords';
import {
  classifyOiRow,
  filterAndSortOiStocks,
  oiLeaders,
  oiScannerToCsv,
  sectorOiBreakdown,
  summarizeOiBreadth,
  type OiFilterBuildUp,
  type OiSortKey,
} from './oiAnalyticsModel';

interface OiAnalyticsPageProps {
  universe: Underlying[];
}

const BUILDUP_OPTIONS: readonly { value: OiFilterBuildUp; label: string }[] = [
  { value: 'ALL', label: 'All build-ups' },
  { value: 'LONG_BUILD', label: 'Long build-up' },
  { value: 'SHORT_BUILD', label: 'Short build-up' },
  { value: 'SHORT_COVER', label: 'Short covering' },
  { value: 'LONG_UNWIND', label: 'Long unwinding' },
  { value: 'NEUTRAL', label: 'Neutral' },
  { value: 'INSUFFICIENT', label: 'Insufficient data' },
];

const SORT_OPTIONS: readonly { value: OiSortKey; label: string }[] = [
  { value: 'oi_desc', label: 'OI Chg% ↓' },
  { value: 'oi_asc', label: 'OI Chg% ↑' },
  { value: 'price_desc', label: 'Price Chg% ↓' },
  { value: 'price_asc', label: 'Price Chg% ↑' },
  { value: 'strength_desc', label: 'Conviction ↓' },
  { value: 'symbol_asc', label: 'Symbol A–Z' },
];

export function OiAnalyticsPage({ universe }: OiAnalyticsPageProps) {
  const prefs = usePreferences();
  const [exchange, setExchange] = useState<ExchangeFilter>(prefs.defaultExchange);
  const [group, setGroup] = useState<InstrumentGroup>(prefs.defaultGroup);
  const [win, setWin] = useState<FlowWindow>(prefs.defaultTimeframe);
  const [sector, setSector] = useState<string>('all');
  const [buildUp, setBuildUp] = useState<OiFilterBuildUp>('ALL');
  const [search, setSearch] = useState('');
  const [minPrice, setMinPrice] = useState(0);
  const [minOi, setMinOi] = useState(0);
  const [sortBy, setSortBy] = useState<OiSortKey>('oi_desc');
  const [showFilters, setShowFilters] = useState(false);
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);

  const availability = useMemo(() => summarizeInstrumentAvailability(universe, 'any'), [universe]);
  const scope: FlowScope = group === 'indices' ? 'indices' : (group === 'stocks' || group === 'nifty50') ? 'stocks' : 'all';
  const settings: FlowSettings = useMemo(() => ({ ...DEFAULT_FLOW_SETTINGS, window: win, scope }), [win, scope]);
  const shownUniverse = useMemo(
    () => filterInstruments(universe, { exchange, group, sector: 'all', onlySupported: true }),
    [universe, exchange, group],
  );
  const { flow, loading, error, provider, futuresRead, futuresTotal, rescan } = useMarketFlow(shownUniverse, settings);

  const breadth = useMemo(() => (flow ? summarizeOiBreadth(flow.stocks) : null), [flow]);
  const leaders = useMemo(() => (flow ? oiLeaders(flow.stocks, 6) : null), [flow]);
  const sectorRows = useMemo(() => (flow ? sectorOiBreakdown(flow) : []), [flow]);
  const visible = useMemo(
    () => (flow ? filterAndSortOiStocks(flow, { search, sector, buildUp, minAbsPricePct: minPrice, minAbsOiPct: minOi }, sortBy) : []),
    [flow, search, sector, buildUp, minPrice, minOi, sortBy],
  );

  const selectedStock: FlowStock | null = useMemo(
    () => (selectedSymbol && flow ? flow.stocks.find(s => s.symbol === selectedSymbol) ?? null : null),
    [flow, selectedSymbol],
  );

  const exportCsv = () => {
    const csv = oiScannerToCsv(visible);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `open-interest-${win}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeAdvCount = (exchange !== prefs.defaultExchange ? 1 : 0)
    + (group !== prefs.defaultGroup ? 1 : 0)
    + (sector !== 'all' ? 1 : 0)
    + (minPrice > 0 ? 1 : 0)
    + (minOi > 0 ? 1 : 0);

  const resetAdvanced = () => {
    setExchange(prefs.defaultExchange);
    setGroup(prefs.defaultGroup);
    setSector('all');
    setMinPrice(0);
    setMinOi(0);
  };

  const equitySectorOptions = useMemo(() => [
    { value: 'all', label: 'All sectors' },
    ...(flow?.sectors ?? []).filter(s => s.id !== 'index').map(s => ({ value: s.id, label: `${s.label} (${s.count})` })),
  ], [flow]);

  return (
    <WorkspaceLayout
      title="Open Interest"
      description="Multi-month futures OI build-up patterns, market breadth, and sector positioning."
    >
      <PageContainer variant="analytical">
        <Toolbar
          ariaLabel="Open Interest filters"
          right={
            <>
              <Button size="S" intent="secondary" onClick={rescan} disabled={loading}>
                <ArrowsClockwise size={16} aria-hidden="true" />
                <span>{loading ? 'Refreshing…' : 'Refresh'}</span>
              </Button>
              <Button size="S" intent="secondary" onClick={exportCsv} disabled={!visible.length}>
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
            aria-label="Search OI symbol"
            value={search}
            onChange={e => setSearch(e.target.value)}
            style={{ width: 168 }}
          />
          <div className="mf-capsule-scroll">
            <CapsuleSegmented<FlowWindow>
              ariaLabel="Timeframe"
              groupId="oi-win"
              size="page"
              value={win}
              onChange={setWin}
              options={[{ value: 'day', label: 'Day' }, { value: '1h', label: '1h' }, { value: '15m', label: '15m' }]}
            />
          </div>
          <SelectMenu<OiFilterBuildUp>
            ariaLabel="Filter by build-up"
            value={buildUp}
            onChange={setBuildUp}
            options={BUILDUP_OPTIONS}
            minWidth={148}
          />
          <SelectMenu<OiSortKey>
            ariaLabel="Sort OI scanner"
            value={sortBy}
            onChange={setSortBy}
            options={SORT_OPTIONS}
            minWidth={136}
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
          <Toolbar
            ariaLabel="Advanced Open Interest filters"
            right={activeAdvCount > 0 ? <Button size="S" intent="secondary" onClick={resetAdvanced}>Reset Filters</Button> : undefined}
          >
            <div className="mf-capsule-scroll">
              <CapsuleSegmented<ExchangeFilter>
                ariaLabel="Exchange"
                groupId="oi-exch"
                size="page"
                value={exchange}
                onChange={setExchange}
                options={[{ value: 'ALL', label: 'All F&O' }, { value: 'NSE', label: 'NSE F&O' }, { value: 'BSE', label: 'BSE F&O' }]}
              />
            </div>
            <div className="mf-capsule-scroll">
              <CapsuleSegmented<InstrumentGroup>
                ariaLabel="Instrument group"
                groupId="oi-group"
                size="page"
                value={group}
                onChange={g => { setGroup(g); if (g === 'indices') setSector('all'); }}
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
              value={sector}
              disabled={group === 'indices'}
              options={equitySectorOptions}
              minWidth={160}
              onChange={sec => { setSector(sec); if (sec !== 'all' && group === 'indices') setGroup('stocks'); }}
            />
            <label className="an-field">
              Min |&Delta;P%|
              <input type="number" step="0.5" min="0" className="an-input" style={{ width: 68 }} value={minPrice} onChange={e => setMinPrice(Math.max(0, Number(e.target.value) || 0))} />
            </label>
            <label className="an-field">
              Min |&Delta;OI%|
              <input type="number" step="1" min="0" className="an-input" style={{ width: 68 }} value={minOi} onChange={e => setMinOi(Math.max(0, Number(e.target.value) || 0))} />
            </label>
          </Toolbar>
        )}

        <section className="an-status-row" aria-label="Open interest coverage">
          <span>
            Source: <b>{provider?.label ?? 'Loading…'}</b>
            {provider ? ` (${provider.dataKind ?? 'live'})` : ''}
          </span>
          <span className="an-status-row__sep" aria-hidden="true">·</span>
          <span>Futures read <b>{futuresRead}/{futuresTotal}</b> ({availability.indices} indices, {availability.stocks} stocks eligible)</span>
          {availability.unsupported > 0 && (
            <>
              <span className="an-status-row__sep" aria-hidden="true">·</span>
              <span>Unsupported: <b>{availability.unsupported}</b></span>
            </>
          )}
          <span className="an-status-row__sep" aria-hidden="true">·</span>
          <span>Multi-month futures OI is combined across active expiries; OI additions or reductions alone require price direction.</span>
        </section>

        {error && <div className="an-card" role="alert"><p className="an-down" style={{ margin: 0 }}>{error}</p></div>}

        {/* Build-up Summary Breadth */}
        {breadth && (
          <section className="an-summary is-five-col" aria-label="Open interest build-up breadth">
            <div className="an-stat"><small>Long Build-up</small><b className="an-up">{breadth.longBuild}</b><span>Price &uarr; · OI &uarr;</span></div>
            <div className="an-stat"><small>Short Build-up</small><b className="an-down">{breadth.shortBuild}</b><span>Price &darr; · OI &uarr;</span></div>
            <div className="an-stat"><small>Short Covering</small><b className="an-up">{breadth.shortCover}</b><span>Price &uarr; · OI &darr;</span></div>
            <div className="an-stat"><small>Long Unwinding</small><b className="an-down">{breadth.longUnwind}</b><span>Price &darr; · OI &darr;</span></div>
            <div className="an-stat"><small>Neutral / Flat</small><b>{breadth.neutral}</b><span>Insufficient: {breadth.insufficient}</span></div>
          </section>
        )}

        {/* Visualizations: Scatter, Build-up Distribution, OI Gainers/Losers, Sector OI */}
        {flow && breadth && leaders && (
          <section className="an-charts-grid is-two-col" aria-label="Open interest visualizations">
            <PriceVsOiScatter stocks={flow.stocks} onSelect={setSelectedSymbol} selectedSymbol={selectedSymbol} />
            <BuildUpBarChart breadth={breadth} />
            <OiGainersLosersCard leaders={leaders} />
            <SectorOiCard sectors={sectorRows.slice(0, 10)} />
          </section>
        )}

        {/* Instrument Detail Inspection */}
        {selectedStock && (
          <section className="an-drawer" aria-label={`${selectedStock.symbol} OI detail`}>
            <div className="an-card__head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <SymbolMark symbol={selectedStock.symbol} kind={selectedStock.kind} exch={selectedStock.exch} variant="detail" showTitle={false} />
                <h3 style={{ margin: 0 }}>{selectedStock.symbol} ({selectedStock.sectorLabel}) — {classifyOiRow(selectedStock) === 'INSUFFICIENT' ? 'Insufficient data' : buildUpWord(selectedStock.buildUp)}</h3>
              </div>
              <Button size="S" intent="secondary" onClick={() => setSelectedSymbol(null)}>Close</Button>
            </div>
            <p className="an-note">
              Spot {fmtQuote(selectedStock.spot, selectedStock.kind)} · Futures OI {selectedStock.fut ? fmtOiUnit(selectedStock.fut.oi, prefs.oiUnit) : '—'} ·
              OI Chg {fmtSignedPct(selectedStock.oiChangePct, 2)} ·
              Strength {selectedStock.strength != null ? `${(selectedStock.strength * 100).toFixed(0)}/100` : '— (unranked)'} ·
              {selectedStock.zone ? ` 15m Accumulation Zone: ${selectedStock.kind === 'index' ? '' : '₹'}${fmtPrice(selectedStock.zone.low)}–${selectedStock.kind === 'index' ? '' : '₹'}${fmtPrice(selectedStock.zone.high)} (+${fmtOiUnit(selectedStock.zone.oiAdded, prefs.oiUnit)} OI)` : ' No 15m accumulation zone'}
            </p>
          </section>
        )}

        {/* Open Interest Scanner Table */}
        <TableContainer ariaLabel="Open interest scanner table">
          <table className="an-table">
            <thead>
              <tr>
                <th className="is-left">Symbol</th>
                <th className="is-left">Sector</th>
                <th>Spot</th>
                <th>Price Chg%</th>
                <th>Multi-Month OI</th>
                <th>OI Chg%</th>
                <th>Strength</th>
                <th>PCR</th>
                <th className="is-left">Build-up</th>
                <th className="is-left">15m Zone</th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={10} className="an-muted" style={{ textAlign: 'center', padding: '20px 12px' }}>
                    {loading ? 'Loading open interest data…' : 'No instruments match the current filters.'}
                  </td>
                </tr>
              ) : (
                visible.map(s => {
                  const cls = classifyOiRow(s);
                  return (
                    <tr key={s.symbol} tabIndex={0}
                      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                      onClick={() => setSelectedSymbol(s.symbol)} style={{ cursor: 'pointer' }}>
                      <td className="is-left"><b>{s.symbol}</b></td>
                      <td className="is-left">{s.sectorLabel}</td>
                      <td>{fmtQuote(s.spot, s.kind)}</td>
                      <td className={(s.changePct ?? 0) > 0.0049 ? 'an-up' : (s.changePct ?? 0) < -0.0049 ? 'an-down' : 'an-muted'}>
                        {fmtSignedPct(s.changePct, 2)}
                      </td>
                      <td>{s.fut ? fmtOiUnit(s.fut.oi, prefs.oiUnit) : '—'}</td>
                      <td className="an-muted">{fmtSignedPct(s.oiChangePct, 1)}</td>
                      <td>{s.strength != null ? (s.strength * 100).toFixed(0) : '—'}</td>
                      <td>{s.options.pcr != null ? s.options.pcr.toFixed(2) : '—'}</td>
                      <td className="is-left">{cls === 'INSUFFICIENT' ? 'Insufficient data' : buildUpWord(s.buildUp)}</td>
                      <td className="is-left">{s.zone ? `${s.kind === 'index' ? '' : '₹'}${fmtPrice(s.zone.low)}–${s.kind === 'index' ? '' : '₹'}${fmtPrice(s.zone.high)}` : '—'}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableContainer>
      </PageContainer>
    </WorkspaceLayout>
  );
}

function PriceVsOiScatter({
  stocks,
  selectedSymbol,
  onSelect,
}: {
  stocks: readonly FlowStock[];
  selectedSymbol: string | null;
  onSelect: (sym: string) => void;
}) {
  const [hovered, setHovered] = useState<FlowStock | null>(null);
  const pts = [...stocks]
    .filter(s => s.changePct != null && s.oiChangePct != null && s.futures === 'read')
    .sort((a, b) => {
      const aLit = hovered?.symbol === a.symbol || selectedSymbol === a.symbol ? 1 : 0;
      const bLit = hovered?.symbol === b.symbol || selectedSymbol === b.symbol ? 1 : 0;
      return aLit - bLit;
    });
  const W = 500;
  const H = 236;
  const P = { t: 24, r: 22, b: 36, l: 48 };
  const maxP = Math.ceil(Math.max(2, ...pts.map(s => Math.abs(s.changePct!))) * 1.15);
  const maxOi = Math.ceil(Math.max(4, ...pts.map(s => Math.abs(s.oiChangePct!))) * 1.15);
  const pw = W - P.l - P.r;
  const ph = H - P.t - P.b;
  const xOf = (p: number) => P.l + ((p + maxP) / (2 * maxP)) * pw;
  const yOf = (o: number) => P.t + (1 - (o + maxOi) / (2 * maxOi)) * ph;

  return (
    <ChartCard
      ariaLabel="Price change vs OI change scatter plot"
      title="Price Chg% vs OI Chg% Quadrants"
      description="Green: +P (Solid Long Build · Ring Short Cover) · Red: −P (Solid Short Build · Ring Long Unwind) · Grey: Neutral"
      headerRight={hovered ? (
        <span className="mf-hover-readout">
          {hovered.symbol} ({buildUpWord(hovered.buildUp)}): P {fmtSignedPct(hovered.changePct, 2)} · OI {fmtSignedPct(hovered.oiChangePct, 1)}
        </span>
      ) : (
        <span className="an-note">{pts.length} measured symbols plotted</span>
      )}
    >
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Price change versus OI change scatter" onPointerLeave={() => setHovered(null)} style={{ display: 'block' }}>
        {/* Quadrant Header Labels cleanly outside dot bounds */}
        <text x={P.l + 4} y={13} textAnchor="start" fontSize="9.5" fontWeight="600" fill="var(--flow-down-ink)">Q2: Short Build (−P, +OI)</text>
        <text x={W - P.r - 4} y={13} textAnchor="end" fontSize="9.5" fontWeight="600" fill="var(--flow-up-ink)">Q1: Long Build (+P, +OI)</text>
        <text x={P.l + 4} y={H - 4} textAnchor="start" fontSize="9.5" fontWeight="600" fill="var(--flow-down-ink)">Q3: Long Unwind (−P, −OI)</text>
        <text x={W - P.r - 4} y={H - 4} textAnchor="end" fontSize="9.5" fontWeight="600" fill="var(--flow-up-ink)">Q4: Short Cover (+P, −OI)</text>

        {/* Zero Axes */}
        <line x1={P.l} x2={W - P.r} y1={yOf(0)} y2={yOf(0)} stroke="var(--line-strong)" strokeWidth="1" />
        <line x1={xOf(0)} x2={xOf(0)} y1={P.t} y2={P.t + ph} stroke="var(--line-strong)" strokeWidth="1" />

        {/* Numerical Y Axis Ticks */}
        {[-maxOi, Math.round(-maxOi / 2), 0, Math.round(maxOi / 2), maxOi].map(v => (
          <g key={`y-${v}`}>
            <line x1={P.l} x2={W - P.r} y1={yOf(v)} y2={yOf(v)} stroke="var(--line)" strokeWidth="0.6" />
            <text x={P.l - 6} y={yOf(v) + 3.5} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">
              {v > 0 ? `+${v}%` : `${v}%`}
            </text>
          </g>
        ))}

        {/* Numerical X Axis Ticks */}
        {[-maxP, Math.round(-maxP / 2), 0, Math.round(maxP / 2), maxP].map(v => (
          <g key={`x-${v}`}>
            <line x1={xOf(v)} x2={xOf(v)} y1={P.t} y2={P.t + ph} stroke="var(--line)" strokeWidth="0.6" />
            <text x={xOf(v)} y={P.t + ph + 12} textAnchor="middle" fontSize="9.5" fill="var(--text-muted)">
              {v > 0 ? `+${v}%` : `${v}%`}
            </text>
          </g>
        ))}

        {pts.map(s => {
          const isLit = hovered?.symbol === s.symbol || selectedSymbol === s.symbol;
          const cls = classifyOiRow(s);
          const color = (cls === 'LONG_BUILD' || cls === 'SHORT_COVER')
            ? 'var(--flow-up-ink)'
            : (cls === 'SHORT_BUILD' || cls === 'LONG_UNWIND')
              ? 'var(--flow-down-ink)'
              : 'var(--text-muted)';
          const isReduction = cls === 'SHORT_COVER' || cls === 'LONG_UNWIND';
          return (
            <circle
              key={s.symbol}
              cx={xOf(s.changePct!)}
              cy={yOf(s.oiChangePct!)}
              r={isLit ? 5.2 : 3.2}
              fill={isReduction ? 'var(--surface-raised)' : color}
              fillOpacity={isLit ? 1 : isReduction ? 0.9 : 0.78}
              stroke={isLit ? 'var(--text)' : isReduction ? color : 'none'}
              strokeWidth={isLit ? 1.5 : isReduction ? 1.3 : 0}
              style={{ cursor: 'pointer' }}
              onPointerEnter={() => setHovered(s)}
              onClick={() => onSelect(s.symbol)}
            />
          );
        })}
      </svg>
    </ChartCard>
  );
}

function BuildUpBarChart({ breadth }: { breadth: ReturnType<typeof summarizeOiBreadth> }) {
  const items = [
    { label: 'Long Build-up', val: breadth.longBuild, cls: 'var(--up, #15803d)' },
    { label: 'Short Build-up', val: breadth.shortBuild, cls: 'var(--down, #b91c1c)' },
    { label: 'Short Covering', val: breadth.shortCover, cls: 'var(--up, #15803d)' },
    { label: 'Long Unwinding', val: breadth.longUnwind, cls: 'var(--down, #b91c1c)' },
    { label: 'Neutral', val: breadth.neutral, cls: 'var(--text-muted)' },
  ];
  const max = Math.max(1, ...items.map(i => i.val));
  return (
    <ChartCard
      ariaLabel="Build-up distribution"
      title="Build-up Distribution"
      headerRight={<span className="an-muted" style={{ fontSize: 12 }}>{breadth.total} underlyings</span>}
    >
      <div style={{ display: 'grid', gap: 10 }}>
        {items.map(item => (
          <div key={item.label} style={{ display: 'grid', gridTemplateColumns: '120px 1fr 36px', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
            <span>{item.label}</span>
            <div style={{ height: 8, borderRadius: 4, background: 'color-mix(in srgb, var(--text) 8%, transparent)', overflow: 'hidden' }}>
              <div style={{ width: `${(item.val / max) * 100}%`, height: '100%', background: item.cls }} />
            </div>
            <b style={{ textAlign: 'right' }}>{item.val}</b>
          </div>
        ))}
      </div>
    </ChartCard>
  );
}

function OiGainersLosersCard({ leaders }: { leaders: ReturnType<typeof oiLeaders> }) {
  return (
    <ChartCard
      ariaLabel="OI gainers and losers"
      title="OI Gainers & Losers"
      headerRight={<span className="an-muted" style={{ fontSize: 12 }}>Multi-month ΔOI % (neutral until paired with price)</span>}
    >
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, fontSize: 12.5 }}>
        <div>
          <b style={{ color: 'var(--text)', display: 'block', marginBottom: 4 }}>Top OI Additions</b>
          {leaders.oiGainers.map(s => (
            <div key={s.symbol} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '3px 0', borderBottom: '1px solid var(--hairline)' }}>
              <span>{s.symbol}</span><span style={{ fontWeight: 600, color: 'var(--text)' }}>{fmtSignedPct(s.oiChangePct, 1)}</span>
            </div>
          ))}
        </div>
        <div>
          <b style={{ color: 'var(--text)', display: 'block', marginBottom: 4 }}>Top OI Reductions</b>
          {leaders.oiLosers.map(s => (
            <div key={s.symbol} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '3px 0', borderBottom: '1px solid var(--hairline)' }}>
              <span>{s.symbol}</span><span style={{ fontWeight: 600, color: 'var(--text-muted)' }}>{fmtSignedPct(s.oiChangePct, 1)}</span>
            </div>
          ))}
        </div>
      </div>
    </ChartCard>
  );
}

function SectorOiCard({ sectors }: { sectors: ReturnType<typeof sectorOiBreakdown> }) {
  const maxAbs = Math.max(1, ...sectors.map(s => Math.abs(s.medianOiPct ?? 0)));
  return (
    <ChartCard
      ariaLabel="Sector OI breakdown"
      title="Sector Median OI Change"
      headerRight={<span className="an-muted" style={{ fontSize: 12 }}>Zero-centered · −{maxAbs.toFixed(0)}% to +{maxAbs.toFixed(0)}%</span>}
    >
      <div style={{ display: 'grid', gap: 7 }}>
        {sectors.map(s => {
          const val = s.medianOiPct ?? 0;
          const pct = Math.min(50, (Math.abs(val) / maxAbs) * 50);
          const pos = val >= 0;
          return (
            <div key={s.id} style={{ display: 'grid', gridTemplateColumns: '132px 1fr 56px', alignItems: 'center', gap: 8, fontSize: 12 }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.label}</span>
              <div className="mf-sec-btn__track" style={{ height: 7 }} aria-hidden="true">
                <span className="mf-sec-btn__zero" />
                <span
                  className="mf-sec-btn__fill"
                  style={{
                    left: pos ? '50%' : `${50 - pct}%`,
                    width: `${pct}%`,
                    background: 'var(--neutral-500)',
                  }}
                />
              </div>
              <span className="num" style={{ textAlign: 'right', fontWeight: 600, color: 'var(--text-soft)' }}>
                {fmtSignedPct(s.medianOiPct, 1)}
              </span>
            </div>
          );
        })}
      </div>
    </ChartCard>
  );
}
