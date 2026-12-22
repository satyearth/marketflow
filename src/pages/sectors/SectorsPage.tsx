import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowsClockwise, Question } from '@phosphor-icons/react';
import { PageContainer, Toolbar, WorkspaceLayout } from '@/components/layout/WorkspaceLayout';
import { Button } from '@/components/ui/Button';
import { CapsuleSegmented } from '@/components/ui/CapsuleSegmented';
import { SelectMenu } from '@/components/ui/SelectMenu';
import { SymbolMark } from '@/components/ui/SymbolMark';
import { filterInstruments, type ExchangeFilter } from '@/domain/instrumentFilters';
import { usePreferences } from '@/services/preferences';
import type { Underlying } from '@/services/underlyings';
import { fmtOiUnit, fmtQuote, fmtSignedPct } from '@/domain/formatters';
import { clockOf, DEFAULT_FLOW_SETTINGS, type FlowSettings, type FlowWindow } from '@/pages/market-flow/marketFlowModel';
import { useMarketFlow } from '@/pages/market-flow/useMarketFlow';
import { classifyOiRow, sectorOiBreakdown } from '@/pages/open-interest/oiAnalyticsModel';
import { buildUpWord } from '@/domain/scannerWords';

interface SectorsPageProps {
  universe: Underlying[];
}

type SectorSort = 'price' | 'oi' | 'count' | 'name';
type StockScope = 'stocks' | 'nifty50';

const SORT_OPTIONS: readonly { value: SectorSort; label: string }[] = [
  { value: 'price', label: 'Median Price% ↓' },
  { value: 'oi', label: 'Median OI% ↓' },
  { value: 'count', label: 'Constituent Count ↓' },
  { value: 'name', label: 'Sector A–Z' },
];

export function SectorsPage({ universe }: SectorsPageProps) {
  const [params] = useSearchParams();
  const prefs = usePreferences();
  const defaultScope: StockScope = prefs.defaultGroup === 'nifty50' ? 'nifty50' : 'stocks';

  const [win, setWin] = useState<FlowWindow>(prefs.defaultTimeframe);
  const [exchange, setExchange] = useState<ExchangeFilter>(prefs.defaultExchange);
  const [stockScope, setStockScope] = useState<StockScope>(defaultScope);
  const [includeIndices, setIncludeIndices] = useState(false);
  const [sortBy, setSortBy] = useState<SectorSort>('price');
  const [search, setSearch] = useState('');
  const [activeSectorId, setActiveSectorId] = useState<string>(params.get('sector') || '');
  const sectorOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const paramSector = params.get('sector') || '';
  useEffect(() => {
    if (paramSector) setActiveSectorId(paramSector);
  }, [paramSector]);
  const [showMethodology, setShowMethodology] = useState(false);

  const equityUniverse = useMemo(
    () => filterInstruments(universe, { exchange, group: stockScope, sector: 'all', onlySupported: true }),
    [universe, exchange, stockScope],
  );
  const indexUniverse = useMemo(
    () => (includeIndices ? filterInstruments(universe, { exchange, group: 'indices', sector: 'all', onlySupported: true }) : []),
    [universe, exchange, includeIndices],
  );
  const shownUniverse = useMemo(
    () => (includeIndices ? [...equityUniverse, ...indexUniverse] : equityUniverse),
    [equityUniverse, indexUniverse, includeIndices],
  );
  const exchBySymbol = useMemo(
    () => new Map(shownUniverse.map(u => [u.symbol, u.exch])),
    [shownUniverse],
  );

  const settings: FlowSettings = useMemo(
    () => ({ ...DEFAULT_FLOW_SETTINGS, window: win, scope: includeIndices ? 'all' : 'stocks' }),
    [win, includeIndices],
  );
  const { flow, market, loading, error, provider, futuresRead, futuresTotal, rescan } = useMarketFlow(shownUniverse, settings);

  const indexGroup = useMemo(
    () => (includeIndices && flow ? sectorOiBreakdown(flow).find(s => s.id === 'index') ?? null : null),
    [flow, includeIndices],
  );

  const sectorStats = useMemo(() => {
    const raw = flow ? sectorOiBreakdown(flow).filter(s => s.id !== 'index') : [];
    const q = search.trim().toUpperCase();
    const filtered = q ? raw.filter(s => s.label.toUpperCase().includes(q)) : raw;
    const sorted = [...filtered];
    if (sortBy === 'oi') sorted.sort((a, b) => (b.medianOiPct ?? -Infinity) - (a.medianOiPct ?? -Infinity));
    else if (sortBy === 'count') sorted.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    else if (sortBy === 'name') sorted.sort((a, b) => a.label.localeCompare(b.label));
    else sorted.sort((a, b) => (b.medianPricePct ?? -Infinity) - (a.medianPricePct ?? -Infinity));
    return sorted;
  }, [flow, search, sortBy]);

  const effectiveSectorId = useMemo(() => {
    if (activeSectorId === 'index' && indexGroup) return 'index';
    if (activeSectorId && sectorStats.some(s => s.id === activeSectorId)) return activeSectorId;
    return sectorStats[0]?.id ?? (indexGroup ? 'index' : '');
  }, [activeSectorId, sectorStats, indexGroup]);

  const activeSectorMeta = useMemo(() => {
    if (effectiveSectorId === 'index') return indexGroup;
    return sectorStats.find(s => s.id === effectiveSectorId) ?? null;
  }, [effectiveSectorId, indexGroup, sectorStats]);

  const sectorStocks = useMemo(() => {
    if (!flow || !effectiveSectorId) return [];
    return flow.stocks
      .filter(s => (effectiveSectorId === 'index' ? s.kind === 'index' : s.sector === effectiveSectorId && s.kind === 'stock'))
      .sort((a, b) => (b.changePct ?? -Infinity) - (a.changePct ?? -Infinity));
  }, [flow, effectiveSectorId]);

  const maxAbsPrice = useMemo(() => {
    const eqMax = Math.max(0.5, ...sectorStats.map(s => Math.abs(s.medianPricePct ?? 0)));
    const idxVal = indexGroup ? Math.abs(indexGroup.medianPricePct ?? 0) : 0;
    return Math.max(eqMax, idxVal);
  }, [sectorStats, indexGroup]);

  const equityTotal = equityUniverse.length;
  const equityMeasured = useMemo(
    () => (flow ? flow.stocks.filter(s => s.kind === 'stock' && s.changePct != null).length : 0),
    [flow],
  );
  const hasPartial = shownUniverse.length > 0 && (futuresRead < futuresTotal || equityMeasured < equityTotal);

  const isDirty = search.trim() !== ''
    || win !== prefs.defaultTimeframe
    || exchange !== prefs.defaultExchange
    || stockScope !== defaultScope
    || includeIndices
    || sortBy !== 'price';

  const resetFilters = () => {
    setSearch('');
    setWin(prefs.defaultTimeframe);
    setExchange(prefs.defaultExchange);
    setStockScope(defaultScope);
    setIncludeIndices(false);
    setSortBy('price');
    setActiveSectorId('');
  };

  return (
    <WorkspaceLayout
      title="Sectors"
      description="Median F&O sector price & OI positioning compared across constituent stocks."
    >
      <PageContainer variant="analytical">
        {/* Standardized 36px Toolbar */}
        <Toolbar
          ariaLabel="Sector filters"
          right={
            <>
              {isDirty && (
                <Button size="S" intent="secondary" onClick={resetFilters}>
                  Reset
                </Button>
              )}
              <Button size="S" intent="secondary" onClick={rescan} disabled={loading}>
                <ArrowsClockwise size={16} aria-hidden="true" />
                <span>{loading ? 'Refreshing…' : 'Refresh'}</span>
              </Button>
            </>
          }
        >
          <input
            type="search"
            className="an-input"
            placeholder="Search sector…"
            aria-label="Search sector"
            value={search}
            onChange={e => setSearch(e.target.value)}
            style={{ width: 134 }}
          />
          <div className="mf-capsule-scroll">
            <CapsuleSegmented<FlowWindow>
              ariaLabel="Timeframe"
              groupId="sec-win"
              size="page"
              value={win}
              onChange={setWin}
              options={[{ value: 'day', label: 'Day' }, { value: '1h', label: '1h' }, { value: '15m', label: '15m' }]}
            />
          </div>
          <div className="mf-capsule-scroll">
            <CapsuleSegmented<ExchangeFilter>
              ariaLabel="Exchange"
              groupId="sec-exch"
              size="page"
              value={exchange}
              onChange={setExchange}
              options={[{ value: 'ALL', label: 'All F&O' }, { value: 'NSE', label: 'NSE F&O' }, { value: 'BSE', label: 'BSE F&O' }]}
            />
          </div>
          <div className="mf-capsule-scroll">
            <CapsuleSegmented<StockScope>
              ariaLabel="Stock universe"
              groupId="sec-scope"
              size="page"
              value={stockScope}
              onChange={setStockScope}
              options={[{ value: 'stocks', label: 'F&O Stocks' }, { value: 'nifty50', label: 'Nifty 50 Stocks' }]}
            />
          </div>
          <button
            type="button"
            className="an-toggle-btn"
            aria-pressed={includeIndices}
            onClick={() => setIncludeIndices(v => !v)}
            title="Show a separate Index Derivatives group alongside equity stock sectors"
          >
            Include Indices
          </button>
          <SelectMenu<SectorSort>
            ariaLabel="Sort sectors"
            value={sortBy}
            onChange={setSortBy}
            options={SORT_OPTIONS}
            minWidth={128}
          />
        </Toolbar>

        {/* Compact Provenance & Methodology Strip */}
        <section className="an-status-row" aria-label="Sector data coverage">
          {provider && (
            <>
              <span>
                Source: <b>{provider.label}</b> ({provider.dataKind ?? 'live'})
              </span>
              <span className="an-status-row__sep" aria-hidden="true">·</span>
            </>
          )}
          <span>
            Timeframe: <b>{win === 'day' ? 'Day' : win}</b>
          </span>
          <span className="an-status-row__sep" aria-hidden="true">·</span>
          <span>
            Measured: <b>{equityMeasured}/{equityTotal} stocks</b>
            {includeIndices && ` + ${indexUniverse.length} indices`}
          </span>
          <span className="an-status-row__sep" aria-hidden="true">·</span>
          <span>
            Futures: <b>{futuresRead}/{futuresTotal}</b>
          </span>
          {market?.at && (
            <>
              <span className="an-status-row__sep" aria-hidden="true">·</span>
              <span>Updated <b>{clockOf(market.at)} IST</b></span>
            </>
          )}
          {hasPartial && (
            <>
              <span className="an-status-row__sep" aria-hidden="true">·</span>
              <span style={{ color: 'var(--warn)', fontWeight: 600 }}>Partial coverage</span>
            </>
          )}
          <button
            type="button"
            className="an-help-trigger"
            aria-expanded={showMethodology}
            onClick={() => setShowMethodology(v => !v)}
            title="Median constituent returns vs official exchange sector indices"
          >
            <Question size={13} aria-hidden="true" />
            <span>Median method</span>
          </button>
        </section>

        {showMethodology && (
          <div className="an-help-callout" role="note">
            Sector bars show the equal-weighted statistical median return of eligible equity F&amp;O stocks in each sector over the selected timeframe. These medians reflect constituent derivatives positioning and differ from official NSE/BSE free-float sector index returns.
          </div>
        )}

        {error && (
          <div className="an-card" role="alert">
            <p className="an-down" style={{ margin: 0 }}>{error}</p>
          </div>
        )}

        {/* Asymmetric Master-Detail Layout */}
        <div className="sec-layout">
          <section className="an-card" aria-label="Sector diverging performance">
            <div className="an-card__head">
              <div>
                <h2>Equity Sector Ranking ({sectorStats.length})</h2>
                <span className="an-note">
                  Common ±{maxAbsPrice.toFixed(1)}% scale from 0% baseline · Select a sector to inspect constituents
                </span>
              </div>
            </div>

            {sectorStats.length === 0 ? (
              <div style={{ display: 'grid', gap: 10, padding: '12px 0' }}>
                <p className="an-note" style={{ margin: 0 }}>
                  {loading ? 'Loading sector data…' : 'No sectors match the current filter criteria.'}
                </p>
                {search.trim() !== '' && (
                  <div>
                    <Button size="S" intent="secondary" onClick={() => setSearch('')}>Clear search</Button>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="sec-rank-header" aria-hidden="true">
                  <span>Sector</span>
                  <div className="sec-rank-header__axis">
                    <span className="sec-rank-axis-end" style={{ left: 0 }}>−{maxAbsPrice.toFixed(1)}%</span>
                    <span className="sec-rank-axis-zero" style={{ left: '50%', transform: 'translateX(-50%)' }}>0%</span>
                    <span className="sec-rank-axis-end" style={{ right: 0 }}>+{maxAbsPrice.toFixed(1)}%</span>
                  </div>
                  <span style={{ textAlign: 'right' }}>Price%</span>
                  <span style={{ textAlign: 'right' }}>OI%</span>
                </div>

                <div
                  className="sec-rank-list"
                  role="listbox"
                  aria-label="Equity sectors"
                  onKeyDown={e => {
                    if (!sectorStats.length) return;
                    const idx = Math.max(0, sectorStats.findIndex(s => s.id === effectiveSectorId));
                    let nextIdx = -1;
                    if (e.key === 'ArrowDown') nextIdx = (idx + 1) % sectorStats.length;
                    else if (e.key === 'ArrowUp') nextIdx = (idx - 1 + sectorStats.length) % sectorStats.length;
                    else if (e.key === 'Home') nextIdx = 0;
                    else if (e.key === 'End') nextIdx = sectorStats.length - 1;
                    if (nextIdx >= 0) {
                      e.preventDefault();
                      setActiveSectorId(sectorStats[nextIdx].id);
                      sectorOptionRefs.current[nextIdx]?.focus();
                    }
                  }}
                >
                  <div className="sec-rank-spine" aria-hidden="true">
                    <span />
                    <span className="sec-rank-spine__col" />
                    <span />
                    <span />
                  </div>
                  {sectorStats.map((sec, idx) => {
                    const pricePct = sec.medianPricePct ?? 0;
                    const widthPct = sec.medianPricePct == null ? 0 : Math.min(50, (Math.abs(pricePct) / maxAbsPrice) * 50);
                    const up = pricePct >= 0;
                    const isSelected = sec.id === effectiveSectorId;
                    return (
                      <button
                        key={sec.id}
                        ref={el => { sectorOptionRefs.current[idx] = el; }}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        tabIndex={isSelected ? 0 : -1}
                        className={`sec-rank-row${isSelected ? ' is-selected' : ''}`}
                        onClick={() => setActiveSectorId(sec.id)}
                      >
                        <span className="sec-rank-name">
                          <strong title={sec.label}>{sec.label}</strong>
                          <span className="sec-rank-count">({sec.count})</span>
                        </span>
                        <span className="sec-rank-track" aria-hidden="true">
                          {widthPct > 0 && (
                            <span
                              className={`sec-rank-fill ${up ? 'is-up' : 'is-down'}`}
                              style={{
                                left: up ? '50%' : `${50 - widthPct}%`,
                                width: `${widthPct}%`,
                              }}
                            />
                          )}
                        </span>
                        <span
                          className={`num ${pricePct > 0.0049 ? 'an-up' : pricePct < -0.0049 ? 'an-down' : 'an-muted'}`}
                          style={{ textAlign: 'right', fontWeight: 600 }}
                        >
                          {fmtSignedPct(sec.medianPricePct, 2)}
                        </span>
                        <span
                          className="num an-muted"
                          style={{ textAlign: 'right', fontSize: 12 }}
                          title="Median futures OI change %"
                        >
                          {fmtSignedPct(sec.medianOiPct, 1)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {/* Separate Index Derivatives Group (Never Mixed with Equity Stock Sectors) */}
            {includeIndices && indexGroup && (
              <div className="sec-index-sep">
                <span className="sec-index-sep__label">Separate Group · Index Derivatives</span>
                <div className="sec-rank-list" role="listbox" aria-label="Index derivatives group">
                  <div className="sec-rank-spine" aria-hidden="true">
                    <span />
                    <span className="sec-rank-spine__col" />
                    <span />
                    <span />
                  </div>
                  {(() => {
                    const pricePct = indexGroup.medianPricePct ?? 0;
                    const widthPct = indexGroup.medianPricePct == null ? 0 : Math.min(50, (Math.abs(pricePct) / maxAbsPrice) * 50);
                    const up = pricePct >= 0;
                    const isSelected = effectiveSectorId === 'index';
                    return (
                      <button
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`sec-rank-row${isSelected ? ' is-selected' : ''}`}
                        onClick={() => setActiveSectorId('index')}
                      >
                        <span className="sec-rank-name">
                          <strong>Index Derivatives</strong>
                          <span className="sec-rank-count">({indexGroup.count})</span>
                        </span>
                        <span className="sec-rank-track" aria-hidden="true">
                          {widthPct > 0 && (
                            <span
                              className={`sec-rank-fill ${up ? 'is-up' : 'is-down'}`}
                              style={{
                                left: up ? '50%' : `${50 - widthPct}%`,
                                width: `${widthPct}%`,
                              }}
                            />
                          )}
                        </span>
                        <span
                          className={`num ${pricePct > 0.0049 ? 'an-up' : pricePct < -0.0049 ? 'an-down' : 'an-muted'}`}
                          style={{ textAlign: 'right', fontWeight: 600 }}
                        >
                          {fmtSignedPct(indexGroup.medianPricePct, 2)}
                        </span>
                        <span className="num an-muted" style={{ textAlign: 'right', fontSize: 12 }}>
                          {fmtSignedPct(indexGroup.medianOiPct, 1)}
                        </span>
                      </button>
                    );
                  })()}
                </div>
              </div>
            )}
          </section>

          {/* Right: Active Sector Constituent Drilldown */}
          <section className="an-card sec-detail-card" aria-label="Sector constituent breakdown">
            <div className="an-card__head">
              <div>
                <h2>
                  {activeSectorMeta
                    ? `${activeSectorMeta.id === 'index' ? 'Index Derivatives' : activeSectorMeta.label} (${activeSectorMeta.count})`
                    : 'Select a sector'}
                </h2>
                {activeSectorMeta && (
                  <span className="an-note">
                    {activeSectorMeta.id === 'index'
                      ? 'Benchmark index futures & option breadth (distinct from equity sectors)'
                      : `${stockScope === 'nifty50' ? 'Nifty 50 equity' : 'F&O equity'} constituents`}
                  </span>
                )}
              </div>
            </div>

            {activeSectorMeta && (
              <div className="sec-metrics-strip">
                <span>
                  Med Price:{' '}
                  <b className={
                    activeSectorMeta.medianPricePct != null && activeSectorMeta.medianPricePct > 0.0049
                      ? 'an-up'
                      : activeSectorMeta.medianPricePct != null && activeSectorMeta.medianPricePct < -0.0049
                        ? 'an-down'
                        : ''
                  }>
                    {fmtSignedPct(activeSectorMeta.medianPricePct, 2)}
                  </b>
                </span>
                <span>
                  Med OI:{' '}
                  <b>
                    {fmtSignedPct(activeSectorMeta.medianOiPct, 1)}
                  </b>
                </span>
                <span className="an-up">Long Build: <b>{activeSectorMeta.longBuild}</b></span>
                <span className="an-down">Short Build: <b>{activeSectorMeta.shortBuild}</b></span>
                <span className="an-up">Cover: <b>{activeSectorMeta.shortCover}</b></span>
                <span className="an-down">Unwind: <b>{activeSectorMeta.longUnwind}</b></span>
                {activeSectorMeta.neutral > 0 && (
                  <span className="an-muted">Neutral: <b>{activeSectorMeta.neutral}</b></span>
                )}
                {activeSectorMeta.insufficient > 0 && (
                  <span style={{ color: 'var(--warn)' }}>Insufficient: <b>{activeSectorMeta.insufficient}</b></span>
                )}
              </div>
            )}

            {sectorStocks.length === 0 ? (
              <p className="an-note" style={{ margin: 0 }}>No instruments available in this view.</p>
            ) : (
              <div className="an-table-wrap sec-table-wrap">
                <table className="an-table sec-table">
                  <thead>
                    <tr>
                      <th className="is-left">Symbol</th>
                      <th title="Cash equity price (₹) or benchmark index level (pts)">Spot</th>
                      <th title="Near-month futures return over the selected timeframe (spot fallback if futures unavailable)">
                        Fut Price%
                      </th>
                      <th title="Near-month / multi-month futures Open Interest change %">Fut OI%</th>
                      <th className="is-left">Build-up</th>
                      <th className="is-left">Links</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sectorStocks.map(s => {
                      const cls = classifyOiRow(s);
                      const isUpBuildup = cls === 'LONG_BUILD' || cls === 'SHORT_COVER';
                      const isDownBuildup = cls === 'SHORT_BUILD' || cls === 'LONG_UNWIND';
                      const exch = exchBySymbol.get(s.symbol);
                      return (
                        <tr key={s.symbol}>
                          <td className="is-left">
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }} title={exch ? `${s.symbol} (${exch})` : s.symbol}>
                              <SymbolMark symbol={s.symbol} kind={s.kind} exch={exch} variant="table" showTitle={false} />
                              <b>{s.symbol}</b>
                            </span>
                          </td>
                          <td>
                            {fmtQuote(s.spot, s.kind)}
                          </td>
                          <td className={s.changePct != null && s.changePct > 0 ? 'an-up' : s.changePct != null && s.changePct < 0 ? 'an-down' : 'an-muted'}>
                            {fmtSignedPct(s.changePct, 2)}
                          </td>
                          <td className="an-muted">
                            {fmtSignedPct(s.oiChangePct, 1)}
                          </td>
                          <td className="is-left">
                            <span className={`an-badge ${isUpBuildup ? 'is-up' : isDownBuildup ? 'is-down' : ''}`}>
                              {cls === 'INSUFFICIENT' ? 'Insufficient' : buildUpWord(s.buildUp)}
                            </span>
                          </td>
                          <td className="is-left" style={{ whiteSpace: 'nowrap' }}>
                            <Link to={`/option-chain?symbol=${encodeURIComponent(s.symbol)}`}>Chain</Link>
                            {' · '}
                            <Link
                              to={`/futures?symbol=${encodeURIComponent(s.symbol)}`}
                              title={s.fut ? `Futures OI ${fmtOiUnit(s.fut.oi, prefs.oiUnit)}` : undefined}
                            >
                              Fut
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </PageContainer>
    </WorkspaceLayout>
  );
}
