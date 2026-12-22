import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowCounterClockwise, Check } from '@phosphor-icons/react';
import { PageContainer, WorkspaceLayout } from '@/components/layout/WorkspaceLayout';
import { Button } from '@/components/ui/Button';
import { CapsuleSegmented } from '@/components/ui/CapsuleSegmented';
import { SearchableSymbolSelect } from '@/components/ui/SearchableSymbolSelect';
import type { ExchangeFilter, InstrumentGroup } from '@/domain/instrumentFilters';
import { resetPreferences, updatePreferences, usePreferences } from '@/services/preferences';
import type { Underlying } from '@/services/underlyings';

interface SettingsPageProps {
  universe: Underlying[];
}

function readLocalStorageKeys(): string[] {
  try {
    return Object.keys(localStorage).filter(k => k.startsWith('wb:') || k.startsWith('orderFlow:') || k.startsWith('mf-')).sort();
  } catch {
    return [];
  }
}

export function SettingsPage({ universe }: SettingsPageProps) {
  const prefs = usePreferences();
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const localKeys = readLocalStorageKeys();

  const supportedInstruments = useMemo(
    () => universe.filter(u => u.supported !== false),
    [universe],
  );

  const isDefaultSymbolAvailable = useMemo(
    () => supportedInstruments.length === 0 || supportedInstruments.some(u => u.symbol === prefs.defaultSymbol),
    [supportedInstruments, prefs.defaultSymbol],
  );

  const notify = (msg: string) => {
    setConfirmReset(false);
    setSavedNotice(msg);
  };

  const handleConfirmReset = () => {
    resetPreferences();
    setConfirmReset(false);
    setSavedNotice('Preferences restored to defaults');
  };

  return (
    <WorkspaceLayout
      title="Settings"
      description="Customize table density, number notation, and default workspace filters."
    >
      <PageContainer variant="readable">
        <div className="set-page">
          {/* Top Aligned 2-Column Preference Sections */}
          <div className="set-grid">
            <section className="set-card" aria-label="Display Preferences">
              <div className="set-card__head">
                <h2>Display Preferences</h2>
                {savedNotice && (
                  <span className="set-saved-pill" role="status">
                    <Check size={12} weight="bold" aria-hidden="true" />
                    <span>Saved locally</span>
                  </span>
                )}
              </div>

              <div className="set-field">
                <span className="set-field__label">Table Density</span>
                <p className="set-field__desc">Controls row padding across Option Chain, Futures, Sectors, and Open Interest tables.</p>
                <div className="mf-capsule-scroll">
                  <CapsuleSegmented<'comfortable' | 'compact'>
                    ariaLabel="Table density"
                    groupId="set-density"
                    size="page"
                    value={prefs.compactTables ? 'compact' : 'comfortable'}
                    onChange={v => {
                      updatePreferences({ compactTables: v === 'compact' });
                      notify('Table density saved');
                    }}
                    options={[
                      { value: 'comfortable', label: 'Comfortable' },
                      { value: 'compact', label: 'Compact' },
                    ]}
                  />
                </div>
              </div>

              <div className="set-field">
                <span className="set-field__label">Number Format</span>
                <p className="set-field__desc">Changes display units only; underlying Open Interest and volume values stay identical.</p>
                <div className="mf-capsule-scroll">
                  <CapsuleSegmented<'lakh' | 'compact'>
                    ariaLabel="Number format"
                    groupId="set-unit"
                    size="page"
                    value={prefs.oiUnit}
                    onChange={oiUnit => {
                      updatePreferences({ oiUnit });
                      notify('Number format saved');
                    }}
                    options={[
                      { value: 'lakh', label: 'Indian (Lakh / Crore)' },
                      { value: 'compact', label: 'Compact (K / M)' },
                    ]}
                  />
                </div>
              </div>
            </section>

            <section className="set-card" aria-label="Default Market Preferences">
              <div className="set-card__head">
                <h2>Default Market Preferences</h2>
              </div>
              <p className="set-field__desc">
                Applied when initially opening Option Chain, Futures, Sectors, or Open Interest without an active page selection or link parameter.
              </p>

              <div className="set-field" style={{ justifyItems: 'stretch' }}>
                <span className="set-field__label">Default Instrument</span>
                <SearchableSymbolSelect
                  value={prefs.defaultSymbol}
                  instruments={supportedInstruments.length ? supportedInstruments : [{ symbol: 'NIFTY', name: 'Nifty 50', apiKey: 'NSE:NIFTY50', lot: 65, kind: 'index', exch: 'NSE', supported: true }]}
                  ariaLabel="Default instrument"
                  onChange={sym => {
                    updatePreferences({ defaultSymbol: sym });
                    notify(`Default instrument set to ${sym}`);
                  }}
                />
                {!isDefaultSymbolAvailable && (
                  <p className="set-field__desc" style={{ color: 'var(--warn)' }}>
                    Saved default <b>{prefs.defaultSymbol}</b> is not available on the current provider. Choose a supported instrument above.
                  </p>
                )}
              </div>

              <div className="set-field">
                <span className="set-field__label">Default Exchange</span>
                <div className="mf-capsule-scroll">
                  <CapsuleSegmented<ExchangeFilter>
                    ariaLabel="Default exchange"
                    groupId="set-exch"
                    size="page"
                    value={prefs.defaultExchange}
                    onChange={defaultExchange => {
                      updatePreferences({ defaultExchange });
                      notify('Default exchange saved');
                    }}
                    options={[
                      { value: 'ALL', label: 'All F&O' },
                      { value: 'NSE', label: 'NSE F&O' },
                      { value: 'BSE', label: 'BSE F&O' },
                    ]}
                  />
                </div>
              </div>

              <div className="set-field">
                <span className="set-field__label">Default Asset Category</span>
                <p className="set-field__desc">Index derivatives (e.g. NIFTY) and Nifty 50 constituent stocks remain separate categories.</p>
                <div className="mf-capsule-scroll">
                  <CapsuleSegmented<InstrumentGroup>
                    ariaLabel="Default asset category"
                    groupId="set-grp"
                    size="page"
                    value={prefs.defaultGroup}
                    onChange={defaultGroup => {
                      updatePreferences({ defaultGroup });
                      notify('Default asset category saved');
                    }}
                    options={[
                      { value: 'all', label: 'All F&O' },
                      { value: 'indices', label: 'Indices' },
                      { value: 'stocks', label: 'Stocks' },
                      { value: 'nifty50', label: 'Nifty 50 Stocks' },
                    ]}
                  />
                </div>
              </div>

              <div className="set-field">
                <span className="set-field__label">Default Timeframe</span>
                <div className="mf-capsule-scroll">
                  <CapsuleSegmented<'day' | '1h' | '15m'>
                    ariaLabel="Default timeframe"
                    groupId="set-win"
                    size="page"
                    value={prefs.defaultTimeframe}
                    onChange={defaultTimeframe => {
                      updatePreferences({ defaultTimeframe });
                      notify('Default timeframe saved');
                    }}
                    options={[
                      { value: 'day', label: 'Day' },
                      { value: '1h', label: '1h' },
                      { value: '15m', label: '15m' },
                    ]}
                  />
                </div>
              </div>

              <div className="set-field">
                <span className="set-field__label">Option Chain Refresh</span>
                <p className="set-field__desc">Automatic mode refreshes Option Chain every 60 seconds during NSE/BSE session hours.</p>
                <div className="mf-capsule-scroll">
                  <CapsuleSegmented<'auto' | 'manual'>
                    ariaLabel="Option Chain refresh mode"
                    groupId="set-refresh"
                    size="page"
                    value={prefs.autoRefresh ? 'auto' : 'manual'}
                    onChange={v => {
                      updatePreferences({ autoRefresh: v === 'auto' });
                      notify('Refresh preference saved');
                    }}
                    options={[
                      { value: 'auto', label: 'Automatic during market hours' },
                      { value: 'manual', label: 'Manual only' },
                    ]}
                  />
                </div>
              </div>
            </section>
          </div>

          {/* Separate Shared-Width Local Storage & Reset Section Below */}
          <section className="set-card" aria-label="Local Storage and Reset">
            <div className="set-card__head">
              <h2>Local Storage &amp; Reset</h2>
              {!confirmReset && (
                <Button size="S" intent="secondary" onClick={() => setConfirmReset(true)}>
                  <ArrowCounterClockwise size={16} aria-hidden="true" />
                  <span>Reset Preferences</span>
                </Button>
              )}
            </div>

            <div className="set-storage-list">
              <p><b>Display &amp; default preferences:</b> Stored locally in this browser. Restored to defaults when you reset preferences.</p>
              <p><b>Saved API configuration:</b> Stored separately on your computer and managed under <Link to="/setup">API Connection</Link>. Resetting preferences never deletes credentials.</p>
              <p><b>Market &amp; logo caches:</b> Stored locally in the server data directory to avoid repeated network downloads. Never affected by resetting preferences.</p>
            </div>

            {confirmReset && (
              <div className="api-confirm-row" role="alertdialog" aria-label="Confirm preferences reset">
                <span>Restore all display and default market preferences? Saved API credentials and caches will not be deleted.</span>
                <Button size="S" intent="primary" onClick={handleConfirmReset}>Confirm Reset</Button>
                <Button size="S" intent="secondary" onClick={() => setConfirmReset(false)}>Cancel</Button>
              </div>
            )}

            <details style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Technical browser storage keys ({localKeys.length})</summary>
              <p style={{ margin: '6px 0 0', lineHeight: 1.5 }}>
                {localKeys.length ? localKeys.join(', ') : 'Using built-in defaults (no custom keys stored)'}
              </p>
            </details>
          </section>
        </div>
      </PageContainer>
    </WorkspaceLayout>
  );
}
