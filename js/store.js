// App state + offline sync.
// Reads come from the device copy (IndexedDB). Sales, customers, debt payments and expenses work offline:
// they are saved on the device, shown at once, and sent to the server in order when the internet is back.
import { api, getToken, setToken, withLoc } from './api.js';
import { syncPush, pushSignOut } from './push.js';
import { idb } from './db.js';
import { uid, N } from './util.js';
import * as vault from './vault.js';

const listeners = new Set();
export const on = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = (what) => listeners.forEach((fn) => { try { fn(what); } catch (e) { console.error(e); } });

export const S = {
  user: null,
  branchId: null,
  settings: {},
  locations: [],
  users: [],
  products: new Map(),   // id -> product
  stock: new Map(),      // `${productId}:${locationId}` -> stock row
  customers: new Map(),  // key -> customer   (key = id or "c:clientId")
  suppliers: new Map(),
  sales: new Map(),      // key -> sale
  outbox: [],
  online: navigator.onLine,
  syncing: false,
  lastSync: null,
  aiEnabled: false,
};

const role = () => (S.user ? S.user.role : null);
export const isOwner = () => role() === 'owner';
export const isManager = () => role() === 'owner' || role() === 'manager';
export const isViewer = () => role() === 'viewer';
export const branch = () => S.locations.find((l) => l.id === S.branchId) || null;
export const branchName = (id) => (S.locations.find((l) => l.id === id) || {}).name || '';
export const userName = (id) => (S.users.find((u) => u.id === id) || {}).name || '';
export const setting = (k, def = {}) => S.settings[k] || def;
const keyOf = (row) => (row.id ? row.id : 'c:' + row.client_id);

export function qtyOf(productId, locationId = S.branchId) {
  const s = S.stock.get(`${productId}:${locationId}`);
  return s ? N(s.qty) : 0;
}
// This branch's own selling price for an item (0 = not set, sell at the owner's price)
export function sellPriceOf(productId, locationId = S.branchId) {
  const s = S.stock.get(`${productId}:${locationId}`);
  return s && s.sell_price != null ? N(s.sell_price) : 0;
}
export const isBranchManager = () => role() === 'manager';
export function stockRow(productId, locationId = S.branchId) {
  return S.stock.get(`${productId}:${locationId}`) || { qty: 0, reorder_point: 3, reorder_qty: 0, shelf: '' };
}
export const productList = () => [...S.products.values()].filter((p) => !p.deleted_at);
export const customerList = () => [...S.customers.values()].filter((c) => !c.deleted_at);
export function findCustomer(idOrKey) {
  if (idOrKey == null) return null;
  return S.customers.get(idOrKey) || S.customers.get(Number(idOrKey)) || [...S.customers.values()].find((c) => c.client_id === idOrKey) || null;
}
export const salesList = () => [...S.sales.values()].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
export const pendingCount = () => S.outbox.length;

// ---------- Start-up ----------
export async function boot() {
  const [products, stock, customers, suppliers, sales, locations, users, outbox] = await Promise.all(
    ['products', 'stock', 'customers', 'suppliers', 'sales', 'locations', 'users', 'outbox'].map((s) => idb.all(s))
  );
  products.forEach((p) => S.products.set(p.id, p));
  stock.forEach((s) => S.stock.set(s.key, s));
  customers.forEach((c) => S.customers.set(c.key, c));
  suppliers.forEach((c) => S.suppliers.set(c.key, c));
  sales.forEach((c) => S.sales.set(c.key, c));
  S.locations = locations.sort((a, b) => a.id - b.id);
  S.users = users;
  S.outbox = outbox;
  S.user = await idb.get('kv', 'user');
  S.settings = (await idb.get('kv', 'settings')) || {};
  S.lastSync = await idb.get('kv', 'lastSync');
  S.branchId = Number(localStorage.getItem('mtech_branch')) || (S.user && S.user.locationId) || null;
  if (S.user && !getToken()) S.user = null;
  window.addEventListener('online', () => { S.online = true; emit('online'); syncNow(); });
  window.addEventListener('offline', () => { S.online = false; emit('online'); });
  setInterval(() => syncNow(), 60000);
  setInterval(() => pollNotes(), 25000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { syncNow(); pollNotes(); } });
  return !!S.user;
}

const RANK = { viewer: 0, cashier: 1, manager: 2, owner: 3 };
// After an offline sign-in, the password is held in memory only (never saved) until the internet returns,
// then used once to get a fresh sign-in from the server so saved work is sent without asking again.
let offlinePw = null;
async function renewOnline() {
  if (!S.offlineSession || !offlinePw || !S.user) return;
  const r = await api('/auth/login', { method: 'POST', body: { username: S.user.username, password: offlinePw }, timeout: 30000 });
  setToken(r.token); S.offlineSession = false;
  await vault.remember(S.user.username, offlinePw, r.user, r.token);
  for (const op of S.outbox) if (op.userId === r.user.id) { op.auth = r.token; op.waitingFor = null; idb.put('outbox', op); }
  offlinePw = null; S.user = { ...S.user, ...r.user }; await idb.put('kv', S.user, 'user');
}
export { remember as rememberOffline } from './vault.js';
export async function login(username, password) {
  let data;
  try {
    // someone who can sign in offline here doesn't wait long for a slow or unreachable server
    data = await api('/auth/login', { method: 'POST', body: { username, password }, timeout: vault.canUnlock(username) ? 20000 : 45000 });
  } catch (e) {
    if (!e.offline) throw e;
    // no internet: open with the device's check of the password (only someone who signed in here before)
    const { user, token } = await vault.unlock(username, password);
    const prev = await idb.get('kv', 'user');
    if (prev && prev.id !== user.id) {
      // the data on this device belongs to someone else: allowed offline only if it shows this person nothing extra
      const sameBranch = prev.locationId === user.locationId || user.role === 'owner';
      if (!sameBranch || (RANK[prev.role] ?? 0) > (RANK[user.role] ?? 0)) throw new Error(`No internet. This device holds ${prev.name}'s data — connect to the internet to sign in as ${user.name}.`);
    }
    setToken(token); S.offlineSession = true; offlinePw = password;
    return afterLogin(user, { offline: true });
  }
  setToken(data.token);
  S.user = data.user; S.offlineSession = false;
  // someone whose password was set by another person must choose their own before anything else (server enforces it)
  if (data.mustChangePassword) { S.mustChange = true; return { ...data.user, mustChange: true }; }
  await vault.remember(username, password, data.user, data.token); // so this person can sign in here with no internet
  for (const op of S.outbox) if (op.userId === data.user.id) { op.auth = data.token; op.waitingFor = null; idb.put('outbox', op); }
  return afterLogin(data.user);
}
export async function afterLogin(user, { offline = false } = {}) {
  S.mustChange = false;
  const data = { user };
  const prev = await idb.get('kv', 'user');
  if (prev && prev.id !== data.user.id && !offline) { await idb.wipe(); resetMemory(); } // unsent work stays (see wipe)
  S.user = data.user;
  await idb.put('kv', data.user, 'user');
  if (data.user.role !== 'owner') S.branchId = data.user.locationId;
  else if (!S.branchId) S.branchId = null;
  if (!offline) await pull(true);
  else { S.online = false; syncNow(); } // works from the device's copy; sends saved work when the internet returns
  if (!S.branchId) S.branchId = (S.locations[0] || {}).id || null;
  localStorage.setItem('mtech_branch', S.branchId || '');
  checkAI();
  if (!offline) syncPush(); // this phone's notifications now go to the person signed in
  return data.user;
}

function resetMemory() {
  for (const k of ['products', 'stock', 'customers', 'suppliers', 'sales']) S[k].clear();
  S.lastSync = null; // S.outbox is kept: unsent work belongs to whoever made it
}

export async function logout(force = false) {
  // unsent work is never lost: it stays on this device and is sent (in its maker's name) at the next sign-in with internet
  await pushSignOut(); // the next person on this phone must not get this person's alerts
  try { await api('/auth/logout', { method: 'POST', timeout: 8000 }); } catch { /* offline: the sign-in still expires on its own */ }
  setToken(null); offlinePw = null; S.offlineSession = false;
  S.user = null; S.mustChange = false;
  await idb.del('kv', 'user');
  emit('auth');
}

export async function setBranch(id) {
  S.branchId = Number(id) || null;
  localStorage.setItem('mtech_branch', S.branchId || '');
  emit('branch');
  // sales are kept per branch on the device
  try { await pull(true); } catch { /* offline */ }
}

export async function refreshMe() {
  try {
    const { user } = await api('/auth/me');
    S.user = user; await idb.put('kv', user, 'user');
  } catch { /* offline or signed out */ }
}

export async function checkAI() {
  if (role() === 'viewer') { S.aiEnabled = false; return; }
  try { S.aiEnabled = (await api('/ai/status')).enabled; emit('ai'); } catch { /* offline */ }
}

// ---------- Pull (server → device) ----------
export async function pull(full = false) {
  // one clean reload of the item list on every device after this update (removes items left over from before a reset)
  if (!localStorage.getItem('mtech_clean_v1')) full = true;
  const since = full ? null : S.lastSync;
  const q = since ? `/sync/pull?since=${encodeURIComponent(since)}` : '/sync/pull';
  const d = await api(withLoc(q, isOwner() ? S.branchId : null));
  const tx = [];
  if (d.full) {
    // full copy: sales list is per branch, so start clean (keep unsent ones)
    for (const [k, s] of S.sales) if (!s.pending) S.sales.delete(k);
    await idb.clear('sales');
    for (const s of S.sales.values()) tx.push(idb.put('sales', s));
    // a full copy is the whole truth: drop items, stock and suppliers the server no longer has
    for (const k of ['products', 'stock', 'suppliers']) { S[k].clear(); await idb.clear(k); }
    for (const [k, c] of S.customers) if (typeof k !== 'string' || !k.startsWith('c:')) S.customers.delete(k); // keep ones not yet sent
    await idb.clear('customers'); for (const c of S.customers.values()) tx.push(idb.put('customers', c));
  }
  for (const p of d.products) S.products.set(p.id, p);
  for (const s of d.stock) { const row = { ...s, key: `${s.product_id}:${s.location_id}` }; S.stock.set(row.key, row); }
  for (const c of d.customers) {
    const row = { ...c, key: c.id };
    if (c.client_id) { const tmp = S.customers.get('c:' + c.client_id); if (tmp) { S.customers.delete(tmp.key); tx.push(idb.del('customers', tmp.key)); } }
    S.customers.set(row.key, row);
  }
  for (const c of d.suppliers) S.suppliers.set(c.id, { ...c, key: c.id });
  for (const s of d.sales) {
    const tmp = S.sales.get('c:' + s.client_id);
    if (tmp) { S.sales.delete(tmp.key); tx.push(idb.del('sales', tmp.key)); }
    S.sales.set(s.id, { ...s, key: s.id });
  }
  // The owner reset data on the server: throw away this device's copy and load a fresh one
  const prevReset = S.settings && S.settings.lastReset;
  if (!d.full && d.settings.lastReset && d.settings.lastReset !== prevReset) { await resetDevice(); return; }
  S.locations = d.locations; S.users = d.users; S.settings = d.settings;
  S.lastSync = d.serverTime;
  tx.push(
    idb.putMany('products', d.products.map((p) => ({ ...p, key: p.id }))),
    idb.putMany('stock', d.stock.map((s) => ({ ...s, key: `${s.product_id}:${s.location_id}` }))),
    idb.putMany('customers', d.customers.map((c) => ({ ...c, key: c.id }))),
    idb.putMany('suppliers', d.suppliers.map((c) => ({ ...c, key: c.id }))),
    idb.putMany('sales', d.sales.map((s) => ({ ...s, key: s.id }))),
    idb.clear('locations').then(() => idb.putMany('locations', d.locations.map((l) => ({ ...l, key: l.id })))),
    idb.clear('users').then(() => idb.putMany('users', d.users.map((u) => ({ ...u, key: u.id })))),
    idb.put('kv', d.settings, 'settings'),
    idb.put('kv', d.serverTime, 'lastSync'),
  );
  await Promise.all(tx);
  if (d.full) localStorage.setItem('mtech_clean_v1', '1');
  // Re-apply anything still waiting to be sent so the screen shows it
  for (const op of S.outbox) applyLocal(op, true);
  emit('data');
}

// Clear this device's copy of products, stock, customers, suppliers and sales, then load fresh (unsent work is kept)
export async function resetDevice() {
  for (const k of ['products', 'stock', 'customers', 'suppliers']) { S[k].clear(); await idb.clear(k); }
  for (const [k, s] of S.sales) if (!s.pending) S.sales.delete(k);
  await idb.clear('sales'); for (const s of S.sales.values()) await idb.put('sales', s);
  S.lastSync = null; await idb.del('kv', 'lastSync');
  await pull(true);
}

// ---------- Push (device → server) ----------
async function enqueue(op) {
  op.createdAt = new Date().toISOString();
  op.userId = S.user.id; op.userName = S.user.name; op.auth = getToken();
  op.seq = await idb.add('outbox', op);
  S.outbox.push(op);
  applyLocal(op);
  emit('data');
  syncNow();
  return op;
}

// Show the change on this device straight away
function applyLocal(op, replay = false) {
  if (op.kind === 'sale') {
    const b = op.body;
    if (S.sales.has('c:' + b.clientId) && replay) return;
    const sale = { key: 'c:' + b.clientId, client_id: b.clientId, pending: true, receipt_no: b.receiptNo, location_id: b.locationId,
      user_id: S.user.id, cashier_name: S.user.name, customer_id: b.customerId || null, customer_client_id: b.customerClientId || null,
      customer_name: b.customerName || '', status: b.layaway ? 'layaway' : 'completed', subtotal: op.local.subtotal,
      discount_total: op.local.discount, total: op.local.total, paid: op.local.paid, balance_due: op.local.balanceDue,
      change_given: op.local.change, refunded_total: 0, timestamp: b.timestamp, note: b.note || '', price_level: b.priceLevel,
      lines: b.lines.map((l, i) => ({ id: 'l' + i, product_id: l.productId, name: l.name, qty: l.qty, unit_price: l.unitPrice, discount: l.discount || 0, line_total: N(l.unitPrice) * l.qty - N(l.discount), returned_qty: 0 })),
      payments: b.payments.map((p) => ({ method: p.method, amount: p.amount, kind: 'sale' })) };
    S.sales.set(sale.key, sale);
    if (!replay) {
      idb.put('sales', sale);
      for (const l of b.lines) {
        const p = S.products.get(l.productId);
        if (!p || p.track_stock === false) continue;
        const k = `${l.productId}:${b.locationId}`;
        const row = S.stock.get(k) || { key: k, product_id: l.productId, location_id: b.locationId, qty: 0, reorder_point: 3 };
        row.qty = N(row.qty) - l.qty; S.stock.set(k, row); idb.put('stock', row);
      }
      const c = findCustomer(b.customerId || (b.customerClientId && 'c:' + b.customerClientId));
      if (c && !b.layaway && op.local.balanceDue > 0) { c.balance = N(c.balance) + op.local.balanceDue; idb.put('customers', c); }
    }
  } else if (op.kind === 'customer') {
    const b = op.body; const key = 'c:' + b.clientId;
    if (!S.customers.has(key) && ![...S.customers.values()].some((c) => c.client_id === b.clientId)) {
      const c = { key, client_id: b.clientId, pending: true, name: b.name, phone: b.phone || '', email: b.email || '', address: b.address || '', business_name: b.businessName || '', type: b.type || 'retail', credit_limit: b.creditLimit || 0, discount_pct: b.discountPct || 0, balance: 0, loyalty_points: 0, notes: b.notes || '' };
      S.customers.set(key, c); idb.put('customers', c);
    }
  } else if (op.kind === 'call' && !replay && op.local && op.local.stock) {
    for (const m of op.local.stock) {
      const k = `${m.productId}:${m.locationId}`;
      const row = S.stock.get(k) || { key: k, product_id: m.productId, location_id: m.locationId, qty: 0, reorder_point: 3 };
      row.qty = N(row.qty) + N(m.change); S.stock.set(k, row); idb.put('stock', row);
    }
  } else if (op.kind === 'debt' && !replay) {
    const c = findCustomer(op.ref.customerKey);
    if (c) { c.balance = N(c.balance) - N(op.body.amount); idb.put('customers', c); }
  }
}

let syncing = null;
export function syncNow() {
  if (!S.user || !getToken() || S.mustChange) return Promise.resolve(); // nothing else until they choose their password
  if (syncing) return syncing;
  syncing = (async () => {
    S.syncing = true; emit('sync');
    try {
      if (S.offlineSession) {
        try { await renewOnline(); } catch (e) { if (e.offline) throw e; if (e.status === 401) { offlinePw = null; window.dispatchEvent(new Event('mtech:logout')); return; } }
      }
      await pushAll();
      await pull(false);
      S.online = true;
    } catch (e) {
      if (e.offline) S.online = false;
    } finally {
      S.syncing = false; syncing = null; emit('sync');
    }
  })();
  return syncing;
}

async function pushAll() {
  const waiting = new Set(); // someone else's work whose sign-in has expired: waits for them to sign in again
  while (S.outbox.length) {
    const op = S.outbox.find((o) => !o.failed && !waiting.has(o));
    if (!op) return;
    if (S.outbox[0] !== op) { S.outbox.splice(S.outbox.indexOf(op), 1); S.outbox.unshift(op); }
    const mine = !op.userId || op.userId === S.user.id;
    if (!mine && !op.auth) { waiting.add(op); continue; }
    let path = op.path;
    if (op.ref && op.ref.customerClientId) {
      const c = [...S.customers.values()].find((x) => x.client_id === op.ref.customerClientId && x.id);
      if (!c) { // the customer has not reached the server yet; send queued customers first
        const idx = S.outbox.findIndex((o) => o.kind === 'customer' && o.body.clientId === op.ref.customerClientId);
        if (idx > 0) { const [x] = S.outbox.splice(idx, 1); S.outbox.unshift(x); continue; }
        await pull(false); // maybe it arrived from another device
        const again = [...S.customers.values()].find((x) => x.client_id === op.ref.customerClientId && x.id);
        if (!again) { await markFailed(op, 'Customer missing on server'); continue; }
      }
      const cust = [...S.customers.values()].find((x) => x.client_id === op.ref.customerClientId && x.id);
      path = path.replace('{customerId}', cust.id);
    }
    try {
      await api(path, { method: op.method, body: op.body, token: mine ? undefined : op.auth });
    } catch (e) {
      if (!mine && e.status === 401) { op.waitingFor = op.userName; waiting.add(op); continue; }
      if (e.offline || e.status >= 500 || e.status === 401 || e.code === 'in_progress') throw e; // 'in_progress': the server is still saving an earlier copy — try again later
      await markFailed(op, e.message);
      continue;
    }
    await idb.del('outbox', op.seq);
    S.outbox.shift();
    emit('data');
  }
}

async function markFailed(op, message) {
  op.failed = true; op.error = message;
  await idb.put('outbox', op);
  const i = S.outbox.indexOf(op); if (i >= 0) { S.outbox.splice(i, 1); S.outbox.push(op); }
  emit('data');
}
export const failedOps = () => S.outbox.filter((o) => o.failed);
export async function retryFailed(op) { op.failed = false; op.error = null; await idb.put('outbox', op); syncNow(); }
export async function discardOp(op) {
  await idb.del('outbox', op.seq);
  S.outbox = S.outbox.filter((o) => o !== op);
  if (op.kind === 'sale') { S.sales.delete('c:' + op.body.clientId); await idb.del('sales', 'c:' + op.body.clientId); }
  emit('data');
}

// ---------- Send now, or save and send later ----------
// Any change that carries a clientId can be saved on the device when there is no internet and sent later
// (the server does each clientId once, so sending again is safe). opts.local: changes to show on this device now,
// e.g. { stock: [{ productId, locationId, change }] }. Returns the server's answer, or { queued: true }.
export async function sendOrQueue(method, path, body = {}, { label = '', local = null } = {}) {
  if (!body.clientId) body.clientId = uid('q');
  if (S.online !== false && !S.offlineSession) {
    try { return await api(path, { method, body }); } catch (e) { if (!e.offline) throw e; S.online = false; emit('online'); }
  }
  await enqueue({ kind: 'call', method, path, body, label: label || `${method} ${path}`, local });
  return { queued: true };
}

// ---------- Actions that work offline ----------
export function makeReceiptNo(clientId) {
  const d = new Date();
  const ymd = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `R-${ymd}-${clientId.replace(/[^a-z0-9]/gi, '').slice(-5).toUpperCase()}`;
}

// draft: { lines:[{product, qty, unitPrice, discount}], discount, payments:[{method, amount, reference}], customer, priceLevel, note, layaway }
export async function recordSale(draft) {
  const clientId = uid('s');
  const c = draft.customer;
  const subtotal = draft.lines.reduce((a, l) => a + N(l.unitPrice) * l.qty, 0);
  const lineDisc = draft.lines.reduce((a, l) => a + N(l.discount), 0);
  const discount = lineDisc + N(draft.discount);
  const total = Math.max(0, subtotal - discount);
  const tendered = draft.payments.reduce((a, p) => a + N(p.amount), 0);
  const change = Math.max(0, tendered - total);
  const paid = Math.min(tendered, total);
  const body = {
    clientId, receiptNo: makeReceiptNo(clientId), locationId: S.branchId, timestamp: new Date().toISOString(),
    customerId: c && c.id ? c.id : undefined, customerClientId: c && !c.id ? c.client_id : undefined,
    customerName: c ? c.name : (draft.walkInName || ''), customerPhone: c ? c.phone : (draft.walkInPhone || ''),
    priceLevel: draft.priceLevel, note: draft.note || '', discount: N(draft.discount), layaway: !!draft.layaway,
    lines: draft.lines.map((l) => ({ productId: l.product.id, name: l.product.name, qty: l.qty, unitPrice: N(l.unitPrice), discount: N(l.discount), listPrice: N(l.listPrice) })),
    payments: draft.payments.filter((p) => N(p.amount) > 0).map((p) => ({ method: p.method, amount: N(p.amount), reference: p.reference || '' })),
  };
  const op = await enqueue({ kind: 'sale', method: 'POST', path: '/sales', body, local: { subtotal, discount, total, paid, balanceDue: total - paid, change } });
  return S.sales.get('c:' + clientId) || { ...body, ...op.local };
}

export async function addCustomer(data) {
  const clientId = uid('c');
  const body = { clientId, locationId: S.branchId, ...data };
  await enqueue({ kind: 'customer', method: 'POST', path: withLoc('/customers', S.branchId), body });
  return S.customers.get('c:' + clientId);
}

export async function recordDebtPayment(customer, { amount, method, reference, note, saleIds }) {
  const body = { clientId: uid('p'), amount: N(amount), method, reference, note, saleIds, locationId: S.branchId, timestamp: new Date().toISOString() };
  const ref = { customerKey: customer.key };
  let path;
  if (customer.id) path = withLoc(`/customers/${customer.id}/payments`, S.branchId);
  else { path = withLoc('/customers/{customerId}/payments', S.branchId); ref.customerClientId = customer.client_id; }
  await enqueue({ kind: 'debt', method: 'POST', path, body, ref });
}

export async function recordExpense(data) {
  await enqueue({ kind: 'expense', method: 'POST', path: withLoc('/expenses', S.branchId), body: { clientId: uid('e'), locationId: S.branchId, timestamp: new Date().toISOString(), ...data } });
}

// Online-only calls with the current branch attached
export const get = (path) => api(withLoc(path, isOwner() ? S.branchId : null));
export const post = (path, body = {}) => api(withLoc(path, isOwner() ? S.branchId : null), { method: 'POST', body: { locationId: S.branchId, ...body } });
export const put = (path, body = {}) => api(withLoc(path, isOwner() ? S.branchId : null), { method: 'PUT', body: { locationId: S.branchId, ...body } });
export const del = (path) => api(withLoc(path, isOwner() ? S.branchId : null), { method: 'DELETE' });
// Read from the server, keeping a copy on this device; with no internet, give back the last copy
// (marked with _cachedAt) so the screen still shows something useful and its buttons still work.
export async function getCached(path) {
  const key = 'cache:' + withLoc(path, isOwner() ? S.branchId : null);
  try { const r = await get(path); idb.put('kv', { at: Date.now(), r }, key); return r; } catch (e) {
    if (!e.offline) throw e;
    const c = await idb.get('kv', key);
    if (!c) throw e;
    return { ...c.r, _cachedAt: c.at };
  }
}
// Owner viewing "all branches" in reports
export const getAll = (path) => api(path);

// After an online change to products/stock/customers, refresh the device copy
export async function refresh() { try { await syncNow(); } catch { /* offline */ } }

// ---- Notifications: red dot = something waiting for this branch (a request to answer, a transfer to receive),
//      blue dot = unread message (request declined, items received…). New ones pop up once.
S.notes = { notifications: [], counts: { requests: 0, transfers: 0, action: 0, unread: 0 } };
let notesBusy = false;
// pop up a new chat message once (not on the first check after opening the app)
function chatPop(m) {
  const key = `mtech_chat_seen_${S.user.id}`;
  const first = localStorage.getItem(key) === null;
  const seen = Number(localStorage.getItem(key) || 0);
  if (first) { localStorage.setItem(key, String(m ? m.id : 1)); return; } // old messages: dot only, no pop-up
  if (m && m.id > seen) {
    localStorage.setItem(key, String(m.id));
    window.dispatchEvent(new CustomEvent('mtech:chat-new', { detail: m }));
  }
}
export function chatSeen(id) { // the chat screen shows these already
  if (!S.user) return; const key = `mtech_chat_seen_${S.user.id}`;
  if (id > Number(localStorage.getItem(key) || 0)) localStorage.setItem(key, String(id));
}
export async function pollNotes() {
  if (!S.user || S.mustChange || !S.online || notesBusy) return;
  notesBusy = true;
  try {
    // price-check accounts only have the chat
    const d = role() === 'viewer'
      ? await get('/chat/unread').then((c) => ({ notifications: [], counts: { chat: c.unread }, chatLatest: c.latest }))
      : await get('/notifications');
    chatPop(d.chatLatest);
    const key = `mtech_note_seen_${S.user.id}_${S.branchId || 0}`;
    const first = localStorage.getItem(key) === null; // first check on this device: show dots, no pop-ups for old news
    const seen = Number(localStorage.getItem(key) || 0);
    const top = d.notifications.length ? d.notifications[0].id : 0;
    const fresh = first ? [] : d.notifications.filter((n) => !n.read && n.id > seen && n.actor_id !== S.user.id);
    if (first || top > seen) localStorage.setItem(key, String(Math.max(top, seen)));
    S.notes = d;
    emit('notes');
    if (fresh.length) window.dispatchEvent(new CustomEvent('mtech:notes-new', { detail: fresh }));
  } catch { /* offline or not allowed — try again later */ } finally { notesBusy = false; }
}
export async function readNotes(ids) {
  try { await post('/notifications/read', ids === 'all' ? { all: true } : { ids }); } catch { /* ignore */ }
  await pollNotes();
}
