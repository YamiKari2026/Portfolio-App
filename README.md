# Portfolio Tracker (beta MVP)

Installable, offline-capable, local-first PWA. Sub portfolios (Local / International / Savings) roll up into an Overall Portfolio in PHP.
All user data lives in the browser's IndexedDB. No accounts, no backend holding user data.

## Run
- `npm install`, then `npm run dev` (dev) or `npm run build && npm run preview` (production build, service worker active).
- `npm test` runs the engine tests (golden test against Louis's Transactions tab).
- Deploy: upload `dist/` to any static host (GitHub Pages, Cloudflare Pages, Netlify). Must be HTTPS to install. `base` is relative, so subpaths work.

## Layout
- `src/engine/` pure TS: average-cost positions, realized/unrealized, dividends, daily change, savings accrual, overall + FX roll-up.
- `src/data/` IndexedDB store (+ in-memory), backup export/import with validation, price resolution (manual > feed > cached, stale flag), FX fetch (frankfurter, then open.er-api.com) with manual override.
- `src/main.ts`, `src/ui/` mobile-first UI. `public/` manifest, service worker, icons, `prices.json` (**demo data**).
- `feed/build-feed.mjs` builds the shared `prices.json` (phisix, then Yahoo, then last good). `.github/workflows/feed.yml` schedules it (needs a repo). `feed/tickers.json` = which tickers get auto prices.
- `tools/sheet-to-backup.mjs` converts a CSV export of the Transactions tab into an importable backup (read-only on the sheet).

## Data model (sync-ready)
Portfolio {id uuid, name, type, currency, yields, createdAt, updatedAt}; Tx {id uuid, portfolioId, type, date, ticker, qty, price, fees, note, updatedAt}.
Everything else (positions, P&L, daily change) is derived, never stored.

## Conventions
- BUY cost = qty*price + fees. SELL proceeds = qty*price - fees. Average cost basis.
- DIVIDEND and savings DEPOSIT/WITHDRAW/INTEREST are entered as a net amount.
- Daily change = value now - (baseline qty * prev close) - net cash put into trades today + dividends today. Deposits excluded. Savings = estimated accrual from the user's own yield.
- Price key: `PSE:<ticker>` for local, `US:<ticker>` for international (or type `EXCH:TICKER`).
