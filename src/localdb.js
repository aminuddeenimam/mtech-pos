// M-Tech POS — IndexedDB data layer (sync-aware version)
// Local storage is always the first write target (so the UI never blocks on network).
// Every record gets a clientId so the server can dedupe if the same write is sent twice.

const DB_NAME = 'mtech_pos_v2';
const DB_VERSION = 1;

let dbInstance = null;

function generateClientId() {
  return 'c_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
}

export function openDB() {
  if (dbInstance) return Promise.resolve(dbInstance);

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains('items')) {
        const items = db.createObjectStore('items', { keyPath: 'clientId' });
        items.createIndex('name', 'name', { unique: false });
        items.createIndex('serverId', 'serverId', { unique: false });
      }

      if (!db.objectStoreNames.contains('sales')) {
        const sales = db.createObjectStore('sales', { keyPath: 'clientId' });
        sales.createIndex('timestamp', 'timestamp', { unique: false });
        sales.createIndex('serverId', 'serverId', { unique: false });
      }

      // Outbox: queue of writes waiting to be pushed to the server.
      if (!db.objectStoreNames.contains('outbox')) {
        const outbox = db.createObjectStore('outbox', { keyPath: 'id', autoIncrement: true });
        outbox.createIndex('createdAt', 'createdAt', { unique: false });
      }

      // Meta: small key-value store for things like lastSyncTime.
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };

    request.onsuccess = (event) => {
      dbInstance = event.target.result;
      resolve(dbInstance);
    };

    request.onerror = (event) => reject(event.target.error);
  });
}

function tx(db, stores, mode = 'readonly') {
  return db.transaction(stores, mode);
}

function promisify(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// ---------- META ----------

export async function getMeta(key) {
  const db = await openDB();
  const t = tx(db, ['meta']);
  const result = await promisify(t.objectStore('meta').get(key));
  return result ? result.value : null;
}

export async function setMeta(key, value) {
  const db = await openDB();
  const t = tx(db, ['meta'], 'readwrite');
  await promisify(t.objectStore('meta').put({ key, value }));
}

// ---------- OUTBOX ----------

export async function queueOutbox(type, payload) {
  const db = await openDB();
  const t = tx(db, ['outbox'], 'readwrite');
  const record = { type, payload, createdAt: Date.now() };
  return promisify(t.objectStore('outbox').add(record));
}

export async function getOutbox() {
  const db = await openDB();
  const t = tx(db, ['outbox']);
  const all = await promisify(t.objectStore('outbox').getAll());
  return all.sort((a, b) => a.createdAt - b.createdAt);
}

export async function removeFromOutbox(id) {
  const db = await openDB();
  const t = tx(db, ['outbox'], 'readwrite');
  return promisify(t.objectStore('outbox').delete(id));
}

// ---------- ITEMS ----------

export async function getAllItemsLocal() {
  const db = await openDB();
  const t = tx(db, ['items']);
  return promisify(t.objectStore('items').getAll());
}

export async function getItemLocal(clientId) {
  const db = await openDB();
  const t = tx(db, ['items']);
  return promisify(t.objectStore('items').get(clientId));
}

export async function putItemLocal(item) {
  const db = await openDB();
  const t = tx(db, ['items'], 'readwrite');
  await promisify(t.objectStore('items').put(item));
  return item;
}

export async function deleteItemLocal(clientId) {
  const db = await openDB();
  const t = tx(db, ['items'], 'readwrite');
  return promisify(t.objectStore('items').delete(clientId));
}

// Create a new item locally (instant), queue it for sync.
export async function createItem(fields) {
  const clientId = generateClientId();
  const item = {
    clientId,
    serverId: null,
    name: fields.name,
    category: fields.category || 'Uncategorized',
    brand: fields.brand || '',
    compatibility: fields.compatibility || '',
    costPrice: Number(fields.costPrice) || 0,
    sellPrice: Number(fields.sellPrice) || 0,
    qty: Number(fields.qty) || 0,
    lowStockThreshold: Number(fields.lowStockThreshold) || 3,
    updatedAt: Date.now(),
    deleted: false,
  };
  await putItemLocal(item);
  await queueOutbox('item:create', item);
  return item;
}

export async function updateItemLocal(clientId, changes) {
  const existing = await getItemLocal(clientId);
  if (!existing) throw new Error('Item not found locally');
  const updated = { ...existing, ...changes, updatedAt: Date.now() };
  await putItemLocal(updated);
  await queueOutbox('item:update', { clientId, serverId: existing.serverId, changes });
  return updated;
}

export async function deleteItemAndQueue(clientId) {
  const existing = await getItemLocal(clientId);
  if (!existing) return;
  await updateItemLocal(clientId, { deleted: true });
  await queueOutbox('item:delete', { clientId, serverId: existing.serverId });
}

// ---------- SALES ----------

export async function getAllSalesLocal() {
  const db = await openDB();
  const t = tx(db, ['sales']);
  const all = await promisify(t.objectStore('sales').getAll());
  return all.sort((a, b) => b.timestamp - a.timestamp);
}

export async function putSaleLocal(sale) {
  const db = await openDB();
  const t = tx(db, ['sales'], 'readwrite');
  await promisify(t.objectStore('sales').put(sale));
  return sale;
}

// Records a sale instantly in local storage (deducting local stock optimistically),
// and queues it for sync. Server will re-validate stock when it processes the queue.
export async function createSale(cart, paymentMethod, customerName) {
  if (!cart || cart.length === 0) throw new Error('Cart is empty');

  // Optimistic local stock check
  for (const line of cart) {
    const item = await getItemLocal(line.itemClientId);
    if (!item) throw new Error(`Item ${line.name} not found locally`);
    if (item.qty < line.qty) throw new Error(`Not enough stock for ${item.name}. Available: ${item.qty}`);
  }

  const clientId = generateClientId();
  const total = cart.reduce((sum, l) => sum + l.qty * l.priceEach, 0);
  const sale = {
    clientId,
    serverId: null,
    timestamp: Date.now(),
    lines: cart.map((l) => ({
      itemClientId: l.itemClientId,
      itemServerId: l.itemServerId || null,
      name: l.name,
      qty: l.qty,
      priceEach: l.priceEach,
    })),
    total,
    paymentMethod,
    customerName: customerName || '',
  };
  await putSaleLocal(sale);

  // Deduct local stock optimistically so the UI reflects it immediately
  for (const line of cart) {
    const item = await getItemLocal(line.itemClientId);
    await putItemLocal({ ...item, qty: item.qty - line.qty, updatedAt: Date.now() });
  }

  await queueOutbox('sale:create', sale);
  return sale;
}

export async function clearAllLocalData() {
  const db = await openDB();
  const t = tx(db, ['items', 'sales', 'outbox', 'meta'], 'readwrite');
  await Promise.all([
    promisify(t.objectStore('items').clear()),
    promisify(t.objectStore('sales').clear()),
    promisify(t.objectStore('outbox').clear()),
    promisify(t.objectStore('meta').clear()),
  ]);
}
