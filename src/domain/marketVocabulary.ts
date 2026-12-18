/** Guard generated commentary against trading advice and unsupported predictions. */
const ADVISORY_PATTERNS: ReadonlyArray<{ pattern: RegExp; why: string }> = [
  { pattern: /\bexpect(?:s|ed|ing|ation|ations)?\b/i, why: 'forecasts what price or the market does next' },
  { pattern: /\b(?:un)?likely\b/i, why: 'forecasts an outcome' },
  { pattern: /\bprobab(?:le|ly|ility|ilities)\b/i, why: 'states a probability no heuristic here computes' },
  { pattern: /\bwill\b/i, why: 'states a future outcome as fact' },
  { pattern: /\b(?:going to|poised to|bound to|set to (?:rise|fall|move|break))\b/i, why: 'states a future outcome as fact' },
  { pattern: /\bshould\b/i, why: 'tells the reader, or the market, what ought to happen' },
  { pattern: /\b(?:consider|recommend\w*|suggest(?:s|ed)?)\b/i, why: 'advises the reader' },
  { pattern: /\b(?:watch|wait|look) (?:for|out)\b/i, why: 'instructs the reader' },
  { pattern: /\bavoid\b/i, why: 'instructs the reader' },
  { pattern: /(?:^|[.!?;:—]\s*)(?:Buy|Sell|Hold|Enter|Exit|Avoid|Consider|Watch|Wait|Check|Compare|Book|Go)\b/, why: 'opens a sentence with an instruction' },
  { pattern: /\b(?:go|going) (?:long|short)\b|\bstrong (?:buy|sell)\b|\b(?:buy|sell)(?:ing)? (?:signal|setup|zone|opportunity)\b/i, why: 'is a trade call' },
  { pattern: /\b(?:entry|stop[- ]?loss|take[- ]profit)\b/i, why: 'is a trade instruction' },
  { pattern: /\b(?:iron condors?|credit spreads?|debit spreads?|bull call spreads?|bear put spreads?)\b/i, why: 'recommends a strategy' },
  { pattern: /\bfavou?r(?:s|ed)\b/i, why: 'recommends a side or a strategy' },
  { pattern: /\bgame ?plans?\b|\binvalidation\b/i, why: 'frames the read as a trading plan' },
  { pattern: /\btargets?\b/i, why: 'names a price the market is said to be heading for' },
  { pattern: /\bmomentum\b/i, why: 'frames positioning as a move already under way' },
  { pattern: /\bbreak(?:out|down)s?\b/i, why: 'names a move before it happens' },
  { pattern: /\bforecast(?:s|ed|ing)?\b|\bpredict(?:s|ed|ing|ion|ions|ive)?\b/i, why: 'forecasts' },
  { pattern: /\bpotential (?:for|upside|downside)\b|\b(?:upside|downside) potential\b/i, why: 'forecasts a move' },
  { pattern: /\bnext (?:move|direction(?:al)?)\b/i, why: 'forecasts the next move' },
  { pattern: /\bcontinued (?:bullish|bearish|upward|downward|upside|downside)\b/i, why: 'forecasts a continuation' },
  { pattern: /\b(?:pinning|magnet|gravitational)\b/i, why: 'says price is drawn to a level' },
  { pattern: /\boutlook\b/i, why: 'frames a state as a forecast' },
  { pattern: /\binstitution(?:al|s)?\b|\bsmart money\b/i, why: 'names who holds the positions, which open interest cannot show' },
];

/**
 * Phrases that contain a flagged word and are themselves descriptive, removed
 * before the patterns run.
 *
 * Two kinds only: a named pricing convention ("expected move" is the
 * straddle- or volatility-implied range, a term with a definition), and a
 * NEGATED disclaimer ("not a forecast", "not price targets", "no success
 * probability"), which is the descriptive device §5.4 asks for.
 */
const ADVISORY_EXEMPT: readonly RegExp[] = [
  /\bexpected[- ]moves?\b/gi,
  /\b(?:not|never|no|nor)\s+(?:a\s+|an\s+|any\s+)?(?:[\w-]+\s+)?(?:forecasts?|forecasted|predictions?|predicted|probability|probabilities|targets?)\b/gi,
  /\b(?:does|do|did|can)\s*not\s+(?:predict|forecast)\b/gi,
];

/**
 * The first advisory or predictive phrase in `copy`, with the reason, or null.
 * The tone rule's single check — the source scan and the generator-output test both
 * call it, so there is one definition of "advisory" to argue with.
 */
export function findAdvisoryPhrase(copy: string): { phrase: string; why: string } | null {
  const text = ADVISORY_EXEMPT.reduce((out, exempt) => out.replace(exempt, ' '), copy);
  for (const { pattern, why } of ADVISORY_PATTERNS) {
    const hit = text.match(pattern);
    if (hit) return { phrase: hit[0].replace(/^[.!?;:—\s]+/, ''), why };
  }
  return null;
}
