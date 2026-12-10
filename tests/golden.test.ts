import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
// @ts-ignore plain ESM tool
import { convert } from '../tools/sheet-to-backup.mjs';
import { buildPositions, round2 } from '../src/engine/positions';
import { summarize, overall } from '../src/engine/portfolio';
import type { Tx, Portfolio } from '../src/engine/types';

const csv = readFileSync(new URL('./fixtures/ict.csv', import.meta.url), 'utf8');
const { backup, skipped, mismatches } = convert(csv, '2026-12-10T00:00:00Z');
const txs = backup.transactions as Tx[];
const ports = backup.portfolios as Portfolio[];

describe('golden: Louis Transactions tab -> ICT (average cost)', () => {
  it('imports with zero total mismatches vs the sheet Total column', () => {
    expect(mismatches).toEqual([]);
    expect(skipped['CASH rows (not modelled)']).toBe(1);
  });
  const ict = buildPositions(txs.filter(t => t.ticker === 'ICT')).get('ICT')!;
  it('average cost 810.48', () => expect(round2(ict.avgCost)).toBe(810.48));
  it('realized -1,852.91', () => expect(round2(ict.realized)).toBe(-1852.91));
  it('dividends 321.30', () => expect(round2(ict.dividends)).toBe(321.3));
  it('unrealized +481.35 and total -1,050.26 at the sheet price', () => {
    // price implied by the sheet's unrealized: (481.35 + cost) / qty
    const price = (481.35 + ict.cost) / ict.qty;
    const stocks = ports.find(p => p.name === 'PSE Stocks')!;
    const s = summarize(stocks, txs, { 'PSE:ICT': { price, asOf: '2026-12-10', source: 'test', stale: false } }, '2026-12-10');
    const pos = s.positions.find(p => p.ticker === 'ICT')!;
    expect(round2(pos.unrealized)).toBe(481.35);
    expect(round2(pos.totalPnl)).toBe(-1050.26);
    console.log(`ICT qty=${ict.qty} cost=${round2(ict.cost)} implied price=${price.toFixed(4)}`);
  });
});
