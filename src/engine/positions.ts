import type { Tx, QuotePrice } from './types';

export interface Position {
  ticker: string;
  qty: number;
  cost: number; // total cost basis of open shares (incl. fees)
  avgCost: number;
  realized: number;
  dividends: number;
  warnings: string[];
}

export interface PricedPosition extends Position {
  price?: number;
  value: number;
  unrealized: number;
  totalPnl: number; // realized + unrealized + dividends
  priceInfo?: QuotePrice;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
export const round2 = r2;

/** Stable chronological order: by date, original order breaks ties. */
export function sortTx<T extends { date: string }>(txs: T[]): T[] {
  return txs.map((t, i) => [t, i] as const)
    .sort((a, b) => (a[0].date < b[0].date ? -1 : a[0].date > b[0].date ? 1 : a[1] - b[1]))
    .map(x => x[0]);
}

/** Weighted average-cost positions. Equity-style types only (BUY, SELL, DIVIDEND). */
export function buildPositions(txs: Tx[], upTo?: string): Map<string, Position> {
  const map = new Map<string, Position>();
  for (const t of sortTx(txs)) {
    if (upTo && t.date > upTo) continue;
    if (t.type !== 'BUY' && t.type !== 'SELL' && t.type !== 'DIVIDEND') continue;
    const key = t.ticker;
    let p = map.get(key);
    if (!p) { p = { ticker: key, qty: 0, cost: 0, avgCost: 0, realized: 0, dividends: 0, warnings: [] }; map.set(key, p); }
    if (t.type === 'BUY') {
      p.cost += t.qty * t.price + t.fees;
      p.qty += t.qty;
    } else if (t.type === 'SELL') {
      let q = t.qty;
      if (q > p.qty + 1e-9) { p.warnings.push(`Sold ${t.qty} on ${t.date} but only ${p.qty} held`); q = p.qty; }
      const avg = p.qty > 0 ? p.cost / p.qty : 0;
      // proceeds net of fees, scaled if clamped
      const proceeds = (t.qty * t.price - t.fees) * (t.qty > 0 ? q / t.qty : 0);
      p.realized += proceeds - avg * q;
      p.cost -= avg * q;
      p.qty -= q;
      if (p.qty < 1e-9) { p.qty = 0; p.cost = 0; }
    } else {
      p.dividends += t.qty * t.price - t.fees;
    }
    p.avgCost = p.qty > 0 ? p.cost / p.qty : 0;
  }
  return map;
}

export function priceUp(p: Position, q?: QuotePrice): PricedPosition {
  const price = q?.price;
  const value = price != null ? p.qty * price : p.cost; // no price -> carry at cost, flagged by priceInfo undefined
  const unrealized = price != null ? value - p.cost : 0;
  return { ...p, price, value, unrealized, totalPnl: p.realized + unrealized + p.dividends, priceInfo: q };
}
