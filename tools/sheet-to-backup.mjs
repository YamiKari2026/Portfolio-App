// Converts a CSV export of the "Transactions" tab (File > Download > CSV) into an app backup JSON.
// Usage: node tools/sheet-to-backup.mjs transactions.csv > backup.json   (read-only on your sheet)
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

export function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
const num = s => { const n = parseFloat(String(s ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };
const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
export function parseDate(s) {
  const m = /^([A-Za-z]{3}) (\d{1,2}), (\d{4})$/.exec(s.trim());
  if (!m || !MONTHS[m[1]]) return null;
  return `${m[3]}-${String(MONTHS[m[1]]).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

export function convert(csv, now = new Date().toISOString()) {
  const rows = parseCsv(csv);
  const mk = (name, type, currency) => ({ id: randomUUID(), name, type, currency, createdAt: now, updatedAt: now });
  const stocks = mk('PSE Stocks', 'local', 'PHP');
  const funds = mk('Funds (UITF/MF)', 'local', 'PHP');
  const savings = mk('Savings', 'savings', 'PHP'); savings.yields = {};
  const txs = []; const skipped = {}; const mismatches = [];
  for (const r of rows) {
    const date = parseDate(r[1] ?? '');
    if (!date) continue; // header / blank
    const type = r[2], asset = r[3], ticker = (r[4] ?? '').trim();
    const qty = num(r[5]), price = num(r[6]), fees = num(r[7]), total = num(r[8]);
    const base = { id: randomUUID(), date, ticker, qty, price, fees, updatedAt: now };
    const skip = why => { skipped[why] = (skipped[why] ?? 0) + 1; };
    if (asset === 'CASH') { skip('CASH rows (not modelled)'); continue; }
    if (asset === 'Broker') { skip('Broker transfers (Gotrade: add holdings in an international portfolio)'); continue; }
    if (asset === 'Stock' || asset === 'MF') {
      const p = asset === 'Stock' ? stocks : funds;
      if (type === 'DIVIDEND') { txs.push({ ...base, portfolioId: p.id, type, qty: 1, price: total, fees: 0 }); continue; }
      if (type !== 'BUY' && type !== 'SELL') { skip(`unknown type ${type}`); continue; }
      const calc = type === 'BUY' ? qty * price + fees : qty * price - fees;
      if (Math.abs(calc - total) > 0.05) mismatches.push({ date, type, ticker, calc: +calc.toFixed(2), sheetTotal: total });
      txs.push({ ...base, portfolioId: p.id, type });
    } else if (asset === 'HYS' || asset === 'PAGIBIG') {
      const t = type === 'BUY' ? 'DEPOSIT' : type === 'SELL' ? 'WITHDRAW' : type === 'DIVIDEND' ? 'INTEREST' : null;
      if (!t) { skip(`unknown type ${type}`); continue; }
      txs.push({ ...base, portfolioId: savings.id, type: t, qty: 1, price: total, fees: 0 });
    } else skip(`unknown asset ${asset}`);
  }
  const used = new Set(txs.map(t => t.portfolioId));
  const portfolios = [stocks, funds, savings].filter(p => used.has(p.id));
  return { backup: { app: 'portfolio-app', version: 1, exportedAt: now, portfolios, transactions: txs, settings: {} }, skipped, mismatches };
}

if (process.argv[1] && process.argv[1].endsWith('sheet-to-backup.mjs')) {
  const file = process.argv[2];
  if (!file) { console.error('usage: node tools/sheet-to-backup.mjs transactions.csv > backup.json'); process.exit(1); }
  const { backup, skipped, mismatches } = convert(readFileSync(file, 'utf8'));
  console.error('skipped:', skipped, '\ntotal mismatches:', mismatches);
  console.log(JSON.stringify(backup, null, 1));
}
