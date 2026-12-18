import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { CaretLeft, CaretRight, Check, Minus, X } from '@phosphor-icons/react';
import { ActionLink } from '@/components/ui/ActionLink';
import { Button } from '@/components/ui/Button';
import { CapsuleSegmented } from '@/components/ui/CapsuleSegmented';
import { SelectMenu } from '@/components/ui/SelectMenu';
import { SymbolMark } from '@/components/ui/SymbolMark';
import { expiryDisplay } from '@/components/ui/expiryDisplay';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { usePreferences } from '@/services/preferences';
import { fmtOiUnit, fmtQuote } from '@/domain/formatters';
import { candlesFromCloses, compressedScale, compressedTicks } from './diagramModel';
import {
  changeTicks,
  chartReach,
  chartSpan,
  endLabel,
  lineOf,
  MINUTE,
  namedLines,
  pathOf,
  timeTicks,
  type FlowLine,
} from './flowChartModel';
import { stackLabels } from './flowLayout';
import { buildUpText, DotMeter, pctText, signedText, Spark, toneOf, windowCandles } from './FlowParts';
import { FlowStatus } from './FlowStatus';
import type { ConnectionState, DataKind } from './feed';
import { clockOf, levelText, type FlowLevel, type FlowSector, type FlowStock, type MarketFlow } from './marketFlowModel';

type ViewMode = 'flow' | 'table';
type SideFilter = 'all' | 'bullish' | 'bearish' | 'rangebound';
type SortBy = 'move' | 'oi' | 'conviction' | 'name';

interface MarketFlowWorkspaceProps {
  flow: MarketFlow | null;
  at: number | null;
  loading: boolean;
  error: string | null;
  provider: { id: string; label: string; alwaysLive: boolean; dataKind?: DataKind } | null;
  connectionState: ConnectionState | null;
  futuresRead: number;
  futuresTotal: number;
  onRescan: () => void;
  viewMode?: ViewMode;
  onViewModeChange?: (mode: ViewMode) => void;
  universeScope?: 'nifty50' | 'fno';
  assetScope?: 'all' | 'stocks' | 'indices';
  onResetFilters?: () => void;
}

function formatInstrumentQuote(price: number | null | undefined, kind: 'index' | 'stock'): string {
  return fmtQuote(price, kind);
}

export function MarketFlowWorkspace({
  flow,
  at,
  loading,
  error,
  provider,
  connectionState,
  futuresRead,
  futuresTotal,
  onRescan,
  viewMode: controlledViewMode,
  onViewModeChange,
  universeScope = 'fno',
  assetScope = 'all',
  onResetFilters,
}: MarketFlowWorkspaceProps) {
  const prefs = usePreferences();
  const [localViewMode, setLocalViewMode] = useState<ViewMode>('flow');
  const viewMode = controlledViewMode ?? localViewMode;
  const setViewMode = onViewModeChange ?? setLocalViewMode;
  const [search, setSearch] = useState('');
  const [sideFilter, setSideFilter] = useState<SideFilter>('all');
  const [sectorFilter, setSectorFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<SortBy>('move');
  const [hoveredSymbol, setHoveredSymbol] = useState<string | null>(null);
  const [hoveredSector, setHoveredSector] = useState<string | null>(null);
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [showRangebound, setShowRangebound] = useState(false);
  const triggerRef = useRef<HTMLElement | null>(null);

  const selectedStock = useMemo(
    () => (selectedSymbol && flow ? flow.stocks.find(s => s.symbol === selectedSymbol) ?? null : null),
    [flow, selectedSymbol],
  );

  // Restore keyboard focus cleanly to the control that opened the drawer
  const selectSymbol = (sym: string, sourceEl?: HTMLElement | null) => {
    setSelectedSymbol(prev => {
      if (prev === sym) return null;
      if (sourceEl) triggerRef.current = sourceEl;
      else if (document.activeElement instanceof HTMLElement) triggerRef.current = document.activeElement;
      return sym;
    });
  };

  const closeDrawer = () => {
    setSelectedSymbol(null);
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  useEffect(() => {
    if (!selectedSymbol) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeDrawer();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedSymbol]);

  const equitySectors = useMemo(
    () => (flow ? flow.sectors.filter(s => s.id !== 'index') : []),
    [flow],
  );
  const indexSector = useMemo(
    () => (flow ? flow.sectors.find(s => s.id === 'index') ?? null : null),
    [flow],
  );

  // Reset invalid sector filter when universe switches (e.g. to Indices only)
  useEffect(() => {
    if (sectorFilter !== 'all' && !equitySectors.some(s => s.id === sectorFilter)) {
      setSectorFilter('all');
    }
  }, [equitySectors, sectorFilter]);

  const filterStock = useMemo(() => {
    const q = search.trim().toUpperCase();
    return (s: FlowStock) => {
      if (q && !s.symbol.includes(q) && !s.name.toUpperCase().includes(q)) return false;
      if (sectorFilter !== 'all' && s.sector !== sectorFilter) return false;
      return true;
    };
  }, [search, sectorFilter]);

  const sortStocks = useMemo(() => {
    return (list: readonly FlowStock[], bullishFirst = true) => {
      const copy = [...list];
      copy.sort((a, b) => {
        if (sortBy === 'oi') return Math.abs(b.oiChangePct ?? 0) - Math.abs(a.oiChangePct ?? 0);
        if (sortBy === 'conviction') return (b.strength ?? -1) - (a.strength ?? -1);
        if (sortBy === 'name') return a.symbol.localeCompare(b.symbol);
        const av = a.changePct ?? 0;
        const bv = b.changePct ?? 0;
        return bullishFirst ? bv - av : av - bv;
      });
      return copy;
    };
  }, [sortBy]);

  const bullishRows = useMemo(
    () => (flow ? sortStocks(flow.bullish.filter(filterStock), true) : []),
    [flow, filterStock, sortStocks],
  );
  const bearishRows = useMemo(
    () => (flow ? sortStocks(flow.bearish.filter(filterStock), false) : []),
    [flow, filterStock, sortStocks],
  );
  const rangeRows = useMemo(
    () => (flow ? sortStocks(flow.rangebound.filter(filterStock), true) : []),
    [flow, filterStock, sortStocks],
  );

  const activeNavList = useMemo(() => {
    if (!flow) return [];
    if (sideFilter === 'bullish') return bullishRows;
    if (sideFilter === 'bearish') return bearishRows;
    if (sideFilter === 'rangebound') return rangeRows;
    return [...bullishRows, ...bearishRows, ...rangeRows];
  }, [flow, sideFilter, bullishRows, bearishRows, rangeRows]);

  const stepSelected = (dir: -1 | 1) => {
    if (!selectedStock || activeNavList.length === 0) return;
    const idx = activeNavList.findIndex(s => s.symbol === selectedStock.symbol);
    if (idx < 0) return;
    const next = activeNavList[idx + dir];
    if (next) setSelectedSymbol(next.symbol);
  };

  const resetScannerFilters = () => {
    setSearch('');
    setSideFilter('all');
    setSectorFilter('all');
    setSortBy('move');
  };

  const hasScannerFilters = Boolean(search.trim()) || sideFilter !== 'all' || sectorFilter !== 'all' || sortBy !== 'move';
  const activeSectorHighlight = hoveredSector ?? (sectorFilter !== 'all' ? sectorFilter : null);
  const activeSymbolHighlight = hoveredSymbol ?? selectedSymbol;

  const totalMeasured = flow ? flow.bullish.length + flow.bearish.length + flow.rangebound.length : 0;
  const safeDenom = Math.max(1, totalMeasured);
  const oiBreadth = useMemo(() => {
    if (!flow) return null;
    if (flow.oiBreadth) return flow.oiBreadth;
    const out = { total: flow.stocks.length, longBuild: 0, shortBuild: 0, shortCover: 0, longUnwind: 0, neutral: 0, insufficient: 0 };
    for (const s of flow.stocks) {
      if (s.futures !== 'read' || s.buildUp == null || s.oiChangePct == null) out.insufficient++;
      else if (s.buildUp === 'LONG_BUILD') out.longBuild++;
      else if (s.buildUp === 'SHORT_BUILD') out.shortBuild++;
      else if (s.buildUp === 'SHORT_COVER') out.shortCover++;
      else if (s.buildUp === 'LONG_UNWIND') out.longUnwind++;
      else out.neutral++;
    }
    return out;
  }, [flow]);

  const scopeCoverageLabel = useMemo(() => {
    if (!flow) return '';
    const stockCount = flow.stocks.filter(s => s.kind === 'stock').length;
    const indexCount = flow.stocks.filter(s => s.kind === 'index').length;
    if (universeScope === 'nifty50' && assetScope === 'all' && stockCount > 0 && indexCount > 0) {
      return `Nifty 50 scope: ${stockCount} stocks + ${indexCount} index (${totalMeasured}/${flow.stocks.length} measured)`;
    }
    if (assetScope === 'indices') {
      return `${indexCount} ${indexCount === 1 ? 'index' : 'indices'} (${totalMeasured}/${flow.stocks.length} measured)`;
    }
    return `Measured ${totalMeasured}/${flow.stocks.length} (${futuresRead}/${futuresTotal} futures)`;
  }, [flow, universeScope, assetScope, totalMeasured, futuresRead, futuresTotal]);

  const dataKind = provider?.dataKind ?? (provider?.id === 'demo' ? 'simulated' : provider?.id === 'archive' ? 'reconstructed' : provider?.id === 'recorded' ? 'recorded' : 'live');
  const isSimulated = dataKind === 'simulated';
  const updatedMs = flow?.futures.latestAt ?? at;

  return (
    <div className="mf-ws" aria-label="Market Flow workspace">
      {/* Market Breadth & Futures OI Build-up Summary Card */}
      <section className="an-card" aria-label="Market direction summary">
        {!flow ? (
          <div className="mf-ws__status">
            <FlowStatus
              flow={flow}
              at={at}
              loading={loading}
              error={error}
              provider={provider}
              connectionState={connectionState}
              futuresRead={futuresRead}
              futuresTotal={futuresTotal}
              onRescan={onRescan}
            />
          </div>
        ) : (
          <div className="mf-ws__status" role="status">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 12px' }}>
              <span style={{ fontWeight: 600, color: 'var(--text)' }}>{scopeCoverageLabel}</span>
              <span>Session {flow.date} · {flow.window === 'day' ? 'Day' : flow.window}</span>
              {updatedMs != null && (
                <span>
                  {isSimulated ? `Simulated clock ${clockOf(updatedMs)} IST` : `Updated ${clockOf(updatedMs)} IST`}
                </span>
              )}
              {(futuresRead < futuresTotal || flow.provisional) && (
                <span className="wb-badge is-warn">Updating futures {futuresRead}/{futuresTotal}</span>
              )}
              {dataKind === 'reconstructed' && (
                <span className="wb-badge is-warn" title="Reconstructed 1-minute paths from exchange end-of-day bhavcopy figures">
                  Reconstructed 1m history
                </span>
              )}
              {dataKind === 'recorded' && (
                <span className="wb-badge is-warn" title="Recorded replay session; option OI is static from session close">
                  Recorded replay
                </span>
              )}
              {dataKind === 'delayed' && <span className="wb-badge is-warn">Delayed feed</span>}
              {flow.futures.failed > 0 && (
                <span className="wb-badge is-down">{flow.futures.failed} failed</span>
              )}
            </div>
            {error && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="an-down">{error}</span>
                <Button size="S" intent="secondary" onClick={onRescan}>Try again</Button>
              </div>
            )}
          </div>
        )}

        {!flow ? (
          <div className="wb-skeleton mf-ws-skeleton" aria-label="Loading market breadth" style={{ height: 32 }} />
        ) : (
          <div className="mf-summary-bar">
            <div
              className="wb-meter"
              aria-label={
                totalMeasured > 0
                  ? `Market breadth: ${flow.bullish.length} bullish, ${flow.rangebound.length} rangebound, ${flow.bearish.length} bearish`
                  : 'Market breadth unavailable'
              }
            >
              {totalMeasured > 0 && flow.bullish.length > 0 && (
                <div className="wb-meter__up" style={{ width: `${(flow.bullish.length / safeDenom) * 100}%` }} />
              )}
              {totalMeasured > 0 && flow.rangebound.length > 0 && (
                <div className="wb-meter__flat" style={{ width: `${(flow.rangebound.length / safeDenom) * 100}%` }} />
              )}
              {totalMeasured > 0 && flow.bearish.length > 0 && (
                <div className="wb-meter__down" style={{ width: `${(flow.bearish.length / safeDenom) * 100}%` }} />
              )}
            </div>

            <div className="mf-summary-metrics">
              <div className="mf-breadth-counts">
                <span className="an-up">
                  <b>{flow.bullish.length}</b> Bullish ({totalMeasured ? `${((flow.bullish.length / safeDenom) * 100).toFixed(1)}%` : '0.0%'}) &ge; +{flow.floorPct}%
                </span>
                <span style={{ color: 'var(--text-muted)' }}>
                  <b style={{ color: 'var(--text)' }}>{flow.rangebound.length}</b> Rangebound ({totalMeasured ? `${((flow.rangebound.length / safeDenom) * 100).toFixed(1)}%` : '0.0%'}) &plusmn;{flow.floorPct}%
                </span>
                <span className="an-down">
                  <b>{flow.bearish.length}</b> Bearish ({totalMeasured ? `${((flow.bearish.length / safeDenom) * 100).toFixed(1)}%` : '0.0%'}) &le; &minus;{flow.floorPct}%
                </span>
                {flow.unread.length > 0 && (
                  <span style={{ color: 'var(--text-subtle)' }}>
                    <b>{flow.unread.length}</b> Unread
                  </span>
                )}
              </div>
            </div>

            {oiBreadth && (
              <div
                className="mf-oi-strip"
                title="Futures OI build-up classifies price change × all-month OI change across all measured instruments (including rangebound underlyings). Positive OI alone does not mean bullish, nor negative OI bearish."
              >
                <span style={{ fontWeight: 600, color: 'var(--text-soft)' }}>
                  OI Build-up ({oiBreadth.total - oiBreadth.insufficient}/{oiBreadth.total}):
                </span>
                <span className="mf-oi-chip">Long Build-up <b className="an-up">{oiBreadth.longBuild}</b></span>
                <span className="mf-oi-chip">Short Build-up <b className="an-down">{oiBreadth.shortBuild}</b></span>
                <span className="mf-oi-chip">Short Covering <b className="an-up">{oiBreadth.shortCover}</b></span>
                <span className="mf-oi-chip">Long Unwinding <b className="an-down">{oiBreadth.longUnwind}</b></span>
                {oiBreadth.neutral > 0 && (
                  <span className="mf-oi-chip">Neutral <b style={{ color: 'var(--text)' }}>{oiBreadth.neutral}</b></span>
                )}
                {oiBreadth.insufficient > 0 && (
                  <span className="mf-oi-chip">Insufficient data <b style={{ color: 'var(--text)' }}>{oiBreadth.insufficient}</b></span>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {!flow && (
        <section className="an-card" aria-label="Loading flow fan chart">
          <div className="wb-skeleton" style={{ height: 268 }} />
        </section>
      )}

      {flow && flow.stocks.length === 0 && (
        <section className="an-card" aria-label="Empty filter results">
          <h3>No instruments match the current filters</h3>
          <p className="an-note">Adjust the timeframe, asset class, universe, or exchange filter to view F&amp;O instruments.</p>
          {onResetFilters && (
            <div>
              <Button size="S" intent="secondary" onClick={onResetFilters}>Reset Filters</Button>
            </div>
          )}
        </section>
      )}

      {flow && flow.stocks.length > 0 && (
        <div className={`mf-ws__main-grid${selectedStock ? ' has-drawer' : ''}`}>
          <div className="mf-ws__left">
            {/* Hero Interactive Market Flow Fan Stage */}
            <FlowFanChart
              flow={flow}
              isSimulated={isSimulated}
              hoveredSymbol={activeSymbolHighlight}
              selectedSymbol={selectedSymbol}
              activeSector={activeSectorHighlight}
              onHoverSymbol={setHoveredSymbol}
              onSelectSymbol={(sym, el) => selectSymbol(sym, el)}
            />

            {/* Sector Leadership Diverging Rail */}
            {(equitySectors.length > 1 || (indexSector && equitySectors.length >= 1)) && flow.stocks.length > 1 && (
              <SectorLeadershipRail
                sectors={equitySectors}
                indexSummary={indexSector}
                selectedSector={sectorFilter}
                onHoverSector={setHoveredSector}
                onToggleSector={id => setSectorFilter(prev => (prev === id ? 'all' : id))}
              />
            )}

            {/* Instrument Search, Direction, Sector & Sort Controls */}
            {flow.stocks.length > 1 && (
              <section className="an-toolbar" aria-label="Filter instruments">
                <div className="mf-toolbar-group">
                  {controlledViewMode == null && (
                    <CapsuleSegmented<ViewMode>
                      size="page"
                      ariaLabel="Market Flow display mode"
                      groupId="mf-view-mode-local"
                      value={viewMode}
                      onChange={setViewMode}
                      options={[
                        { value: 'flow', label: 'Flow View' },
                        { value: 'table', label: 'Table View' },
                      ]}
                    />
                  )}
                  <input
                    type="search"
                    className="an-input mf-search-input"
                    placeholder="Search symbol or name…"
                    aria-label="Search market flow symbol"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    style={{ width: 190 }}
                  />
                  <div className="mf-capsule-scroll">
                    <CapsuleSegmented<SideFilter>
                      size="page"
                      ariaLabel="Direction filter"
                      groupId="mf-side-filter"
                      value={sideFilter}
                      onChange={setSideFilter}
                      options={[
                        { value: 'all', label: 'All' },
                        { value: 'bullish', label: `Bullish (${bullishRows.length})` },
                        { value: 'bearish', label: `Bearish (${bearishRows.length})` },
                        { value: 'rangebound', label: `Rangebound (${rangeRows.length})` },
                      ]}
                    />
                  </div>
                  {equitySectors.length > 1 && assetScope !== 'indices' && (
                    <div className="an-field">
                      <span>Sector</span>
                      <SelectMenu
                        ariaLabel="Sector filter"
                        value={sectorFilter}
                        onChange={setSectorFilter}
                        minWidth={172}
                        options={[
                          { value: 'all', label: 'All sectors' },
                          ...equitySectors.map(sec => ({ value: sec.id, label: `${sec.label} (${sec.count})` })),
                        ]}
                      />
                    </div>
                  )}
                  <div className="an-field">
                    <span>Sort</span>
                    <SelectMenu<SortBy>
                      ariaLabel="Sort instruments"
                      value={sortBy}
                      onChange={setSortBy}
                      minWidth={146}
                      options={[
                        { value: 'move', label: 'Price Move %' },
                        { value: 'oi', label: 'OI Change %' },
                        { value: 'conviction', label: 'Conviction' },
                        { value: 'name', label: 'Symbol A–Z' },
                      ]}
                    />
                  </div>
                </div>
                <div className="mf-toolbar-meta">
                  <span className="an-note">
                    {bullishRows.length + bearishRows.length + rangeRows.length} shown
                  </span>
                  {hasScannerFilters && (
                    <Button size="S" intent="secondary" onClick={resetScannerFilters}>
                      Clear
                    </Button>
                  )}
                </div>
              </section>
            )}

            {/* Primary View: Interactive Flow Tiles OR Detailed Scanner Table */}
            {flow.stocks.length === 1 && viewMode === 'flow' ? (
              <FlowTileGroup
                title={`${flow.stocks[0].symbol} (${flow.stocks[0].side === 'bullish' ? 'Bullish' : flow.stocks[0].side === 'bearish' ? 'Bearish' : 'Rangebound'})`}
                tone={flow.stocks[0].side === 'bullish' ? 'bullish' : flow.stocks[0].side === 'bearish' ? 'bearish' : 'rangebound'}
                rows={flow.stocks}
                oiUnit={prefs.oiUnit}
                highlighted={activeSymbolHighlight}
                selected={selectedSymbol}
                onHover={setHoveredSymbol}
                onSelect={(sym, el) => selectSymbol(sym, el)}
              />
            ) : viewMode === 'flow' ? (
              bullishRows.length + bearishRows.length + rangeRows.length === 0 ? (
                <section className="an-card" aria-label="Empty search results">
                  <h3>No matching instruments</h3>
                  <p className="an-note">No instruments match "{search.trim() || sectorFilter}" under the active scope.</p>
                  <div>
                    <Button size="S" intent="secondary" onClick={resetScannerFilters}>Reset scanner filters</Button>
                  </div>
                </section>
              ) : (
                <div style={{ display: 'grid', gap: 16 }}>
                  {(sideFilter === 'all' || sideFilter === 'bullish') && (
                    <FlowTileGroup
                      title={`Bullish Flow (${bullishRows.length})`}
                      tone="bullish"
                      rows={bullishRows}
                      oiUnit={prefs.oiUnit}
                      highlighted={activeSymbolHighlight}
                      selected={selectedSymbol}
                      onHover={setHoveredSymbol}
                      onSelect={(sym, el) => selectSymbol(sym, el)}
                    />
                  )}
                  {(sideFilter === 'all' || sideFilter === 'bearish') && (
                    <FlowTileGroup
                      title={`Bearish Flow (${bearishRows.length})`}
                      tone="bearish"
                      rows={bearishRows}
                      oiUnit={prefs.oiUnit}
                      highlighted={activeSymbolHighlight}
                      selected={selectedSymbol}
                      onHover={setHoveredSymbol}
                      onSelect={(sym, el) => selectSymbol(sym, el)}
                    />
                  )}
                  {sideFilter === 'rangebound' && (
                    <FlowTileGroup
                      title={`Rangebound Flow (${rangeRows.length})`}
                      tone="rangebound"
                      rows={rangeRows}
                      oiUnit={prefs.oiUnit}
                      highlighted={activeSymbolHighlight}
                      selected={selectedSymbol}
                      onHover={setHoveredSymbol}
                      onSelect={(sym, el) => selectSymbol(sym, el)}
                    />
                  )}
                  {sideFilter === 'all' && rangeRows.length > 0 && (
                    <section className="an-card" aria-label={`Rangebound instruments (${rangeRows.length})`}>
                      <div className="an-card__head">
                        <h2>Rangebound ({rangeRows.length} inside &plusmn;{flow.floorPct}%)</h2>
                        <button
                          type="button"
                          className="an-pill-btn"
                          aria-expanded={showRangebound}
                          onClick={() => setShowRangebound(v => !v)}
                        >
                          {showRangebound ? 'Hide rangebound' : `Show rangebound (${rangeRows.length})`}
                        </button>
                      </div>
                      {showRangebound && (
                        <div className="mf-tile-grid">
                          {rangeRows.map(s => (
                            <FlowInstrumentTile
                              key={s.symbol}
                              stock={s}
                              oiUnit={prefs.oiUnit}
                              lit={activeSymbolHighlight === s.symbol}
                              selected={selectedSymbol === s.symbol}
                              onHover={setHoveredSymbol}
                              onSelect={(sym, el) => selectSymbol(sym, el)}
                            />
                          ))}
                        </div>
                      )}
                    </section>
                  )}
                </div>
              )
            ) : (
              <RankedTableView
                bullishRows={bullishRows}
                bearishRows={bearishRows}
                rangeRows={rangeRows}
                sideFilter={sideFilter}
                oiUnit={prefs.oiUnit}
                selectedSymbol={selectedSymbol}
                onHover={setHoveredSymbol}
                onSelect={(sym, el) => selectSymbol(sym, el)}
              />
            )}
          </div>

          {/* Sticky Instrument Detail Drawer */}
          {selectedStock && (
            <InstrumentDetailDrawer
              stock={selectedStock}
              flow={flow}
              oiUnit={prefs.oiUnit}
              onClose={closeDrawer}
              onStep={stepSelected}
              indexInfo={{
                idx: activeNavList.findIndex(s => s.symbol === selectedStock.symbol),
                total: activeNavList.length,
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Hero SVG Flow Fan Stage: preserves Market Flow's signature flowing paths
 * from baseline across Day (linear %) or Compressed % log-knee scale,
 * with NIFTY benchmark, observed vs future-session separation, collision-free
 * endpoint labels, and live pointer + keyboard inspection.
 */
function FlowFanChart({
  flow,
  isSimulated,
  hoveredSymbol,
  selectedSymbol,
  activeSector,
  onHoverSymbol,
  onSelectSymbol,
}: {
  flow: MarketFlow;
  isSimulated: boolean;
  hoveredSymbol: string | null;
  selectedSymbol: string | null;
  activeSector: string | null;
  onHoverSymbol: (sym: string | null) => void;
  onSelectSymbol: (sym: string, el?: HTMLElement | null) => void;
}) {
  const isCompact = useMediaQuery('(max-width: 720px)');
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [pointerAt, setPointerAt] = useState<{ x: number; y: number; at: number; val: number } | null>(null);
  const [scaleMode, setScaleMode] = useState<'linear' | 'compressed'>('linear');
  const [t0, t1] = useMemo(() => chartSpan(flow), [flow]);

  const bySymbol = useMemo(() => new Map(flow.stocks.map(s => [s.symbol, s])), [flow.stocks]);
  const lines = useMemo(() => {
    const out: FlowLine[] = [];
    for (const stock of flow.stocks) {
      if (stock.changePct == null) continue;
      const line = lineOf(stock, t0, t1);
      if (line) out.push(line);
    }
    return out;
  }, [flow.stocks, t0, t1]);

  const drawn = useMemo(() => new Set(lines.map(l => l.symbol)), [lines]);
  const lineBySym = useMemo(() => new Map(lines.map(l => [l.symbol, l])), [lines]);
  const nifty = drawn.has('NIFTY') ? bySymbol.get('NIFTY') ?? null : null;
  const named = useMemo(() => namedLines(flow, isCompact ? 3 : 5, drawn, nifty?.symbol ?? null), [flow, isCompact, drawn, nifty]);
  const keep = useMemo(
    () => new Set([...named.up, ...named.down].map(s => s.symbol).concat(nifty ? [nifty.symbol] : [])),
    [named, nifty],
  );
  const reach = useMemo(() => chartReach(lines, keep, flow.floorPct), [lines, keep, flow.floorPct]);

  const W = isCompact ? 500 : 880;
  const H = isCompact ? 236 : 268;
  const P = isCompact ? { top: 20, right: 158, bottom: 26, left: 40 } : { top: 22, right: 156, bottom: 26, left: 48 };
  const plotW = W - P.left - P.right;
  const plotH = H - P.top - P.bottom;
  const zeroY = P.top + plotH / 2;
  const half = plotH / 2;

  const yOf = useMemo(
    () => (scaleMode === 'compressed'
      ? compressedScale(reach, zeroY, half)
      : (pct: number) => zeroY - (Math.max(-reach, Math.min(reach, pct)) / Math.max(0.05, reach)) * half),
    [scaleMode, reach, zeroY, half],
  );
  const xOf = useMemo(
    () => (ms: number) => P.left + ((Math.max(t0, Math.min(t1, ms)) - t0) / Math.max(1, t1 - t0)) * plotW,
    [t0, t1, plotW, P.left],
  );

  const yTicks = useMemo(
    () => (scaleMode === 'compressed' ? compressedTicks(reach, half, 24) : changeTicks(reach, half, flow.window, 24)),
    [scaleMode, reach, half, flow.window],
  );
  const xTicks = useMemo(() => timeTicks(t0, t1, plotW, flow.window), [t0, t1, plotW, flow.window]);
  const lastObsMs = useMemo(
    () => lines.reduce((m, l) => Math.max(m, l.t[l.t.length - 1] ?? 0), 0),
    [lines],
  );
  const hasFutureGap = flow.window === 'day' && lastObsMs > t0 && lastObsMs < t1 - 2 * MINUTE;

  const baseOpacity = useMemo(() => (lines.length > 140 ? 0.3 : lines.length > 60 ? 0.42 : 0.62), [lines.length]);

  const backgroundFan = useMemo(() => {
    let up = '';
    let down = '';
    let flat = '';
    let sector = '';
    for (const line of lines) {
      const stock = bySymbol.get(line.symbol);
      const d = pathOf(line, xOf, yOf);
      if (activeSector && stock?.sector === activeSector) {
        sector += d;
        continue;
      }
      if (keep.has(line.symbol)) continue;
      if (stock?.side === 'bullish') up += d;
      else if (stock?.side === 'bearish') down += d;
      else flat += d;
    }
    return { up, down, flat, sector };
  }, [lines, bySymbol, keep, activeSector, xOf, yOf]);

  const focusSym = hoveredSymbol ?? selectedSymbol;
  const rightLabels = useMemo(() => {
    const items = [...named.up, ...named.down, ...(nifty ? [nifty] : [])];
    if (focusSym) {
      const hs = bySymbol.get(focusSym);
      if (hs && !items.some(i => i.symbol === hs.symbol) && drawn.has(hs.symbol)) items.push(hs);
    }
    const anchors = items.map(stock => {
      const line = lineBySym.get(stock.symbol);
      const lastV = line ? line.v[line.v.length - 1] : (stock.changePct ?? 0);
      return { id: stock.symbol, y: yOf(lastV) };
    });
    const stacked = stackLabels(anchors, { height: 15, top: P.top + 6, bottom: H - P.bottom - 6 });
    return items
      .map(stock => {
        const line = lineBySym.get(stock.symbol);
        const endX = line ? xOf(line.t[line.t.length - 1]) : P.left + plotW;
        const endY = line ? yOf(line.v[line.v.length - 1]) : zeroY;
        const labelY = stacked.get(stock.symbol) ?? endY;
        return { stock, endX, endY, labelY };
      })
      .sort((a, b) => a.labelY - b.labelY);
  }, [named, nifty, focusSym, bySymbol, drawn, lineBySym, yOf, xOf, plotW, zeroY, P.top, P.bottom, P.left, H]);

  const activeLine = focusSym ? lineBySym.get(focusSym) ?? null : null;
  const activeStock = focusSym ? bySymbol.get(focusSym) ?? null : null;

  const handlePointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'touch' || lines.length === 0) return;
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * W;
    const sy = ((e.clientY - rect.top) / Math.max(1, rect.height)) * H;
    if (sx < P.left || sx > P.left + plotW || sy < P.top || sy > H - P.bottom) {
      setPointerAt(null);
      return;
    }
    const targetMs = t0 + ((sx - P.left) / plotW) * (t1 - t0);
    let bestSym: string | null = null;
    let bestDist = 18;
    let snapPt: { x: number; y: number; at: number; val: number } | null = null;

    for (const line of lines) {
      if (line.t[0] > targetMs || line.t[line.t.length - 1] < targetMs - MINUTE) continue;
      let idx = 0;
      for (let i = 1; i < line.t.length; i++) {
        if (Math.abs(line.t[i] - targetMs) < Math.abs(line.t[idx] - targetMs)) idx = i;
      }
      const py = yOf(line.v[idx]);
      const dist = Math.abs(py - sy);
      if (dist < bestDist) {
        bestDist = dist;
        bestSym = line.symbol;
        snapPt = { x: xOf(line.t[idx]), y: py, at: line.t[idx], val: line.v[idx] };
      }
    }
    if (bestSym && snapPt) {
      onHoverSymbol(bestSym);
      setPointerAt(snapPt);
    } else {
      setPointerAt(null);
    }
  };

  const handleClickStage = (e: MouseEvent<SVGSVGElement>) => {
    if (e.target instanceof Element && e.target.closest('[data-flow-label]')) return;
    if (hoveredSymbol) onSelectSymbol(hoveredSymbol);
  };

  const dimmed = Boolean(focusSym || activeSector);
  const obsCaption = lastObsMs > 0
    ? (isCompact ? `${isSimulated ? 'Sim' : 'Data'} ${clockOf(lastObsMs)}` : `${isSimulated ? 'Simulated' : 'Data'} through ${clockOf(lastObsMs)} IST`)
    : '';

  return (
    <figure className="an-card" aria-label="Interactive market flow fan chart">
      <div className="an-card__head">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <h2>Market Flow Fan ({lines.length} paths · {flow.window === 'day' ? 'Day' : flow.window})</h2>
          {activeStock && (
            <span className="mf-hover-readout">
              <SymbolMark symbol={activeStock.symbol} kind={activeStock.kind} exch={activeStock.exch} variant="table" showTitle={false} />
              <b>{activeStock.symbol}</b>
              <span className={activeStock.side === 'bullish' ? 'an-up' : activeStock.side === 'bearish' ? 'an-down' : 'an-muted'}>
                {pctText(pointerAt ? pointerAt.val : activeStock.changePct)}
                {pointerAt ? ` @ ${clockOf(pointerAt.at)} IST` : ''}
              </span>
              <span className="an-muted">
                {formatInstrumentQuote(activeStock.fut?.price ?? activeStock.spot, activeStock.kind)} · ΔOI {pctText(activeStock.oiChangePct, 1)} · {buildUpText(activeStock)}
              </span>
              {selectedSymbol === activeStock.symbol && (
                <span className="wb-badge is-accent">Selected</span>
              )}
            </span>
          )}
        </div>
        <div className="mf-flow-legend">
          <span className="an-up">&mdash; Bullish</span>
          <span style={{ color: 'var(--text-subtle)' }}>&mdash; Rangebound</span>
          <span className="an-down">&mdash; Bearish</span>
          {nifty && <span style={{ color: 'var(--text)' }}>--- NIFTY ({pctText(nifty.changePct)})</span>}
          <span title="Returns measure move from the previous close (Day) or window start (1h, 15m).">
            Base: {flow.window === 'day' ? 'prev close' : `${flow.window} start`}
          </span>
          <button
            type="button"
            className="an-pill-btn"
            aria-pressed={scaleMode === 'compressed'}
            onClick={() => setScaleMode(m => (m === 'linear' ? 'compressed' : 'linear'))}
            title="Linear % shows true equal spacing; Compressed % uses log scaling near 0% to separate flat moves."
          >
            Scale: {scaleMode === 'linear' ? 'Linear %' : 'Compressed %'}
          </button>
        </div>
      </div>

      <div className="mf-chart-stage">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          width="100%"
          role="img"
          aria-label="Flowing futures price trajectories from session zero baseline"
          onPointerMove={handlePointerMove}
          onPointerLeave={() => {
            onHoverSymbol(null);
            setPointerAt(null);
          }}
          onClick={handleClickStage}
          style={{ cursor: hoveredSymbol ? 'pointer' : 'crosshair', display: 'block' }}
        >
          {/* Zero Line & Percentage Grid */}
          <line x1={P.left} x2={W - P.right + 4} y1={zeroY} y2={zeroY} stroke="var(--line-strong)" strokeWidth="1.2" />
          <text x={P.left - 8} y={zeroY + 3.5} textAnchor="end" fontSize="10" fontWeight="700" fill="var(--text)">0%</text>
          {yTicks.map(tick => (
            <g key={tick}>
              <line x1={P.left} x2={W - P.right} y1={yOf(tick)} y2={yOf(tick)} stroke="var(--line)" strokeWidth="0.85" />
              <text x={P.left - 8} y={yOf(tick) + 3.5} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">+{tick}%</text>
              <line x1={P.left} x2={W - P.right} y1={yOf(-tick)} y2={yOf(-tick)} stroke="var(--line)" strokeWidth="0.85" />
              <text x={P.left - 8} y={yOf(-tick) + 3.5} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">&minus;{tick}%</text>
            </g>
          ))}

          {/* IST Time Axis */}
          {xTicks.map(t => (
            <g key={t}>
              <line x1={xOf(t)} x2={xOf(t)} y1={P.top} y2={H - P.bottom} stroke="var(--line)" strokeWidth="0.65" />
              <text x={xOf(t)} y={H - 6} textAnchor="middle" fontSize="9.5" fill="var(--text-muted)">{clockOf(t)}</text>
            </g>
          ))}

          {/* Individual Background Trajectories */}
          <g opacity={dimmed ? 0.14 : baseOpacity}>
            {backgroundFan.flat && <path d={backgroundFan.flat} fill="none" stroke="var(--neutral-500)" strokeWidth="0.9" />}
            {backgroundFan.down && <path d={backgroundFan.down} fill="none" stroke="var(--flow-down)" strokeWidth="1" />}
            {backgroundFan.up && <path d={backgroundFan.up} fill="none" stroke="var(--flow-up)" strokeWidth="1" />}
          </g>

          {/* Sector Highlight Layer */}
          {backgroundFan.sector && (
            <path d={backgroundFan.sector} fill="none" stroke="var(--accent)" strokeWidth="1.5" opacity={focusSym ? 0.35 : 0.88} />
          )}

          {/* Featured Named Movers */}
          {[...named.up, ...named.down].map(stock => {
            const line = lineBySym.get(stock.symbol);
            if (!line) return null;
            const isLit = focusSym === stock.symbol;
            const stroke = stock.side === 'bullish' ? 'var(--flow-up-ink)' : 'var(--flow-down-ink)';
            return (
              <path
                key={stock.symbol}
                d={pathOf(line, xOf, yOf)}
                fill="none"
                stroke={stroke}
                strokeWidth={isLit ? 2.4 : 1.5}
                opacity={focusSym ? (isLit ? 1 : 0.2) : activeSector && stock.sector !== activeSector ? 0.2 : 0.88}
              />
            );
          })}

          {/* NIFTY Reference Benchmark */}
          {nifty && lineBySym.has('NIFTY') && (
            <path
              d={pathOf(lineBySym.get('NIFTY')!, xOf, yOf)}
              fill="none"
              stroke="var(--text)"
              strokeWidth="1.9"
              strokeDasharray="4 3"
              opacity={focusSym && focusSym !== 'NIFTY' ? 0.35 : 0.95}
            />
          )}

          {/* Active Hover / Selected Path Halo + Endpoint/Crosshair */}
          {activeLine && activeStock && (
            <g>
              <path d={pathOf(activeLine, xOf, yOf)} fill="none" stroke="var(--surface)" strokeWidth="4.8" opacity="0.9" />
              <path
                d={pathOf(activeLine, xOf, yOf)}
                fill="none"
                stroke={activeStock.symbol === 'NIFTY' ? 'var(--text)' : activeStock.side === 'bullish' ? 'var(--flow-up-ink)' : activeStock.side === 'bearish' ? 'var(--flow-down-ink)' : 'var(--accent)'}
                strokeWidth="2.5"
                strokeLinecap="round"
              />
              {pointerAt && (() => {
                const boxW = 148;
                const boxH = 34;
                const tx = Math.min(P.left + plotW - boxW - 4, Math.max(P.left + 4, pointerAt.x + 8));
                const ty = pointerAt.y > zeroY ? Math.max(P.top + 4, pointerAt.y - boxH - 8) : Math.min(H - P.bottom - boxH - 4, pointerAt.y + 8);
                return (
                  <>
                    <line x1={pointerAt.x} x2={pointerAt.x} y1={P.top} y2={H - P.bottom} stroke="var(--line-strong)" strokeDasharray="2 2" strokeWidth="1" />
                    <circle cx={pointerAt.x} cy={pointerAt.y} r="3.6" fill="var(--accent)" stroke="var(--surface)" strokeWidth="1.5" />
                    <g pointerEvents="none">
                      <rect x={tx} y={ty} width={boxW} height={boxH} rx="5" fill="var(--surface)" stroke="var(--line-strong)" strokeWidth="1" />
                      <text x={tx + 8} y={ty + 13} fontSize="10" fontWeight="700" fill="var(--text)">
                        {activeStock.symbol} {pctText(pointerAt.val)}
                      </text>
                      <text x={tx + 8} y={ty + 26} fontSize="9.5" fill="var(--text-muted)">
                        {clockOf(pointerAt.at)} IST · ΔOI {pctText(activeStock.oiChangePct, 1)}
                      </text>
                    </g>
                  </>
                );
              })()}
            </g>
          )}

          {/* Observed history vs remaining future session separation */}
          {hasFutureGap && (
            <g>
              <rect
                x={xOf(lastObsMs)}
                y={P.top}
                width={Math.max(0, P.left + plotW - xOf(lastObsMs))}
                height={plotH}
                fill="var(--text)"
                opacity="0.035"
              />
              <line
                x1={xOf(lastObsMs)}
                x2={xOf(lastObsMs)}
                y1={P.top}
                y2={H - P.bottom}
                stroke="var(--line-strong)"
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              <text
                x={Math.min(P.left + plotW - 4, Math.max(P.left + 64, xOf(lastObsMs)))}
                y={P.top - 7}
                textAnchor={xOf(lastObsMs) > P.left + plotW - 72 ? 'end' : 'middle'}
                fontSize="9.5"
                fontWeight="500"
                fill="var(--text-muted)"
              >
                {obsCaption}
              </text>
            </g>
          )}

          {/* Right-Gutter Collision-Free End Labels (Keyboard Focusable) */}
          {rightLabels.map(({ stock, endX, endY, labelY }) => {
            const isLit = focusSym === stock.symbol;
            const isNifty = stock.symbol === 'NIFTY';
            const color = isNifty ? 'var(--text)' : stock.side === 'bullish' ? 'var(--flow-up-ink)' : stock.side === 'bearish' ? 'var(--flow-down-ink)' : 'var(--text-muted)';
            const leaderX = W - P.right + 10;
            return (
              <g
                key={stock.symbol}
                data-flow-label="true"
                role="button"
                tabIndex={0}
                aria-label={`${stock.symbol} ${pctText(stock.changePct)}, inspect details`}
                style={{ cursor: 'pointer' }}
                opacity={focusSym ? (isLit ? 1 : 0.36) : 1}
                onPointerEnter={() => onHoverSymbol(stock.symbol)}
                onFocus={() => onHoverSymbol(stock.symbol)}
                onBlur={() => onHoverSymbol(null)}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectSymbol(stock.symbol, e.currentTarget as unknown as HTMLElement);
                  }
                }}
                onClick={e => {
                  e.stopPropagation();
                  onSelectSymbol(stock.symbol, e.currentTarget as unknown as HTMLElement);
                }}
              >
                <path
                  d={`M${endX.toFixed(1)},${endY.toFixed(1)}L${(leaderX - 3).toFixed(1)},${labelY.toFixed(1)}`}
                  fill="none"
                  stroke={color}
                  strokeWidth={isLit ? 1.3 : 0.75}
                  strokeDasharray="2 2"
                  opacity="0.55"
                />
                <text
                  x={leaderX}
                  y={labelY + 3.5}
                  fontSize={isCompact ? '9.5' : isLit || isNifty ? '10.5' : '10'}
                  fontWeight={isLit || isNifty ? '700' : '600'}
                  fill={color}
                >
                  {endLabel(stock.symbol, stock.changePct)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {lines.length === 0 && (
        <p className="an-note">
          Intraday paths will render once sufficient minute candles are available for the selected window.
        </p>
      )}
    </figure>
  );
}

function SectorLeadershipRail({
  sectors,
  indexSummary,
  selectedSector,
  onHoverSector,
  onToggleSector,
}: {
  sectors: readonly FlowSector[];
  indexSummary: FlowSector | null;
  selectedSector: string;
  onHoverSector: (id: string | null) => void;
  onToggleSector: (id: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const maxAbs = useMemo(
    () => Math.max(0.5, ...sectors.map(s => Math.abs(s.changePct ?? 0))),
    [sectors],
  );

  // Show top 4 leading and bottom 4 lagging by default; allow full view cleanly
  const displayed = useMemo(() => {
    if (showAll || sectors.length <= 8) return sectors;
    const lead = sectors.slice(0, 4);
    const lag = sectors.slice(-4).filter(s => !lead.some(l => l.id === s.id));
    if (selectedSector !== 'all' && !lead.some(s => s.id === selectedSector) && !lag.some(s => s.id === selectedSector)) {
      const sel = sectors.find(s => s.id === selectedSector);
      return sel ? [...lead, sel, ...lag] : [...lead, ...lag];
    }
    return [...lead, ...lag];
  }, [sectors, showAll, selectedSector]);

  const splitAt = Math.ceil(displayed.length / 2);
  const columns = displayed.length > 4
    ? [displayed.slice(0, splitAt), displayed.slice(splitAt)]
    : [displayed];

  return (
    <section className="an-card" aria-label="Sector leadership diverging strength">
      <div className="an-card__head">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 10px' }}>
          <h2>Sector Leadership (Median Price Move)</h2>
          {indexSummary && indexSummary.count > 0 && (
            <span
              className="wb-badge"
              title="Index derivatives are tracked separately from equity stock sectors"
            >
              Indices median ({indexSummary.count}): {pctText(indexSummary.changePct)}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {selectedSector !== 'all' && (
            <button type="button" className="an-pill-btn is-active" onClick={() => onToggleSector('all')}>
              Clear sector filter
            </button>
          )}
          {sectors.length > 8 && (
            <button type="button" className="an-pill-btn" onClick={() => setShowAll(v => !v)}>
              {showAll ? 'Show top/bottom 4' : `Show all ${sectors.length} sectors`}
            </button>
          )}
          <ActionLink to="/sectors" compact>All Sectors</ActionLink>
        </div>
      </div>

      <p className="an-note">
        Median constituent price move across measured equity F&amp;O stocks (distinct from official sector index levels). Hover a row to spotlight paths, click to filter.
      </p>

      <div className="mf-sec-columns">
        {columns.map((col, colIdx) => (
          <div key={colIdx} className="mf-sec-col">
            <div className="mf-sec-scale" aria-hidden="true">
              <span />
              <div className="mf-sec-scale__axis">
                <span style={{ left: 0 }}>&minus;{maxAbs.toFixed(1)}%</span>
                <span style={{ left: '50%', transform: 'translateX(-50%)' }}>0%</span>
                <span style={{ right: 0 }}>+{maxAbs.toFixed(1)}%</span>
              </div>
              <span />
            </div>
            <div className="mf-sec-rows">
              <div className="mf-sec-spine" aria-hidden="true">
                <span />
                <span className="mf-sec-spine__line" />
                <span />
              </div>
              {col.map(sec => {
                const pct = sec.changePct ?? 0;
                const ratio = Math.min(50, (Math.abs(pct) / maxAbs) * 50);
                const up = pct > 0.0049;
                const down = pct < -0.0049;
                const active = selectedSector === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    className={`mf-sec-btn${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onPointerEnter={() => onHoverSector(sec.id)}
                    onPointerLeave={() => onHoverSector(null)}
                    onClick={() => onToggleSector(sec.id)}
                    title={`${sec.label} (${sec.count} measured): ${sec.bullish} bullish, ${sec.rangebound} rangebound, ${sec.bearish} bearish`}
                  >
                    <span className="mf-sec-btn__label">
                      <span className="mf-sec-btn__name">{sec.label}</span>
                      <span className="mf-sec-btn__count">{sec.count}</span>
                    </span>
                    <div className="mf-sec-btn__track" aria-hidden="true">
                      <span
                        className="mf-sec-btn__fill"
                        style={
                          pct >= 0
                            ? {
                                left: '50%',
                                width: `${ratio}%`,
                                borderRadius: '0 3.5px 3.5px 0',
                                background: up ? 'var(--up)' : 'var(--neutral-500)',
                              }
                            : {
                                right: '50%',
                                width: `${ratio}%`,
                                borderRadius: '3.5px 0 0 3.5px',
                                background: down ? 'var(--down)' : 'var(--neutral-500)',
                              }
                        }
                      />
                    </div>
                    <span className={`mf-sec-btn__pct ${up ? 'an-up' : down ? 'an-down' : 'an-muted'}`}>
                      {pctText(sec.changePct)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function FlowTileGroup({
  title,
  tone,
  rows,
  oiUnit,
  highlighted,
  selected,
  onHover,
  onSelect,
}: {
  title: string;
  tone: 'bullish' | 'bearish' | 'rangebound';
  rows: readonly FlowStock[];
  oiUnit: 'lakh' | 'compact';
  highlighted: string | null;
  selected: string | null;
  onHover: (sym: string | null) => void;
  onSelect: (sym: string, el?: HTMLElement | null) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const DEFAULT_TILE_CAP = 8;
  const visible = expanded ? rows : rows.slice(0, DEFAULT_TILE_CAP);
  return (
    <section className="an-card" role="region" aria-label={title}>
      <div className="an-card__head">
        <h2 className={tone === 'bullish' ? 'an-up' : tone === 'bearish' ? 'an-down' : ''}>{title}</h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          {rows.length > 0 && (
            <span className="an-note">
              Showing {visible.length} of {rows.length} · Click card for details
            </span>
          )}
          {rows.length > DEFAULT_TILE_CAP && (
            <button
              type="button"
              className="an-pill-btn"
              aria-expanded={expanded}
              onClick={() => setExpanded(e => !e)}
            >
              {expanded ? `Show top ${DEFAULT_TILE_CAP}` : `Show all ${rows.length}`}
            </button>
          )}
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="an-note">No matching instruments in this group.</p>
      ) : (
        <div className="mf-tile-grid">
          {visible.map(stock => (
            <FlowInstrumentTile
              key={stock.symbol}
              stock={stock}
              oiUnit={oiUnit}
              lit={highlighted === stock.symbol}
              selected={selected === stock.symbol}
              onHover={onHover}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function FlowInstrumentTile({
  stock,
  oiUnit,
  lit,
  selected,
  onHover,
  onSelect,
}: {
  stock: FlowStock;
  oiUnit: 'lakh' | 'compact';
  lit: boolean;
  selected: boolean;
  onHover: (sym: string | null) => void;
  onSelect: (sym: string, el?: HTMLElement | null) => void;
}) {
  const cls = toneOf(stock);
  const held = stock.checks.filter(c => c.pass === true).length;
  const counted = stock.checks.filter(c => c.pass != null).length;
  const checkSummary = counted > 0
    ? `${held} of ${counted} alignment checks passed (Positions, Spot, Multi-window, Options, Sector — descriptive check, not a return guarantee)`
    : 'Checks not available for rangebound or unread instruments';

  return (
    <button
      type="button"
      className={`mf-ws-tile${lit ? ' is-lit' : ''}${selected ? ' is-selected' : ''}`}
      onPointerEnter={() => onHover(stock.symbol)}
      onPointerLeave={() => onHover(null)}
      onClick={e => onSelect(stock.symbol, e.currentTarget)}
    >
      <div className="mf-ws-tile__top">
        <span className="mf-ws-tile__identity">
          <SymbolMark symbol={stock.symbol} kind={stock.kind} exch={stock.exch} variant="card" showTitle={false} />
          <span className="mf-ws-tile__sym" title={stock.name}>{stock.symbol}</span>
        </span>
        <span className="mf-ws-tile__rk">{stock.rank != null ? `#${stock.rank}` : 'Range'}</span>
      </div>

      <div className="mf-ws-tile__mid">
        <span className={`mf-ws-tile__pct ${cls === 'is-up' ? 'an-up' : cls === 'is-down' ? 'an-down' : 'an-muted'}`}>
          {pctText(stock.changePct)}
        </span>
        <Spark stock={stock} width={64} height={22} />
      </div>

      <div className="mf-ws-tile__kv-row">
        <span className="mf-ws-tile__kv">
          <small>{stock.fut ? 'Fut' : 'Spot'}</small>
          <span>{formatInstrumentQuote(stock.fut?.price ?? stock.spot, stock.kind)}</span>
        </span>
        <span className="mf-ws-tile__kv">
          <small>OI</small>
          <span>{stock.fut ? fmtOiUnit(stock.fut.oi, oiUnit) : '—'}</span>
        </span>
      </div>

      <div className="mf-ws-tile__meta-row">
        <span className="mf-ws-tile__buildup">{buildUpText(stock)}</span>
        <span className="num">ΔOI {pctText(stock.oiChangePct, 1)}</span>
      </div>

      <div className="mf-ws-tile__conv-row" title={checkSummary}>
        <span>Checks {counted > 0 ? `${held}/${counted}` : '—'}</span>
        <DotMeter checks={stock.checks} />
      </div>
    </button>
  );
}

function RankedTableView({
  bullishRows,
  bearishRows,
  rangeRows,
  sideFilter,
  oiUnit,
  selectedSymbol,
  onHover,
  onSelect,
}: {
  bullishRows: readonly FlowStock[];
  bearishRows: readonly FlowStock[];
  rangeRows: readonly FlowStock[];
  sideFilter: SideFilter;
  oiUnit: 'lakh' | 'compact';
  selectedSymbol: string | null;
  onHover: (sym: string | null) => void;
  onSelect: (sym: string, el?: HTMLElement | null) => void;
}) {
  const combined = sideFilter === 'bullish'
    ? bullishRows
    : sideFilter === 'bearish'
      ? bearishRows
      : sideFilter === 'rangebound'
        ? rangeRows
        : [...bullishRows, ...bearishRows, ...rangeRows];

  if (combined.length === 0) {
    return (
      <section className="an-card" aria-label="Empty table results">
        <p className="an-note">No instruments match the current filters.</p>
      </section>
    );
  }

  return (
    <section className="an-table-wrap is-scroll" aria-label="Market flow ranked scanner table">
      <table className="an-table">
        <thead>
          <tr>
            <th className="is-left">Symbol</th>
            <th className="is-left">Category / Sector</th>
            <th>Price</th>
            <th>Chg %</th>
            <th>OI ({oiUnit === 'compact' ? 'Units' : 'L/Cr'})</th>
            <th>&Delta;OI %</th>
            <th className="is-left">Build-up</th>
            <th>Conviction</th>
          </tr>
        </thead>
        <tbody>
          {combined.map(stock => {
            const held = stock.checks.filter(c => c.pass === true).length;
            const counted = stock.checks.filter(c => c.pass != null).length;
            return (
              <tr
                key={stock.symbol}
                className={selectedSymbol === stock.symbol ? 'is-row-selected' : undefined}
                onPointerEnter={() => onHover(stock.symbol)}
                onPointerLeave={() => onHover(null)}
                tabIndex={0}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } }}
                onClick={e => onSelect(stock.symbol, e.currentTarget)}
                style={{ cursor: 'pointer' }}
              >
                <td className="is-left">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <SymbolMark symbol={stock.symbol} kind={stock.kind} exch={stock.exch} variant="table" showTitle={false} />
                    <b>{stock.symbol}</b>
                  </span>
                </td>
                <td className="is-left an-muted">{stock.kind === 'index' ? 'Index' : stock.sectorLabel}</td>
                <td>{formatInstrumentQuote(stock.fut?.price ?? stock.spot, stock.kind)}</td>
                <td className={stock.side === 'bullish' ? 'an-up' : stock.side === 'bearish' ? 'an-down' : ''}>
                  <b>{pctText(stock.changePct)}</b>
                </td>
                <td>{stock.fut ? fmtOiUnit(stock.fut.oi, oiUnit) : '—'}</td>
                <td className="an-muted">{pctText(stock.oiChangePct, 1)}</td>
                <td className="is-left">
                  <span className={`an-badge ${stock.side === 'bullish' ? 'is-up' : stock.side === 'bearish' ? 'is-down' : ''}`}>
                    {buildUpText(stock)}
                  </span>
                </td>
                <td>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <DotMeter checks={stock.checks} />
                    <span className="num an-muted">{counted > 0 ? `${held}/${counted}` : '—'}</span>
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function InstrumentDetailDrawer({
  stock,
  flow,
  oiUnit,
  onClose,
  onStep,
  indexInfo,
}: {
  stock: FlowStock;
  flow: MarketFlow;
  oiUnit: 'lakh' | 'compact';
  onClose: () => void;
  onStep: (dir: -1 | 1) => void;
  indexInfo: { idx: number; total: number };
}) {
  const candles = useMemo(() => windowCandles(stock), [stock]);
  const bars = useMemo(
    () => (candles.length >= 2 ? candlesFromCloses(candles, candles.length > 120 ? 5 : candles.length > 30 ? 2 : 1) : []),
    [candles],
  );
  const held = stock.checks.filter(c => c.pass === true).length;
  const counted = stock.checks.filter(c => c.pass != null).length;

  return (
    <aside className="mf-ws__drawer" aria-label={`${stock.symbol} instrument details`}>
      <div className="an-card__head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <SymbolMark symbol={stock.symbol} kind={stock.kind} exch={stock.exch} variant="detail" showTitle={false} />
          <div style={{ minWidth: 0 }}>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{stock.symbol}</h3>
            <span className="an-note" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {stock.name} · {stock.kind === 'index' ? 'Index' : stock.sectorLabel}
            </span>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 'none' }}>
          <button type="button" className="an-pill-btn an-pill-btn--icon" aria-label="Previous instrument" disabled={indexInfo.idx <= 0} onClick={() => onStep(-1)}>
            <CaretLeft size={14} aria-hidden="true" />
          </button>
          <span className="an-note num" style={{ padding: '0 4px' }}>{indexInfo.idx >= 0 ? `${indexInfo.idx + 1}/${indexInfo.total}` : '—'}</span>
          <button type="button" className="an-pill-btn an-pill-btn--icon" aria-label="Next instrument" disabled={indexInfo.idx < 0 || indexInfo.idx >= indexInfo.total - 1} onClick={() => onStep(1)}>
            <CaretRight size={14} aria-hidden="true" />
          </button>
          <button type="button" className="an-pill-btn an-pill-btn--icon" aria-label="Close detail drawer" onClick={onClose}>
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="an-summary" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
        <div className="an-stat">
          <small>{stock.fut ? 'Futures Price' : 'Spot Price'}</small>
          <b>{formatInstrumentQuote(stock.fut?.price ?? stock.spot, stock.kind)}</b>
          <span className={toneOf(stock) === 'is-up' ? 'an-up' : toneOf(stock) === 'is-down' ? 'an-down' : ''}>
            {pctText(stock.changePct)} {stock.fut ? `(${signedText(stock.fut.priceChange)})` : ''}
          </span>
          {stock.fut && (
            <span style={{ fontSize: 11 }}>Spot {formatInstrumentQuote(stock.spot, stock.kind)}</span>
          )}
        </div>
        <div className="an-stat">
          <small>Multi-Month OI</small>
          <b>{stock.fut ? fmtOiUnit(stock.fut.oi, oiUnit) : '—'}</b>
          <span>&Delta;OI {pctText(stock.oiChangePct, 1)}</span>
          <span>{buildUpText(stock)}</span>
        </div>
      </div>

      <DetailCandlesChart stock={stock} bars={bars} window={flow.window} />

      <div className="an-summary" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
        <div className="an-stat">
          <small>OI Support (Put heuristic)</small>
          <b className="an-up">{stock.support ? `S1 ${levelText(stock.support.strike)}` : '—'}</b>
          <span>{stock.support2 ? `S2 ${levelText(stock.support2.strike)} · ` : ''}PCR {stock.options.pcr?.toFixed(2) ?? '—'}</span>
        </div>
        <div className="an-stat">
          <small>OI Resistance (Call heuristic)</small>
          <b className="an-down">{stock.resistance ? `R1 ${levelText(stock.resistance.strike)}` : '—'}</b>
          <span>{stock.resistance2 ? `R2 ${levelText(stock.resistance2.strike)}` : `Expiry ${expiryDisplay(stock.expiry).label}`}</span>
        </div>
      </div>

      <div className="an-stat">
        <small>Accumulation Zone</small>
        <b>{stock.zone ? `${formatInstrumentQuote(stock.zone.low, stock.kind)} – ${formatInstrumentQuote(stock.zone.high, stock.kind)}` : 'No concentrated zone detected'}</b>
        <span>
          {stock.zone
            ? `${clockOf(stock.zone.from)}–${clockOf(stock.zone.to)} IST · +${fmtOiUnit(stock.zone.oiAdded, oiUnit)} OI added`
            : stock.zoneNote ?? 'Requires intraday futures candles & OI clustering'}
        </span>
      </div>

      {stock.checks.length > 0 && (
        <div>
          <h4 style={{ margin: '0 0 6px', fontSize: 12.5, fontWeight: 600 }}>
            Conviction Checks ({counted > 0 ? `${held}/${counted}` : '—'})
          </h4>
          <ul className="mf-ws__checks">
            {stock.checks.map(check => (
              <li key={check.id}>
                <span aria-hidden="true" className={check.pass == null ? 'an-muted' : check.pass ? 'an-up' : 'an-down'} style={{ paddingTop: 2 }}>
                  {check.pass == null ? <Minus size={13} /> : check.pass ? <Check size={13} /> : <X size={13} />}
                </span>
                <div>
                  <b style={{ fontSize: 12 }}>{check.label}</b>
                  <div className="an-muted" style={{ fontSize: 11.5 }}>{check.note}</div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="an-note" style={{ fontSize: 11 }}>
        Levels and conviction checks summarize observed OI/futures alignment heuristically; they do not guarantee future price movement.
      </p>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 8, borderTop: '1px solid var(--hairline)' }}>
        <span className="an-note num">Lot {stock.lot} · {expiryDisplay(stock.expiry).label}</span>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
          <ActionLink to={`/futures?symbol=${encodeURIComponent(stock.symbol)}`} compact>Futures</ActionLink>
          <ActionLink to={`/option-chain?symbol=${encodeURIComponent(stock.symbol)}`} compact>Option Chain</ActionLink>
        </div>
      </div>
    </aside>
  );
}

function DetailCandlesChart({
  stock,
  bars,
  window: win,
}: {
  stock: FlowStock;
  bars: ReturnType<typeof candlesFromCloses>;
  window: MarketFlow['window'];
}) {
  if (stock.futures !== 'read' || bars.length < 2) {
    return (
      <div className="an-stat">
        <small>Intraday Futures Candles</small>
        <span className="an-note">
          {stock.futures === 'pending'
            ? 'Loading futures candles…'
            : stock.futures === 'unavailable'
              ? 'No futures contract available for this symbol.'
              : 'Insufficient minute candles to draw chart.'}
        </span>
      </div>
    );
  }

  const W = 336;
  const H = 158;
  const P = { t: 10, r: 68, b: 20, l: 8 };
  let lo = Infinity;
  let hi = -Infinity;
  for (const b of bars) {
    lo = Math.min(lo, b.low);
    hi = Math.max(hi, b.high);
  }
  const base = stock.fut?.priceFrom ?? null;
  if (base != null) {
    lo = Math.min(lo, base);
    hi = Math.max(hi, base);
  }
  if (stock.zone) {
    lo = Math.min(lo, stock.zone.low);
    hi = Math.max(hi, stock.zone.high);
  }
  const range = Math.max(hi - lo, stock.spot * 0.002);
  const levels: Array<[string, FlowLevel]> = [];
  for (const [label, lv] of [['S1', stock.support], ['R1', stock.resistance]] as Array<[string, FlowLevel | null]>) {
    if (lv && lv.strike >= lo - range * 0.5 && lv.strike <= hi + range * 0.5) {
      levels.push([label, lv]);
      lo = Math.min(lo, lv.strike);
      hi = Math.max(hi, lv.strike);
    }
  }
  const padY = Math.max(0.05, (hi - lo) * 0.08);
  lo -= padY;
  hi += padY;
  const pw = W - P.l - P.r;
  const ph = H - P.t - P.b;
  const cw = pw / bars.length;
  const x = (i: number) => P.l + i * cw + cw / 2;
  const y = (p: number) => P.t + (1 - (p - lo) / Math.max(0.01, hi - lo)) * ph;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${stock.symbol} intraday futures candles`}>
      {levels.map(([name, lv]) => (
        <g key={name}>
          <line
            x1={P.l}
            x2={W - P.r + 4}
            y1={y(lv.strike)}
            y2={y(lv.strike)}
            stroke={name.startsWith('S') ? 'var(--flow-up-ink)' : 'var(--flow-down-ink)'}
            strokeDasharray="3 3"
            strokeWidth="1"
          />
          <text x={W - P.r + 6} y={y(lv.strike) + 3} fontSize="9.5" fill={name.startsWith('S') ? 'var(--flow-up-ink)' : 'var(--flow-down-ink)'}>
            {name} {levelText(lv.strike)}
          </text>
        </g>
      ))}
      {base != null && (
        <g>
          <line x1={P.l} x2={W - P.r + 4} y1={y(base)} y2={y(base)} stroke="var(--text-muted)" strokeDasharray="2 2" strokeWidth="1" />
          <text x={W - P.r + 6} y={y(base) + 3} fontSize="9.5" fill="var(--text-muted)">
            {win === 'day' ? 'Prev' : 'Base'}
          </text>
        </g>
      )}
      {bars.map((b, i) => {
        const up = b.close >= b.open;
        const fill = up ? 'var(--flow-up-ink)' : 'var(--flow-down-ink)';
        return (
          <g key={b.at}>
            <line x1={x(i)} x2={x(i)} y1={y(b.high)} y2={y(b.low)} stroke={fill} strokeWidth="1" />
            <rect
              x={x(i) - Math.max(0.8, cw * 0.3)}
              y={y(Math.max(b.open, b.close))}
              width={Math.max(1.5, cw * 0.6)}
              height={Math.max(1, Math.abs(y(b.open) - y(b.close)))}
              fill={fill}
            />
          </g>
        );
      })}
      <text x={P.l} y={H - 4} fontSize="9.5" fill="var(--text-muted)">{clockOf(bars[0].at)}</text>
      <text x={W - P.r} y={H - 4} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">{clockOf(bars[bars.length - 1].at + MINUTE)}</text>
    </svg>
  );
}
