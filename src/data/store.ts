import type { Portfolio, Tx } from '../engine/types';
import type { FeedEntry, Manual } from './prices';
import type { FxStore } from './fx';

export interface Settings {
  manualPrices: Record<string, Manual>;
  priceCache: Record<string, FeedEntry>;   // last good price per ticker
  fx: FxStore;
  disclaimerAccepted?: boolean;
  lastBackupAt?: string;
  feedUpdated?: string;
}
export const emptySettings = (): Settings => ({ manualPrices: {}, priceCache: {}, fx: {} });

export interface Data { portfolios: Portfolio[]; transactions: Tx[]; settings: Settings }

export interface Store {
  load(): Promise<Data>;
  putPortfolio(p: Portfolio): Promise<void>;
  deletePortfolio(id: string): Promise<void>;
  putTx(t: Tx): Promise<void>;
  deleteTx(id: string): Promise<void>;
  saveSettings(s: Settings): Promise<void>;
  replaceAll(d: Data): Promise<void>;
}

export class MemoryStore implements Store {
  d: Data = { portfolios: [], transactions: [], settings: emptySettings() };
  async load() { return structuredClone(this.d); }
  async putPortfolio(p: Portfolio) { this.d.portfolios = [...this.d.portfolios.filter(x => x.id !== p.id), p]; }
  async deletePortfolio(id: string) { this.d.portfolios = this.d.portfolios.filter(x => x.id !== id); this.d.transactions = this.d.transactions.filter(t => t.portfolioId !== id); }
  async putTx(t: Tx) { this.d.transactions = [...this.d.transactions.filter(x => x.id !== t.id), t]; }
  async deleteTx(id: string) { this.d.transactions = this.d.transactions.filter(x => x.id !== id); }
  async saveSettings(s: Settings) { this.d.settings = s; }
  async replaceAll(d: Data) { this.d = structuredClone(d); }
}

const DB = 'portfolio-app', VER = 1;
function req<T>(r: IDBRequest<T>): Promise<T> { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
function done(tx: IDBTransaction): Promise<void> { return new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); }); }

/** All user data lives only in this browser's IndexedDB. */
export class IdbStore implements Store {
  private dbp: Promise<IDBDatabase>;
  constructor(factory: IDBFactory = indexedDB) {
    this.dbp = new Promise((res, rej) => {
      const o = factory.open(DB, VER);
      o.onupgradeneeded = () => {
        const db = o.result;
        db.createObjectStore('portfolios', { keyPath: 'id' });
        const t = db.createObjectStore('transactions', { keyPath: 'id' });
        t.createIndex('portfolioId', 'portfolioId');
        db.createObjectStore('kv');
      };
      o.onsuccess = () => res(o.result); o.onerror = () => rej(o.error);
    });
  }
  async load(): Promise<Data> {
    const db = await this.dbp;
    const t = db.transaction(['portfolios', 'transactions', 'kv'], 'readonly');
    const [portfolios, transactions, s] = await Promise.all([
      req(t.objectStore('portfolios').getAll()), req(t.objectStore('transactions').getAll()), req(t.objectStore('kv').get('settings')),
    ]);
    return { portfolios, transactions, settings: { ...emptySettings(), ...(s ?? {}) } };
  }
  private async w(stores: string[], fn: (t: IDBTransaction) => void) {
    const db = await this.dbp; const t = db.transaction(stores, 'readwrite'); fn(t); await done(t);
  }
  putPortfolio(p: Portfolio) { return this.w(['portfolios'], t => { t.objectStore('portfolios').put(p); }); }
  async deletePortfolio(id: string) {
    const db = await this.dbp; const t = db.transaction(['portfolios', 'transactions'], 'readwrite');
    t.objectStore('portfolios').delete(id);
    const idx = t.objectStore('transactions').index('portfolioId');
    const keys = await req(idx.getAllKeys(id));
    for (const k of keys) t.objectStore('transactions').delete(k);
    await done(t);
  }
  putTx(x: Tx) { return this.w(['transactions'], t => { t.objectStore('transactions').put(x); }); }
  deleteTx(id: string) { return this.w(['transactions'], t => { t.objectStore('transactions').delete(id); }); }
  saveSettings(s: Settings) { return this.w(['kv'], t => { t.objectStore('kv').put(s, 'settings'); }); }
  replaceAll(d: Data) {
    return this.w(['portfolios', 'transactions', 'kv'], t => {
      t.objectStore('portfolios').clear(); t.objectStore('transactions').clear();
      d.portfolios.forEach(p => t.objectStore('portfolios').put(p));
      d.transactions.forEach(x => t.objectStore('transactions').put(x));
      t.objectStore('kv').put(d.settings, 'settings');
    });
  }
}
