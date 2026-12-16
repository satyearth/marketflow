import { useEffect, useMemo, useState } from 'react';
import { PageContainer, Toolbar, WorkspaceLayout } from '@/components/layout/WorkspaceLayout';
import { Button } from '@/components/ui/Button';
import { CapsuleSegmented } from '@/components/ui/CapsuleSegmented';
import { filterInstruments, type ExchangeFilter } from '@/domain/instrumentFilters';
import { usePreferences } from '@/services/preferences';
import type { Underlying } from '@/services/underlyings';
import { MarketFlowWorkspace } from './MarketFlowWorkspace';
import { DEFAULT_FLOW_SETTINGS, type FlowScope, type FlowSettings, type FlowWindow } from './marketFlowModel';
import { inUniverse, loadUniverse, saveUniverse, type FlowUniverse } from './nifty50';
import { useMarketFlow } from './useMarketFlow';

import './market-flow.css';

interface MarketFlowPageProps {
  universe: Underlying[];
}

const UNIVERSES: Array<{ value: FlowUniverse; label: string; title: string }> = [
  { value: 'nifty50', label: 'Nifty 50', title: 'Nifty 50 constituent stocks (+ NIFTY index benchmark when All is selected)' },
  { value: 'fno', label: 'All F&O', title: 'Every eligible F&O stock and index from the active provider' },
];

const WINDOWS: Array<{ value: FlowWindow; label: string; title: string }> = [
  { value: 'day', label: 'Day', title: 'Move since the previous close' },
  { value: '1h', label: '1h', title: 'Move over the last hour' },
  { value: '15m', label: '15m', title: 'Move over the last 15 minutes' },
];

const SCOPES: Array<{ value: FlowScope; label: string; title: string }> = [
  { value: 'all', label: 'All', title: 'Both stocks and indices' },
  { value: 'stocks', label: 'Stocks', title: 'Individual F&O stocks only' },
  { value: 'indices', label: 'Indices', title: 'Index futures and options only' },
];

const EXCHANGES: Array<{ value: ExchangeFilter; label: string }> = [
  { value: 'ALL', label: 'All Exchanges' },
  { value: 'NSE', label: 'NSE' },
  { value: 'BSE', label: 'BSE' },
];

const WIN_KEY = 'orderFlow:window:v1';
const SCOPE_KEY = 'orderFlow:scope:v1';

function loadWindow(fallback: FlowWindow): FlowWindow {
  try {
    const v = localStorage.getItem(WIN_KEY);
    return v === 'day' || v === '1h' || v === '15m' ? v : fallback;
  } catch { return fallback; }
}

function loadScope(fallback: FlowScope): FlowScope {
  try {
    const v = localStorage.getItem(SCOPE_KEY);
    return v === 'all' || v === 'stocks' || v === 'indices' ? v : fallback;
  } catch { return fallback; }
}

export function MarketFlowPage({ universe }: MarketFlowPageProps) {
  const prefs = usePreferences();
  const [viewMode, setViewMode] = useState<'flow' | 'table'>('flow');
  const [universeScope, setUniverseScope] = useState<FlowUniverse>(loadUniverse);
  const [win, setWin] = useState<FlowWindow>(() => loadWindow(prefs.defaultTimeframe));
  const [assetScope, setAssetScope] = useState<FlowScope>(() => loadScope(
    prefs.defaultGroup === 'indices' ? 'indices' : prefs.defaultGroup === 'stocks' || prefs.defaultGroup === 'nifty50' ? 'stocks' : 'all',
  ));
  const [exchange, setExchange] = useState<ExchangeFilter>(prefs.defaultExchange);

  useEffect(() => { saveUniverse(universeScope); }, [universeScope]);
  useEffect(() => { try { localStorage.setItem(WIN_KEY, win); } catch { /* ignore */ } }, [win]);
  useEffect(() => { try { localStorage.setItem(SCOPE_KEY, assetScope); } catch { /* ignore */ } }, [assetScope]);

  const handleScopeChange = (next: FlowScope) => {
    setAssetScope(next);
    // Avoid contradictory state (Indices only has index derivatives, not Nifty 50 constituent stocks)
    if (next === 'indices' && universeScope === 'nifty50') {
      setUniverseScope('fno');
    }
  };

  const resetFilters = () => {
    setWin(prefs.defaultTimeframe);
    setAssetScope('all');
    setExchange('ALL');
    setUniverseScope('fno');
  };

  const activeTopFilterCount = [
    win !== 'day',
    assetScope !== 'all',
    assetScope !== 'indices' && universeScope !== 'fno',
    exchange !== 'ALL',
  ].filter(Boolean).length;

  const universeOptions = useMemo(
    () => UNIVERSES.map(u => ({
      ...u,
      disabled: assetScope === 'indices' && u.value === 'nifty50',
      title: assetScope === 'indices' && u.value === 'nifty50'
        ? 'Stock-only filter; disabled while Indices is selected'
        : u.title,
    })),
    [assetScope],
  );

  const settings: FlowSettings = useMemo(
    () => ({ ...DEFAULT_FLOW_SETTINGS, window: win, scope: assetScope }),
    [win, assetScope],
  );
  const shown = useMemo(() => {
    const byExch = exchange === 'ALL'
      ? universe
      : filterInstruments(universe, { exchange, group: 'all', sector: 'all', onlySupported: true });
    return byExch.filter(item => inUniverse(item.symbol, universeScope));
  }, [universe, exchange, universeScope]);

  const { flow, market, loading, error, provider, connectionState, futuresRead, futuresTotal, rescan } = useMarketFlow(shown, settings);

  return (
    <WorkspaceLayout
      title="Market Flow"
      description="Intraday futures trajectories, OI build-up, ranked movers, and option levels."
      actions={
        <CapsuleSegmented<'flow' | 'table'>
          size="page"
          ariaLabel="Market Flow display mode"
          groupId="mf-view-mode"
          value={viewMode}
          onChange={setViewMode}
          options={[
            { value: 'flow', label: 'Flow View' },
            { value: 'table', label: 'Table View' },
          ]}
        />
      }
    >
      <PageContainer variant="analytical">
        <div className="ui-flow mf-page-stack" data-window={win} data-universe={universeScope}>
          <Toolbar
            ariaLabel="Market flow controls"
            className="mf-primary-toolbar"
            right={activeTopFilterCount > 0 ? (
              <>
                <span className="wb-badge is-accent">{activeTopFilterCount} active</span>
                <Button size="S" intent="secondary" onClick={resetFilters}>
                  Reset Filters
                </Button>
              </>
            ) : undefined}
          >
            <div className="mf-capsule-scroll">
              <CapsuleSegmented size="page" options={WINDOWS} value={win} onChange={setWin} ariaLabel="Timeframe" groupId="flow-window" />
            </div>
            <div className="mf-capsule-scroll">
              <CapsuleSegmented size="page" options={SCOPES} value={assetScope} onChange={handleScopeChange} ariaLabel="Asset class" groupId="flow-scope" />
            </div>
            <div className="mf-capsule-scroll">
              <CapsuleSegmented
                size="page"
                options={universeOptions}
                value={assetScope === 'indices' ? 'fno' : universeScope}
                onChange={v => {
                  setUniverseScope(v);
                  if (v === 'nifty50' && assetScope === 'indices') setAssetScope('stocks');
                }}
                ariaLabel="Underlyings"
                groupId="flow-universe"
              />
            </div>
            <div className="mf-capsule-scroll">
              <CapsuleSegmented size="page" options={EXCHANGES} value={exchange} onChange={setExchange} ariaLabel="Exchange filter" groupId="flow-exchange" />
            </div>
          </Toolbar>

          <MarketFlowWorkspace
            flow={flow}
            at={market?.at ?? null}
            loading={loading}
            error={error}
            provider={provider}
            connectionState={connectionState}
            futuresRead={futuresRead}
            futuresTotal={futuresTotal}
            onRescan={rescan}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            universeScope={assetScope === 'indices' ? 'fno' : universeScope}
            assetScope={assetScope}
            onResetFilters={resetFilters}
          />
        </div>
      </PageContainer>
    </WorkspaceLayout>
  );
}
