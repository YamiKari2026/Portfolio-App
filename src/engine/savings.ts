import type { Portfolio, Tx } from './types';
import { sortTx } from './positions';

export interface SavingsAccount {
  name: string;
  balance: number;
  netDeposits: number;
  interestEarned: number;
  yieldPct: number;          // user-defined assumption, percent per year
  estYearlyInterest: number; // balance * yield
  estDailyInterest: number;  // estYearly / 365
}

/** Savings balance = deposits - withdrawals + interest. Yield is a user-defined assumption, never fetched. */
export function savingsAccounts(portfolio: Portfolio, txs: Tx[]): SavingsAccount[] {
  const m = new Map<string, SavingsAccount>();
  const get = (n: string) => {
    let a = m.get(n);
    if (!a) {
      const y = portfolio.yields?.[n] ?? 0;
      a = { name: n, balance: 0, netDeposits: 0, interestEarned: 0, yieldPct: y, estYearlyInterest: 0, estDailyInterest: 0 };
      m.set(n, a);
    }
    return a;
  };
  for (const t of sortTx(txs)) {
    const amt = t.qty * t.price - (t.type === 'INTEREST' ? t.fees : 0);
    const a = get(t.ticker);
    if (t.type === 'DEPOSIT') { a.balance += amt; a.netDeposits += amt; }
    else if (t.type === 'WITHDRAW') { a.balance -= amt; a.netDeposits -= amt; }
    else if (t.type === 'INTEREST') { a.balance += amt; a.interestEarned += amt; }
  }
  for (const n of Object.keys(portfolio.yields ?? {})) get(n);
  for (const a of m.values()) {
    a.estYearlyInterest = Math.max(0, a.balance) * a.yieldPct / 100;
    a.estDailyInterest = a.estYearlyInterest / 365;
  }
  return [...m.values()];
}
