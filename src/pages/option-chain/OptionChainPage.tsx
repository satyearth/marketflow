import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowsClockwise, Crosshair, DownloadSimple, Question, SlidersHorizontal, Columns, X } from '@phosphor-icons/react';
import { PageContainer, Toolbar, WorkspaceLayout } from '@/components/layout/WorkspaceLayout';
import { Button } from '@/components/ui/Button';
import { CapsuleSegmented } from '@/components/ui/CapsuleSegmented';
import { SearchableSymbolSelect } from '@/components/ui/SearchableSymbolSelect';
import { SelectMenu } from '@/components/ui/SelectMenu';
import { SymbolMark } from '@/components/ui/SymbolMark';
import { expiryDisplay } from '@/components/ui/expiryDisplay';
import {
  filterInstruments,
  getEligibleIndices,
  isInstrumentSupported,
  sectorOptionsOf,
  summarizeInstrumentAvailability,
  type ExchangeFilter,
  type InstrumentGroup,
} from '@/domain/instrumentFilters';
import { isMarketSessionTime } from '@/domain/marketSession';
import { usePreferences } from '@/services/preferences';
import { getThemeDirectory, type Underlying } from '@/services/underlyings';
import { fmtIv, fmtIvChange, fmtLevel, fmtOiUnit, fmtPrice, fmtQuote, fmtSignedPct } from '@/domain/formatters';
import { feedStatus, type FeedStatus } from '@/pages/market-flow/feed';
import { fetchOptionChain, type ChainApiResponse } from './optionChain';
import {
  buildOptionChain,
  computePayoff,
  optionChainToCsv,
  type EnrichedLeg,
  type OptionChainRow,
  type StrategyLeg,
} from './optionChainModel';
import {
  IvSmileChart,
  MaxPainChart,
  OiBarChart,
  OiChangeChart,
  PayoffChart,
  PremiumChart,
  VolumeChart,
} from './OptionChainCharts';

interface OptionChainPageProps {
  universe: Underlying[];
}

type StrikeRange = '5' | '10' | '20' | 'all';
type MoneyFilter = 'all' | 'itm' | 'otm';
type SortBy = 'strike_asc' | 'strike_desc' | 'call_oi' | 'put_oi' | 'total_vol';
type ViewTab = 'table' | 'charts' | 'payoff';

interface ColVisibility {
  oi: boolean;
  chgOi: boolean;
  vol: boolean;
  iv: boolean;
  greeks: boolean;
  bidAsk: boolean;
  avgPrice: boolean;
}

const PREF_KEY = 'orderFlow:optionChainPrefs:v1';
const DEFAULT_COLS: ColVisibility = {
  oi: true,
  chgOi: true,
  vol: true,
  iv: true,
  greeks: false,
  bidAsk: false,
  avgPrice: false,
};

const ALL_COLS: ColVisibility = {
  oi: true,
  chgOi: true,
  vol: true,
  iv: true,
  greeks: true,
  bidAsk: true,
  avgPrice: true,
};

const SORT_OPTIONS: readonly { value: SortBy; label: string }[] = [
  { value: 'strike_asc', label: 'Strike ↑' },
  { value: 'strike_desc', label: 'Strike ↓' },
  { value: 'call_oi', label: 'Call OI ↓' },
  { value: 'put_oi', label: 'Put OI ↓' },
  { value: 'total_vol', label: 'Volume ↓' },
];

const LEG_ACTION_OPTIONS: readonly { value: 'BUY' | 'SELL'; label: string }[] = [
  { value: 'BUY', label: 'BUY' },
  { value: 'SELL', label: 'SELL' },
];

const LEG_SIDE_OPTIONS: readonly { value: 'CE' | 'PE'; label: string }[] = [
  { value: 'CE', label: 'Call (CE)' },
  { value: 'PE', label: 'Put (PE)' },
];

function loadPrefs(fallbackSymbol: string): { symbol: string; range: StrikeRange; money: MoneyFilter; heatmap: boolean; cols: ColVisibility } {
  try {
    const raw = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
    return {
      symbol: typeof raw.symbol === 'string' && raw.symbol ? raw.symbol : fallbackSymbol,
      range: ['5', '10', '20', 'all'].includes(raw.range) ? raw.range : '10',
      money: ['all', 'itm', 'otm'].includes(raw.money) ? raw.money : 'all',
      heatmap: raw.heatmap !== false,
      cols: { ...DEFAULT_COLS, ...(raw.cols ?? {}) },
    };
  } catch {
    return { symbol: fallbackSymbol, range: '10', money: 'all', heatmap: true, cols: DEFAULT_COLS };
  }
}

export function OptionChainPage({ universe }: OptionChainPageProps) {
  const [params] = useSearchParams();
  const prefs = usePreferences();
  const init = useMemo(() => loadPrefs(prefs.defaultSymbol), [prefs.defaultSymbol]);

  const [symbol, setSymbol] = useState(() => params.get('symbol')?.toUpperCase() || init.symbol);
  const [urlExch, setUrlExch] = useState<string>(() => params.get('exch')?.toUpperCase() || '');
  const [exchange, setExchange] = useState<ExchangeFilter>(prefs.defaultExchange);
  const [group, setGroup] = useState<InstrumentGroup>(prefs.defaultGroup);
  const [sectorFilter, setSectorFilter] = useState<string>('all');
  const [showUnsupported, setShowUnsupported] = useState(false);
  const [expiry, setExpiry] = useState<string>(() => params.get('expiry') || '');
  const requestId = useRef(0);
  const skipNextFetchRef = useRef<{ symbol: string; expiry: string } | null>(null);
  const [range, setRange] = useState<StrikeRange>(init.range);
  const [money, setMoney] = useState<MoneyFilter>(init.money);
  const [sortBy, setSortBy] = useState<SortBy>('strike_asc');
  const [heatmap, setHeatmap] = useState(init.heatmap);
  const [cols, setCols] = useState<ColVisibility>(init.cols);
  const [showCols, setShowCols] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [showMethodology, setShowMethodology] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(prefs.autoRefresh);
  const [status, setStatus] = useState<FeedStatus | null>(null);
  const [response, setResponse] = useState<ChainApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedStrike, setSelectedStrike] = useState<number | null>(null);
  const [strategyLegs, setStrategyLegs] = useState<StrategyLeg[]>([]);
  const [legsContext, setLegsContext] = useState<{ symbol: string; expiry: string } | null>(null);
  const [activeTab, setActiveTab] = useState<ViewTab>('table');
  const atmRowRef = useRef<HTMLTableRowElement | null>(null);
  const tabRefs = useRef<Record<ViewTab, HTMLButtonElement | null>>({ table: null, charts: null, payoff: null });
  const VIEW_TABS: readonly ViewTab[] = ['table', 'charts', 'payoff'];

  const handleTabKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = VIEW_TABS.indexOf(activeTab);
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % VIEW_TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + VIEW_TABS.length) % VIEW_TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = VIEW_TABS.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      const next = VIEW_TABS[nextIdx];
      setActiveTab(next);
      tabRefs.current[next]?.focus();
    }
  };

  const sectorLabels = useMemo(() => {
    const raw = getThemeDirectory()?.sectors ?? {};
    return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v.label])) as Record<string, string>;
  }, []);
  const sideColCount = (cols.oi ? 1 : 0) + (cols.chgOi ? 2 : 0) + (cols.vol ? 1 : 0) + (cols.iv ? 1 : 0) + (cols.greeks ? 5 : 0) + (cols.bidAsk ? 3 : 0) + (cols.avgPrice ? 1 : 0) + 2;

  useEffect(() => {
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify({ symbol, range, money, heatmap, cols }));
    } catch { /* ignore */ }
  }, [symbol, range, money, heatmap, cols]);

  useEffect(() => {
    let active = true;
    void feedStatus().then(st => { if (active) setStatus(st); });
    return () => { active = false; };
  }, []);

  const paramSymbol = params.get('symbol')?.toUpperCase() || '';
  const paramExpiry = params.get('expiry') || '';
  const paramExch = params.get('exch')?.toUpperCase() || '';

  useEffect(() => {
    if (!paramSymbol) return;
    setSymbol(paramSymbol);
    setExpiry(paramExpiry);
    setUrlExch(paramExch);
    setSelectedStrike(null);
    setStrategyLegs([]);
    setLegsContext(null);
  }, [paramSymbol, paramExpiry, paramExch]);

  const activeUnderlying = useMemo(
    () => universe.find(u => u.symbol === symbol && (!urlExch || u.exch.toUpperCase() === urlExch))
      ?? null,
    [universe, symbol, urlExch],
  );
  const isIndexUnderlying = activeUnderlying?.kind === 'index';
  const isSelectedUnsupported = !activeUnderlying || !isInstrumentSupported(activeUnderlying, 'options');

  const loadChain = useCallback(async (sym: string, exp?: string, force = false, signal?: AbortSignal) => {
    const current = ++requestId.current;
    const meta = universe.find(u => u.symbol === sym && (!urlExch || u.exch.toUpperCase() === urlExch));
    if (!meta || !isInstrumentSupported(meta, 'options')) {
      setResponse(null);
      setLoading(false);
      setError(`${sym}${meta || urlExch ? ' (' + (meta?.exch || urlExch) + ')' : ''} options are not available on the active data provider.`);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await fetchOptionChain(sym, exp || undefined, { signal, force, exch: meta.exch });
      if (signal?.aborted || current !== requestId.current) return;
      setResponse(data);
      const nextExp = data.expiry ?? '';
      if (!exp && nextExp) {
        skipNextFetchRef.current = { symbol: sym, expiry: nextExp };
      }
      if (exp && !nextExp) {
        setError('This expiry is unavailable. Select another listed expiry.');
      } else setExpiry(nextExp);
    } catch (e) {
      if ((e as Error).name === 'AbortError' || signal?.aborted || current !== requestId.current) return;
      setResponse(null);
      setError((e as Error).message || 'Could not load option chain.');
    } finally {
      if (!signal?.aborted && current === requestId.current) setLoading(false);
    }
  }, [universe, urlExch]);

  useEffect(() => {
    if (skipNextFetchRef.current?.symbol === symbol && skipNextFetchRef.current?.expiry === expiry) {
      skipNextFetchRef.current = null;
      return undefined;
    }
    const ctrl = new AbortController();
    void loadChain(symbol, expiry, false, ctrl.signal);
    return () => ctrl.abort();
  }, [symbol, expiry, loadChain]);

  useEffect(() => {
    if (!autoRefresh) return undefined;
    let timerCtrl: AbortController | null = null;
    const id = setInterval(() => {
      if (document.visibilityState === 'visible' && (status?.provider?.alwaysLive || isMarketSessionTime(Date.now()))) {
        timerCtrl?.abort();
        timerCtrl = new AbortController();
        void loadChain(symbol, expiry, true, timerCtrl.signal);
      }
    }, 60_000);
    return () => {
      clearInterval(id);
      timerCtrl?.abort();
    };
  }, [autoRefresh, symbol, expiry, loadChain, status?.provider?.alwaysLive]);

  const snapshot = useMemo(
    () => (response?.series ? buildOptionChain(response.series) : null),
    [response],
  );

  // Clear stale strategy legs if snapshot switches underlying or expiry, and seed default ATM straddle
  useEffect(() => {
    if (!snapshot) return;
    if (snapshot.symbol === legsContext?.symbol && snapshot.expiry === legsContext.expiry) return;
    const atm = snapshot.rows.find(r => r.isAtm);
    const seeded: StrategyLeg[] = [];
    for (const side of ['CE', 'PE'] as const) {
      const premium = side === 'CE' ? atm?.call?.ltp : atm?.put?.ltp;
      if (atm && premium != null && premium > 0) {
        seeded.push({ id: 'leg-' + side, action: 'BUY', side, strike: atm.strike, premium, lots: 1 });
      }
    }
    setStrategyLegs(seeded);
    setLegsContext({ symbol: snapshot.symbol, expiry: snapshot.expiry });
  }, [snapshot, legsContext]);

  const availability = useMemo(() => summarizeInstrumentAvailability(universe, 'options'), [universe]);
  const eligibleIndices = useMemo(() => getEligibleIndices(universe), [universe]);
  const sectorOptions = useMemo(() => [
    { value: 'all', label: 'All sectors' },
    ...sectorOptionsOf(universe, sectorLabels).map(s => ({ value: s.id, label: `${s.label} (${s.count})` })),
  ], [universe, sectorLabels]);

  const expiryOptions = useMemo(() => {
    const list = response?.expiries ?? [];
    const asOf = response?.series?.at ?? null;
    return list.map(exp => {
      const { days } = expiryDisplay(exp, asOf);
      return { value: exp, label: days != null ? `${exp} (${days}d)` : exp };
    });
  }, [response]);

  const filteredSymbols = useMemo(() => filterInstruments(universe, {
    exchange,
    group,
    sector: sectorFilter,
    onlySupported: !showUnsupported,
    contractKind: 'options',
  }), [universe, exchange, group, sectorFilter, showUnsupported]);

  const selectSymbol = useCallback((nextSym: string) => {
    setResponse(null);
    setSymbol(nextSym);
    setUrlExch('');
    setExpiry('');
    setSelectedStrike(null);
    setStrategyLegs([]);
    setLegsContext(null);
  }, []);

  const selectExpiry = useCallback((nextExp: string) => {
    setResponse(null);
    setExpiry(nextExp);
    setSelectedStrike(null);
    setStrategyLegs([]);
    setLegsContext(null);
  }, []);

  const applyFilterAndKeepValid = useCallback((nextEx: ExchangeFilter, nextGrp: InstrumentGroup, nextSec: string) => {
    setExchange(nextEx);
    setGroup(nextGrp);
    setSectorFilter(nextSec);
    const matches = filterInstruments(universe, {
      exchange: nextEx,
      group: nextGrp,
      sector: nextSec,
      onlySupported: !showUnsupported,
      contractKind: 'options',
    });
    if (matches.length > 0 && !matches.some(u => u.symbol === symbol)) {
      const nextValid = matches.find(u => isInstrumentSupported(u, 'options')) ?? matches[0];
      selectSymbol(nextValid.symbol);
    }
  }, [universe, showUnsupported, symbol, selectSymbol]);

  const firstSupported = useMemo(
    () => filteredSymbols.find(u => isInstrumentSupported(u, 'options')) ?? universe.find(u => isInstrumentSupported(u, 'options')) ?? null,
    [filteredSymbols, universe],
  );

  const visibleRows = useMemo(() => {
    if (!snapshot) return [];
    let rows = snapshot.rows;
    if (range !== 'all' && snapshot.atmStrike != null) {
      const n = Number(range);
      const atmIdx = rows.findIndex(r => r.strike === snapshot.atmStrike);
      if (atmIdx >= 0) rows = rows.slice(Math.max(0, atmIdx - n), atmIdx + n + 1);
    }
    if (money === 'itm') {
      rows = rows.filter(r => r.call?.moneyness === 'ITM' || r.put?.moneyness === 'ITM' || r.isAtm);
    } else if (money === 'otm') {
      rows = rows.filter(r => r.call?.moneyness === 'OTM' || r.put?.moneyness === 'OTM' || r.isAtm);
    }
    const sorted = [...rows];
    if (sortBy === 'strike_desc') sorted.sort((a, b) => b.strike - a.strike);
    else if (sortBy === 'call_oi') sorted.sort((a, b) => (b.call?.oi ?? 0) - (a.call?.oi ?? 0));
    else if (sortBy === 'put_oi') sorted.sort((a, b) => (b.put?.oi ?? 0) - (a.put?.oi ?? 0));
    else if (sortBy === 'total_vol') sorted.sort((a, b) => ((b.call?.volume ?? 0) + (b.put?.volume ?? 0)) - ((a.call?.volume ?? 0) + (a.put?.volume ?? 0)));
    return sorted;
  }, [snapshot, range, money, sortBy]);

  const maxOiVisible = useMemo(() => Math.max(1, ...visibleRows.flatMap(r => [r.call?.oi ?? 0, r.put?.oi ?? 0])), [visibleRows]);
  const selectedRow: OptionChainRow | null = useMemo(
    () => (selectedStrike != null ? snapshot?.rows.find(r => r.strike === selectedStrike) ?? null : null),
    [snapshot, selectedStrike],
  );

  const exportCsv = () => {
    if (!snapshot) return;
    const csv = optionChainToCsv(snapshot.rows, snapshot.symbol, snapshot.expiry);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${snapshot.symbol}-${snapshot.expiry}-option-chain.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const atmCall = snapshot?.rows.find(r => r.isAtm)?.call?.ltp;
  const addLeg = (side: 'CE' | 'PE', action: 'BUY' | 'SELL', strike: number, premium: number) => {
    if (snapshot) setLegsContext({ symbol: snapshot.symbol, expiry: snapshot.expiry });
    setStrategyLegs(prev => [...prev, { id: `${Date.now()}-${Math.random()}`, action, side, strike, premium, lots: 1 }]);
  };

  const hasInvalidLegs = useMemo(
    () => strategyLegs.length > 0 && computePayoff(strategyLegs, snapshot?.spot ?? 0, snapshot?.lot ?? 0) === null,
    [strategyLegs, snapshot],
  );

  const greekBadge = useMemo(() => {
    const kind = status?.provider?.dataKind;
    if (kind === 'simulated') return 'Simulated Black-Scholes Greeks (r=6.5%, q=0) · Simulated data';
    const first = snapshot?.rows.find(r => r.call || r.put);
    const src = first?.call?.greeksSource ?? first?.put?.greeksSource ?? 'unavailable';
    if (src === 'vendor') return 'Vendor Delta + Black-Scholes higher-order Greeks (r=6.5%)';
    if (src === 'model') return 'Model-derived Black-Scholes Greeks (r=6.5%, q=0)';
    return 'Greeks unavailable (missing IV / LTP)';
  }, [snapshot, status?.provider?.dataKind]);

  const activeAdvancedCount = (exchange !== prefs.defaultExchange ? 1 : 0)
    + (group !== prefs.defaultGroup ? 1 : 0)
    + (sectorFilter !== 'all' ? 1 : 0)
    + (money !== 'all' ? 1 : 0)
    + (sortBy !== 'strike_asc' ? 1 : 0)
    + (showUnsupported ? 1 : 0);

  const resetAdvanced = () => {
    setExchange(prefs.defaultExchange);
    setGroup(prefs.defaultGroup);
    setSectorFilter('all');
    setMoney('all');
    setSortBy('strike_asc');
    setShowUnsupported(false);
    setAutoRefresh(prefs.autoRefresh);
  };

  const spotDisplay = snapshot ? fmtQuote(snapshot.spot, isIndexUnderlying ? 'index' : 'stock') : '—';

  return (
    <WorkspaceLayout
      title="Option Chain"
      description="Calls (CE) left, strikes center, puts (PE) right, OI analysis, and strategy payoff."
    >
      <PageContainer variant="analytical">
        {/* Index Quick-Select Bar */}
        {eligibleIndices.length > 0 && (
          <section className="an-index-strip" aria-label="Index derivatives quick select">
            <span className="an-muted" style={{ fontSize: 12, fontWeight: 600 }}>Indices:</span>
            {eligibleIndices.map(idx => {
              const supported = isInstrumentSupported(idx, 'options');
              const active = symbol === idx.symbol;
              return (
                <button
                  key={idx.symbol}
                  type="button"
                  className={`an-pill-btn${active ? ' is-active' : ''}`}
                  disabled={!supported}
                  title={supported ? `${idx.name} (${idx.exch} Index · Lot ${idx.lot})` : `${idx.symbol} options unavailable on active provider`}
                  onClick={() => selectSymbol(idx.symbol)}
                >
                  <span>{idx.symbol}</span>
                  <span style={{ opacity: 0.72, fontSize: 10.5 }}>{idx.exch}{supported ? '' : ' N/A'}</span>
                </button>
              );
            })}
          </section>
        )}

        {/* Primary 36px Toolbar */}
        <Toolbar
          ariaLabel="Option Chain controls"
          right={
            <>
              <Button size="S" intent="secondary" onClick={() => void loadChain(symbol, expiry, true)} disabled={loading}>
                <ArrowsClockwise size={16} aria-hidden="true" />
                <span>{loading ? 'Refreshing…' : 'Refresh'}</span>
              </Button>
              <Button size="S" intent="secondary" onClick={exportCsv} disabled={!snapshot}>
                <DownloadSimple size={16} aria-hidden="true" />
                <span>Export CSV</span>
              </Button>
            </>
          }
        >
          <SearchableSymbolSelect
            value={symbol}
            instruments={filteredSymbols}
            isSupported={u => isInstrumentSupported(u, 'options')}
            onChange={selectSymbol}
            ariaLabel="Select underlying symbol"
          />
          <SelectMenu<string>
            ariaLabel="Select option expiry"
            value={expiry}
            onChange={selectExpiry}
            options={expiryOptions.length ? expiryOptions : [{ value: expiry || '', label: expiry || 'No expiry' }]}
            minWidth={154}
            disabled={expiryOptions.length === 0}
          />
          <div className="mf-capsule-scroll">
            <CapsuleSegmented<StrikeRange>
              ariaLabel="Strike range"
              groupId="oc-range"
              size="page"
              value={range}
              onChange={setRange}
              options={[{ value: '5', label: '±5' }, { value: '10', label: '±10' }, { value: '20', label: '±20' }, { value: 'all', label: 'All' }]}
            />
          </div>
          <button
            type="button"
            className="an-toggle-btn"
            aria-expanded={showFilters}
            aria-pressed={showFilters || activeAdvancedCount > 0}
            onClick={() => setShowFilters(s => !s)}
          >
            <SlidersHorizontal size={15} aria-hidden="true" />
            <span>{activeAdvancedCount > 0 ? `Filters (${activeAdvancedCount})` : 'Filters'}</span>
          </button>
          <button
            type="button"
            className="an-toggle-btn"
            aria-expanded={showCols}
            aria-pressed={showCols}
            onClick={() => setShowCols(s => !s)}
          >
            <Columns size={15} aria-hidden="true" />
            <span>Columns</span>
          </button>
        </Toolbar>

        {/* Collapsible Advanced Filters */}
        {showFilters && (
          <section className="an-toolbar" aria-label="Advanced Option Chain filters">
            <div className="mf-toolbar-group">
              <div className="mf-capsule-scroll">
                <CapsuleSegmented<ExchangeFilter>
                  ariaLabel="Exchange"
                  groupId="oc-exch"
                  size="page"
                  value={exchange}
                  onChange={ex => applyFilterAndKeepValid(ex, group, sectorFilter)}
                  options={[{ value: 'ALL', label: 'All F&O' }, { value: 'NSE', label: 'NSE F&O' }, { value: 'BSE', label: 'BSE F&O' }]}
                />
              </div>
              <div className="mf-capsule-scroll">
                <CapsuleSegmented<InstrumentGroup>
                  ariaLabel="Asset category"
                  groupId="oc-grp"
                  size="page"
                  value={group}
                  onChange={g => applyFilterAndKeepValid(exchange, g, g === 'indices' ? 'all' : sectorFilter)}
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
                options={sectorOptions}
                minWidth={154}
                onChange={sec => applyFilterAndKeepValid(exchange, sec !== 'all' && group === 'indices' ? 'stocks' : group, sec)}
              />
              <div className="mf-capsule-scroll">
                <CapsuleSegmented<MoneyFilter>
                  ariaLabel="Moneyness filter"
                  groupId="oc-money"
                  size="page"
                  value={money}
                  onChange={setMoney}
                  options={[{ value: 'all', label: 'All Strikes' }, { value: 'itm', label: 'ITM' }, { value: 'otm', label: 'OTM' }]}
                />
              </div>
              <SelectMenu<SortBy>
                ariaLabel="Sort strikes"
                value={sortBy}
                onChange={setSortBy}
                options={SORT_OPTIONS}
                minWidth={128}
              />
              <button
                type="button"
                className="an-toggle-btn"
                aria-pressed={autoRefresh}
                onClick={() => setAutoRefresh(a => !a)}
                title="Automatically refresh every 60 seconds during live sessions"
              >
                {autoRefresh ? 'Auto: 60s' : 'Auto: Off'}
              </button>
              {availability.unsupported > 0 && (
                <button
                  type="button"
                  className="an-toggle-btn"
                  aria-pressed={showUnsupported}
                  onClick={() => setShowUnsupported(s => !s)}
                >
                  Unsupported ({availability.unsupported})
                </button>
              )}
            </div>
            {activeAdvancedCount > 0 && (
              <div className="an-toolbar__right">
                <Button size="S" intent="secondary" onClick={resetAdvanced}>Reset Filters</Button>
              </div>
            )}
          </section>
        )}

        {/* Column Visibility Customization */}
        {showCols && (
          <div className="an-cols-menu" role="group" aria-label="Column visibility" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 16px' }}>
              {([
                ['oi', 'Open Interest'],
                ['chgOi', 'Chg in OI & %'],
                ['vol', 'Volume'],
                ['iv', 'Implied Vol'],
                ['greeks', 'Greeks (Δ Γ Θ ν ρ)'],
                ['bidAsk', 'Bid / Ask & Qty'],
                ['avgPrice', 'Avg Traded Price'],
              ] as const).map(([key, label]) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={cols[key]}
                    onChange={() => setCols(prev => ({ ...prev, [key]: !prev[key] }))}
                  />
                  {label}
                </label>
              ))}
            </div>
            <div style={{ display: 'inline-flex', gap: 6 }}>
              <button type="button" className="an-pill-btn" onClick={() => setCols(DEFAULT_COLS)}>Defaults</button>
              <button type="button" className="an-pill-btn" onClick={() => setCols(ALL_COLS)}>Show All</button>
            </div>
          </div>
        )}

        {/* Provenance & Analytical Methodology Strip */}
        <section className="an-status-row" aria-label="Option chain source and coverage">
          <span>
            Source: <b>{status?.provider?.label ?? 'Loading…'}</b>
            {status?.provider ? ` (${status.provider.dataKind ?? 'live'})` : ''}
          </span>
          <span className="an-status-row__sep" aria-hidden="true">·</span>
          <span>
            Eligible: <b>{availability.supported}</b> ({availability.indices} indices, {availability.stocks} stocks · NSE {availability.nse}, BSE {availability.bse})
          </span>
          {snapshot && (
            <>
              <span className="an-status-row__sep" aria-hidden="true">·</span>
              <span>Updated <b>{new Date(snapshot.at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</b></span>
              <span className="an-status-row__sep" aria-hidden="true">·</span>
              <span>{greekBadge}</span>
              {snapshot.summary.partial && (
                <>
                  <span className="an-status-row__sep" aria-hidden="true">·</span>
                  <span style={{ color: 'var(--warn)', fontWeight: 600 }}>Partial chain coverage</span>
                </>
              )}
            </>
          )}
          <button
            type="button"
            className="an-help-trigger"
            aria-expanded={showMethodology}
            onClick={() => setShowMethodology(m => !m)}
          >
            <Question size={13} aria-hidden="true" />
            <span>Method</span>
          </button>
        </section>

        {showMethodology && (
          <div className="an-help-callout" role="note">
            All aggregates (PCR, Max Pain, OI support/resistance) compute across the complete selected expiry rather than only the visible range. Max Pain and OI support/resistance are analytical heuristics—never guaranteed price floors or ceilings. ATM straddle percentage equals combined ATM Call + Put LTP divided by spot (cost-of-straddle proxy ≈ 0.8σ under lognormal pricing, not a 1σ standard deviation).
          </div>
        )}

        {error && (
          <div className="an-card" role="alert" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <p className="an-down" style={{ margin: 0 }}>{error}</p>
            {isSelectedUnsupported && firstSupported && (
              <Button size="S" intent="secondary" onClick={() => selectSymbol(firstSupported.symbol)}>
                Switch to {firstSupported.symbol}
              </Button>
            )}
          </div>
        )}

        {/* Complete-Chain Summary Metrics */}
        {snapshot && (
          <section className="an-summary is-six-col" aria-label="Option chain summary">
            <div className="an-stat" title="Total Put OI divided by Total Call OI for the complete selected expiry">
              <small>OI Put-Call Ratio</small>
              <b>{snapshot.summary.oiPcr != null ? snapshot.summary.oiPcr.toFixed(2) : '—'}</b>
              <span>Vol PCR: {snapshot.summary.volPcr != null ? snapshot.summary.volPcr.toFixed(2) : '—'}</span>
            </div>
            <div className="an-stat">
              <small>Total Call / Put OI</small>
              <b>{fmtOiUnit(snapshot.summary.totalCallOi, prefs.oiUnit)} / {fmtOiUnit(snapshot.summary.totalPutOi, prefs.oiUnit)}</b>
              <span>Vol: {fmtOiUnit(snapshot.summary.totalCallVolume, prefs.oiUnit)} / {fmtOiUnit(snapshot.summary.totalPutVolume, prefs.oiUnit)}</span>
            </div>
            <div className="an-stat" title="Strike minimizing aggregate option writer intrinsic payout at expiry (analytical heuristic, not a prediction)">
              <small>Max Pain (Heuristic)</small>
              <b>{snapshot.summary.maxPain ? fmtLevel(snapshot.summary.maxPain.strike) : '—'}</b>
              <span>{snapshot.summary.partial ? 'Partial chain' : 'Full selected expiry'}</span>
            </div>
            <div className="an-stat" title="Strikes with highest active Put OI (≤ spot) and Call OI (≥ spot); heuristic reference only">
              <small>OI Support / Resistance</small>
              <b>{snapshot.summary.support ? fmtLevel(snapshot.summary.support) : '—'} / {snapshot.summary.resistance ? fmtLevel(snapshot.summary.resistance) : '—'}</b>
              <span>Heaviest Put ≤ spot / Call ≥ spot</span>
            </div>
            <div className="an-stat" title="ATM Call + Put premium divided by spot price (straddle cost proxy ≈ 0.8σ, not a 1σ standard deviation or directional forecast)">
              <small>ATM Straddle &amp; Implied Move</small>
              <b>{snapshot.summary.atmStraddlePremium != null ? fmtQuote(snapshot.summary.atmStraddlePremium, isIndexUnderlying ? 'index' : 'stock') : '—'}</b>
              <span>{snapshot.summary.impliedMovePct != null ? `±${snapshot.summary.impliedMovePct.toFixed(2)}% (straddle ÷ spot)` : '—'}</span>
            </div>
            <div className="an-stat">
              <small>Mean Call / Put IV</small>
              <b>{fmtIv(snapshot.summary.meanCallIv)} / {fmtIv(snapshot.summary.meanPutIv)}</b>
              <span>Skew: {fmtIvChange(snapshot.summary.ivSkew)}</span>
            </div>
          </section>
        )}

        {/* Tabs + Table Controls */}
        {snapshot && (
          <div style={{ display: 'grid', gap: 12 }}>
            <div className="an-oc-tabbar">
              <div
                className="wb-tabs"
                role="tablist"
                aria-label="Option chain views"
                style={{ borderBottom: 'none', paddingBottom: 0 }}
                onKeyDown={handleTabKeyDown}
              >
                <button
                  ref={el => { tabRefs.current.table = el; }}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'table'}
                  tabIndex={activeTab === 'table' ? 0 : -1}
                  className={`wb-tab${activeTab === 'table' ? ' is-active' : ''}`}
                  onClick={() => setActiveTab('table')}
                >
                  Option Chain ({visibleRows.length} strikes)
                </button>
                <button
                  ref={el => { tabRefs.current.charts = el; }}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'charts'}
                  tabIndex={activeTab === 'charts' ? 0 : -1}
                  className={`wb-tab${activeTab === 'charts' ? ' is-active' : ''}`}
                  onClick={() => setActiveTab('charts')}
                >
                  Charts &amp; Analytics
                </button>
                <button
                  ref={el => { tabRefs.current.payoff = el; }}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'payoff'}
                  tabIndex={activeTab === 'payoff' ? 0 : -1}
                  className={`wb-tab${activeTab === 'payoff' ? ' is-active' : ''}`}
                  onClick={() => setActiveTab('payoff')}
                >
                  Payoff Calculator ({strategyLegs.length})
                </button>
              </div>
              {activeTab === 'table' && (
                <div className="an-oc-table-controls" aria-label="Table view controls">
                  <button
                    type="button"
                    className="an-pill-btn"
                    onClick={() => atmRowRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })}
                  >
                    <Crosshair size={13} aria-hidden="true" />
                    <span>Center ATM</span>
                  </button>
                  <button
                    type="button"
                    className={`an-pill-btn${heatmap ? ' is-active' : ''}`}
                    aria-pressed={heatmap}
                    onClick={() => setHeatmap(h => !h)}
                    title="Bars scaled to the highest Call or Put OI in the visible strikes"
                  >
                    <span>{heatmap ? 'Heatmap: On' : 'Heatmap: Off'}</span>
                  </button>
                </div>
              )}
            </div>

            {/* Option Chain Table with Opaque Sticky Headers */}
            {activeTab === 'table' && (
              <div className="an-oc-frame">
                <div className="an-oc-context" aria-label="Active option chain context">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <SymbolMark
                      symbol={snapshot.symbol}
                      kind={activeUnderlying?.kind ?? 'stock'}
                      exch={activeUnderlying?.exch}
                      variant="table"
                      showTitle={false}
                    />
                    <b>{snapshot.symbol}</b>
                    <span>{activeUnderlying?.exch ?? ''} · Spot <b>{spotDisplay}</b> · Expiry <b>{snapshot.expiry}</b> · Lot {snapshot.lot}</span>
                  </span>
                  <span className="an-muted">
                    ATM {snapshot.atmStrike ? fmtLevel(snapshot.atmStrike) : '—'}
                    {heatmap && ' · OI bars scaled to visible max OI (non-directional)'}
                    {' · Click row to inspect'}
                  </span>
                </div>
                <section className="an-oc-table-wrap" aria-label="Option chain table">
                  <table className="an-table">
                    <thead>
                      <tr className="is-group">
                        <th colSpan={sideColCount} className="is-ce-group">Calls (CE)</th>
                        <th className="is-strike-group">Strike</th>
                        <th colSpan={sideColCount} className="is-pe-group">Puts (PE)</th>
                      </tr>
                      <tr className="is-sub">
                        {cols.greeks && <><th>Δ</th><th>Γ</th><th>Θ</th><th>ν</th><th>ρ</th></>}
                        {cols.bidAsk && <><th>BidQty</th><th>Bid/Ask</th><th>AskQty</th></>}
                        {cols.avgPrice && <th>Avg</th>}
                        {cols.oi && <th>Call OI</th>}
                        {cols.chgOi && <><th>Chg OI</th><th>OI%</th></>}
                        {cols.vol && <th>Vol</th>}
                        {cols.iv && <th>IV</th>}
                        <th>Call LTP</th>
                        <th>Chg%</th>
                        <th className="is-strike-col">Price</th>
                        <th>Chg%</th>
                        <th>Put LTP</th>
                        {cols.iv && <th>IV</th>}
                        {cols.vol && <th>Vol</th>}
                        {cols.chgOi && <><th>OI%</th><th>Chg OI</th></>}
                        {cols.oi && <th>Put OI</th>}
                        {cols.avgPrice && <th>Avg</th>}
                        {cols.bidAsk && <><th>BidQty</th><th>Bid/Ask</th><th>AskQty</th></>}
                        {cols.greeks && <><th>Δ</th><th>Γ</th><th>Θ</th><th>ν</th><th>ρ</th></>}
                      </tr>
                    </thead>
                    <tbody>
                      {visibleRows.map(row => (
                        <tr
                          key={row.strike}
                          ref={row.isAtm ? atmRowRef : undefined}
                          tabIndex={0}
                          className={[row.isAtm ? 'is-atm' : '', selectedStrike === row.strike ? 'is-row-selected' : ''].filter(Boolean).join(' ')}
                          onClick={() => setSelectedStrike(prev => (prev === row.strike ? null : row.strike))}
                          onKeyDown={e => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedStrike(prev => (prev === row.strike ? null : row.strike));
                            }
                          }}
                          style={{ cursor: 'pointer' }}
                        >
                          {renderSideCells(row.call, 'CE', cols, heatmap, maxOiVisible, prefs.oiUnit)}
                          <td className="is-strike-col" title={row.isAtm ? 'At-the-money strike' : undefined}>
                            {fmtLevel(row.strike)}{row.isAtm ? ' ATM' : ''}
                          </td>
                          {renderSideCells(row.put, 'PE', cols, heatmap, maxOiVisible, prefs.oiUnit)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              </div>
            )}

            {/* Strike-Level Detail Drawer */}
            {selectedRow && (
              <section className="an-drawer" aria-label={`Strike ${fmtLevel(selectedRow.strike)} details`}>
                <div className="an-card__head">
                  <div>
                    <h3>
                      {snapshot.symbol} ({snapshot.expiry}) · Strike {fmtLevel(selectedRow.strike)}{' '}
                      ({selectedRow.isAtm ? 'ATM' : selectedRow.call?.moneyness === 'ITM' ? 'Call ITM / Put OTM' : 'Call OTM / Put ITM'})
                    </h3>
                    <span className="an-note">{greekBadge}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    {selectedRow.call?.ltp != null && selectedRow.call.ltp > 0 && (
                      <>
                        <Button size="S" intent="secondary" onClick={() => { addLeg('CE', 'BUY', selectedRow.strike, selectedRow.call!.ltp!); setActiveTab('payoff'); }}>+ Buy Call</Button>
                        <Button size="S" intent="secondary" onClick={() => { addLeg('CE', 'SELL', selectedRow.strike, selectedRow.call!.ltp!); setActiveTab('payoff'); }}>+ Sell Call</Button>
                      </>
                    )}
                    {selectedRow.put?.ltp != null && selectedRow.put.ltp > 0 && (
                      <>
                        <Button size="S" intent="secondary" onClick={() => { addLeg('PE', 'BUY', selectedRow.strike, selectedRow.put!.ltp!); setActiveTab('payoff'); }}>+ Buy Put</Button>
                        <Button size="S" intent="secondary" onClick={() => { addLeg('PE', 'SELL', selectedRow.strike, selectedRow.put!.ltp!); setActiveTab('payoff'); }}>+ Sell Put</Button>
                      </>
                    )}
                    <button
                      type="button"
                      className="an-pill-btn an-pill-btn--icon"
                      aria-label="Close strike detail"
                      onClick={() => setSelectedStrike(null)}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10, fontSize: 12.5 }}>
                  <div className="sec-metrics-strip">
                    <span>
                      <b>Call (CE):</b> LTP ₹{fmtPrice(selectedRow.call?.ltp)} · OI {fmtOiUnit(selectedRow.call?.oi, prefs.oiUnit)} · Vol {fmtOiUnit(selectedRow.call?.volume, prefs.oiUnit)} · IV {fmtIv(selectedRow.call?.iv)} · Δ {selectedRow.call?.delta?.toFixed(3) ?? '—'} · Θ {selectedRow.call?.theta?.toFixed(2) ?? '—'}
                    </span>
                  </div>
                  <div className="sec-metrics-strip">
                    <span>
                      <b>Put (PE):</b> LTP ₹{fmtPrice(selectedRow.put?.ltp)} · OI {fmtOiUnit(selectedRow.put?.oi, prefs.oiUnit)} · Vol {fmtOiUnit(selectedRow.put?.volume, prefs.oiUnit)} · IV {fmtIv(selectedRow.put?.iv)} · Δ {selectedRow.put?.delta?.toFixed(3) ?? '—'} · Θ {selectedRow.put?.theta?.toFixed(2) ?? '—'}
                    </span>
                  </div>
                </div>
              </section>
            )}

            {activeTab === 'charts' && (
              <section className="an-charts-grid" aria-label="Option chain charts">
                <OiBarChart chain={snapshot} oiUnit={prefs.oiUnit} />
                <OiChangeChart chain={snapshot} oiUnit={prefs.oiUnit} />
                <VolumeChart chain={snapshot} oiUnit={prefs.oiUnit} />
                <IvSmileChart chain={snapshot} oiUnit={prefs.oiUnit} />
                <PremiumChart chain={snapshot} oiUnit={prefs.oiUnit} />
                <MaxPainChart chain={snapshot} oiUnit={prefs.oiUnit} />
              </section>
            )}

            {activeTab === 'payoff' && (
              <section className="an-card" aria-label="Payoff calculator">
                <div className="an-card__head">
                  <div>
                    <h3>Option Payoff Calculator ({snapshot.symbol} · {snapshot.expiry} · Lot {snapshot.lot})</h3>
                    <span className="an-note">
                      Theoretical expiry payoff in ₹ (lots × lot size); excludes brokerage, STT &amp; statutory taxes.
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <Button
                      size="S"
                      intent="secondary"
                      disabled={atmCall == null || atmCall <= 0}
                      onClick={() => addLeg('CE', 'BUY', snapshot.atmStrike!, atmCall!)}
                    >
                      + Add Leg
                    </Button>
                    <Button size="S" intent="secondary" disabled={strategyLegs.length === 0} onClick={() => { setStrategyLegs([]); }}>
                      Clear Legs
                    </Button>
                  </div>
                </div>
                {hasInvalidLegs && (
                  <p className="an-down" style={{ margin: 0, fontSize: 12.5 }}>
                    Enter a positive strike, non-negative premium, and at least 1 lot for every leg to calculate payoff.
                  </p>
                )}
                {strategyLegs.map(leg => (
                  <div key={leg.id} className="an-payoff-row">
                    <SelectMenu<'BUY' | 'SELL'>
                      ariaLabel="Leg action"
                      value={leg.action}
                      onChange={action => setStrategyLegs(prev => prev.map(l => (l.id === leg.id ? { ...l, action } : l)))}
                      options={LEG_ACTION_OPTIONS}
                      minWidth={86}
                    />
                    <SelectMenu<'CE' | 'PE'>
                      ariaLabel="Leg side"
                      value={leg.side}
                      onChange={side => setStrategyLegs(prev => prev.map(l => (l.id === leg.id ? { ...l, side } : l)))}
                      options={LEG_SIDE_OPTIONS}
                      minWidth={106}
                    />
                    <label className="an-field">
                      Strike
                      <input
                        className="an-input"
                        type="number"
                        min="1"
                        step="any"
                        aria-label="Leg strike"
                        value={leg.strike}
                        style={{ width: 96 }}
                        onChange={e => setStrategyLegs(prev => prev.map(l => (l.id === leg.id ? { ...l, strike: Number(e.target.value) } : l)))}
                      />
                    </label>
                    <label className="an-field">
                      Premium
                      <input
                        className="an-input"
                        type="number"
                        min="0"
                        step="0.05"
                        aria-label="Leg premium"
                        value={leg.premium}
                        style={{ width: 88 }}
                        onChange={e => setStrategyLegs(prev => prev.map(l => (l.id === leg.id ? { ...l, premium: Number(e.target.value) } : l)))}
                      />
                    </label>
                    <label className="an-field">
                      Lots
                      <input
                        className="an-input"
                        type="number"
                        min="1"
                        aria-label="Leg lots"
                        value={leg.lots}
                        style={{ width: 68 }}
                        onChange={e => setStrategyLegs(prev => prev.map(l => (l.id === leg.id ? { ...l, lots: Math.max(1, Math.round(Number(e.target.value) || 1)) } : l)))}
                      />
                    </label>
                    <Button size="S" intent="secondary" onClick={() => setStrategyLegs(prev => prev.filter(l => l.id !== leg.id))}>
                      Remove
                    </Button>
                  </div>
                ))}
                <PayoffChart legs={strategyLegs} spot={snapshot.spot} lotSize={snapshot.lot} oiUnit={prefs.oiUnit} />
              </section>
            )}
          </div>
        )}
      </PageContainer>
    </WorkspaceLayout>
  );
}

function renderSideCells(leg: EnrichedLeg | null, side: 'CE' | 'PE', cols: ColVisibility, heatmap: boolean, maxOi: number, oiUnit: 'lakh' | 'compact') {
  const itmCls = leg?.moneyness === 'ITM' ? 'is-itm' : '';
  const oiPct = leg?.oi != null && maxOi > 0 ? Math.min(100, (leg.oi / maxOi) * 100) : 0;
  const chgCls = leg?.changePct != null ? (leg.changePct > 0.0049 ? 'an-up' : leg.changePct < -0.0049 ? 'an-down' : '') : '';
  const ltpBlock = (
    <>
      <td className={itmCls}>{leg ? fmtPrice(leg.ltp) : '—'}</td>
      <td className={`${itmCls} ${chgCls}`}>{fmtSignedPct(leg?.changePct, 1)}</td>
    </>
  );
  const oiBlock = cols.oi ? (
    <td className={`${itmCls} an-oi-cell`}>
      {heatmap && leg?.oi != null && leg.oi > 0 && <span className={`an-oi-bar ${side === 'CE' ? 'is-call' : 'is-put'}`} style={{ width: `${oiPct}%` }} />}
      <span className="an-oi-cell__val">{leg ? fmtOiUnit(leg.oi, oiUnit) : '—'}</span>
    </td>
  ) : null;
  const chgOiBlock = cols.chgOi ? (
    <>
      <td className={itmCls}>{leg?.oiChange != null ? fmtOiUnit(leg.oiChange, oiUnit) : '—'}</td>
      <td className={itmCls}>{fmtSignedPct(leg?.oiChangePct, 1)}</td>
    </>
  ) : null;
  const volBlock = cols.vol ? <td className={itmCls}>{leg ? fmtOiUnit(leg.volume, oiUnit) : '—'}</td> : null;
  const ivBlock = cols.iv ? <td className={itmCls}>{fmtIv(leg?.iv)}</td> : null;
  const avgBlock = cols.avgPrice ? <td className={itmCls}>{leg ? fmtPrice(leg.avgPrice) : '—'}</td> : null;
  const bidAskBlock = cols.bidAsk ? (
    <>
      <td className={itmCls}>{leg ? fmtOiUnit(leg.bidQty, oiUnit) : '—'}</td>
      <td className={itmCls}>{leg ? `${fmtPrice(leg.bid)}/${fmtPrice(leg.ask)}` : '—'}</td>
      <td className={itmCls}>{leg ? fmtOiUnit(leg.askQty, oiUnit) : '—'}</td>
    </>
  ) : null;
  const greeksBlock = cols.greeks ? (
    <>
      <td className={itmCls}>{leg?.delta != null ? leg.delta.toFixed(2) : '—'}</td>
      <td className={itmCls}>{leg?.gamma != null ? leg.gamma.toFixed(4) : '—'}</td>
      <td className={itmCls}>{leg?.theta != null ? leg.theta.toFixed(1) : '—'}</td>
      <td className={itmCls}>{leg?.vega != null ? leg.vega.toFixed(2) : '—'}</td>
      <td className={itmCls}>{leg?.rho != null ? leg.rho.toFixed(2) : '—'}</td>
    </>
  ) : null;

  if (side === 'CE') {
    return (
      <>
        {greeksBlock}
        {bidAskBlock}
        {avgBlock}
        {oiBlock}
        {chgOiBlock}
        {volBlock}
        {ivBlock}
        {ltpBlock}
      </>
    );
  }
  return (
    <>
      <td className={`${itmCls} ${chgCls}`}>{fmtSignedPct(leg?.changePct, 1)}</td>
      <td className={itmCls}>{leg ? fmtPrice(leg.ltp) : '—'}</td>
      {ivBlock}
      {volBlock}
      {cols.chgOi && (
        <>
          <td className={itmCls}>{fmtSignedPct(leg?.oiChangePct, 1)}</td>
          <td className={itmCls}>{leg?.oiChange != null ? fmtOiUnit(leg.oiChange, oiUnit) : '—'}</td>
        </>
      )}
      {oiBlock}
      {avgBlock}
      {bidAskBlock}
      {greeksBlock}
    </>
  );
}
