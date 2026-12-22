#!/usr/bin/env node
/**
 * Build a replayable session from the exchanges' public F&O archives (no keys).
 *
 *   npm run fetch:nse                     # the latest session the archive has
 *   npm run fetch:nse -- 2026-11-06       # one or more sessions
 *   npm run dev:archive                   # replay the newest one live
 *
 * The flow, step by step:
 *
 *   1. Download   NSE's F&O bhavcopy (UDiFF CSV) for the session and for the
 *                 session before it; BSE's for SENSEX, BANKEX and the other
 *                 BSE contracts. Files are cached in data/archive/.cache.
 *   2. Parse      one row per contract: futures (IDF/STF) and options (IDO/STO),
 *                 with open, high, low, close, previous close, open interest,
 *                 change in OI, volume (contracts) and lot size.
 *   3. Chains     each underlying's nearest live expiry: every strike's call and
 *                 put, with real closing OI, previous OI (OI minus its change),
 *                 premiums and volume in units. Spot is the exchange's
 *                 underlying price; its previous close comes from the session
 *                 before.
 *   4. Futures    the nearest three months with their real previous close and
 *                 previous OI. A bhavcopy is end of day, so the 1-minute path
 *                 is rebuilt: it opens at the real open, touches the real high
 *                 and low, and closes at the real close, with a market-wide
 *                 component shared by every name so the board moves as one
 *                 market. Open interest moves from the previous OI to the real
 *                 closing OI. Deterministic: the same file on every machine.
 *   5. Write      data/archive/<date>.json.gz, in the recorded-session format
 *                 (server/providers/recorded.mjs), marked kind: "archive".
 *
 * Every closing figure on the board is the exchange's own; only the shape of
 * the path between the open and the close is rebuilt.
 */
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { buildSession, parseBhavcopy, unzipFirst } from '../server/archive.mjs';
import { getLatestTradingSessionDate } from '../src/domain/marketSession.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(ROOT, process.env.MF_ARCHIVE_DIR || 'data/archive');
const CACHE = path.join(OUT, '.cache');
const UA = 'Mozilla/5.0 (Order Flow archive reader; +https://github.com/MrChartist/order-flow)';

const compact = date => date.replaceAll('-', '');
const SOURCES = {
  NSE: date => `https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_${compact(date)}_F_0000.csv.zip`,
  BSE: date => `https://www.bseindia.com/download/Bhavcopy/Derivative/BhavCopy_BSE_FO_0_0_0_${compact(date)}_F_0000.CSV`,
};

async function download(exch, date) {
  const file = path.join(CACHE, `${exch}-${date}.csv`);
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(SOURCES[exch](date), {
        headers: { 'User-Agent': UA, Accept: '*/*' },
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status === 404) return null; // a holiday or not published yet
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = unzipFirst(Buffer.from(await response.arrayBuffer())).toString('utf8');
      if (!text.startsWith('TradDt')) return null; // an error page, not a bhavcopy
      fs.mkdirSync(CACHE, { recursive: true });
      fs.writeFileSync(file, text);
      return text;
    } catch (error) {
      if (attempt === 3) throw new Error(`${exch} ${date}: ${error.message}`);
      await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt));
    }
  }
  return null;
}

// ── Command line ────────────────────────────────────────────────────────────

const previousWeekday = date => {
  const d = new Date(`${date}T00:00:00Z`);
  do d.setUTCDate(d.getUTCDate() - 1); while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10);
};

async function bhavcopies(date) {
  const out = {};
  for (const exch of Object.keys(SOURCES)) {
    try {
      const text = await download(exch, date);
      if (text) out[exch] = parseBhavcopy(text);
    } catch (error) {
      console.warn(`  ${error.message}`);
    }
  }
  return out;
}

/** The session before `date` that the archive has (skips holidays). */
async function previousSession(date) {
  let d = date;
  for (let i = 0; i < 5; i++) {
    d = previousWeekday(d);
    const rows = await bhavcopies(d);
    if (rows.NSE) return { date: d, rows };
  }
  return { date: null, rows: {} };
}

async function main() {
  const asked = process.argv.slice(2).filter(a => /^\d{4}-\d{2}-\d{2}$/.test(a));
  const universe = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/underlyings.json'), 'utf8')).underlyings;
  let sessions = asked;
  if (!sessions.length) {
    // The latest session the archive has published (today's appears after the close).
    let d = getLatestTradingSessionDate(new Date());
    for (let i = 0; i < 10 && !(await bhavcopies(d)).NSE; i++) d = previousWeekday(d);
    sessions = [d];
  }
  fs.mkdirSync(OUT, { recursive: true });
  for (const date of sessions) {
    console.log(`${date}: downloading the NSE and BSE F&O bhavcopies…`);
    const rows = await bhavcopies(date);
    if (!rows.NSE) { console.error(`  no NSE bhavcopy for ${date} (a holiday, or not published yet)`); process.exitCode = 1; continue; }
    const prev = await previousSession(date);
    const { schema, chains, futures, missing } = buildSession(date, rows, prev.rows, universe);
    const body = {
      schema,
      kind: 'archive',
      date,
      recordedAt: new Date().toISOString(),
      source: `NSE${rows.BSE ? ' and BSE' : ''} F&O bhavcopy`,
      note: `Closing figures are the exchanges' own end-of-day bhavcopy for ${date} (previous session ${prev.date ?? 'not found'}). Futures open, high, low, close, previous close and open interest are real; the 1-minute path between them is rebuilt. Option chains are the real closing chains of the nearest expiry.`,
      chains,
      futures,
    };
    const file = path.join(OUT, `${date}.json.gz`);
    fs.writeFileSync(file, gzipSync(JSON.stringify(body), { level: 9 }));
    console.log(`  wrote ${path.relative(ROOT, file)}: ${Object.keys(chains).length} chains, ${Object.keys(futures).length} futures, ${(fs.statSync(file).size / 1024).toFixed(0)} KB`);
    if (missing.length) console.log(`  not in the archive: ${missing.join(', ')}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exit(1); });
}
