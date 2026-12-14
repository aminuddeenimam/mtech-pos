// IndexedDB: the device's own copy of everything, so the shop keeps selling without internet
const DB_NAME = 'mtech-pos-v2';
const STORES = ['products', 'stock', 'customers', 'suppliers', 'sales', 'locations', 'users', 'kv', 'outbox'];
let dbp;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) {
        if (db.objectStoreNames.contains(s)) continue;
        if (s === 'kv') db.createObjectStore(s);
        else if (s === 'outbox') db.createObjectStore(s, { keyPath: 'seq', autoIncrement: true });
        else if (s === 'stock') db.createObjectStore(s, { keyPath: 'key' });
        else db.createObjectStore(s, { keyPath: 'key' }); // key = server id or "c:" + clientId
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function run(store, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const st = tx.objectStore(store);
    let out;
    Promise.resolve(fn(st)).then((v) => { out = v; });
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error);
  }));
}
const req2p = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const idb = {
  all: (store) => run(store, 'readonly', (st) => req2p(st.getAll())),
  get: (store, key) => run(store, 'readonly', (st) => req2p(st.get(key))),
  put: (store, value, key) => run(store, 'readwrite', (st) => { key === undefined ? st.put(value) : st.put(value, key); }),
  putMany: (store, values) => run(store, 'readwrite', (st) => { values.forEach((v) => st.put(v)); }),
  del: (store, key) => run(store, 'readwrite', (st) => { st.delete(key); }),
  clear: (store) => run(store, 'readwrite', (st) => { st.clear(); }),
  add: (store, value) => run(store, 'readwrite', (st) => req2p(st.add(value))),
  async wipe() { for (const s of STORES) if (s !== 'outbox') await this.clear(s); }, // unsent work is never wiped
};
