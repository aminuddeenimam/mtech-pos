// STOCK — products, prices, stock per branch, adjustments, history, import/export
import { icon } from '../icons.js';
import { $, $$, esc, naira, N, int, toast, modal, confirmBox, debounce, emptyState, fmtDateTime, downloadCSV, parseCSV, colorFor, initials, animateCounts, compact } from '../util.js';
import { S, on, productList, qtyOf, stockRow, isManager, isOwner, isBranchManager, sellPriceOf, post, put, del, get, refresh, branchName, sendOrQueue } from '../store.js';
const seesSell = () => !isOwner(); // a branch's selling prices are private to that branch
import { scanWithCamera } from './sell.js';
import { printStockList } from '../print.js';

const REASON = { opening: 'Opening stock', sale: 'Sold', void: 'Sale cancelled', return: 'Returned', receive: 'Received (PO)', transfer_out: 'Sent to branch', transfer_in: 'Received from branch', count: 'Stock take', damage: 'Damaged / lost', correction: 'Correction', restock: 'Restocked' };

export async function render(root) {
  let filter = 'all'; let q = ''; let cat = '';
  root.innerHTML = `
    <div class="grid g4 keep2 stagger" id="kpis" style="margin-bottom:16px"></div>
    <div class="card">
      <div class="row wrap" style="margin-bottom:12px">
        <div class="tabs" id="f"><button data-f="all" class="on">All</button><button data-f="low">Low</button><button data-f="out">Out of stock</button><button data-f="neg">Negative</button><button data-f="inactive">Hidden</button></div>
        <select class="input" id="cat" style="width:auto"><option value="">All categories</option></select>
        <label class="search grow" style="min-width:200px">${icon('search')}<input id="q" placeholder="Search or scan…"></label>
        <button class="icon-btn" id="cam" title="Scan">${icon('scan')}</button>
        ${isManager() ? `<button class="btn" id="imp">${icon('upload')}Import</button>` : ''}
        <button class="btn" id="pdf">${icon('print')}Print / PDF</button>
        <button class="btn hide-sm" id="exp">${icon('download')}Export</button>
        ${isBranchManager() ? `<button class="btn" id="spf">${icon('tag')}Selling prices</button>` : ''}
        ${isManager() ? `<button class="btn primary" id="add">${icon('plus')}New product</button>` : ''}
      </div>
      <div class="table-wrap"><table class="t responsive"><thead><tr><th>Product</th><th class="hide-sm">Category</th>${isManager() ? '<th class="num hide-sm">Cost</th>' : ''}<th class="num">Owner's price</th>${seesSell() ? '<th class="num">Selling price</th>' : ''}<th class="num hide-sm">Wholesale</th><th class="num">In stock</th></tr></thead><tbody id="rows"></tbody></table></div>
      <div class="muted small center" id="more" style="margin-top:10px"></div>
    </div>`;

  function kpis() {
    const list = productList().filter((p) => p.track_stock !== false && p.active !== false);
    const units = list.reduce((a, p) => a + Math.max(0, qtyOf(p.id)), 0);
    const retail = list.reduce((a, p) => a + Math.max(0, qtyOf(p.id)) * N(p.retail_price), 0);
    const cost = list.reduce((a, p) => a + Math.max(0, qtyOf(p.id)) * N(p.cost_price), 0);
    const low = list.filter((p) => qtyOf(p.id) <= N(stockRow(p.id).reorder_point)).length;
    $('#kpis', root).innerHTML = [
      ['box', 'i-navy', 'Products', productList().length, '', `${int(units)} units here`],
      ['tag', 'i-gold', 'Stock value (selling)', retail, 'compact', isManager() ? `Cost value ${compact(cost)}` : 'at owner\'s prices'],
      ['alert', 'i-orange', 'Low or out', low, '', 'at or below reorder level'],
      ['layers', 'i-violet', 'Categories', new Set(productList().map((p) => p.category)).size, '', ''],
    ].map(([ic, c, l, v, f, sub]) => `<div class="card stat"><div class="ico ${c}">${icon(ic)}</div><div class="lbl">${l}</div><div class="val num" data-count="${v}" data-fmt="${f}">0</div><div class="sub">${sub}</div></div>`).join('');
    animateCounts($('#kpis', root));
    const cats = [...new Set(productList().map((p) => p.category))].sort();
    $('#cat', root).innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option ${c === cat ? 'selected' : ''}>${esc(c)}</option>`).join('');
  }
  function rows() {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = productList().filter((p) => {
      const hay = `${p.name} ${p.brand} ${p.compatibility} ${p.category} ${p.sku} ${p.barcode}`.toLowerCase();
      if (words.length && !words.every((w) => hay.includes(w))) return false;
      if (cat && p.category !== cat) return false;
      const qty = qtyOf(p.id); const tracked = p.track_stock !== false;
      if (filter === 'inactive') return p.active === false;
      if (p.active === false) return false;
      if (filter === 'low') return tracked && qty > 0 && qty <= N(stockRow(p.id).reorder_point);
      if (filter === 'out') return tracked && qty === 0;
      if (filter === 'neg') return tracked && qty < 0;
      return true;
    }).sort((a, b) => a.name.localeCompare(b.name));
    const shown = list.slice(0, 300);
    $('#rows', root).innerHTML = shown.length ? shown.map((p) => {
      const qty = qtyOf(p.id); const rp = N(stockRow(p.id).reorder_point); const tracked = p.track_stock !== false;
      const margin = N(p.retail_price) && N(p.cost_price) ? Math.round(((N(p.retail_price) - N(p.cost_price)) / N(p.retail_price)) * 100) : null;
      return `<tr class="click" data-id="${p.id}">
        <td><div class="row"><span class="pc-ico ${colorFor(p.category)}" style="width:34px;height:34px;border-radius:11px;display:grid;place-items:center;color:#fff;font-weight:800;font-size:.75rem;flex-shrink:0">${esc(initials(p.brand || p.category || p.name))}</span>
          <div style="min-width:0"><b class="ellipsis" style="display:block">${esc(p.name)}</b><div class="tiny muted ellipsis">${esc([p.brand, p.compatibility, p.barcode].filter(Boolean).join(' · '))}</div></div></div></td>
        <td class="hide-sm"><span class="pill grey">${esc(p.category)}</span></td>
        ${isManager() ? `<td class="num hide-sm">${naira(p.cost_price)}${margin !== null ? `<div class="tiny" style="color:${margin < 10 ? 'var(--bad)' : 'var(--ok)'}">${margin}% margin</div>` : ''}</td>` : ''}
        <td class="num"><b>${naira(p.retail_price)}</b></td>
        ${seesSell() ? `<td class="num">${sellPriceOf(p.id) ? `<b style="color:var(--ok)">${naira(sellPriceOf(p.id))}</b>` : '<span class="tiny muted">same</span>'}</td>` : ''}
        <td class="num hide-sm">${N(p.wholesale_price) ? naira(p.wholesale_price) : '—'}</td>
        <td class="num">${tracked ? `<span class="pill ${qty <= 0 ? 'bad' : qty <= rp ? 'warn' : 'ok'}">${int(qty)} ${esc(p.unit || '')}</span>` : '<span class="pill info">service</span>'}</td></tr>`;
    }).join('') : `<tr><td colspan="8">${emptyState('box', productList().length ? 'Nothing matches' : 'No products yet', productList().length ? '' : 'Add products one by one, or import your Excel list.')}</td></tr>`;
    $('#more', root).textContent = list.length > 300 ? `Showing 300 of ${list.length}. Search to narrow down.` : `${list.length} product${list.length === 1 ? '' : 's'}`;
  }
  $('#f', root).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; filter = b.dataset.f; $$('#f button', root).forEach((x) => x.classList.toggle('on', x === b)); rows(); };
  $('#cat', root).onchange = (e) => { cat = e.target.value; rows(); };
  $('#q', root).oninput = debounce((e) => { q = e.target.value; rows(); }, 120);
  $('#cam', root).onclick = () => scanWithCamera((code) => { const p = productList().find((x) => x.barcode === code); if (p) openProduct(p); else if (isManager()) productForm(null, { barcode: code }); else toast('Unknown barcode', 'bad'); });
  $('#rows', root).onclick = (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) openProduct(S.products.get(Number(tr.dataset.id))); };
  $('#exp', root).onclick = () => downloadCSV('mtech-stock.csv', [['Name', 'Category', 'Brand', 'Compatibility', 'Barcode', 'SKU', ...(isManager() ? ['Cost price'] : []), 'Owner price', 'Wholesale price', 'Qty', 'Reorder point'],
    ...productList().map((p) => [p.name, p.category, p.brand, p.compatibility, p.barcode, p.sku, ...(isManager() ? [N(p.cost_price)] : []), N(p.retail_price), N(p.wholesale_price), qtyOf(p.id), N(stockRow(p.id).reorder_point)])]);
  if (isManager()) { $('#add', root).onclick = () => productForm(); $('#imp', root).onclick = importDialog; }
  if (isBranchManager()) $('#spf', root).onclick = fillSellPrices;
  $('#pdf', root).onclick = () => printDialog(cat);
  kpis(); rows();
  const off = on((w) => { if (w === 'data' || w === 'branch') { kpis(); rows(); } });
  return () => off();
}

// ---------- Product details ----------
export async function openProduct(p) {
  if (!p) return;
  const sr = stockRow(p.id);
  const others = S.locations.filter((l) => l.id !== S.branchId).map((l) => ({ l, q: qtyOf(p.id, l.id) })).filter((x) => x.q !== 0);
  modal({
    title: esc(p.name), size: 'wide',
    body: `<div class="grid g4 keep2" style="margin-bottom:14px">
        <div class="card tight stat"><div class="lbl">In stock here</div><div class="val num">${p.track_stock === false ? '—' : int(qtyOf(p.id))}</div><div class="tiny muted">Reorder at ${N(sr.reorder_point)}${sr.shelf ? ' · shelf ' + esc(sr.shelf) : ''}</div></div>
        <div class="card tight stat"><div class="lbl">Owner's price</div><div class="val num" style="font-size:1.3rem">${naira(p.retail_price)}</div>${seesSell() ? `<div class="tiny" style="color:var(--ok);font-weight:700">Selling here: ${sellPriceOf(p.id) ? naira(sellPriceOf(p.id)) : 'same'}</div>` : ''}</div>
        <div class="card tight stat"><div class="lbl">Wholesale</div><div class="val num" style="font-size:1.3rem">${N(p.wholesale_price) ? naira(p.wholesale_price) : '—'}</div>${N(p.wholesale_min_qty) ? `<div class="tiny muted">from ${p.wholesale_min_qty} pcs</div>` : ''}</div>
        ${isManager() ? `<div class="card tight stat"><div class="lbl">Cost (average)</div><div class="val num" style="font-size:1.3rem">${naira(p.cost_price)}</div></div>` : '<div></div>'}
      </div>
      <div class="small muted" style="margin-bottom:10px">${esc([p.category, p.brand, p.compatibility, p.barcode && 'Barcode ' + p.barcode, p.sku && 'SKU ' + p.sku].filter(Boolean).join(' · '))}</div>
      ${others.length ? `<div class="row wrap" style="margin-bottom:12px"><b class="small">Other branches:</b>${others.map((x) => `<span class="pill grey">${esc(x.l.name)}: ${int(x.q)}</span>`).join('')}</div>` : ''}
      <div class="underline-tabs"><button class="on">Stock history</button></div>
      <div id="hist"><div class="skel" style="height:120px"></div></div>`,
    foot: `${p.track_stock !== false ? `<button class="btn" id="pa-in">${icon('plus')}Restock</button>${isManager() ? `<button class="btn" id="pa-adj">${icon('edit')}Adjust / write off</button>` : ''}` : ''}
      ${p.track_stock !== false && S.branchId ? `<button class="btn" id="pa-rq">${icon('send')}Request from a branch</button>` : ''}
      ${isBranchManager() ? `<button class="btn" id="pa-sp">${icon('tag')}Selling price</button>` : ''}
      ${isManager() ? `<button class="btn primary" id="pa-edit">${icon('edit')}Edit product</button>` : ''}`,
    onOpen: async (m, close) => {
      const a = m.querySelector('#pa-in'); if (a) a.onclick = () => { close(); adjustDialog(p, 'restock'); };
      const b = m.querySelector('#pa-adj'); if (b) b.onclick = () => { close(); adjustDialog(p, 'correction'); };
      const c = m.querySelector('#pa-edit'); if (c) c.onclick = () => { close(); productForm(p); };
      const sp = m.querySelector('#pa-sp'); if (sp) sp.onclick = () => { close(); sellPriceDialog(p); };
      const rq = m.querySelector('#pa-rq'); if (rq) rq.onclick = () => { close(); import('./requests.js').then((mod) => mod.newRequest({ items: [p] })); };
      try {
        const h = await get(`/products/${p.id}/history`);
        m.querySelector('#hist').innerHTML = h.movements.length ? `<div class="small muted" style="margin-bottom:8px">Sold here in total: <b>${int(h.totals.sold_qty)}</b> · ${naira(h.totals.revenue)}</div>
          <div class="table-wrap" style="max-height:300px"><table class="t"><thead><tr><th>When</th><th>What</th><th class="num">Change</th><th class="num">After</th><th class="hide-sm">By</th></tr></thead><tbody>
          ${h.movements.map((x) => `<tr><td class="small">${fmtDateTime(x.timestamp)}</td><td>${REASON[x.reason] || x.reason}${x.note ? `<div class="tiny muted">${esc(x.note)}</div>` : ''}</td>
            <td class="num"><b class="${x.qty_change > 0 ? 'diff-pos' : 'diff-neg'}">${x.qty_change > 0 ? '+' : ''}${x.qty_change}</b></td><td class="num">${x.qty_after}</td><td class="hide-sm small">${esc(x.user_name || '')}</td></tr>`).join('')}</tbody></table></div>`
          : emptyState('history', 'No movements yet');
      } catch (e) { m.querySelector('#hist').innerHTML = emptyState('wifiOff', 'History needs internet'); }
    },
  });
}

// ---------- Add / edit ----------
export function productForm(p = null, preset = {}) {
  const v = { ...(p || {}), ...preset };
  const sr = p ? stockRow(p.id) : { reorder_point: 3, reorder_qty: 0, shelf: '' };
  const cats = [...new Set(productList().map((x) => x.category))].sort();
  const sups = [...S.suppliers.values()].filter((s) => !s.deleted_at);
  modal({
    title: p ? 'Edit product' : 'New product', size: 'wide',
    body: `${S.aiEnabled && !p ? `<div class="card tight flat row" style="background:var(--gold-soft);margin-bottom:14px">${icon('sparkles')}<input class="input grow" id="ai-t" placeholder="Describe it quickly, e.g. 'ip 11 pro incell screen' — AI fills the details">
        <button class="btn gold sm" id="ai-go">Fill</button></div>` : ''}
      <div class="form-grid">
        <label class="field full"><span>Product name *</span><input class="input" id="p-name" value="${esc(v.name || '')}"></label>
        <label class="field"><span>Category</span><input class="input" id="p-cat" list="cat-list" value="${esc(v.category || '')}" placeholder="e.g. Screens"><datalist id="cat-list">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
        <label class="field"><span>Brand</span><input class="input" id="p-brand" value="${esc(v.brand || '')}" placeholder="Apple, Samsung, Tecno…"></label>
        <label class="field"><span>Fits (phone models)</span><input class="input" id="p-comp" value="${esc(v.compatibility || '')}" placeholder="iPhone 11 / 11 Pro"></label>
        <label class="field"><span>Barcode</span><div class="row"><input class="input" id="p-bar" value="${esc(v.barcode || '')}"><button class="icon-btn" id="p-scan" type="button">${icon('scan')}</button></div></label>
        <label class="field"><span>Cost price (₦)</span><input class="input" id="p-cost" type="number" min="0" value="${v.cost_price ?? ''}"></label>
        <label class="field"><span>Owner's selling price (₦) *</span><input class="input" id="p-price" type="number" min="0" value="${v.retail_price ?? ''}"></label>
        <label class="field"><span>Wholesale price (₦)</span><input class="input" id="p-whole" type="number" min="0" value="${N(v.wholesale_price) || ''}"></label>
        <label class="field"><span>Wholesale from qty (0 = only wholesale customers)</span><input class="input" id="p-wmin" type="number" min="0" value="${N(v.wholesale_min_qty) || ''}"></label>
        <div class="full card tight flat row wrap" style="background:var(--input)" id="p-calc"></div>
        ${!p ? '<label class="field"><span>Opening stock at this branch</span><input class="input" id="p-qty" type="number" value=""></label>' : ''}
        <label class="field"><span>Reorder when stock reaches</span><input class="input" id="p-rp" type="number" min="0" value="${N(sr.reorder_point)}"></label>
        <label class="field"><span>Shelf / location</span><input class="input" id="p-shelf" value="${esc(sr.shelf || '')}"></label>
        <label class="field"><span>Supplier</span><select class="input" id="p-sup"><option value="">—</option>${sups.map((s) => `<option value="${s.id}" ${s.id === v.supplier_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
        <label class="field"><span>SKU / code</span><input class="input" id="p-sku" value="${esc(v.sku || '')}"></label>
        <label class="field"><span>Unit</span><input class="input" id="p-unit" value="${esc(v.unit || 'pcs')}"></label>
        <label class="check"><input type="checkbox" id="p-svc" ${v.track_stock === false ? 'checked' : ''}> This is a service (no stock)</label>
        ${p ? `<label class="check"><input type="checkbox" id="p-act" ${p.active !== false ? 'checked' : ''}> Show on the Sell screen</label>` : ''}
      </div>`,
    foot: `${p ? `<button class="btn danger" id="p-del" style="margin-right:auto">${icon('trash')}Delete</button>` : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="p-ok">${p ? 'Save' : 'Add product'}</button>`,
    onOpen: (m, close) => {
      const g = (id) => m.querySelector(id);
      const calc = () => {
        const cost = N(g('#p-cost').value); const price = N(g('#p-price').value); const wh = N(g('#p-whole').value);
        const bits = [];
        if (cost && price) bits.push(`<span class="pill ${price > cost ? 'ok' : 'bad'}">Profit ${naira(price - cost)} (${Math.round(((price - cost) / price) * 100)}%)</span><span class="pill grey">Mark-up on cost ${Math.round(((price - cost) / cost) * 100)}%</span>`);
        if (wh && price) bits.push(`<span class="pill gold">Retail is ${naira(price - wh)} above wholesale</span>`);
        if (cost && wh) bits.push(`<span class="pill ${wh > cost ? 'info' : 'bad'}">Wholesale profit ${naira(wh - cost)}</span>`);
        g('#p-calc').innerHTML = bits.join('') || '<span class="small muted">Enter prices to see profit and mark-up</span>';
      };
      ['#p-cost', '#p-price', '#p-whole'].forEach((id) => { g(id).oninput = calc; }); calc();
      g('#p-scan').onclick = () => scanWithCamera((code) => { g('#p-bar').value = code; toast('Barcode captured', 'ok'); });
      const ai = g('#ai-go');
      if (ai) ai.onclick = async () => {
        const t = g('#ai-t').value.trim(); if (!t) return;
        ai.disabled = true; ai.textContent = 'Thinking…';
        try {
          const { product } = await post('/ai/product-fill', { text: t });
          if (product.name) g('#p-name').value = product.name; if (product.category) g('#p-cat').value = product.category;
          if (product.brand) g('#p-brand').value = product.brand; if (product.compatibility) g('#p-comp').value = product.compatibility;
          toast('Filled — check and add prices', 'ok');
        } catch (e) { toast(e.message, 'bad'); } finally { ai.disabled = false; ai.textContent = 'Fill'; }
      };
      const d = g('#p-del');
      if (d) d.onclick = async () => {
        if (!confirm(`Delete ${p.name}? Past sales keep their records.`)) return;
        try { await del(`/products/${p.id}`); await refresh(); toast('Deleted', 'ok'); close(); } catch (e) { toast(e.message, 'bad'); }
      };
      g('#p-ok').onclick = async () => {
        const body = {
          name: g('#p-name').value.trim(), category: g('#p-cat').value.trim() || 'Uncategorized', brand: g('#p-brand').value.trim(), compatibility: g('#p-comp').value.trim(),
          barcode: g('#p-bar').value.trim() || null, costPrice: N(g('#p-cost').value), retailPrice: N(g('#p-price').value), wholesalePrice: N(g('#p-whole').value),
          wholesaleMinQty: N(g('#p-wmin').value), reorderPoint: N(g('#p-rp').value), shelf: g('#p-shelf').value.trim(), supplierId: Number(g('#p-sup').value) || null,
          sku: g('#p-sku').value.trim(), unit: g('#p-unit').value.trim() || 'pcs', trackStock: !g('#p-svc').checked,
        };
        if (p) body.active = g('#p-act').checked; else body.qty = N(g('#p-qty').value);
        if (!body.name) return toast('Enter the product name', 'bad');
        if (!body.retailPrice) return toast("Enter the owner's selling price", 'bad');
        if (body.barcode && productList().some((x) => x.barcode === body.barcode && (!p || x.id !== p.id))) return toast('Another product already has this barcode', 'bad');
        const btn = g('#p-ok'); btn.disabled = true;
        try {
          if (p) await put(`/products/${p.id}`, body); else await post('/products', { clientId: 'p' + Date.now(), ...body });
          await refresh(); toast(p ? 'Saved' : 'Product added', 'ok'); close();
        } catch (e) { toast(e.message, 'bad'); btn.disabled = false; }
      };
    },
  });
}

// ---------- Restock / adjust ----------
export function adjustDialog(p, mode) {
  const restock = mode === 'restock';
  modal({
    title: restock ? `Restock — ${esc(p.name)}` : `Adjust — ${esc(p.name)}`,
    body: `<div class="due-box ok" style="margin-bottom:12px">In stock now <span class="num">${int(qtyOf(p.id))}</span></div>
      ${restock ? `<div class="form-grid"><label class="field"><span>How many arrived?</span><input class="input big" id="a-q" type="number" min="1"></label>
        ${isManager() ? `<label class="field"><span>Cost each (₦)</span><input class="input big" id="a-c" type="number" min="0" value="${N(p.cost_price) || ''}"></label>` : ''}</div>`
      : `<div class="tabs" id="a-m" style="margin-bottom:10px"><button data-r="count" class="on">Set exact count</button><button data-r="damage">Damaged / lost</button><button data-r="correction">Add / remove</button></div>
        <label class="field"><span id="a-l">Actual quantity on the shelf</span><input class="input big" id="a-q" type="number"></label>`}
      <label class="field" style="margin-top:10px"><span>Note</span><input class="input" id="a-n" placeholder="${restock ? 'e.g. from Alaba market' : 'e.g. cracked during fitting'}"></label>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="a-ok">Save</button>`,
    onOpen: (m, close) => {
      let reason = restock ? 'restock' : 'count';
      const tabs = m.querySelector('#a-m');
      if (tabs) tabs.onclick = (e) => {
        const b = e.target.closest('button'); if (!b) return; reason = b.dataset.r;
        $$('#a-m button', m).forEach((x) => x.classList.toggle('on', x === b));
        m.querySelector('#a-l').textContent = reason === 'count' ? 'Actual quantity on the shelf' : reason === 'damage' ? 'How many damaged or lost?' : 'Change (+ to add, − to remove)';
      };
      m.querySelector('#a-ok').onclick = async () => {
        const qty = N(m.querySelector('#a-q').value);
        if (!qty && reason !== 'count') return toast('Enter a quantity', 'bad');
        const c = m.querySelector('#a-c');
        try {
          const change = reason === 'count' ? qty - qtyOf(p.id) : reason === 'damage' ? -Math.abs(qty) : qty;
          const r = await sendOrQueue('POST', '/stock/adjust', { productId: p.id, mode: reason === 'count' ? 'set' : 'add', qty: reason === 'count' ? qty : reason === 'damage' ? -Math.abs(qty) : qty,
            reason: reason === 'count' ? 'correction' : reason, unitCost: c ? N(c.value) : undefined, note: m.querySelector('#a-n').value },
            { label: `Stock: ${p.name}`, local: { stock: [{ productId: p.id, locationId: S.branchId, change }] } });
          if (!r.queued) await refresh();
          toast(r.queued ? 'Stock change saved on this device — sent when the internet is back' : 'Stock updated', 'ok'); close();
        } catch (e) { toast(e.message, 'bad'); }
      };
    },
  });
}

// ---------- Import from Excel / CSV ----------
const FIELDS = [['name', 'Name *'], ['category', 'Category'], ['brand', 'Brand'], ['compatibility', 'Fits (models)'], ['barcode', 'Barcode'], ['sku', 'SKU'],
  ['costPrice', 'Cost price'], ['retailPrice', "Owner's price"], ['wholesalePrice', 'Wholesale price'], ['qty', 'Quantity (this branch)'], ['reorderPoint', 'Reorder point']];
const GUESS = { name: /name|item|product|description/i, category: /categ|group|type/i, brand: /brand|make/i, compatibility: /fit|compat|model/i, barcode: /barcode|ean|upc/i, sku: /sku|code/i,
  costPrice: /cost|buy/i, retailPrice: /sell|retail|price/i, wholesalePrice: /whole/i, qty: /qty|quantity|stock|count/i, reorderPoint: /reorder|low|min/i };

function importDialog() {
  modal({
    title: 'Import products', size: 'wide',
    body: `<p class="small muted" style="margin-top:0">In Excel, choose <b>File → Save As → CSV</b>, then pick the file here. Existing products are matched by barcode, SKU or exact name and updated; new ones are added. Quantities set the stock at <b>${esc(branchName(S.branchId))}</b>.</p>
      <input type="file" id="i-f" accept=".csv,text/csv" class="input">
      <div id="i-map" style="margin-top:14px"></div>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="i-ok" disabled>Import</button>',
    onOpen: (m, close) => {
      let rows = []; let head = [];
      m.querySelector('#i-f').onchange = async (e) => {
        const file = e.target.files[0]; if (!file) return;
        const all = parseCSV(await file.text());
        head = all[0] || []; rows = all.slice(1);
        m.querySelector('#i-map').innerHTML = `<b class="small">Match your columns (${rows.length} rows found)</b>
          <div class="form-grid" style="margin-top:8px">${FIELDS.map(([k, l]) => `<label class="field"><span>${l}</span><select class="input" data-k="${k}"><option value="">— skip —</option>
            ${head.map((h, i) => `<option value="${i}" ${GUESS[k].test(h) && !(k === 'retailPrice' && /whole|cost/i.test(h)) && !(k === 'sku' && /bar/i.test(h)) ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select></label>`).join('')}</div>`;
        // keep each column used once by its best guess
        const used = new Set();
        m.querySelectorAll('select[data-k]').forEach((s) => { if (used.has(s.value)) s.value = ''; else if (s.value) used.add(s.value); });
        m.querySelector('#i-ok').disabled = false;
      };
      m.querySelector('#i-ok').onclick = async () => {
        const map = {}; m.querySelectorAll('select[data-k]').forEach((s) => { if (s.value !== '') map[s.dataset.k] = Number(s.value); });
        if (map.name === undefined) return toast('Choose which column has the product name', 'bad');
        const num = (v) => N(String(v ?? '').replace(/[₦,\s]/g, ''));
        const data = rows.map((r) => {
          const o = {};
          for (const [k, i] of Object.entries(map)) o[k] = ['costPrice', 'retailPrice', 'wholesalePrice', 'qty', 'reorderPoint'].includes(k) ? (String(r[i] ?? '').trim() === '' ? undefined : num(r[i])) : String(r[i] ?? '').trim();
          return o;
        }).filter((o) => o.name);
        const btn = m.querySelector('#i-ok'); btn.disabled = true; btn.textContent = `Importing ${data.length}…`;
        try {
          let created = 0; let updated = 0; let errors = [];
          for (let i = 0; i < data.length; i += 1000) {
            const r = await post('/products/import', { rows: data.slice(i, i + 1000) });
            created += r.created; updated += r.updated; errors = errors.concat(r.errors);
          }
          await refresh(); close();
          toast(`Imported: ${created} new, ${updated} updated${errors.length ? `, ${errors.length} skipped` : ''}`, 'ok');
        } catch (e) { toast(e.message, 'bad'); btn.disabled = false; btn.textContent = 'Import'; }
      };
    },
  });
}

// ---------- Print / save as PDF ----------
function printDialog(currentCat) {
  const cats = [...new Set(productList().map((p) => p.category))].sort();
  modal({
    title: 'Print stock list',
    body: `<p class="small muted" style="margin-top:0">Grouped by category with quantity, price and value. In the print window choose <b>Save as PDF</b> to keep a PDF.</p>
      <div class="form-grid">
        <label class="field"><span>Branch</span><select class="input" id="sp-b">${S.locations.map((l) => `<option value="${l.id}" ${l.id === S.branchId ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>
        <label class="field"><span>Category</span><select class="input" id="sp-c"><option value="">All categories</option>${cats.map((c) => `<option ${c === currentCat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
        <label class="field"><span>Which items</span><select class="input" id="sp-w"><option value="instock">In stock only</option><option value="all">All items (including 0)</option><option value="low">Low or out of stock (to reorder)</option></select></label>
        <label class="field"><span>Title</span><input class="input" id="sp-t" value="Closing stock"></label>
        ${isManager() ? '<label class="check full"><input type="checkbox" id="sp-cost"> Show cost prices and cost value</label>' : ''}
      </div>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="sp-ok">${icon('print')}Print / Save PDF</button>`,
    onOpen: (m, close) => {
      m.querySelector('#sp-ok').onclick = () => {
        const loc = Number(m.querySelector('#sp-b').value); const c = m.querySelector('#sp-c').value; const w = m.querySelector('#sp-w').value;
        const rows = productList().filter((p) => p.active !== false && p.track_stock !== false && (!c || p.category === c)).map((p) => {
          const qty = qtyOf(p.id, loc); const rp = N(stockRow(p.id, loc).reorder_point);
          return { name: p.name, category: p.category, brand: p.brand, qty, price: N(p.retail_price), cost: N(p.cost_price), low: qty <= rp };
        }).filter((r) => (w === 'all' ? true : w === 'low' ? r.low : r.qty > 0));
        if (!rows.length) return toast('No products match', 'bad');
        const costEl = m.querySelector('#sp-cost');
        close();
        printStockList(rows, { branch: branchName(loc) + (c ? ' · ' + c : ''), showCost: !!(costEl && costEl.checked), title: m.querySelector('#sp-t').value || 'Stock list' });
      };
    },
  });
}

// ---- This branch's selling price for one item (manager) ----
export function sellPriceDialog(p) {
  const cur = sellPriceOf(p.id);
  modal({
    title: `Selling price — ${esc(p.name)}`,
    body: `<p class="small muted" style="margin-top:0">The price this branch sells at, including its mark-up. Leave empty to sell at the owner's price. Only this branch sees it.</p>
      <div class="row between small" style="margin-bottom:10px"><span class="muted">Owner's price</span><b>${naira(p.retail_price)}</b></div>
      <label class="field"><span>Selling price at ${esc(branchName(S.branchId))} (₦)</span><input class="input big" id="sp-v" type="number" min="0" inputmode="decimal" value="${cur || ''}" placeholder="${N(p.retail_price)}"></label>
      <div class="small" id="sp-mk" style="margin-top:8px"></div>`,
    foot: `${cur ? '<button class="btn" id="sp-clear">Use owner\'s price</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="sp-ok">Save</button>`,
    onOpen: (m, close) => {
      const inp = m.querySelector('#sp-v');
      const show = () => { const v = N(inp.value); const d = v - N(p.retail_price); m.querySelector('#sp-mk').innerHTML = v ? `Mark-up: <b style="color:${d >= 0 ? 'var(--ok)' : 'var(--bad)'}">${d >= 0 ? '+' : ''}${naira(d)}</b> per item` : ''; };
      inp.oninput = show; show(); setTimeout(() => inp.focus(), 50);
      const save = async (price) => {
        try { await put('/stock/sell-price', { productId: p.id, price }); toast('Selling price saved', 'ok'); close(); await refresh(); }
        catch (e) { toast(e.message, 'bad'); }
      };
      m.querySelector('#sp-ok').onclick = () => save(inp.value ? N(inp.value) : null);
      const c = m.querySelector('#sp-clear'); if (c) c.onclick = () => save(null);
    },
  });
}

// ---- Fill many selling prices at once (manager) ----
function fillSellPrices() {
  const set = productList().filter((p) => sellPriceOf(p.id)).length;
  modal({
    title: 'Selling prices for this branch',
    body: `<p class="small muted" style="margin-top:0">Set this branch's selling price for many items at once from the owner's price. You can still change any single item afterwards (open the item → Selling price). ${set} of ${productList().length} items already have a selling price.</p>
      <div class="tabs" id="sf-mode" style="margin-bottom:12px"><button data-m="percent" class="on">Owner's price + %</button><button data-m="amount">Owner's price + ₦</button></div>
      <div class="form-grid">
        <label class="field"><span id="sf-l">Mark-up (%)</span><input class="input big" id="sf-v" type="number" min="0" inputmode="decimal" value="10"></label>
        <label class="field"><span>Round up to</span><select class="input" id="sf-r"><option value="0">No rounding</option><option value="10">₦10</option><option value="50" selected>₦50</option><option value="100">₦100</option><option value="500">₦500</option></select></label>
        <label class="check full"><input type="checkbox" id="sf-e" checked> Only items without a selling price (keep the ones already set)</label>
      </div>
      <div class="card tight flat small" id="sf-ex" style="background:var(--input);margin-top:12px"></div>`,
    foot: `${set ? '<button class="btn danger" id="sf-clear">Clear all</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="sf-ok">Apply</button>`,
    onOpen: (m, close) => {
      let mode = 'percent';
      const g = (s) => m.querySelector(s);
      const calc = (price) => { const v = N(g('#sf-v').value); const r = Number(g('#sf-r').value); const raw = mode === 'percent' ? price * (1 + v / 100) : price + v; return r ? Math.ceil(raw / r) * r : Math.round(raw); };
      const ex = () => { const p = productList().find((x) => N(x.retail_price) > 0); g('#sf-ex').innerHTML = p ? `Example: <b>${esc(p.name)}</b> — owner's price ${naira(p.retail_price)} → selling price <b style="color:var(--ok)">${naira(calc(N(p.retail_price)))}</b>` : ''; };
      g('#sf-mode').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; mode = b.dataset.m; g('#sf-mode').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); g('#sf-l').textContent = mode === 'percent' ? 'Mark-up (%)' : 'Mark-up (₦ per item)'; g('#sf-v').value = mode === 'percent' ? 10 : 500; ex(); };
      m.oninput = ex; m.onchange = ex; ex();
      const run = async (body) => {
        try { const r = await post('/stock/sell-prices/fill', body); toast(body.mode === 'clear' ? `Cleared ${r.count} selling prices` : `Selling price set for ${r.count} items`, 'ok'); close(); await refresh(); }
        catch (e) { toast(e.message, 'bad'); }
      };
      g('#sf-ok').onclick = () => run({ mode, value: N(g('#sf-v').value), roundTo: Number(g('#sf-r').value), onlyEmpty: g('#sf-e').checked });
      const c = g('#sf-clear'); if (c) c.onclick = async () => { if (await confirmBox('Clear selling prices', 'Every item at this branch goes back to the owner\'s price.', { ok: 'Clear all', danger: true })) run({ mode: 'clear' }); };
    },
  });
}
