// M-Tech POS — Sync engine
// Call trySync() whenever the app comes online, on a timer, or after any local write.
// It is safe to call repeatedly and safe to call when offline (it just no-ops on failure).

import * as api from './api.js';
import * as local from './localdb.js';

let syncing = false;
let listeners = [];

export function onSyncEvent(fn) {
  listeners.push(fn);
}

function notify(event) {
  listeners.forEach((fn) => fn(event));
}

export async function trySync(locationId) {
  if (syncing) return; // avoid overlapping sync runs
  if (!navigator.onLine) return;
  if (!api.isLoggedIn()) return;

  syncing = true;
  notify({ type: 'sync:start' });

  try {
    await pushOutbox(locationId);
    await pullChanges(locationId);
    notify({ type: 'sync:success' });
  } catch (err) {
    notify({ type: 'sync:error', error: err.message });
  } finally {
    syncing = false;
  }
}

async function pushOutbox(locationId) {
  const outbox = await local.getOutbox();

  for (const entry of outbox) {
    try {
      if (entry.type === 'item:create') {
        const serverItem = await api.pushCreateItem(entry.payload, locationId);
        const localItem = await local.getItemLocal(entry.payload.clientId);
        if (localItem) {
          await local.putItemLocal({ ...localItem, serverId: serverItem.id });
        }
      } else if (entry.type === 'item:update') {
        if (entry.payload.serverId) {
          await api.pushUpdateItem(entry.payload.serverId, entry.payload.changes, locationId);
        }
        // If serverId is still null, the create hasn't synced yet — leave this
        // queued; it'll be retried after the create entry succeeds (FIFO order).
        else {
          continue;
        }
      } else if (entry.type === 'item:delete') {
        if (entry.payload.serverId) {
          await api.pushDeleteItem(entry.payload.serverId, locationId);
        } else {
          continue;
        }
      } else if (entry.type === 'sale:create') {
        // Resolve item server IDs at push time in case items synced after the sale was queued
        const resolvedLines = [];
        for (const line of entry.payload.lines) {
          let itemServerId = line.itemServerId;
          if (!itemServerId) {
            const localItem = await local.getItemLocal(line.itemClientId);
            itemServerId = localItem ? localItem.serverId : null;
          }
          if (!itemServerId) throw new Error(`Item "${line.name}" hasn't synced yet`);
          resolvedLines.push({ ...line, itemServerId });
        }
        const saleToPush = { ...entry.payload, lines: resolvedLines };
        const serverSale = await api.pushCreateSale(saleToPush, locationId);
        const localSale = await local.getAllSalesLocal();
        const match = localSale.find((s) => s.clientId === entry.payload.clientId);
        if (match) {
          const db = await local.openDB();
          await local.putSaleLocal({ ...match, serverId: serverSale.id });
        }
      }

      await local.removeFromOutbox(entry.id);
    } catch (err) {
      // Stop processing further entries on first failure to preserve order
      // (e.g. a sale referencing an item that hasn't synced yet should wait).
      throw new Error(`Sync push failed on ${entry.type}: ${err.message}`);
    }
  }
}

async function pullChanges(locationId) {
  const since = await local.getMeta('lastSyncTime_' + (locationId || 'owner'));
  const result = await api.syncPull(locationId, since);

  for (const remoteItem of result.items) {
    const allLocal = await local.getAllItemsLocal();
    const existing = allLocal.find((i) => i.serverId === remoteItem.id);
    const mapped = {
      clientId: existing ? existing.clientId : remoteItem.client_id || ('server_' + remoteItem.id),
      serverId: remoteItem.id,
      name: remoteItem.name,
      category: remoteItem.category,
      brand: remoteItem.brand,
      compatibility: remoteItem.compatibility,
      costPrice: Number(remoteItem.cost_price),
      sellPrice: Number(remoteItem.sell_price),
      qty: remoteItem.qty,
      lowStockThreshold: remoteItem.low_stock_threshold,
      updatedAt: new Date(remoteItem.updated_at).getTime(),
      deleted: !!remoteItem.deleted_at,
    };
    await local.putItemLocal(mapped);
  }

  for (const remoteSale of result.sales) {
    const allLocal = await local.getAllSalesLocal();
    const existing = allLocal.find((s) => s.serverId === remoteSale.id);
    const mapped = {
      clientId: existing ? existing.clientId : remoteSale.client_id || ('server_sale_' + remoteSale.id),
      serverId: remoteSale.id,
      timestamp: new Date(remoteSale.timestamp).getTime(),
      lines: remoteSale.lines.map((l) => ({
        itemServerId: l.item_id,
        itemClientId: null,
        name: l.name,
        qty: l.qty,
        priceEach: Number(l.price_each),
      })),
      total: Number(remoteSale.total),
      paymentMethod: remoteSale.payment_method,
      customerName: remoteSale.customer_name,
    };
    await local.putSaleLocal(mapped);
  }

  await local.setMeta('lastSyncTime_' + (locationId || 'owner'), result.serverTime);
}

// Call this once on app load and whenever the browser regains connectivity.
export function startAutoSync(getCurrentLocationId) {
  trySync(getCurrentLocationId());
  window.addEventListener('online', () => trySync(getCurrentLocationId()));
  setInterval(() => trySync(getCurrentLocationId()), 30000); // periodic safety net
}
