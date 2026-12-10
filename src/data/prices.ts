import type { PriceMap, QuotePrice } from '../engine/types';

export interface FeedEntry { price: number; prevClose?: number; asOf: string; source: string; currency?: string }
export interface Feed { updated: string; prices: Record<string, FeedEntry>; notes?: string }
export interface Manual { price: number; asOf: string }

export const STALE_DAYS = 4; // covers a long weekend; funds (NAV lag) show their own as-of

const daysBetween = (a: string, b: string) => (Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86400000;

/**
 * Fallback chain per ticker: manual override > fresh feed price > feed price (stale) > last good cached price.
 * Never invents a price: returns no entry if nothing is known.
 */
export function resolvePrices(
  keys: string[], today: string, feed: Feed | null, cache: Record<string, FeedEntry>, manual: Record<string, Manual>,
): PriceMap {
  const out: PriceMap = {};
  for (const k of keys) {
    const m = manual[k];
    if (m) { out[k] = { price: m.price, asOf: m.asOf, source: 'manual', stale: false }; continue; }
    const f = feed?.prices[k];
    const c = cache[k];
    const pick = f && (!c || f.asOf >= c.asOf) ? f : c;
    if (!pick) continue;
    const q: QuotePrice = {
      price: pick.price, prevClose: pick.prevClose, asOf: pick.asOf,
      source: pick === c && pick !== f ? `${pick.source} (cached)` : pick.source,
      stale: daysBetween(pick.asOf, today) > STALE_DAYS,
    };
    out[k] = q;
  }
  return out;
}

/** Fetch the shared price feed. It holds no user data; the request carries none. */
export async function fetchFeed(url: string, fetchFn: typeof fetch = fetch): Promise<Feed> {
  const r = await fetchFn(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`feed ${r.status}`);
  const j = await r.json();
  if (!j || typeof j !== 'object' || typeof j.prices !== 'object') throw new Error('bad feed');
  return j as Feed;
}
