import { Button } from '@/components/common/Button';
import { isMarketSessionTime } from '@/lib/marketSession';
import { describeDataAge } from './dataAge';
import type { ConnectionState, DataKind } from './feed';
import { clockOf, type MarketFlow } from './marketFlowModel';

const dateFormat = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });

interface FlowStatusProps {
  flow: MarketFlow | null;
  /** The market file's own time; null until something has been read. */
  at: number | null;
  loading: boolean;
  /** What the server said when the market could not be read. */
  error?: string | null;
  /** Where the numbers come from: the demo market or a broker. */
  provider?: { id: string; label: string; alwaysLive: boolean; dataKind?: DataKind } | null;
  connectionState?: ConnectionState | null;
  futuresRead: number;
  futuresTotal: number;
  onRescan: () => void;
  /** Overridable for tests; the real clock otherwise. */
  now?: number;
}

function sourceInfo(provider: NonNullable<FlowStatusProps['provider']>, now?: number) {
  const kind: DataKind = provider.dataKind
    ?? (provider.id === 'demo' ? 'simulated'
      : provider.id === 'archive' ? 'reconstructed'
        : provider.id === 'recorded' ? 'recorded'
          : provider.alwaysLive ? 'simulated' : 'live');
  if (kind === 'simulated') {
    return {
      text: `${provider.label} · simulated`,
      tip: 'Simulated market: deterministic prices and option chains, not real market quotes',
      nonLive: true,
    };
  }
  if (kind === 'reconstructed') {
    return {
      text: `${provider.label} · reconstructed 1m`,
      tip: 'Reconstructed intraday 1-minute paths from real exchange end-of-day bhavcopy figures; not genuine minute-by-minute market data',
      nonLive: true,
    };
  }
  if (kind === 'recorded') {
    return {
      text: `${provider.label} · recorded replay`,
      tip: 'Recorded historical session replay; option open interest is a single-session snapshot',
      nonLive: true,
    };
  }
  if (kind === 'delayed') {
    return { text: `${provider.label} · delayed`, tip: 'Delayed market feed', nonLive: false };
  }
  const inSession = isMarketSessionTime(now ?? Date.now());
  return {
    text: inSession ? `${provider.label} · live` : provider.label,
    tip: inSession ? 'Live market session feed' : 'Market closed; showing latest session',
    nonLive: false,
  };
}

/**
 * The board's one line of status: how the market split and of how many, and
 * the time the board stands for (the market file's, and the futures' last
 * minute). While futures are still loading the counts are marked as
 * updating, since a spot change stands in for each future not yet read. A
 * file from an earlier session says so.
 */
const STATE_NOTICE: Partial<Record<ConnectionState, string>> = {
  not_configured: 'Not configured',
  connecting: 'Connecting',
  invalid_credentials: 'Invalid credentials',
  token_expired: 'Token expired',
  rate_limited: 'Rate limited',
  market_closed: 'Market closed',
  connection_failed: 'Connection failed',
  data_unavailable: 'Data unavailable',
};

export function FlowStatus({ flow, at, loading, error, provider, connectionState, futuresRead, futuresTotal, onRescan, now }: FlowStatusProps) {
  const info = provider ? sourceInfo(provider, now) : null;
  const notice = connectionState ? STATE_NOTICE[connectionState] : null;
  const source = info ? (
    <span className={`mf-status__source${info.nonLive ? ' is-demo' : ''}`} data-ui-tip={info.tip}>
      <i aria-hidden="true" />{info.text}{notice && !info.nonLive ? ` · ${notice}` : ''}
    </span>
  ) : notice ? (
    <span className="mf-status__source"><i aria-hidden="true" />{notice}</span>
  ) : null;
  if (!flow) {
    return (
      <p className="mf-status" role="status">
        {source}
        {error
          ? <span>{error} <Button size="S" intent="secondary" onClick={onRescan}>Try again</Button></span>
          : loading
            ? <span>Loading the market…</span>
            : <span>Could not load data. <Button size="S" intent="secondary" onClick={onRescan}>Try again</Button></span>}
      </p>
    );
  }
  const age = at != null ? describeDataAge(at, now) : null;
  const updating = futuresRead < futuresTotal || flow.provisional;
  const total = flow.futures.total;
  const stamp = at != null ? `${dateFormat.format(at)}, ${clockOf(at)}` : null;
  return (
    <p className={`mf-status${updating ? ' is-updating' : ''}`} role="status">
      {source}
      <span className="mf-status__counts">
        <b className="mf-tone is-bullish">{flow.bullish.length} up</b>
        <span aria-hidden="true"> · </span><span>{flow.rangebound.length} flat</span>
        <span aria-hidden="true"> · </span><b className="mf-tone is-bearish">{flow.bearish.length} down</b>
        <span> of {total}</span>
      </span>
      {updating ? (
        <span className="mf-status__load">
          <span className="mf-status__bar" aria-hidden="true"><i style={{ transform: `scaleX(${futuresRead / Math.max(1, futuresTotal)})` }} /></span>
          Updating · futures {futuresRead} of {futuresTotal}
        </span>
      ) : (
        <span className="mf-status__time">
          {stamp && <>As of {stamp}</>}
          {flow.futures.latestAt != null && <> · futures to {clockOf(flow.futures.latestAt)}</>}
          {flow.futures.unavailable > 0 && <> · <span>{flow.futures.unavailable} unavailable</span></>}
          {flow.futures.failed > 0 && <> · <span className="mf-status__warn">{flow.futures.failed} could not load</span></>}
        </span>
      )}
      {/* A replay (the demo, a recorded or reconstructed day) says what it is in its source label instead. */}
      {age?.aged && !provider?.alwaysLive && <span className="mf-status__aged">{updating && stamp ? `As of ${stamp}, ` : ''}an earlier session</span>}
    </p>
  );
}
