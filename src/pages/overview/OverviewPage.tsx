import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowsClockwise } from '@phosphor-icons/react';
import { PageContainer, WorkspaceLayout } from '@/components/layout/WorkspaceLayout';
import { ActionLink } from '@/components/ui/ActionLink';
import { Button } from '@/components/ui/Button';
import { SymbolMark } from '@/components/ui/SymbolMark';
import { getEligibleIndices } from '@/domain/instrumentFilters';
import { usePreferences } from '@/services/preferences';
import type { Underlying } from '@/services/underlyings';
import { fmtOiUnit, fmtQuote, fmtSignedPct } from '@/domain/formatters';
import { clockOf, DEFAULT_FLOW_SETTINGS } from '@/pages/market-flow/marketFlowModel';
import { useMarketFlow } from '@/pages/market-flow/useMarketFlow';
import { oiLeaders, sectorOiBreakdown, summarizeOiBreadth } from '@/pages/open-interest/oiAnalyticsModel';
import { buildUpWord } from '@/domain/scannerWords';

interface OverviewPageProps {
  universe: Underlying[];
}

function fmtSignedOiUnit(value: number, unit: 'lakh' | 'compact'): string {
  if (!Number.isFinite(value)) return '—';
  const body = fmtOiUnit(Math.abs(value), unit);
  if (body === '0') return '0';
  return `${value > 0 ? '+' : '−'}${body}`;
}

export function OverviewPage({ universe }: OverviewPageProps) {
  const prefs = usePreferences();
  const supported = useMemo(() => universe.filter(u => u.supported !== false), [universe]);
  const { flow, market, loading, error, provider, futuresRead, futuresTotal, rescan } = useMarketFlow(supported, DEFAULT_FLOW_SETTINGS);

  const indices = useMemo(() => getEligibleIndices(universe), [universe]);
  const flowBySym = useMemo(() => new Map((flow?.stocks ?? []).map(s => [s.symbol, s])), [flow]);
  const breadth = useMemo(() => (flow ? summarizeOiBreadth(flow.stocks) : null), [flow]);
  const leaders = useMemo(() => (flow ? oiLeaders(flow.stocks, 5) : null), [flow]);

  const sectors = useMemo(() => {
    if (!flow) return [];
    const equitySectors = sectorOiBreakdown(flow).filter(s => s.id !== 'index' && s.medianPricePct != null);
    if (equitySectors.length <= 8) return equitySectors;
    // Show top 4 leading and bottom 4 lagging sectors on one sorted descending list
    const top4 = equitySectors.slice(0, 4);
    const bot4 = equitySectors.slice(-4);
    return [...top4, ...bot4];
  }, [flow]);
  const maxSecAbs = useMemo(() => Math.max(0.5, ...sectors.map(s => Math.abs(s.medianPricePct ?? 0))), [sectors]);

  const upCount = flow?.bullish.length ?? 0;
  const downCount = flow?.bearish.length ?? 0;
  const flatCount = flow?.rangebound.length ?? 0;
  const unreadCount = flow?.unread.length ?? 0;
  const measuredTotal = upCount + downCount + flatCount;
  const denom = Math.max(1, measuredTotal);
  const pct1 = (count: number) => `${((count / denom) * 100).toFixed(1)}%`;

  return (
    <WorkspaceLayout
      title="Overview"
      description="Indian index & stock derivatives at a glance."
      actions={
        <Button
          size="S"
          intent="secondary"
          leadingIcon={<ArrowsClockwise size={16} aria-hidden="true" />}
          onClick={rescan}
          disabled={loading}
        >
          {loading ? 'Updating…' : 'Refresh'}
        </Button>
      }
    >
      <PageContainer variant="analytical">
      {error && (
        <div className="wb-panel" role="alert">
          <p className="an-down" style={{ margin: 0 }}>{error}</p>
        </div>
      )}

      {/* Row 1: Market Direction Breadth & Futures Open Interest Build-up */}
      <section className="wb-grid-2" aria-label="Market breadth and build-up summary">
        <div className="wb-panel">
          <div className="wb-panel__head">
            <h2>Market Direction Breadth</h2>
            <ActionLink to="/market-flow">Open Market Flow</ActionLink>
          </div>
          {!flow ? (
            <div className="wb-skeleton" style={{ height: 96 }} />
          ) : (
            <>
              <div className="wb-meter" aria-label={`Bullish ${upCount}, Rangebound ${flatCount}, Bearish ${downCount}`}>
                <div className="wb-meter__up" style={{ width: `${(upCount / denom) * 100}%` }} />
                <div className="wb-meter__flat" style={{ width: `${(flatCount / denom) * 100}%` }} />
                <div className="wb-meter__down" style={{ width: `${(downCount / denom) * 100}%` }} />
              </div>
              <div className="ov-breadth-rows">
                <div className="ov-breadth-item">
                  <small>Bullish (&ge; +{flow.floorPct}%)</small>
                  <div className="ov-breadth-val">
                    <b className="an-up">{upCount}</b>
                    <span>{pct1(upCount)}</span>
                  </div>
                </div>
                <div className="ov-breadth-item">
                  <small>Rangebound (&plusmn;{flow.floorPct}%)</small>
                  <div className="ov-breadth-val">
                    <b>{flatCount}</b>
                    <span>{pct1(flatCount)}</span>
                  </div>
                </div>
                <div className="ov-breadth-item">
                  <small>Bearish (&le; &minus;{flow.floorPct}%)</small>
                  <div className="ov-breadth-val">
                    <b className="an-down">{downCount}</b>
                    <span>{pct1(downCount)}</span>
                  </div>
                </div>
              </div>
            </>
          )}
          <div className="ov-meta-footer">
            <span>
              {market?.date ? `Session ${market.date} · Day` : 'Syncing market…'}
              {flow ? ` · Covered ${measuredTotal}/${upCount + downCount + flatCount + unreadCount}` : ''}
              {unreadCount > 0 ? ` · Unread ${unreadCount}` : ''}
            </span>
            <span>
              {market?.at ? `Updated ${clockOf(market.at)} IST` : (provider?.label ?? '')}
            </span>
          </div>
        </div>

        <div className="wb-panel">
          <div className="wb-panel__head">
            <h2>Futures Open Interest Build-up</h2>
            <ActionLink to="/open-interest">OI Analytics</ActionLink>
          </div>
          {!breadth ? (
            <div className="wb-skeleton" style={{ height: 96 }} />
          ) : (
            <>
              <div className="ov-buildup-matrix">
                <div className="ov-buildup-cell">
                  <div className="ov-buildup-meta">
                    <strong>Long Build-up</strong>
                    <span>Price &uarr; · OI &uarr;</span>
                  </div>
                  <b className="ov-buildup-num an-up">{breadth.longBuild}</b>
                </div>
                <div className="ov-buildup-cell">
                  <div className="ov-buildup-meta">
                    <strong>Short Build-up</strong>
                    <span>Price &darr; · OI &uarr;</span>
                  </div>
                  <b className="ov-buildup-num an-down">{breadth.shortBuild}</b>
                </div>
                <div className="ov-buildup-cell">
                  <div className="ov-buildup-meta">
                    <strong>Short Covering</strong>
                    <span>Price &uarr; · OI &darr;</span>
                  </div>
                  <b className="ov-buildup-num an-up">{breadth.shortCover}</b>
                </div>
                <div className="ov-buildup-cell">
                  <div className="ov-buildup-meta">
                    <strong>Long Unwinding</strong>
                    <span>Price &darr; · OI &darr;</span>
                  </div>
                  <b className="ov-buildup-num an-down">{breadth.longUnwind}</b>
                </div>
              </div>
              <div className="ov-meta-footer">
                <span>
                  Futures synced {futuresRead}/{futuresTotal} · Reconciled {breadth.total} instruments
                </span>
                {(breadth.neutral > 0 || breadth.insufficient > 0) && (
                  <span>
                    Neutral {breadth.neutral} · Insufficient {breadth.insufficient}
                  </span>
                )}
              </div>
            </>
          )}
        </div>
      </section>

      {/* Row 2: Major Index Derivatives */}
      <section className="wb-panel" aria-label="Major index derivatives">
        <div className="wb-panel__head">
          <h2>Major Index Derivatives</h2>
          <ActionLink to={`/option-chain?symbol=${encodeURIComponent(prefs.defaultSymbol || 'NIFTY')}`}>
            Option Chain
          </ActionLink>
        </div>
        {indices.length === 0 ? (
          <div className="wb-skeleton" aria-busy="true" />
        ) : (
          <div className="ov-index-grid">
            {indices.map(idx => {
              const row = flowBySym.get(idx.symbol);
              const unsupported = idx.supported === false;
              const chg = row?.changePct;
              const cls = chg != null && chg > 0 ? 'an-up' : chg != null && chg < 0 ? 'an-down' : 'an-muted';
              return (
                <article key={idx.symbol} className="ov-index-card">
                  <div className="ov-index-card__row ov-index-card__row--head">
                    <span className="ov-index-card__identity">
                      <SymbolMark symbol={idx.symbol} kind="index" exch={idx.exch} variant="card" showTitle={false} />
                      <strong className="ov-index-card__sym" title={idx.name}>{idx.symbol}</strong>
                    </span>
                    <span className="ov-index-card__lot">{idx.exch} · Lot {idx.lot}</span>
                  </div>
                  {unsupported ? (
                    <span className="an-note">Unsupported on active provider</span>
                  ) : row ? (
                    <>
                      <div className="ov-index-card__row">
                        <span className="num ov-index-card__price" title="Index level in points">
                          {fmtQuote(row.spot, 'index').replace(' pts', '')} <small style={{ fontSize: 11, fontWeight: 500, color: 'var(--text-subtle)' }}>pts</small>
                        </span>
                        <span className={`num ov-index-card__chg ${cls}`}>
                          {fmtSignedPct(chg, 2)}
                        </span>
                      </div>
                      <div className="ov-index-card__row ov-index-card__sub">
                        <span className="num">PCR {row.options.pcr != null ? row.options.pcr.toFixed(2) : '—'}</span>
                        <span>{row.buildUp ? buildUpWord(row.buildUp) : 'Pending futures'}</span>
                      </div>
                    </>
                  ) : (
                    <span className="an-note">{loading ? 'Loading…' : 'Unavailable'}</span>
                  )}
                  <div className="ov-index-card__foot">
                    <ActionLink to={`/option-chain?symbol=${encodeURIComponent(idx.symbol)}`} compact>Chain</ActionLink>
                    <ActionLink to={`/futures?symbol=${encodeURIComponent(idx.symbol)}`} compact>Futures</ActionLink>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Row 3: Top Price & OI Leaders + Sector Median Performance */}
      {leaders && (
        <section className="wb-grid-2" aria-label="Price and OI leaders">
          <div className="wb-panel">
            <div className="wb-panel__head">
              <h2>Top Price &amp; OI Leaders</h2>
              <ActionLink to="/futures">Futures Scanner</ActionLink>
            </div>
            <div className="ov-leaders-cols">
              <div>
                <span className="ov-leader-head an-up">Price Gainers</span>
                <div className="ov-leader-list">
                  {leaders.priceGainers.map(s => (
                    <div key={s.symbol} className="ov-leader-row">
                      <Link to={`/option-chain?symbol=${encodeURIComponent(s.symbol)}`} className="ov-leader-sym">
                        <SymbolMark symbol={s.symbol} kind={s.kind} exch={s.exch} variant="table" showTitle={false} />
                        <span>{s.symbol}</span>
                      </Link>
                      <span className="num an-up" style={{ fontWeight: 600 }}>{fmtSignedPct(s.changePct, 2)}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <span className="ov-leader-head an-down">Price Losers</span>
                <div className="ov-leader-list">
                  {leaders.priceLosers.map(s => (
                    <div key={s.symbol} className="ov-leader-row">
                      <Link to={`/option-chain?symbol=${encodeURIComponent(s.symbol)}`} className="ov-leader-sym">
                        <SymbolMark symbol={s.symbol} kind={s.kind} exch={s.exch} variant="table" showTitle={false} />
                        <span>{s.symbol}</span>
                      </Link>
                      <span className="num an-down" style={{ fontWeight: 600 }}>{fmtSignedPct(s.changePct, 2)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="ov-leaders-cols" style={{ paddingTop: 10, borderTop: '1px solid var(--hairline)' }}>
              <div>
                <span className="ov-leader-head an-muted">Highest OI Additions (Total OI · &Delta;OI)</span>
                <div className="ov-leader-list">
                  {leaders.oiGainers.slice(0, 3).map(s => (
                    <div key={s.symbol} className="ov-leader-row">
                      <Link to={`/option-chain?symbol=${encodeURIComponent(s.symbol)}`} className="ov-leader-sym">
                        <SymbolMark symbol={s.symbol} kind={s.kind} exch={s.exch} variant="table" showTitle={false} />
                        <span>{s.symbol}</span>
                      </Link>
                      <span className="ov-oi-meta">
                        <span style={{ color: 'var(--text-muted)' }}>{s.fut ? fmtOiUnit(s.fut.oi, prefs.oiUnit) : '—'}</span>
                        <b style={{ color: 'var(--text)', fontWeight: 600 }}>
                          {s.fut?.oiChange != null && Number.isFinite(s.fut.oiChange) ? `${fmtSignedOiUnit(s.fut.oiChange, prefs.oiUnit)} ` : ''}
                          ({fmtSignedPct(s.oiChangePct, 1)})
                        </b>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <span className="ov-leader-head an-muted">Highest OI Reductions (Total OI · &Delta;OI)</span>
                <div className="ov-leader-list">
                  {leaders.oiLosers.slice(0, 3).map(s => (
                    <div key={s.symbol} className="ov-leader-row">
                      <Link to={`/option-chain?symbol=${encodeURIComponent(s.symbol)}`} className="ov-leader-sym">
                        <SymbolMark symbol={s.symbol} kind={s.kind} exch={s.exch} variant="table" showTitle={false} />
                        <span>{s.symbol}</span>
                      </Link>
                      <span className="ov-oi-meta">
                        <span style={{ color: 'var(--text-muted)' }}>{s.fut ? fmtOiUnit(s.fut.oi, prefs.oiUnit) : '—'}</span>
                        <b style={{ color: 'var(--text)', fontWeight: 600 }}>
                          {s.fut?.oiChange != null && Number.isFinite(s.fut.oiChange) ? `${fmtSignedOiUnit(s.fut.oiChange, prefs.oiUnit)} ` : ''}
                          ({fmtSignedPct(s.oiChangePct, 1)})
                        </b>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="wb-panel">
            <div className="wb-panel__head">
              <h2>Sector Median Performance</h2>
              <ActionLink to="/sectors">All Sectors</ActionLink>
            </div>
            <p className="an-note">
              Median Day return across F&amp;O stock constituents (top 4 leading &amp; bottom 4 lagging sectors)
            </p>
            <div className="ov-sector-list">
              <div className="ov-sector-scale" aria-hidden="true">
                <span />
                <div className="ov-sector-scale__axis">
                  <span style={{ left: 0 }}>&minus;{maxSecAbs.toFixed(1)}%</span>
                  <span style={{ left: '50%', transform: 'translateX(-50%)' }}>0%</span>
                  <span style={{ right: 0 }}>+{maxSecAbs.toFixed(1)}%</span>
                </div>
                <span />
              </div>
              <div className="ov-sector-rows">
                <div className="ov-sector-spine" aria-hidden="true">
                  <span />
                  <span className="ov-sector-spine__line" />
                  <span />
                </div>
                {sectors.map(sec => {
                  const p = sec.medianPricePct ?? 0;
                  const w = Math.min(50, (Math.abs(p) / maxSecAbs) * 50);
                  const up = p > 0.0049;
                  const down = p < -0.0049;
                  return (
                    <Link
                      key={sec.id}
                      to={`/sectors?sector=${encodeURIComponent(sec.id)}`}
                      className="ov-sector-row"
                    >
                      <span className="ov-sector-name" title={`${sec.label} (${sec.count} stocks)`}>
                        {sec.label}
                      </span>
                      <div className="ov-sector-track">
                        <span
                          className="ov-sector-fill"
                          style={
                            p >= 0
                              ? {
                                  left: '50%',
                                  width: `${w}%`,
                                  borderRadius: '0 4px 4px 0',
                                  background: up ? 'var(--up)' : down ? 'var(--down)' : 'var(--neutral-500)',
                                }
                              : {
                                  right: '50%',
                                  width: `${w}%`,
                                  borderRadius: '4px 0 0 4px',
                                  background: up ? 'var(--up)' : down ? 'var(--down)' : 'var(--neutral-500)',
                                }
                          }
                        />
                      </div>
                      <span
                        className={`num ${up ? 'an-up' : down ? 'an-down' : 'an-muted'}`}
                        style={{ textAlign: 'right', fontWeight: 600 }}
                      >
                        {fmtSignedPct(sec.medianPricePct, 2)}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      )}
      </PageContainer>
    </WorkspaceLayout>
  );
}
