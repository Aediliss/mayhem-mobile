/**
 * FORK: the balloon flights heard here, kept in this browser (IndexedDB) until they are deleted. Each write reads the kept
 * flight and adds to it in one transaction, so two panels or tabs hearing the same balloon do not undo each other. Where
 * storage is blocked they last as long as the page, and [kept] says so.
 */
import { KEEP_FLIGHTS, byNewest, mergeFlight, sameFlight, type Flight } from './flights.js';

const DB = 'mm-balloon-flights', STORE = 'flights';

const done = (t: IDBTransaction) => new Promise<void>((res, rej) => { t.oncomplete = () => res(); t.onerror = t.onabort = () => rej(t.error ?? new Error('aborted')); });
const got = <T>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export class FlightStore {
  private db: Promise<IDBDatabase> | null = null;
  private readonly cache = new Map<string, Flight>();
  private readonly gone = new Set<string>();
  /** False: this browser does not keep them. */
  kept = true;
  get list(): Flight[] { return byNewest([...this.cache.values()]); }
  get(id: string): Flight | undefined { return this.cache.get(id); }

  private open(): Promise<IDBDatabase> {
    return this.db ??= new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore(STORE, { keyPath: 'id' }).createIndex('key', 'key'); };
      r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); this.db = null; }; r.result.onclose = () => { this.db = null; }; res(r.result); };
      r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('storage blocked'));
    }).catch(e => { this.db = null; throw e; });
  }

  /** Reads them all again (another tab may have added some), and drops the oldest past the limit. */
  async load(): Promise<void> {
    try {
      const db = await this.open(), t = db.transaction(STORE, 'readwrite'), end = done(t), s = t.objectStore(STORE);
      const all = byNewest((await got(s.getAll() as IDBRequest<Flight[]>)).filter(f => !this.gone.has(f.id)));
      for (const f of all.slice(KEEP_FLIGHTS)) s.delete(f.id);
      await end;
      this.cache.clear(); for (const f of all.slice(0, KEEP_FLIGHTS)) this.cache.set(f.id, f);
      this.kept = true;
    } catch { this.kept = false; }
  }

  /** Adds what the radio has now to the flight it belongs to. */
  async save(now: Flight): Promise<void> {
    let f: Flight | null = null;
    try {
      const db = await this.open(), t = db.transaction(STORE, 'readwrite'), end = done(t), s = t.objectStore(STORE);
      end.catch(() => undefined);
      const old = await got(s.index('key').getAll(now.key) as IDBRequest<Flight[]>);
      f = mergeFlight(sameFlight(old, now), now); s.put(f);
      if (!old.some(o => o.id === f!.id) && await got(s.count()) > KEEP_FLIGHTS) for (const o of byNewest(await got(s.getAll() as IDBRequest<Flight[]>)).slice(KEEP_FLIGHTS)) { s.delete(o.id); this.cache.delete(o.id); }
      await end; this.kept = true;
    } catch { this.kept = false; f = mergeFlight(sameFlight(this.list, now), now); }
    if (this.gone.has(f.id)) { await this.drop(f.id); return; }
    this.cache.set(f.id, f); for (const o of this.list.slice(KEEP_FLIGHTS)) this.cache.delete(o.id);
  }

  async remove(id: string): Promise<void> { this.gone.add(id); this.cache.delete(id); await this.drop(id); }
  private async drop(id: string): Promise<void> {
    try { const t = (await this.open()).transaction(STORE, 'readwrite'), end = done(t); t.objectStore(STORE).delete(id); await end; } catch { this.kept = false; }
  }
}
