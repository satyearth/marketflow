import { useMemo } from 'react';
import { fmtIv, fmtLevel, fmtOiUnit, fmtPrice } from '@/domain/formatters';
import {
  computePayoff,
  type OptionChainSnapshot,
  type StrategyLeg,
} from './optionChainModel';

interface ChartProps {
  chain: OptionChainSnapshot;
  oiUnit?: 'lakh' | 'compact';
}

const W = 520;
const H = 196;
const PAD = { top: 14, right: 18, bottom: 26, left: 54 };

export function OiBarChart({ chain, oiUnit = 'lakh' }: ChartProps) {
  const rows = useMemo(() => {
    const idx = chain.atmStrike != null ? chain.rows.findIndex(r => r.strike === chain.atmStrike) : Math.floor(chain.rows.length / 2);
    const start = Math.max(0, (idx >= 0 ? idx : Math.floor(chain.rows.length / 2)) - 10);
    return chain.rows.slice(start, start + 21);
  }, [chain]);

  const maxOi = Math.max(1, ...rows.map(r => Math.max(r.call?.oi ?? 0, r.put?.oi ?? 0)));
  const pw = W - PAD.left - PAD.right;
  const ph = H - PAD.top - PAD.bottom;
  const bw = pw / Math.max(1, rows.length);

  return (
    <figure className="an-card" aria-label="Call vs Put Open Interest">
      <div className="an-card__head">
        <h3>Call vs Put OI (near ATM)</h3>
        <span className="an-muted" style={{ fontSize: 11.5 }}>Red: Call OI · Green: Put OI</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Call vs Put OI distribution chart">
        <line x1={PAD.left} x2={W - PAD.right} y1={PAD.top + ph} y2={PAD.top + ph} stroke="var(--line)" />
        {rows.map((r, i) => {
          const x = PAD.left + i * bw;
          const cw = Math.max(2, bw * 0.38);
          const ch = ((r.call?.oi ?? 0) / maxOi) * ph;
          const phBar = ((r.put?.oi ?? 0) / maxOi) * ph;
          return (
            <g key={r.strike}>
              <rect x={x + 1} y={PAD.top + ph - ch} width={cw} height={ch} fill="var(--down, #dc2626)" opacity={0.82}>
                <title>{`${r.strike} Call OI: ${fmtOiUnit(r.call?.oi, oiUnit)}`}</title>
              </rect>
              <rect x={x + cw + 2} y={PAD.top + ph - phBar} width={cw} height={phBar} fill="var(--up, #16a34a)" opacity={0.82}>
                <title>{`${r.strike} Put OI: ${fmtOiUnit(r.put?.oi, oiUnit)}`}</title>
              </rect>
              {i % 4 === 0 && (
                <text x={x + bw / 2} y={H - 8} textAnchor="middle" fontSize="9.5" fill="var(--text-muted)">{fmtLevel(r.strike)}</text>
              )}
            </g>
          );
        })}
        <text x={PAD.left - 4} y={PAD.top + 8} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">{fmtOiUnit(maxOi, oiUnit)}</text>
        <text x={PAD.left - 4} y={PAD.top + ph} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">0</text>
      </svg>
    </figure>
  );
}

export function OiChangeChart({ chain, oiUnit = 'lakh' }: ChartProps) {
  const rows = useMemo(() => {
    const idx = chain.atmStrike != null ? chain.rows.findIndex(r => r.strike === chain.atmStrike) : Math.floor(chain.rows.length / 2);
    const start = Math.max(0, (idx >= 0 ? idx : Math.floor(chain.rows.length / 2)) - 10);
    return chain.rows.slice(start, start + 21);
  }, [chain]);

  const maxAbs = Math.max(1, ...rows.map(r => Math.max(Math.abs(r.call?.oiChange ?? 0), Math.abs(r.put?.oiChange ?? 0))));
  const hasAny = rows.some(r => r.call?.oiChange != null || r.put?.oiChange != null);
  const pw = W - PAD.left - PAD.right;
  const ph = H - PAD.top - PAD.bottom;
  const midY = PAD.top + ph / 2;
  const bw = pw / Math.max(1, rows.length);

  return (
    <figure className="an-card" aria-label="Change in Open Interest">
      <div className="an-card__head">
        <h3>Change in OI by Strike</h3>
        <span className="an-muted" style={{ fontSize: 11.5 }}>{hasAny ? 'Above 0: additions · Below 0: unwinding' : 'Previous OI unavailable'}</span>
      </div>
      {!hasAny ? (
        <p className="an-note">This provider did not supply previous-session OI for OI-change comparison.</p>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Change in OI bar chart">
          <line x1={PAD.left} x2={W - PAD.right} y1={midY} y2={midY} stroke="var(--line-strong, var(--line))" />
          {rows.map((r, i) => {
            const x = PAD.left + i * bw;
            const cw = Math.max(2, bw * 0.38);
            const cChg = r.call?.oiChange ?? 0;
            const pChg = r.put?.oiChange ?? 0;
            const ch = (Math.abs(cChg) / maxAbs) * (ph / 2);
            const phBar = (Math.abs(pChg) / maxAbs) * (ph / 2);
            return (
              <g key={r.strike}>
                <rect x={x + 1} y={cChg >= 0 ? midY - ch : midY} width={cw} height={ch} fill="var(--down, #dc2626)" opacity={0.8}>
                  <title>{`${r.strike} Call OI Chg: ${fmtOiUnit(cChg, oiUnit)}`}</title>
                </rect>
                <rect x={x + cw + 2} y={pChg >= 0 ? midY - phBar : midY} width={cw} height={phBar} fill="var(--up, #16a34a)" opacity={0.8}>
                  <title>{`${r.strike} Put OI Chg: ${fmtOiUnit(pChg, oiUnit)}`}</title>
                </rect>
                {i % 4 === 0 && (
                  <text x={x + bw / 2} y={H - 8} textAnchor="middle" fontSize="9.5" fill="var(--text-muted)">{fmtLevel(r.strike)}</text>
                )}
              </g>
            );
          })}
          <text x={PAD.left - 4} y={PAD.top + 8} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">+{fmtOiUnit(maxAbs, oiUnit)}</text>
          <text x={PAD.left - 4} y={PAD.top + ph} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">−{fmtOiUnit(maxAbs, oiUnit)}</text>
        </svg>
      )}
    </figure>
  );
}

export function VolumeChart({ chain, oiUnit = 'lakh' }: ChartProps) {
  const rows = useMemo(() => {
    const idx = chain.atmStrike != null ? chain.rows.findIndex(r => r.strike === chain.atmStrike) : Math.floor(chain.rows.length / 2);
    const start = Math.max(0, (idx >= 0 ? idx : Math.floor(chain.rows.length / 2)) - 10);
    return chain.rows.slice(start, start + 21);
  }, [chain]);

  const maxVol = Math.max(1, ...rows.map(r => Math.max(r.call?.volume ?? 0, r.put?.volume ?? 0)));
  const pw = W - PAD.left - PAD.right;
  const ph = H - PAD.top - PAD.bottom;
  const bw = pw / Math.max(1, rows.length);

  return (
    <figure className="an-card" aria-label="Call vs Put Volume">
      <div className="an-card__head">
        <h3>Call vs Put Volume</h3>
        <span className="an-muted" style={{ fontSize: 11.5 }}>Units traded</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Call vs Put volume bar chart">
        <line x1={PAD.left} x2={W - PAD.right} y1={PAD.top + ph} y2={PAD.top + ph} stroke="var(--line)" />
        {rows.map((r, i) => {
          const x = PAD.left + i * bw;
          const cw = Math.max(2, bw * 0.38);
          const ch = ((r.call?.volume ?? 0) / maxVol) * ph;
          const phBar = ((r.put?.volume ?? 0) / maxVol) * ph;
          return (
            <g key={r.strike}>
              <rect x={x + 1} y={PAD.top + ph - ch} width={cw} height={ch} fill="var(--down, #dc2626)" opacity={0.7}>
                <title>{`${r.strike} Call Vol: ${fmtOiUnit(r.call?.volume, oiUnit)}`}</title>
              </rect>
              <rect x={x + cw + 2} y={PAD.top + ph - phBar} width={cw} height={phBar} fill="var(--up, #16a34a)" opacity={0.7}>
                <title>{`${r.strike} Put Vol: ${fmtOiUnit(r.put?.volume, oiUnit)}`}</title>
              </rect>
              {i % 4 === 0 && (
                <text x={x + bw / 2} y={H - 8} textAnchor="middle" fontSize="9.5" fill="var(--text-muted)">{fmtLevel(r.strike)}</text>
              )}
            </g>
          );
        })}
        <text x={PAD.left - 4} y={PAD.top + 8} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">{fmtOiUnit(maxVol, oiUnit)}</text>
      </svg>
    </figure>
  );
}

export function IvSmileChart({ chain }: ChartProps) {
  const pts = useMemo(() => chain.rows.filter(r => (r.call?.iv ?? 0) > 0 || (r.put?.iv ?? 0) > 0), [chain]);
  const ivs = pts.flatMap(r => [r.call?.iv, r.put?.iv]).filter((v): v is number => v != null && v > 0);
  const minIv = ivs.length ? Math.min(...ivs) * 0.9 : 0;
  const maxIv = ivs.length ? Math.max(...ivs) * 1.1 : 30;
  const minK = pts[0]?.strike ?? 0;
  const maxK = pts.at(-1)?.strike ?? 1;
  const pw = W - PAD.left - PAD.right;
  const ph = H - PAD.top - PAD.bottom;
  const xOf = (k: number) => PAD.left + ((k - minK) / Math.max(1, maxK - minK)) * pw;
  const yOf = (iv: number) => PAD.top + (1 - (iv - minIv) / Math.max(1, maxIv - minIv)) * ph;
  const pathFor = (side: 'call' | 'put') => pts
    .filter(r => r[side]?.iv != null && (r[side]?.iv ?? 0) > 0)
    .map((r, i) => `${i ? 'L' : 'M'}${xOf(r.strike).toFixed(1)},${yOf(r[side]!.iv!).toFixed(1)}`)
    .join('');

  return (
    <figure className="an-card" aria-label="IV Smile">
      <div className="an-card__head">
        <h3>Implied Volatility (IV) Smile</h3>
        <span className="an-muted" style={{ fontSize: 11.5 }}>Red: Call IV · Green: Put IV</span>
      </div>
      {ivs.length < 2 ? (
        <p className="an-note">Insufficient valid IV data to draw the volatility smile.</p>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Implied volatility smile chart">
          <line x1={PAD.left} x2={W - PAD.right} y1={PAD.top + ph} y2={PAD.top + ph} stroke="var(--line)" />
          <path d={pathFor('call')} fill="none" stroke="var(--down, #dc2626)" strokeWidth="2" />
          <path d={pathFor('put')} fill="none" stroke="var(--up, #16a34a)" strokeWidth="2" />
          <text x={PAD.left - 4} y={PAD.top + 8} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">{fmtIv(maxIv)}</text>
          <text x={PAD.left - 4} y={PAD.top + ph} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">{fmtIv(minIv)}</text>
          <text x={PAD.left} y={H - 8} fontSize="9.5" fill="var(--text-muted)">{fmtLevel(minK)}</text>
          <text x={W - PAD.right} y={H - 8} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">{fmtLevel(maxK)}</text>
        </svg>
      )}
    </figure>
  );
}

export function PremiumChart({ chain, oiUnit = 'lakh' }: ChartProps) {
  const rows = useMemo(() => {
    const idx = chain.atmStrike != null ? chain.rows.findIndex(r => r.strike === chain.atmStrike) : Math.floor(chain.rows.length / 2);
    const start = Math.max(0, (idx >= 0 ? idx : Math.floor(chain.rows.length / 2)) - 10);
    return chain.rows.slice(start, start + 21);
  }, [chain]);
  const maxP = Math.max(1, ...rows.flatMap(r => [r.call?.ltp ?? 0, r.put?.ltp ?? 0]));
  const minK = rows[0]?.strike ?? 0;
  const maxK = rows.at(-1)?.strike ?? 1;
  const pw = W - PAD.left - PAD.right;
  const ph = H - PAD.top - PAD.bottom;
  const xOf = (k: number) => PAD.left + ((k - minK) / Math.max(1, maxK - minK)) * pw;
  const yOf = (p: number) => PAD.top + (1 - p / maxP) * ph;
  const callPath = rows.filter(r => r.call?.ltp != null).map((r, i) => `${i ? 'L' : 'M'}${xOf(r.strike).toFixed(1)},${yOf(r.call!.ltp!).toFixed(1)}`).join('');
  const putPath = rows.filter(r => r.put?.ltp != null).map((r, i) => `${i ? 'L' : 'M'}${xOf(r.strike).toFixed(1)},${yOf(r.put!.ltp!).toFixed(1)}`).join('');
  const isIndex = chain.kind === 'index';

  return (
    <figure className="an-card" aria-label="Strike-level option premiums">
      <div className="an-card__head">
        <h3>Strike-Level Option Premiums (LTP)</h3>
        <span className="an-muted" style={{ fontSize: 11.5 }}>Red: Call LTP · Green: Put LTP</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Option premium curve by strike">
        <line x1={PAD.left} x2={W - PAD.right} y1={PAD.top + ph} y2={PAD.top + ph} stroke="var(--line)" />
        <path d={callPath} fill="none" stroke="var(--down, #dc2626)" strokeWidth="2" />
        <path d={putPath} fill="none" stroke="var(--up, #16a34a)" strokeWidth="2" />
        <text x={PAD.left - 6} y={PAD.top + 8} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">{isIndex ? `${fmtOiUnit(maxP, oiUnit)} pts` : `₹${fmtOiUnit(maxP, oiUnit)}`}</text>
        <text x={PAD.left - 6} y={PAD.top + ph} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">0</text>
        <text x={PAD.left} y={H - 8} fontSize="9.5" fill="var(--text-muted)">{fmtLevel(minK)}</text>
        <text x={W - PAD.right} y={H - 8} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">{fmtLevel(maxK)}</text>
      </svg>
    </figure>
  );
}

export function MaxPainChart({ chain, oiUnit = 'lakh' }: ChartProps) {
  const mp = chain.summary.maxPain;
  if (!mp || !mp.curve.length) {
    return (
      <figure className="an-card"><div className="an-card__head"><h3>Max Pain Curve</h3></div><p className="an-note">Insufficient OI data to compute Max Pain.</p></figure>
    );
  }
  const curve = mp.curve;
  const maxPay = Math.max(1, ...curve.map(p => p.totalPayout));
  const pw = W - PAD.left - PAD.right;
  const ph = H - PAD.top - PAD.bottom;
  const bw = pw / Math.max(1, curve.length);

  return (
    <figure className="an-card" aria-label="Max Pain payout curve">
      <div className="an-card__head">
        <h3>Max Pain: {fmtLevel(mp.strike)}</h3>
        <span className="an-muted" style={{ fontSize: 11.5 }}>Analytical heuristic (minimum aggregate writer payout at expiry)</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Max Pain chart showing lowest payout at ${mp.strike}`}>
        <line x1={PAD.left} x2={W - PAD.right} y1={PAD.top + ph} y2={PAD.top + ph} stroke="var(--line)" />
        {curve.map((pt, i) => {
          const bh = (pt.totalPayout / maxPay) * ph;
          const isMin = pt.strike === mp.strike;
          return (
            <rect
              key={pt.strike}
              x={PAD.left + i * bw + 0.5}
              y={PAD.top + ph - bh}
              width={Math.max(1.5, bw - 1)}
              height={bh}
              fill={isMin ? 'var(--accent, #2563eb)' : 'var(--text-muted)'}
              opacity={isMin ? 1 : 0.35}
            >
              <title>{`Strike ${pt.strike}: Payout ${fmtOiUnit(pt.totalPayout, oiUnit)}`}</title>
            </rect>
          );
        })}
        <text x={PAD.left} y={H - 8} fontSize="9.5" fill="var(--text-muted)">{fmtLevel(curve[0].strike)}</text>
        <text x={W - PAD.right} y={H - 8} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">{fmtLevel(curve.at(-1)!.strike)}</text>
      </svg>
    </figure>
  );
}

interface PayoffChartProps {
  legs: readonly StrategyLeg[];
  spot: number;
  lotSize: number;
  oiUnit?: 'lakh' | 'compact';
}

export function PayoffChart({ legs, spot, lotSize, oiUnit = 'lakh' }: PayoffChartProps) {
  const analysis = useMemo(() => computePayoff(legs, spot, lotSize), [legs, spot, lotSize]);
  if (!analysis) {
    return (
      <figure className="an-card"><div className="an-card__head"><h3>Option Payoff Diagram</h3></div><p className="an-note">Add at least one option leg below to preview expiry P&amp;L and break-even points.</p></figure>
    );
  }
  const { points, maxProfit, maxLoss, breakEvens, netPremium } = analysis;
  const minS = points[0].spot;
  const maxS = points.at(-1)!.spot;
  const minPnl = Math.min(0, ...points.map(p => p.pnl));
  const maxPnl = Math.max(0, ...points.map(p => p.pnl));
  const spanPnl = Math.max(1, maxPnl - minPnl);
  const topPad = PAD.top + 16;
  const pw = W - PAD.left - PAD.right;
  const ph = H - topPad - PAD.bottom;
  const xOf = (s: number) => PAD.left + ((s - minS) / Math.max(1, maxS - minS)) * pw;
  const yOf = (p: number) => topPad + (1 - (p - minPnl) / spanPnl) * ph;
  const zeroY = yOf(0);
  const spotX = xOf(spot);
  const labelX = Math.max(PAD.left + 44, Math.min(W - PAD.right - 44, spotX));
  const d = points.map((pt, i) => `${i ? 'L' : 'M'}${xOf(pt.spot).toFixed(1)},${yOf(pt.pnl).toFixed(1)}`).join('');

  return (
    <figure className="an-card" aria-label="Expiry payoff diagram">
      <div className="an-card__head">
        <h3>Expiry Payoff Diagram</h3>
        <span className="an-muted" style={{ fontSize: 12 }}>
          Max Profit: <b className={maxProfit === 'Unlimited' || maxProfit > 0 ? 'an-up' : ''}>{maxProfit === 'Unlimited' ? 'Unlimited' : `₹${fmtPrice(maxProfit)}`}</b> · Max Loss: <b className={maxLoss === 'Unlimited' || maxLoss < 0 ? 'an-down' : ''}>{maxLoss === 'Unlimited' ? 'Unlimited' : `₹${fmtPrice(maxLoss)}`}</b>
          {breakEvens.length > 0 && ` · BEP: ${breakEvens.map(b => fmtLevel(b)).join(', ')}`}
          {` · Net ${netPremium >= 0 ? 'Credit' : 'Debit'}: ₹${fmtPrice(Math.abs(netPremium))}`}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Option strategy payoff at expiry">
        <line x1={PAD.left} x2={W - PAD.right} y1={zeroY} y2={zeroY} stroke="var(--line-strong, var(--line))" strokeDasharray="3 3" />
        <line x1={spotX} x2={spotX} y1={topPad} y2={topPad + ph} stroke="var(--accent, #2563eb)" strokeDasharray="2 3" />
        <path d={d} fill="none" stroke="var(--text)" strokeWidth="2.2" />
        <text x={labelX} y={14} textAnchor="middle" fontSize="9.5" fontWeight="600" fill="var(--accent, #2563eb)">Spot {fmtPrice(spot)}</text>
        <text x={PAD.left - 6} y={topPad + 4} textAnchor="end" fontSize="9.5" fill="var(--up)">+₹{fmtOiUnit(maxPnl, oiUnit)}</text>
        <text x={PAD.left - 6} y={Math.min(topPad + ph - 10, Math.max(topPad + 14, zeroY + 3))} textAnchor="end" fontSize="9.5" fill="var(--text-subtle)">0</text>
        <text x={PAD.left - 6} y={topPad + ph} textAnchor="end" fontSize="9.5" fill="var(--down)">{minPnl < 0 ? '−' : ''}₹{fmtOiUnit(Math.abs(minPnl), oiUnit)}</text>
        <text x={PAD.left} y={H - 6} fontSize="9.5" fill="var(--text-muted)">{fmtLevel(minS)}</text>
        <text x={W - PAD.right} y={H - 6} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">{fmtLevel(maxS)}</text>
      </svg>
    </figure>
  );
}
