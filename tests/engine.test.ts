import { describe, it, expect } from 'vitest';
import { summarize, overall } from '../src/engine/portfolio';
import { buildPositions } from '../src/engine/positions';
import { resolvePrices } from '../src/data/prices';
import { refreshFx } from '../src/data/fx';
import { exportBackup, parseBackup } from '../src/data/backup';
import { MemoryStore } from '../src/data/store';
import type { Portfolio, Tx } from '../src/engine/types';

const now = '2026-12-10T00:00:00Z';
const P = (id: string, type: Portfolio['type'], currency: string, yields?: Record<string, number>): Portfolio => ({ id, name: id, type, currency, yields, createdAt: now, updatedAt: now });
let n = 0;
const T = (portfolioId: string, type: Tx['type'], date: string, ticker: string, qty: number, price: number, fees = 0): Tx =>
  ({ id: 't' + n++, portfolioId, type, date, ticker, qty, price, fees, updatedAt: now });
const px = (price: number, prevClose?: number) => ({ price, prevClose, asOf: '2026-12-10', source: 't', stale: false });

describe('daily change excludes deposits / trade cash', () => {
  const ports = P('a', 'local', 'PHP');
  it('plain holding: qty * (price - prevClose)', () => {
    const txs = [T('a', 'BUY', '2026-12-01', 'X', 100, 10)];
    const s = summarize(ports, txs, { 'PSE:X': px(11, 10.5) }, '2026-12-10');
    expect(s.dayChange).toBeCloseTo(50);
  });
  it('buying today does not count as a gain', () => {
    const txs = [T('a', 'BUY', '2026-12-01', 'X', 100, 10), T('a', 'BUY', '2026-12-10', 'X', 100, 10.8)];
    const s = summarize(ports, txs, { 'PSE:X': px(11, 10.5) }, '2026-12-10');
    // 200*11 - 100*10.5 - 1080 = 70
    expect(s.dayChange).toBeCloseTo(70);
  });
  it('selling today: realized move vs baseline, not the proceeds', () => {
    const txs = [T('a', 'BUY', '2026-12-01', 'X', 100, 10), T('a', 'SELL', '2026-12-10', 'X', 40, 11)];
    const s = summarize(ports, txs, { 'PSE:X': px(11, 10.5) }, '2026-12-10');
    // 60*11 - 100*10.5 + 440 = 50
    expect(s.dayChange).toBeCloseTo(50);
  });
  it('dividend today counts; missing prevClose contributes 0', () => {
    const txs = [T('a', 'BUY', '2026-12-01', 'X', 100, 10), T('a', 'DIVIDEND', '2026-12-10', 'X', 1, 25)];
    expect(summarize(ports, txs, { 'PSE:X': px(10, 10) }, '2026-12-10').dayChange).toBeCloseTo(25);
    expect(summarize(ports, txs, { 'PSE:X': px(12) }, '2026-12-10').dayChange).toBe(0);
  });
  it('unpriced open holding is carried at cost and flagged', () => {
    const s = summarize(ports, [T('a', 'BUY', '2026-12-01', 'X', 10, 5, 1)], {}, '2026-12-10');
    expect(s.value).toBe(51); expect(s.unpriced).toEqual(['X']); expect(s.unrealized).toBe(0);
  });
  it('oversell clamps and warns', () => {
    const m = buildPositions([T('a', 'BUY', '2026-12-01', 'X', 10, 5), T('a', 'SELL', '2026-12-02', 'X', 15, 6)]);
    expect(m.get('X')!.qty).toBe(0); expect(m.get('X')!.warnings.length).toBe(1);
  });
});

describe('savings', () => {
  it('balance = deposits - withdrawals + interest; est. interest from user yield', () => {
    const p = P('s', 'savings', 'PHP', { MAYA: 3.65 });
    const txs = [T('s', 'DEPOSIT', '2026-11-01', 'MAYA', 1, 100000), T('s', 'WITHDRAW', '2026-11-05', 'MAYA', 1, 20000), T('s', 'INTEREST', '2026-12-01', 'MAYA', 1, 500)];
    const s = summarize(p, txs, {}, '2026-12-10');
    expect(s.value).toBe(80500);
    expect(s.accounts[0].interestEarned).toBe(500);
    expect(s.accounts[0].estYearlyInterest).toBeCloseTo(2938.25);
    expect(s.dayChange).toBeCloseTo(2938.25 / 365); expect(s.dayChangeEstimated).toBe(true);
  });
});

describe('overall + FX', () => {
  it('converts international to PHP, flags missing FX, excludes it from totals', () => {
    const loc = P('l', 'local', 'PHP'), intl = P('i', 'international', 'USD'), eur = P('e', 'international', 'EUR');
    const txs = [T('l', 'BUY', '2026-12-01', 'X', 100, 10), T('i', 'BUY', '2026-12-01', 'AAPL', 2, 100), T('e', 'BUY', '2026-12-01', 'SAP', 1, 100)];
    const prices = { 'PSE:X': px(10, 10), 'US:AAPL': px(110, 100), 'US:SAP': px(100, 100) };
    const sums = [loc, intl, eur].map(p => summarize(p, txs, prices, '2026-12-10'));
    const o = overall(sums, { USD: { rate: 58, asOf: '2026-12-10', source: 't' } });
    expect(o.value).toBeCloseTo(1000 + 220 * 58);
    expect(o.dayChange).toBeCloseTo(20 * 58);
    expect(o.missingFx).toEqual(['EUR']);
  });
});

describe('price fallback chain', () => {
  const feed = { updated: '', prices: { 'PSE:A': { price: 10, prevClose: 9, asOf: '2026-12-10', source: 'f' }, 'PSE:B': { price: 5, asOf: '2026-11-20', source: 'f' } } };
  const cache = { 'PSE:C': { price: 7, asOf: '2026-12-09', source: 'f' } };
  it('manual > feed > cached; stale flagged; unknown omitted', () => {
    const r = resolvePrices(['PSE:A', 'PSE:B', 'PSE:C', 'PSE:D', 'PSE:E'], '2026-12-10', feed, cache, { 'PSE:A': { price: 12, asOf: '2026-12-10' } });
    expect(r['PSE:A']!.source).toBe('manual'); expect(r['PSE:A']!.price).toBe(12);
    expect(r['PSE:B']!.stale).toBe(true);
    expect(r['PSE:C']!.source).toContain('cached');
    expect(r['PSE:D']).toBeUndefined();
  });
  it('feed down -> cache used', () => {
    const r = resolvePrices(['PSE:C'], '2026-12-10', null, cache, {});
    expect(r['PSE:C']!.price).toBe(7);
  });
});

describe('fx fetch', () => {
  const ok = (body: unknown) => (async () => ({ ok: true, json: async () => body })) as unknown as typeof fetch;
  it('falls back to 2nd source, keeps last good + manual on failure', async () => {
    const calls: string[] = [];
    const f = (async (u: string) => { calls.push(u); if (u.includes('frankfurter')) throw new Error('down'); return { ok: true, json: async () => ({ rates: { PHP: 57.5 }, time_last_update_utc: 'Thu, 10 Dec 2026 00:00:01 +0000' }) }; }) as unknown as typeof fetch;
    const r = await refreshFx(['USD', 'php'], {}, f);
    expect(r.store.USD.rate).toBe(57.5); expect(r.store.USD.source).toBe('open.er-api.com'); expect(calls.length).toBe(2);
    const bad = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    const r2 = await refreshFx(['USD', 'JPY'], { USD: { rate: 50, asOf: 'x', source: 'old' }, JPY: { rate: 0.4, asOf: 'm', source: 'manual', manual: true } }, bad);
    expect(r2.store.USD.rate).toBe(50); expect(r2.errors.USD).toBeTruthy(); expect(r2.store.JPY.manual).toBe(true); expect(r2.errors.JPY).toBeUndefined();
    void ok;
  });
});

describe('backup', () => {
  it('round-trips and rejects bad files', async () => {
    const s = new MemoryStore(); s.d.portfolios = [P('l', 'local', 'PHP')]; s.d.transactions = [T('l', 'BUY', '2026-12-01', 'X', 1, 1)];
    const b = JSON.stringify(exportBackup(await s.load()));
    const d = parseBackup(b);
    expect(d.portfolios.length).toBe(1); expect(d.transactions.length).toBe(1);
    expect(() => parseBackup('nope')).toThrow(); expect(() => parseBackup('{"app":"x"}')).toThrow();
    const bad = JSON.parse(b); bad.transactions[0].portfolioId = 'zzz';
    expect(() => parseBackup(JSON.stringify(bad))).toThrow(/transaction/);
  });
});

import { parsePhisix, parseYahoo, parseStooq } from '../feed/build-feed.mjs';
describe('feed parsers (mock payloads; live sources not reachable from the build sandbox)', () => {
  it('phisix', () => {
    const r = parsePhisix({ as_of: '2026-12-10T15:00:00+08:00', stocks: [{ name: 'X', price: { currency: 'PHP', amount: 110 }, percent_change: 10, volume: 1, symbol: 'XYZ' }, { symbol: 'BAD', price: { amount: 0 } }] });
    expect(r['PSE:XYZ'].price).toBe(110); expect(r['PSE:XYZ'].prevClose).toBeCloseTo(100); expect(r['PSE:BAD']).toBeUndefined(); expect(r['PSE:XYZ'].asOf).toBe('2026-12-10');
  });
  it('yahoo', () => {
    const r = parseYahoo({ chart: { result: [{ meta: { regularMarketPrice: 250, chartPreviousClose: 248, regularMarketTime: 1765324800, currency: 'USD' } }] } }, 'US:AAPL');
    expect(r['US:AAPL'].price).toBe(250); expect(r['US:AAPL'].currency).toBe('USD'); expect(parseYahoo({}, 'US:Z')).toEqual({});
  });
});

describe('stooq fallback parser', () => {
  it('parses a quote row and rejects N/D', () => {
    const ok = parseStooq('Symbol,Date,Time,Open,High,Low,Close,Volume\nSPMO.US,2026-12-09,22:00:12,1,2,1,98.5,100', 'US:SPMO');
    expect(ok['US:SPMO']).toMatchObject({ price: 98.5, asOf: '2026-12-09', source: 'stooq' });
    expect(parseStooq('Symbol,Date,Time,Open,High,Low,Close,Volume\nX.US,N/D,N/D,N/D,N/D,N/D,N/D,N/D', 'US:X')).toEqual({});
  });
});
