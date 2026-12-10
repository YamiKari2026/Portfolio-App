import type { Portfolio, Tx } from '../engine/types';
import type { Data } from './store';
import { emptySettings } from './store';

export interface Backup { app: 'portfolio-app'; version: 1; exportedAt: string; portfolios: Portfolio[]; transactions: Tx[]; settings: Data['settings'] | Record<string, never> }

export function exportBackup(d: Data, now = new Date().toISOString()): Backup {
  // price/FX caches are not user data and are rebuilt; keep manual overrides only.
  return { app: 'portfolio-app', version: 1, exportedAt: now, portfolios: d.portfolios, transactions: d.transactions,
    settings: { manualPrices: d.settings.manualPrices, priceCache: {}, fx: Object.fromEntries(Object.entries(d.settings.fx).filter(([, v]) => v.manual)) } };
}

const TYPES = ['local', 'international', 'savings'];
const TX = ['BUY', 'SELL', 'DIVIDEND', 'DEPOSIT', 'WITHDRAW', 'INTEREST'];
const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Validates untrusted JSON. Throws with a readable reason; never partially applies. */
export function parseBackup(text: string): Data {
  let j: any;
  try { j = JSON.parse(text); } catch { throw new Error('Not a valid JSON file'); }
  if (!j || j.app !== 'portfolio-app' || j.version !== 1) throw new Error('Not a backup from this app');
  if (!Array.isArray(j.portfolios) || !Array.isArray(j.transactions)) throw new Error('Backup is missing portfolios or transactions');
  const ids = new Set<string>();
  for (const p of j.portfolios) {
    if (typeof p.id !== 'string' || typeof p.name !== 'string' || !TYPES.includes(p.type) || typeof p.currency !== 'string') throw new Error('Bad portfolio in backup');
    ids.add(p.id);
  }
  j.transactions.forEach((t: any, i: number) => {
    if (typeof t.id !== 'string' || !ids.has(t.portfolioId) || !TX.includes(t.type) || !isDate(t.date) || typeof t.ticker !== 'string'
      || !Number.isFinite(t.qty) || !Number.isFinite(t.price) || !Number.isFinite(t.fees)) throw new Error(`Bad transaction #${i + 1} in backup`);
  });
  return { portfolios: j.portfolios, transactions: j.transactions, settings: { ...emptySettings(), ...(j.settings ?? {}) } };
}
