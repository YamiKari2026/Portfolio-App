// Builds public/prices.json: a static, shared price file. Holds NO user data.
// Fallback chain per ticker: phisix (PSE) -> Yahoo chart query1 -> Yahoo query2 -> Stooq (US/intl only) -> keep last good value (asOf not advanced, so the app flags it stale).
// Each price carries its own `source` and `asOf`. Manual price override lives in the app and always wins.
// Run on a schedule (see .github/workflows/feed.yml). Exits non-zero if nothing fresh was fetched, so the scheduler alerts you.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const OUT = process.argv[2] || 'public/prices.json';
const cfg = JSON.parse(readFileSync(new URL('./tickers.json', import.meta.url), 'utf8'));

export function parsePhisix(j) {
  const list = j?.stocks ?? j?.stock ?? [];
  const asOf = (j?.as_of ?? '').slice(0, 10);
  const out = {};
  for (const s of list) {
    const amount = s?.price?.amount, pc = s?.percent_change;
    if (!s?.symbol || !(amount > 0)) continue;
    const prevClose = typeof pc === 'number' && pc > -100 ? amount / (1 + pc / 100) : undefined;
    out[`PSE:${s.symbol}`] = { price: amount, ...(prevClose ? { prevClose: +prevClose.toFixed(4) } : {}), asOf: asOf || new Date().toISOString().slice(0, 10), source: 'phisix', currency: s?.price?.currency || 'PHP' };
  }
  return out;
}
export function parseYahoo(j, key, source = 'yahoo') {
  const m = j?.chart?.result?.[0]?.meta;
  if (!m || !(m.regularMarketPrice > 0)) return {};
  const t = m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
  return { [key]: { price: m.regularMarketPrice, ...(m.chartPreviousClose > 0 ? { prevClose: m.chartPreviousClose } : {}), asOf: t, source, currency: m.currency } };
}
export function parseStooq(csv, key) {
  const rows = String(csv ?? '').trim().split(/\r?\n/);
  if (rows.length < 2) return {};
  const h = rows[0].toLowerCase().split(','), c = rows[1].split(',');
  const close = parseFloat(c[h.indexOf('close')]), date = c[h.indexOf('date')];
  if (!(close > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) return {};
  return { [key]: { price: close, asOf: date, source: 'stooq', currency: 'USD' } };
}
const UA = { 'user-agent': 'Mozilla/5.0 (compatible; portfolio-app-feed/0.1)' };
const fetchT = async (url, ms = 15000) => {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${url} -> ${r.status}`);
  return r;
};
const get = async (url, ms) => (await fetchT(url, ms)).json();
const getText = async (url, ms) => (await fetchT(url, ms)).text();

export async function build(prev = {}) {
  const fresh = {}; const log = [];
  try { Object.assign(fresh, parsePhisix(await get('https://phisix-api3.appspot.com/stocks.json'))); log.push(`phisix: ${Object.keys(fresh).length}`); }
  catch (e) { log.push(`phisix failed: ${e.message}`); }
  const want = [
    ...(cfg.pse ?? []).map(t => [`PSE:${t}`, `${t}.PS`]),
    ...(cfg.international ?? []).map(t => [`US:${t}`, t]),
  ].filter(([k]) => !fresh[k]);
  const yq = (host, sym) => get(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=5d`);
  for (const [key, sym] of want) {
    const isUS = key.startsWith('US:');
    const chain = [
      ['yahoo', async () => parseYahoo(await yq('query1', sym), key)],
      ['yahoo2', async () => parseYahoo(await yq('query2', sym), key, 'yahoo')],
      ...(isUS ? [['stooq', async () => parseStooq(await getText(`https://stooq.com/q/l/?s=${encodeURIComponent(sym.toLowerCase())}.us&f=sd2t2ohlcv&h&e=csv`), key)]] : []),
    ];
    for (const [name, fn] of chain) {
      try { const r = await fn(); if (r[key]) { Object.assign(fresh, r); log.push(`${sym}: ${name} ok ${r[key].price} (${r[key].asOf})`); break; } log.push(`${sym}: ${name} empty`); }
      catch (e) { log.push(`${sym}: ${name} failed: ${e.message}`); }
    }
  }
  // keep last good for anything we could not refresh (asOf unchanged => stale flag in the app)
  const prices = { ...prev };
  for (const [k, v] of Object.entries(fresh)) prices[k] = v;
  return { feed: { updated: new Date().toISOString(), prices, notes: 'Unofficial public sources. Delayed/indicative. Not for trading.' }, freshCount: Object.keys(fresh).length, log };
}

if (process.argv[1]?.endsWith('build-feed.mjs')) {
  const prev = existsSync(OUT) ? (JSON.parse(readFileSync(OUT, 'utf8')).prices ?? {}) : {};
  const { feed, freshCount, log } = await build(prev);
  console.error(log.join('\n'), `\nfresh: ${freshCount}`);
  if (!freshCount) { console.error('No fresh prices; leaving file unchanged.'); process.exit(1); }
  writeFileSync(OUT, JSON.stringify(feed));
}
