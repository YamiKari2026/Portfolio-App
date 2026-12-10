export type PortfolioType = 'local' | 'international' | 'savings';
export type TxType = 'BUY' | 'SELL' | 'DIVIDEND' | 'DEPOSIT' | 'WITHDRAW' | 'INTEREST';

/** Every record has a UUID and updatedAt so sync can be added later without a migration. */
export interface Portfolio {
  id: string;
  name: string;
  type: PortfolioType;
  /** ISO currency code. local = PHP. international = user's choice. savings = user's choice (default PHP). */
  currency: string;
  /** savings only: account name -> user-defined yield per year, in percent (e.g. 3.5). */
  yields?: Record<string, number>;
  createdAt: string;
  updatedAt: string;
}

export interface Tx {
  id: string;
  portfolioId: string;
  type: TxType;
  /** YYYY-MM-DD, interpreted as a Manila-agnostic calendar date. */
  date: string;
  /** Ticker (BUY/SELL/DIVIDEND) or account name (savings). */
  ticker: string;
  qty: number;
  price: number;
  /** Commissions + taxes. BUY cost = qty*price + fees. SELL proceeds = qty*price - fees. */
  fees: number;
  note?: string;
  updatedAt: string;
}

export interface QuotePrice {
  price: number;
  /** Previous close, used as the baseline for daily change. */
  prevClose?: number;
  asOf: string;
  source: string;
  stale: boolean;
}
export type PriceMap = Record<string, QuotePrice | undefined>;
