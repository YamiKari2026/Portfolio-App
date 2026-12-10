export interface FxRate { rate: number; asOf: string; source: string; manual?: boolean }
export type FxStore = Record<string, FxRate>; // currency -> PHP

/** Free, no-key sources, tried in order. Rates are indicative (reference/mid), not broker execution rates. */
export const FX_SOURCES = [
  {
    name: 'frankfurter (ECB)',
    url: (c: string) => `https://api.frankfurter.dev/v1/latest?base=${c}&symbols=PHP`,
    parse: (j: any) => ({ rate: j?.rates?.PHP as number, asOf: j?.date as string }),
  },
  {
    name: 'open.er-api.com',
    url: (c: string) => `https://open.er-api.com/v6/latest/${c}`,
    parse: (j: any) => ({ rate: j?.rates?.PHP as number, asOf: (j?.time_last_update_utc ? new Date(j.time_last_update_utc).toISOString().slice(0, 10) : '') as string }),
  },
];

export async function fetchRate(cur: string, fetchFn: typeof fetch = fetch): Promise<FxRate> {
  const errors: string[] = [];
  for (const s of FX_SOURCES) {
    try {
      const r = await fetchFn(s.url(cur));
      if (!r.ok) throw new Error(String(r.status));
      const { rate, asOf } = s.parse(await r.json());
      if (typeof rate === 'number' && rate > 0 && isFinite(rate)) return { rate, asOf: asOf || new Date().toISOString().slice(0, 10), source: s.name };
      throw new Error('no PHP rate');
    } catch (e) { errors.push(`${s.name}: ${(e as Error).message}`); }
  }
  throw new Error(errors.join('; '));
}

/**
 * Refresh needed currencies. A manual override always wins and is never replaced.
 * On failure the last good rate stays in the cache (the UI shows its "as of").
 */
export async function refreshFx(currencies: string[], cache: FxStore, fetchFn: typeof fetch = fetch): Promise<{ store: FxStore; errors: Record<string, string> }> {
  const store: FxStore = { ...cache };
  const errors: Record<string, string> = {};
  for (const c of currencies) {
    const cur = c.toUpperCase();
    if (cur === 'PHP' || store[cur]?.manual) continue;
    try { store[cur] = await fetchRate(cur, fetchFn); } catch (e) { errors[cur] = (e as Error).message; }
  }
  return { store, errors };
}
