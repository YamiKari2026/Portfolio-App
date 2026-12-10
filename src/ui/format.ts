export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function money(n: number, cur = 'PHP', opts: { sign?: boolean } = {}): string {
  let s: string;
  try {
    s = new Intl.NumberFormat('en-PH', { style: 'currency', currency: cur, currencyDisplay: cur === 'PHP' ? 'symbol' : 'code', maximumFractionDigits: 2 }).format(Math.abs(n));
  } catch { s = `${cur} ${Math.abs(n).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`; }
  const neg = n < -0.005, pos = n > 0.005;
  return (neg ? '-' : opts.sign && pos ? '+' : '') + s;
}
export const num = (n: number, d = 2) => n.toLocaleString('en-PH', { maximumFractionDigits: d });
export const cls = (n: number) => (n > 0.005 ? 'pos' : n < -0.005 ? 'neg' : '');
export const pct = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
export function localToday(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function ago(iso: string | undefined): string {
  if (!iso) return 'never';
  return iso.slice(0, 10);
}
