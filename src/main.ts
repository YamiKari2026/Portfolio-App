import './style.css';
import type { Portfolio, PortfolioType, Tx, TxType, PriceMap } from './engine/types';
import { summarize, overall, priceKey, type PortfolioSummary } from './engine/portfolio';
import { sortTx } from './engine/positions';
import { IdbStore, MemoryStore, emptySettings, type Data, type Store } from './data/store';
import { fetchFeed, resolvePrices, type Feed } from './data/prices';
import { refreshFx } from './data/fx';
import { exportBackup, parseBackup } from './data/backup';
import { esc, money, num, cls, pct, localToday, ago } from './ui/format';

const BASE = import.meta.env.BASE_URL;
const FEED_URL = (import.meta.env.VITE_FEED_URL as string | undefined) || `${BASE}prices.json`;
const COMMON_CUR = ['USD', 'EUR', 'GBP', 'JPY', 'SGD', 'HKD', 'AUD', 'CAD', 'CHF', 'CNY', 'KRW', 'AED'];
const uuid = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();

type Modal =
  | { k: 'disclaimer' }
  | { k: 'portfolio'; edit?: Portfolio }
  | { k: 'tx'; portfolioId: string; edit?: Tx; ticker?: string }
  | { k: 'price'; key: string; ticker: string }
  | { k: 'fx'; cur: string }
  | { k: 'account'; portfolioId: string; name?: string };

const S = {
  store: null as unknown as Store,
  persistent: 'unknown' as string,
  data: { portfolios: [], transactions: [], settings: emptySettings() } as Data,
  feed: null as Feed | null,
  feedError: '' as string,
  fxErrors: {} as Record<string, string>,
  prices: {} as PriceMap,
  route: '' as string,
  modal: null as Modal | null,
  toast: '' as string,
  txType: 'BUY' as TxType,
  storageWarning: '' as string,
};

const app = document.getElementById('app')!;
const today = () => localToday();

/* ---------- data helpers ---------- */
function allKeys(): string[] {
  const ks = new Set<string>();
  for (const p of S.data.portfolios) if (p.type !== 'savings')
    for (const t of S.data.transactions) if (t.portfolioId === p.id) ks.add(priceKey(p, t.ticker));
  return [...ks];
}
function recompute() {
  S.prices = resolvePrices(allKeys(), today(), S.feed, S.data.settings.priceCache, S.data.settings.manualPrices);
}
function summaries(): PortfolioSummary[] {
  return S.data.portfolios.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(p => summarize(p, S.data.transactions, S.prices, today()));
}
async function saveSettings() { await S.store.saveSettings(S.data.settings); }
function toast(msg: string) { S.toast = msg; render(); setTimeout(() => { if (S.toast === msg) { S.toast = ''; render(); } }, 3200); }

/* ---------- network refresh ---------- */
async function refreshPrices() {
  try {
    S.feed = await fetchFeed(FEED_URL);
    S.feedError = '';
    // remember last good prices for offline / outage use
    const cache = S.data.settings.priceCache;
    for (const [k, v] of Object.entries(S.feed.prices)) if (!cache[k] || v.asOf >= cache[k].asOf) cache[k] = v;
    S.data.settings.feedUpdated = S.feed.updated;
    await saveSettings();
  } catch (e) { S.feedError = (e as Error).message || 'failed'; }
  recompute(); render();
}
async function refreshRates() {
  const need = [...new Set(S.data.portfolios.filter(p => p.currency.toUpperCase() !== 'PHP').map(p => p.currency.toUpperCase()))];
  if (!need.length) return;
  const { store, errors } = await refreshFx(need, S.data.settings.fx);
  // merge into the *current* settings: the user may have set a manual rate while this was in flight
  for (const [c, v] of Object.entries(store)) if (!S.data.settings.fx[c]?.manual) S.data.settings.fx[c] = v;
  S.fxErrors = errors;
  await saveSettings(); render();
}
async function refreshAll() { await Promise.all([refreshPrices(), refreshRates()]); }

/* ---------- rendering ---------- */
const typeLabel: Record<PortfolioType, string> = { local: 'Local (PSE)', international: 'International', savings: 'Savings' };
const typeColor: Record<string, string> = { local: '#0f766e', international: '#2563eb', savings: '#d97706' };

function render() {
  const [r0, r1, r2, r3] = S.route.split('/');
  let body = '', title = 'Overall Portfolio', back = false;
  if (r0 === 'settings') { title = 'Settings'; back = true; body = settingsView(); }
  else if (r0 === 'p' && r1) {
    const p = S.data.portfolios.find(x => x.id === r1);
    if (!p) { body = '<main><p>Portfolio not found.</p></main>'; back = true; title = 'Not found'; }
    else if (r2 === 't' && r3) { title = decodeURIComponent(r3); back = true; body = holdingView(p, decodeURIComponent(r3)); }
    else { title = p.name; back = true; body = portfolioView(p); }
  } else body = homeView();
  const tabs = `<nav class="tabs"><div><button data-a="go" data-to="" class="${r0 !== 'settings' ? 'on' : ''}">Portfolio</button><button data-a="go" data-to="settings" class="${r0 === 'settings' ? 'on' : ''}">Settings</button></div></nav>`;
  const head = `<header class="top">${back ? '<button class="icon" data-a="back" aria-label="Back">←</button>' : ''}<h1>${esc(title)}</h1>${r0 === '' || !r0 ? '<button class="icon" data-a="refresh" aria-label="Refresh">⟳</button>' : ''}</header>`;
  app.innerHTML = head + body + tabs + modalView() + (S.toast ? `<div class="toast">${esc(S.toast)}</div>` : '');
}

function homeView(): string {
  const sums = summaries();
  if (!sums.length) {
    return `<main><div class="card"><div class="hero">Welcome</div><p class="sub">Create a portfolio to start. Choose <b>Local</b> (PSE stocks and funds), <b>International</b> (any currency) or <b>Savings</b> (Maya, Salmon, cash). They all roll up here in PHP.</p><button class="primary" data-a="newPortfolio">Create your first portfolio</button></div>
      <p class="sub">Your data stays on this phone. Back it up under Settings.</p></main>`;
  }
  const o = overall(sums, S.data.settings.fx);
  const base = o.value - o.dayChange;
  const dayPct = base > 0 ? (o.dayChange / base) * 100 : 0;
  const warns: string[] = [];
  if (o.missingFx.length) warns.push(`No exchange rate for ${[...new Set(o.missingFx)].join(', ')}. Those portfolios are left out of the totals until you refresh or set a rate.`);
  const unpriced = sums.flatMap(s => s.unpriced.map(t => `${t}`));
  if (unpriced.length) warns.push(`No price for ${unpriced.join(', ')}. Carried at cost. Set a manual price on the holding.`);
  const stale = sums.flatMap(s => s.stale);
  if (stale.length) warns.push(`Stale prices: ${stale.join(', ')}.`);
  if (S.feedError && !S.feed) warns.push(`Price feed unavailable (${esc(S.feedError)}). Using last known prices.`);
  if (S.storageWarning) warns.push(S.storageWarning);
  const backupDue = S.data.transactions.length > 0 && (!S.data.settings.lastBackupAt || Date.now() - Date.parse(S.data.settings.lastBackupAt) > 30 * 864e5);
  if (backupDue) warns.push('No recent backup. Export one in Settings so a cleared browser does not wipe your data.');
  const tot = o.value || 1;
  const bar = (['local', 'international', 'savings'] as const).filter(t => o.byType[t] > 0)
    .map(t => `<i style="width:${(o.byType[t] / tot * 100).toFixed(1)}%;background:${typeColor[t]}"></i>`).join('');
  const legend = (['local', 'international', 'savings'] as const).filter(t => o.byType[t] > 0)
    .map(t => `<span class="sub"><span style="color:${typeColor[t]}">●</span> ${typeLabel[t]} ${(o.byType[t] / tot * 100).toFixed(0)}%</span>`).join(' &nbsp; ');
  const rows = o.rows.map(r => {
    const s = r.summary, p = s.portfolio;
    const foreign = p.currency.toUpperCase() !== 'PHP';
    const fxl = foreign ? `<div class="sub">${esc(money(s.value, s.currency))} @ ${r.fxRate != null ? num(r.fxRate, 4) : '—'}${r.fxRate != null ? ` · ${esc(S.data.settings.fx[p.currency.toUpperCase()]?.manual ? 'manual' : ago(S.data.settings.fx[p.currency.toUpperCase()]?.asOf))}` : ' · no rate'}</div>` : '';
    return `<button class="item" data-a="go" data-to="p/${p.id}">
      <div class="row"><b>${esc(p.name)}<span class="tag">${typeLabel[p.type]}</span></b><b class="mono">${r.valuePHP != null ? money(r.valuePHP) : '—'}</b></div>
      <div class="row"><span class="sub">${s.positions.filter(x => x.qty > 0).length || s.accounts.length} ${p.type === 'savings' ? 'accounts' : 'holdings'}</span><span class="mono ${cls(r.dayChangePHP ?? 0)}">${r.dayChangePHP != null ? money(r.dayChangePHP, 'PHP', { sign: true }) : ''}${s.dayChangeEstimated ? ' est.' : ''}</span></div>${fxl}</button>`;
  }).join('');
  return `<main>
    ${warns.map(w => `<div class="warn">${w}</div>`).join('')}
    <div class="card"><div class="sub">Total value (PHP)</div><div class="hero mono">${money(o.value)}</div>
      <div class="row"><span class="sub">Today</span><b class="mono ${cls(o.dayChange)}">${money(o.dayChange, 'PHP', { sign: true })} (${pct(dayPct)})</b></div>
      <div class="row"><span class="sub">Total gain</span><b class="mono ${cls(o.totalPnl)}">${money(o.totalPnl, 'PHP', { sign: true })}</b></div>
      <div class="bar">${bar}</div><div>${legend}</div>
      <p class="sub" style="margin:10px 0 0">Today's change = net gains vs previous close. Deposits and trade cash are excluded. Savings shows estimated accrual from your yield.</p></div>
    <div class="card" style="padding:4px 14px">${rows}</div>
    <button data-a="newPortfolio" style="width:100%">+ Add portfolio</button>
    <p class="sub" style="margin-top:14px">Prices as of ${esc(ago(S.feed?.updated ?? S.data.settings.feedUpdated))}. Informational tracker only, not investment advice.</p>
  </main>`;
}

function priceBadge(q: PortfolioSummary['positions'][number]['priceInfo']): string {
  if (!q) return '<span class="tag" style="color:var(--warn)">no price</span>';
  return `<span class="tag" style="${q.stale ? 'color:var(--warn)' : ''}">${esc(q.source)} · ${esc(q.asOf.slice(0, 10))}${q.stale ? ' · stale' : ''}</span>`;
}

function portfolioView(p: Portfolio): string {
  const s = summarize(p, S.data.transactions, S.prices, today());
  const fx = p.currency.toUpperCase() === 'PHP' ? null : S.data.settings.fx[p.currency.toUpperCase()];
  const phpLine = p.currency.toUpperCase() === 'PHP' ? '' : `<div class="sub">${fx ? `≈ ${money(s.value * fx.rate)} @ ${num(fx.rate, 4)} (${esc(fx.manual ? 'manual' : fx.source)}, ${esc(ago(fx.asOf))})` : 'No exchange rate yet'} · <button class="link" data-a="fx" data-cur="${esc(p.currency.toUpperCase())}">set rate</button></div>`;
  let list = '';
  if (p.type === 'savings') {
    list = s.accounts.map(a => `<div class="item"><div class="row"><b>${esc(a.name)}</b><b class="mono">${money(a.balance, p.currency)}</b></div>
      <div class="row"><span class="sub">Yield ${a.yieldPct}% (your assumption) · est. ${money(a.estYearlyInterest, p.currency)}/yr</span><button class="link" data-a="account" data-name="${esc(a.name)}">edit</button></div>
      <div class="row"><span class="sub">Net deposits ${money(a.netDeposits, p.currency)} · interest ${money(a.interestEarned, p.currency)}</span></div></div>`).join('') || '<p class="sub">No accounts yet.</p>';
    list += `<button class="link" data-a="account" data-name="">+ Add account</button>`;
  } else {
    const open = s.positions.filter(x => x.qty > 0).sort((a, b) => b.value - a.value);
    list = open.map(x => `<button class="item" data-a="go" data-to="p/${p.id}/t/${encodeURIComponent(x.ticker)}">
      <div class="row"><b>${esc(x.ticker)}</b><b class="mono">${money(x.value, p.currency)}</b></div>
      <div class="row"><span class="sub mono">${num(x.qty, 4)} @ ${num(x.avgCost, 2)} avg</span><span class="mono ${cls(x.unrealized)}">${x.price != null ? money(x.unrealized, p.currency, { sign: true }) : ''}</span></div>
      <div class="row"><span class="sub mono">${x.price != null ? num(x.price, 4) : ''}</span>${priceBadge(x.priceInfo)}</div></button>`).join('') || '<p class="sub">No open holdings.</p>';
    const closed = s.positions.filter(x => x.qty === 0);
    if (closed.length) list += `<h2>Closed</h2>` + closed.map(x => `<button class="item" data-a="go" data-to="p/${p.id}/t/${encodeURIComponent(x.ticker)}"><div class="row"><b>${esc(x.ticker)}</b><span class="mono ${cls(x.realized + x.dividends)}">${money(x.realized + x.dividends, p.currency, { sign: true })}</span></div></button>`).join('');
  }
  return `<main>
    ${s.warnings.map(w => `<div class="warn">${esc(w)}</div>`).join('')}
    <div class="card"><div class="sub">${typeLabel[p.type]} · ${esc(p.currency)}</div><div class="hero mono">${money(s.value, p.currency)}</div>${phpLine}
      <div class="row"><span class="sub">Today${s.dayChangeEstimated ? ' (est. accrual)' : ''}</span><b class="mono ${cls(s.dayChange)}">${money(s.dayChange, p.currency, { sign: true })}</b></div>
      ${p.type === 'savings' ? `<div class="row"><span class="sub">Interest earned</span><b class="mono">${money(s.dividends, p.currency)}</b></div>` : `
      <div class="row"><span class="sub">Unrealized</span><b class="mono ${cls(s.unrealized)}">${money(s.unrealized, p.currency, { sign: true })}</b></div>
      <div class="row"><span class="sub">Realized</span><b class="mono ${cls(s.realized)}">${money(s.realized, p.currency, { sign: true })}</b></div>
      <div class="row"><span class="sub">Dividends</span><b class="mono">${money(s.dividends, p.currency)}</b></div>
      <div class="row"><span class="sub"><b>Total gain</b></span><b class="mono ${cls(s.totalPnl)}">${money(s.totalPnl, p.currency, { sign: true })}</b></div>`}
    </div>
    <h2>${p.type === 'savings' ? 'Accounts' : 'Holdings'}</h2><div class="card" style="padding:4px 14px">${list}</div>
    <div class="row" style="margin-top:14px"><button data-a="editPortfolio" data-id="${p.id}">Edit portfolio</button><button class="danger" data-a="delPortfolio" data-id="${p.id}">Delete</button></div>
    <button class="primary fab" data-a="addTx" data-pid="${p.id}">+ Transaction</button>
  </main>`;
}

function holdingView(p: Portfolio, ticker: string): string {
  const txs = sortTx(S.data.transactions.filter(t => t.portfolioId === p.id && t.ticker === ticker)).reverse();
  if (p.type === 'savings') {
    return `<main><div class="card">${txRows(txs, p)}</div><button class="primary fab" data-a="addTx" data-pid="${p.id}" data-ticker="${esc(ticker)}">+ Transaction</button></main>`;
  }
  const s = summarize(p, S.data.transactions, S.prices, today());
  const x = s.positions.find(y => y.ticker === ticker);
  const key = priceKey(p, ticker);
  const man = S.data.settings.manualPrices[key];
  return `<main>
    ${x ? `<div class="card"><div class="sub">${num(x.qty, 4)} units · avg cost ${num(x.avgCost, 4)}</div><div class="hero mono">${money(x.value, p.currency)}</div>
      <div class="row"><span class="sub">Price</span><span class="mono">${x.price != null ? num(x.price, 4) : '—'} ${priceBadge(x.priceInfo)}</span></div>
      <div class="row"><span class="sub">Unrealized</span><b class="mono ${cls(x.unrealized)}">${money(x.unrealized, p.currency, { sign: true })}</b></div>
      <div class="row"><span class="sub">Realized</span><b class="mono ${cls(x.realized)}">${money(x.realized, p.currency, { sign: true })}</b></div>
      <div class="row"><span class="sub">Dividends</span><b class="mono">${money(x.dividends, p.currency)}</b></div>
      <div class="row"><span class="sub"><b>Total gain</b></span><b class="mono ${cls(x.totalPnl)}">${money(x.totalPnl, p.currency, { sign: true })}</b></div>
      <div class="row" style="margin-top:12px"><button data-a="price" data-key="${esc(key)}" data-ticker="${esc(ticker)}">${man ? 'Edit manual price' : 'Set manual price'}</button>${man ? `<button class="danger" data-a="clearPrice" data-key="${esc(key)}">Use feed price</button>` : ''}</div></div>` : ''}
    <h2>Transactions</h2><div class="card" style="padding:4px 14px">${txRows(txs, p)}</div>
    <button class="primary fab" data-a="addTx" data-pid="${p.id}" data-ticker="${esc(ticker)}">+ Transaction</button></main>`;
}

function txRows(txs: Tx[], p: Portfolio): string {
  if (!txs.length) return '<p class="sub">No transactions.</p>';
  return txs.map(t => {
    const amt = t.type === 'BUY' ? t.qty * t.price + t.fees : t.type === 'SELL' ? t.qty * t.price - t.fees : t.qty * t.price - (t.type === 'DIVIDEND' ? t.fees : 0);
    const detail = ['BUY', 'SELL'].includes(t.type) ? `${num(t.qty, 4)} @ ${num(t.price, 4)}${t.fees ? ` + fees ${num(t.fees)}` : ''}` : '';
    return `<button class="item" data-a="editTx" data-id="${t.id}"><div class="row"><b>${t.type}</b><b class="mono">${money(amt, p.currency)}</b></div><div class="row"><span class="sub">${t.date} ${esc(p.type === 'savings' ? t.ticker : '')}</span><span class="sub mono">${detail}</span></div>${t.note ? `<div class="sub">${esc(t.note)}</div>` : ''}</button>`;
  }).join('');
}

function settingsView(): string {
  const d = S.data;
  const fxs = Object.entries(d.settings.fx).map(([c, v]) => `<div class="row"><span>1 ${esc(c)} = ${num(v.rate, 4)} PHP <span class="tag">${esc(v.manual ? 'manual' : v.source)} · ${esc(ago(v.asOf))}</span></span><button class="link" data-a="fx" data-cur="${esc(c)}">edit</button></div>`).join('') || '<p class="sub">No foreign currencies yet.</p>';
  const errs = Object.entries(S.fxErrors).map(([c, e]) => `<div class="warn">Could not fetch ${esc(c)}: ${esc(e)}</div>`).join('');
  return `<main>
    <div class="card"><b>Backup</b><p class="sub">Your data is stored only in this browser on this device. Clearing site data or (on iPhone) long inactivity can erase it. Export a backup regularly. Last backup: ${esc(ago(d.settings.lastBackupAt))}.</p>
      <div class="row"><button class="primary" data-a="export">Export backup</button><button data-a="import">Import backup</button></div>
      <input id="importFile" type="file" accept="application/json,.json" hidden />
      <p class="sub">Browser storage: ${esc(S.persistent)}.</p></div>
    <div class="card"><b>Exchange rates to PHP</b>${errs}<div style="margin-top:8px">${fxs}</div><button class="link" data-a="refresh">Refresh rates and prices</button>
      <p class="sub">Rates are indicative (free public sources), not your broker's rate. Set a manual rate to override.</p></div>
    <div class="card"><b>Prices</b><p class="sub">Shared feed updated ${esc(ago(d.settings.feedUpdated))}${S.feedError ? ` · last fetch failed (${esc(S.feedError)})` : ''}. Prices come from unofficial public sources, can be delayed or wrong, and can be overridden per holding. Funds and UITFs show their NAV date.</p></div>
    <div class="card"><b>Privacy</b><p class="sub">No account, no login, no analytics. Your portfolios and transactions never leave this device. The app only downloads a public price file and exchange rates; those requests do not contain your holdings. Never enter broker passwords anywhere.</p></div>
    <div class="card"><b>Disclaimer</b><p class="sub">This is a record-keeping and information tool, not investment advice and not a broker. Figures may be inaccurate. Check against your broker statements. Verify tax and fee treatment yourself.</p></div>
    <button class="danger" data-a="wipe" style="width:100%">Delete all data on this device</button>
    <p class="sub" style="margin-top:12px">Beta v0.1</p></main>`;
}

function modalView(): string {
  const m = S.modal; if (!m) return '';
  const wrap = (inner: string) => `<div class="modal" data-a="closeModalBg"><div>${inner}</div></div>`;
  if (m.k === 'disclaimer') return wrap(`<h2 style="margin-top:0;color:var(--ink)">Before you start</h2>
    <p>Portfolio Tracker (beta) is a record-keeping tool. It is <b>not investment advice</b>, and prices from public sources may be delayed or wrong.</p>
    <p><b>Privacy:</b> everything you enter stays on this phone. There is no account. Back up your data from Settings, because clearing browser data erases it. Never share broker passwords.</p>
    <button class="primary" data-a="accept" style="width:100%">I understand</button>`);
  if (m.k === 'portfolio') {
    const e = m.edit; const hasTx = e && S.data.transactions.some(t => t.portfolioId === e.id);
    return wrap(`<h2 style="margin-top:0;color:var(--ink)">${e ? 'Edit' : 'New'} portfolio</h2><form data-form="portfolio">
      <label>Name</label><input name="name" required maxlength="40" value="${esc(e?.name ?? '')}" placeholder="e.g. Dragonfi, Gotrade, Savings" />
      <label>Type</label><div class="seg" id="typeSeg">${(['local', 'international', 'savings'] as const).map((t, i) => `<label style="margin:0"><input type="radio" name="type" value="${t}" ${(e?.type ?? 'local') === t ? 'checked' : ''} ${e ? 'disabled' : ''} style="width:auto"> ${typeLabel[t]}</label>`).join('')}</div>
      <label>Currency (3-letter code)</label><input name="currency" required maxlength="3" minlength="3" list="curs" value="${esc(e?.currency ?? 'PHP')}" ${hasTx ? 'readonly' : ''} style="text-transform:uppercase" />
      <datalist id="curs">${['PHP', ...COMMON_CUR].map(c => `<option value="${c}">`).join('')}</datalist>
      <p class="sub">Local is PHP. International: the currency your broker holds these in (e.g. USD). Totals convert to PHP using the latest rate. ${hasTx ? 'Currency is locked once you have transactions.' : ''}</p>
      <div class="row"><button type="button" data-a="closeModal">Cancel</button><button class="primary">Save</button></div></form>`);
  }
  if (m.k === 'tx') {
    const p = S.data.portfolios.find(x => x.id === m.portfolioId)!; const e = m.edit;
    const types: TxType[] = p.type === 'savings' ? ['DEPOSIT', 'WITHDRAW', 'INTEREST'] : ['BUY', 'SELL', 'DIVIDEND'];
    const cur = e?.type ?? (types.includes(S.txType) ? S.txType : types[0]);
    const isAmount = p.type === 'savings' || cur === 'DIVIDEND';
    const known = [...new Set(S.data.transactions.filter(t => t.portfolioId === p.id).map(t => t.ticker))];
    const tick = e?.ticker ?? m.ticker ?? '';
    return wrap(`<h2 style="margin-top:0;color:var(--ink)">${e ? 'Edit' : 'Add'} transaction · ${esc(p.name)}</h2><form data-form="tx">
      <div class="seg">${types.map(t => `<button type="button" data-a="txType" data-t="${t}" class="${t === cur ? 'on' : ''}">${t}</button>`).join('')}</div>
      <label>Date</label><input name="date" type="date" required value="${e?.date ?? today()}" />
      <label>${p.type === 'savings' ? 'Account (e.g. Maya, Salmon, Cash)' : 'Ticker'}</label><input name="ticker" required value="${esc(tick)}" list="tk" autocapitalize="characters" ${p.type === 'savings' ? '' : 'placeholder="' + (p.type === 'international' ? 'AAPL' : 'ICT') + '"'} />
      <datalist id="tk">${known.map(k => `<option value="${esc(k)}">`).join('')}</datalist>
      ${isAmount ? `<label>Amount (${esc(p.currency)})${cur === 'DIVIDEND' ? ' — net cash received' : ''}</label><input name="amount" inputmode="decimal" required value="${e ? esc(e.qty * e.price) : ''}" />`
        : `<label>Quantity</label><input name="qty" inputmode="decimal" required value="${e ? esc(e.qty) : ''}" />
           <label>Price per unit (${esc(p.currency)})</label><input name="price" inputmode="decimal" required value="${e ? esc(e.price) : ''}" />
           <label>Fees and taxes (total, ${esc(p.currency)})</label><input name="fees" inputmode="decimal" value="${e ? esc(e.fees) : '0'}" />`}
      <label>Note (optional)</label><input name="note" maxlength="80" value="${esc(e?.note ?? '')}" />
      <input type="hidden" name="type" value="${cur}" /><input type="hidden" name="pid" value="${p.id}" /><input type="hidden" name="eid" value="${e?.id ?? ''}" />
      <div class="row" style="margin-top:14px"><button type="button" data-a="closeModal">Cancel</button>${e ? '<button type="button" class="danger" data-a="delTx" data-id="' + e.id + '">Delete</button>' : ''}<button class="primary">Save</button></div></form>`);
  }
  if (m.k === 'price') return wrap(`<h2 style="margin-top:0;color:var(--ink)">Manual price · ${esc(m.ticker)}</h2><form data-form="price"><input type="hidden" name="key" value="${esc(m.key)}" />
      <label>Price per unit</label><input name="price" inputmode="decimal" required />
      <p class="sub">Overrides the feed for this ticker until you clear it. Dated today.</p>
      <div class="row"><button type="button" data-a="closeModal">Cancel</button><button class="primary">Save</button></div></form>`);
  if (m.k === 'fx') return wrap(`<h2 style="margin-top:0;color:var(--ink)">${esc(m.cur)} → PHP rate</h2><form data-form="fx"><input type="hidden" name="cur" value="${esc(m.cur)}" />
      <label>1 ${esc(m.cur)} = ? PHP</label><input name="rate" inputmode="decimal" value="${esc(S.data.settings.fx[m.cur]?.rate ?? '')}" />
      <p class="sub">A manual rate stops automatic updates for this currency. Clear the box and save to go back to automatic.</p>
      <div class="row"><button type="button" data-a="closeModal">Cancel</button><button class="primary">Save</button></div></form>`);
  if (m.k === 'account') {
    const p = S.data.portfolios.find(x => x.id === m.portfolioId)!;
    return wrap(`<h2 style="margin-top:0;color:var(--ink)">${m.name ? 'Edit' : 'Add'} account</h2><form data-form="account"><input type="hidden" name="pid" value="${p.id}" /><input type="hidden" name="old" value="${esc(m.name ?? '')}" />
      <label>Account name</label><input name="name" required maxlength="30" value="${esc(m.name ?? '')}" />
      <label>Yield per year (%) — your own assumption</label><input name="yield" inputmode="decimal" value="${esc(p.yields?.[m.name ?? ''] ?? '')}" />
      <p class="sub">Used only for the estimated daily accrual. Real interest is whatever you record as INTEREST.</p>
      <div class="row"><button type="button" data-a="closeModal">Cancel</button><button class="primary">Save</button></div></form>`);
  }
  return '';
}

/* ---------- actions ---------- */
const parseNum = (v: FormDataEntryValue | null): number => { const n = parseFloat(String(v ?? '').replace(/,/g, '')); return n; };
const go = (to: string) => { location.hash = '#/' + to; };

async function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function onAction(el: HTMLElement, ev: Event) {
  const a = el.dataset.a!;
  switch (a) {
    case 'go': return go(el.dataset.to!);
    case 'back': return history.length > 1 ? history.back() : go('');
    case 'refresh': toast('Refreshing…'); return void refreshAll();
    case 'newPortfolio': S.modal = { k: 'portfolio' }; return render();
    case 'editPortfolio': S.modal = { k: 'portfolio', edit: S.data.portfolios.find(p => p.id === el.dataset.id) }; return render();
    case 'delPortfolio': {
      const p = S.data.portfolios.find(x => x.id === el.dataset.id)!;
      const n = S.data.transactions.filter(t => t.portfolioId === p.id).length;
      if (!confirm(`Delete "${p.name}" and its ${n} transactions? This cannot be undone (export a backup first).`)) return;
      await S.store.deletePortfolio(p.id); await reload(); go(''); return;
    }
    case 'addTx': S.txType = 'BUY'; S.modal = { k: 'tx', portfolioId: el.dataset.pid!, ticker: el.dataset.ticker }; { const p = S.data.portfolios.find(x => x.id === el.dataset.pid); S.txType = p?.type === 'savings' ? 'DEPOSIT' : 'BUY'; } return render();
    case 'editTx': { const t = S.data.transactions.find(x => x.id === el.dataset.id)!; S.modal = { k: 'tx', portfolioId: t.portfolioId, edit: t }; return render(); }
    case 'txType': {
      // preserve typed values while switching the type
      const form = el.closest('form')!; const fd = new FormData(form);
      S.txType = el.dataset.t as TxType;
      const m = S.modal as Extract<Modal, { k: 'tx' }>; m.ticker = String(fd.get('ticker') ?? ''); if (m.edit) m.edit = { ...m.edit, type: S.txType };
      return render();
    }
    case 'delTx': if (confirm('Delete this transaction?')) { await S.store.deleteTx(el.dataset.id!); S.modal = null; await reload(); } return;
    case 'price': S.modal = { k: 'price', key: el.dataset.key!, ticker: el.dataset.ticker! }; return render();
    case 'clearPrice': delete S.data.settings.manualPrices[el.dataset.key!]; await saveSettings(); recompute(); return render();
    case 'fx': S.modal = { k: 'fx', cur: el.dataset.cur! }; return render();
    case 'account': S.modal = { k: 'account', portfolioId: S.route.split('/')[1], name: el.dataset.name || undefined }; return render();
    case 'closeModal': S.modal = null; return render();
    case 'closeModalBg': if (ev.target === el && S.modal?.k !== 'disclaimer') { S.modal = null; render(); } return;
    case 'accept': S.data.settings.disclaimerAccepted = true; S.modal = null; await saveSettings(); return render();
    case 'export': {
      const text = JSON.stringify(exportBackup(S.data), null, 1);
      await download(`portfolio-backup-${today()}.json`, text);
      S.data.settings.lastBackupAt = nowIso(); await saveSettings(); return toast('Backup downloaded');
    }
    case 'import': return (document.getElementById('importFile') as HTMLInputElement).click();
    case 'wipe': if (confirm('Delete ALL portfolios and transactions on this device? Export a backup first.') && confirm('Really delete everything?')) {
      await S.store.replaceAll({ portfolios: [], transactions: [], settings: { ...emptySettings(), disclaimerAccepted: true } }); await reload(); go(''); } return;
  }
}

async function onSubmit(form: HTMLFormElement) {
  const fd = new FormData(form); const kind = form.dataset.form;
  const stamp = nowIso();
  if (kind === 'portfolio') {
    const m = S.modal as Extract<Modal, { k: 'portfolio' }>;
    const type = (m.edit?.type ?? String(fd.get('type') ?? 'local')) as PortfolioType;
    const currency = type === 'local' ? 'PHP' : String(fd.get('currency')).toUpperCase().trim();
    if (!/^[A-Z]{3}$/.test(currency)) return toast('Currency must be a 3-letter code');
    try { new Intl.NumberFormat('en', { style: 'currency', currency }); } catch { return toast('Unknown currency code'); }
    const p: Portfolio = m.edit ? { ...m.edit, name: String(fd.get('name')).trim(), currency, updatedAt: stamp }
      : { id: uuid(), name: String(fd.get('name')).trim(), type, currency, ...(type === 'savings' ? { yields: {} } : {}), createdAt: stamp, updatedAt: stamp };
    await S.store.putPortfolio(p); S.modal = null; await reload();
    if (!m.edit) { go('p/' + p.id); void refreshRates(); } return;
  }
  if (kind === 'tx') {
    const pid = String(fd.get('pid')); const p = S.data.portfolios.find(x => x.id === pid)!;
    const type = String(fd.get('type')) as TxType; const isAmt = p.type === 'savings' || type === 'DIVIDEND';
    const ticker = String(fd.get('ticker')).trim(); const t = p.type === 'savings' ? ticker : ticker.toUpperCase();
    const qty = isAmt ? 1 : parseNum(fd.get('qty')), price = isAmt ? parseNum(fd.get('amount')) : parseNum(fd.get('price')), fees = isAmt ? 0 : (parseNum(fd.get('fees')) || 0);
    if (!t || !Number.isFinite(qty) || !Number.isFinite(price) || qty <= 0 || price < 0 || fees < 0) return toast('Check the numbers');
    if (isAmt && price <= 0) return toast('Amount must be above 0');
    const eid = String(fd.get('eid'));
    const old = eid ? S.data.transactions.find(x => x.id === eid) : undefined;
    const tx: Tx = { id: old?.id ?? uuid(), portfolioId: pid, type, date: String(fd.get('date')), ticker: t, qty, price, fees, note: String(fd.get('note') ?? '').trim() || undefined, updatedAt: stamp };
    await S.store.putTx(tx); S.modal = null; await reload(); return;
  }
  if (kind === 'price') {
    const price = parseNum(fd.get('price')); if (!(price > 0)) return toast('Enter a price above 0');
    S.data.settings.manualPrices[String(fd.get('key'))] = { price, asOf: today() };
    await saveSettings(); S.modal = null; recompute(); return render();
  }
  if (kind === 'fx') {
    const cur = String(fd.get('cur')); const raw = String(fd.get('rate')).trim();
    if (!raw) { delete S.data.settings.fx[cur]; await saveSettings(); S.modal = null; render(); void refreshRates(); return; }
    const rate = parseNum(raw); if (!(rate > 0)) return toast('Enter a rate above 0');
    S.data.settings.fx[cur] = { rate, asOf: today(), source: 'manual', manual: true };
    await saveSettings(); S.modal = null; return render();
  }
  if (kind === 'account') {
    const pid = String(fd.get('pid')); const p = { ...S.data.portfolios.find(x => x.id === pid)! };
    const name = String(fd.get('name')).trim(); const old = String(fd.get('old')); const y = parseNum(fd.get('yield'));
    const yields = { ...(p.yields ?? {}) }; if (old && old !== name) delete yields[old];
    yields[name] = Number.isFinite(y) ? y : 0; p.yields = yields; p.updatedAt = stamp;
    if (old && old !== name) { // rename account in its transactions
      for (const t of S.data.transactions.filter(x => x.portfolioId === pid && x.ticker === old)) await S.store.putTx({ ...t, ticker: name, updatedAt: stamp });
    }
    await S.store.putPortfolio(p); S.modal = null; await reload(); return;
  }
}

async function reload() {
  const keep = { feedUpdated: S.data.settings.feedUpdated };
  S.data = await S.store.load();
  S.data.settings.feedUpdated ??= keep.feedUpdated;
  recompute(); render();
}

/* ---------- boot ---------- */
app.addEventListener('click', e => {
  const el = (e.target as HTMLElement).closest('[data-a]') as HTMLElement | null;
  if (el) void onAction(el, e);
});
app.addEventListener('submit', e => { e.preventDefault(); void onSubmit(e.target as HTMLFormElement); });
app.addEventListener('change', async e => {
  const t = e.target as HTMLInputElement;
  if (t.name === 'type' && t.type === 'radio') {
    const cur = t.form?.elements.namedItem('currency') as HTMLInputElement | null;
    if (cur) { cur.readOnly = t.value === 'local'; if (t.value === 'local') cur.value = 'PHP'; else if (cur.value === 'PHP' && t.value === 'international') cur.value = 'USD'; }
    return;
  }
  if (t.id !== 'importFile' || !t.files?.[0]) return;
  try {
    const d = parseBackup(await t.files[0].text());
    if (!confirm(`Replace everything on this device with the backup (${d.portfolios.length} portfolios, ${d.transactions.length} transactions)?`)) return;
    d.settings.disclaimerAccepted = true;
    await S.store.replaceAll(d); await reload(); go(''); toast('Backup restored'); void refreshAll();
  } catch (err) { toast((err as Error).message); }
  t.value = '';
});
window.addEventListener('hashchange', () => { S.route = location.hash.replace(/^#\/?/, ''); S.modal = S.modal?.k === 'disclaimer' ? S.modal : null; render(); window.scrollTo(0, 0); });

async function boot() {
  try { S.store = new IdbStore(); await (S.store as IdbStore).load(); }
  catch { S.store = new MemoryStore(); S.storageWarning = 'Browser storage is unavailable (private mode?). Data will be lost when you close this tab. Export backups.'; }
  S.data = await S.store.load();
  S.route = location.hash.replace(/^#\/?/, '');
  try { S.persistent = (await navigator.storage?.persist?.()) ? 'persistent (protected from automatic eviction)' : 'best-effort (can be cleared by the browser)'; } catch { S.persistent = 'unknown'; }
  if (!S.data.settings.disclaimerAccepted) S.modal = { k: 'disclaimer' };
  // show cached prices immediately, then refresh in the background
  recompute(); render();
  void refreshAll();
  if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register(`${BASE}sw.js`).catch(() => {});
}
void boot();
