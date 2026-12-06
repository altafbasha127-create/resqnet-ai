// IndexedDB wrapper. All app data lives in the browser on this device only.
//
// Object stores (schema version 1):
//   reports    - every evidence record (SOS, satellite, visual, thermal), own and received
//   transfers  - exchange history (bundles exported / imported / ACKs)
//   peers      - other RESQNET devices met through bundles (alias + public key fingerprint)
//   settings   - key/value settings (alias, passphrase, weights, ...)
//   keys       - this device's signing key pair (non-extractable private CryptoKey)
//   reviews    - human review decisions on incident groupings
//   assets     - imported offline basemap image

export const DB_VERSION = 1;

const SCHEMA = [
  ['reports', { keyPath: 'id' }, ['type', 'status', 'createdAt', 'isDemo']],
  ['transfers', { keyPath: 'id' }, ['at']],
  ['peers', { keyPath: 'deviceId' }, []],
  ['settings', { keyPath: 'key' }, []],
  ['keys', { keyPath: 'id' }, []],
  ['reviews', { keyPath: 'id' }, []],
  ['assets', { keyPath: 'id' }, []],
];

const promisify = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

export class Database {
  constructor(name = 'resqnet') {
    this.name = name;
    this._db = null;
  }

  async open() {
    if (this._db) return this._db;
    if (!('indexedDB' in globalThis)) throw new Error('This browser does not support IndexedDB, so data cannot be stored.');
    this._db = await new Promise((resolve, reject) => {
      const req = indexedDB.open(this.name, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const [store, opts, indexes] of SCHEMA) {
          if (!db.objectStoreNames.contains(store)) {
            const os = db.createObjectStore(store, opts);
            for (const idx of indexes) os.createIndex(idx, idx);
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Could not open the local database.'));
      req.onblocked = () => reject(new Error('The database is open in another tab with an older version. Close other RESQNET tabs.'));
    });
    this._db.onversionchange = () => this.close();
    return this._db;
  }

  async _store(store, mode) {
    const db = await this.open();
    return db.transaction(store, mode).objectStore(store);
  }

  async get(store, key) {
    return promisify((await this._store(store, 'readonly')).get(key));
  }

  async all(store) {
    return promisify((await this._store(store, 'readonly')).getAll());
  }

  async put(store, value) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put(value);
      tx.oncomplete = () => resolve(value);
      tx.onerror = () => reject(tx.error || new Error('Database write failed'));
      tx.onabort = () => reject(tx.error || new Error('Database write aborted (storage may be full)'));
    });
  }

  /** Writes several records to one store atomically. */
  async putMany(store, values) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      const os = tx.objectStore(store);
      for (const v of values) os.put(v);
      tx.oncomplete = () => resolve(values.length);
      tx.onerror = () => reject(tx.error || new Error('Database write failed'));
      tx.onabort = () => reject(tx.error || new Error('Database write aborted (storage may be full)'));
    });
  }

  async delete(store, key) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async clear(store) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  close() {
    if (this._db) this._db.close();
    this._db = null;
  }

  static deleteDatabase(name) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
      req.onblocked = () => resolve();
    });
  }

  // ---- settings helpers ----
  async getSetting(key, fallback = null) {
    const row = await this.get('settings', key);
    return row ? row.value : fallback;
  }

  async setSetting(key, value) {
    return this.put('settings', { key, value });
  }
}
