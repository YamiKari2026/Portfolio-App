import type { Portfolio, PriceMap, Tx, QuotePrice } from './types';
import { buildPositions, priceUp, type PricedPosition } from './positions';
import { savingsAccounts, type SavingsAccount } from './savings';

/** Key used to look a holding up in the price map. */
export function priceKey(p: Pick<Portfolio, 'type'>, ticker: string): string {
  const t = ticker.trim().toUpperCase();
  if (t.includes(':')) return t;
  return p.type === 'international' ? `US:${t}` : `PSE:${t}`;
}

export interface PortfolioSummary {
  portfolio: Portfolio;
  currency: string;
  value: number;
  cost: number;
  unrealized: number;
  realized: number;
  dividends: number;
  totalPnl: number;
  dayChange: number;
  dayChangeEstimated: boolean;
  positions: PricedPosition[]; // equity portfolios
  accounts: SavingsAccount[];  // savings portfolios
  unpriced: string[];          // open tickers with no price (carried at cost)
  stale: string[];             // open tickers using stale prices
  warnings: string[];
}

/**
 * Daily change = net gains versus a baseline, never deposits.
 * For each ticker: (value now) - (baseline qty * prevClose) - (net cash put in today via buys, minus sells) + dividends received today.
 * Tickers with no prevClose contribute 0 (flagged via no prevClose rather than guessed).
 */
export function dailyChange(positions: PricedPosition[], txs: Tx[], today: string): number {
  let total = 0;
  const priorPos = buildPositions(txs, previousDay(today));
  for (const p of positions) {
    const q = p.priceInfo;
    if (!q || q.prevClose == null) continue;
    const base = priorPos.get(p.ticker);
    const baseQty = base?.qty ?? 0;
    let netInvestedToday = 0;
    let divToday = 0;
    for (const t of txs) {
      if (t.ticker !== p.ticker || t.date !== today) continue;
      if (t.type === 'BUY') netInvestedToday += t.qty * t.price + t.fees;
      else if (t.type === 'SELL') netInvestedToday -= t.qty * t.price - t.fees;
      else if (t.type === 'DIVIDEND') divToday += t.qty * t.price - t.fees;
    }
    total += p.qty * q.price - baseQty * q.prevClose - netInvestedToday + divToday;
  }
  return total;
}

function previousDay(d: string): string {
  const dt = new Date(d + 'T00:00:00Z');
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

export function summarize(portfolio: Portfolio, txsAll: Tx[], prices: PriceMap, today: string): PortfolioSummary {
  const txs = txsAll.filter(t => t.portfolioId === portfolio.id);
  const base: PortfolioSummary = {
    portfolio, currency: portfolio.currency, value: 0, cost: 0, unrealized: 0, realized: 0, dividends: 0,
    totalPnl: 0, dayChange: 0, dayChangeEstimated: false, positions: [], accounts: [], unpriced: [], stale: [], warnings: [],
  };
  if (portfolio.type === 'savings') {
    const accts = savingsAccounts(portfolio, txs);
    base.accounts = accts;
    base.value = accts.reduce((s, a) => s + a.balance, 0);
    base.cost = accts.reduce((s, a) => s + a.netDeposits, 0);
    base.dividends = accts.reduce((s, a) => s + a.interestEarned, 0); // interest shown as income
    base.totalPnl = base.dividends;
    base.dayChange = accts.reduce((s, a) => s + a.estDailyInterest, 0);
    base.dayChangeEstimated = true; // accrual from user-defined yield, not a market price
    return base;
  }
  const raw = buildPositions(txs);
  const positions: PricedPosition[] = [];
  for (const p of raw.values()) {
    const q = prices[priceKey(portfolio, p.ticker)];
    const pp = priceUp(p, q);
    positions.push(pp);
    base.warnings.push(...p.warnings);
    if (p.qty > 0) {
      if (!q) base.unpriced.push(p.ticker);
      else if (q.stale) base.stale.push(p.ticker);
    }
  }
  base.positions = positions;
  for (const p of positions) {
    base.value += p.value;
    base.cost += p.cost;
    base.unrealized += p.unrealized;
    base.realized += p.realized;
    base.dividends += p.dividends;
  }
  base.totalPnl = base.realized + base.unrealized + base.dividends;
  base.dayChange = dailyChange(positions, txs, today);
  return base;
}

export type FxMap = Record<string, { rate: number; asOf: string; source: string } | undefined>; // currency -> PHP

export interface Overall {
  value: number; cost: number; totalPnl: number; dayChange: number;
  byType: Record<string, number>;
  rows: Array<{ summary: PortfolioSummary; fxRate: number | null; valuePHP: number | null; dayChangePHP: number | null; totalPnlPHP: number | null }>;
  missingFx: string[];
}

export function overall(summaries: PortfolioSummary[], fx: FxMap): Overall {
  const o: Overall = { value: 0, cost: 0, totalPnl: 0, dayChange: 0, byType: { local: 0, international: 0, savings: 0 }, rows: [], missingFx: [] };
  for (const s of summaries) {
    const cur = s.currency.toUpperCase();
    const rate = cur === 'PHP' ? 1 : fx[cur]?.rate ?? null;
    if (rate == null) {
      o.missingFx.push(cur);
      o.rows.push({ summary: s, fxRate: null, valuePHP: null, dayChangePHP: null, totalPnlPHP: null });
      continue;
    }
    const row = { summary: s, fxRate: rate, valuePHP: s.value * rate, dayChangePHP: s.dayChange * rate, totalPnlPHP: s.totalPnl * rate };
    o.rows.push(row);
    o.value += row.valuePHP; o.cost += s.cost * rate; o.totalPnl += row.totalPnlPHP; o.dayChange += row.dayChangePHP;
    o.byType[s.portfolio.type] += row.valuePHP;
  }
  return o;
}

export type { QuotePrice };
