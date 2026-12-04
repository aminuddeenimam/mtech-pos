// PURCHASING — reorder suggestions, purchase orders, receiving goods, suppliers
import { icon } from '../icons.js';
import { $, $$, esc, naira, N, int, toast, modal, emptyState, fmtDate, fmtDateTime, debounce, waLink } from '../util.js';
import { S, productList, qtyOf, get, post, put, del, refresh, branchName, setting } from '../store.js';
import { openExternal } from '../native.js';

const STATUS = { draft: ['grey', 'draft'], ordered: ['info', 'ordered'], partial: ['warn', 'part received'], received: ['ok', 'received'], cancelled: ['grey', 'cancelled'] };

export async function render(root) {
  let tab = 'reorder';
  root.innerHTML = `<div class="card">
    <div class="row wrap between"><div class="underline-tabs" id="tabs" style="margin:0;border:0">
      <button data-t="reorder" class="on">What to buy</button><button data-t="orders">Purchase orders</button><button data-t="suppliers">Suppliers</button></div>
      <button class="btn primary" id="new-po">${icon('plus')}New purchase order</button></div>
    <div id="body" style="margin-top:12px"></div></div>`;
  const body = $('#body', root);

  async function draw() {
    $$('#tabs button', root).forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
    body.innerHTML = '<div class="skel" style="height:160px"></div>';
    try {
      if (tab === 'reorder') {
        const { suggestions } = await get('/reorder-suggestions');
        if (!suggestions.length) { body.innerHTML = emptyState('check', 'Nothing needs reordering', 'Items appear here when stock falls to their reorder level.'); return; }
        const groups = {};
        suggestions.forEach((s) => { const k = s.supplier_name || 'No supplier set'; (groups[k] = groups[k] || { id: s.supplier_id, items: [] }).items.push(s); });
        body.innerHTML = Object.entries(groups).map(([name, g]) => `<div class="card tight flat" style="background:var(--input);margin-bottom:12px">
          <div class="row wrap"><b>${esc(name)}</b><span class="pill grey">${g.items.length} items</span><span class="grow"></span>
            <span class="small muted">≈ ${naira(g.items.reduce((a, s) => a + N(s.suggested_qty) * N(s.cost_price), 0))}</span>
            <button class="btn sm gold" data-po='${JSON.stringify({ supplierId: g.id, items: g.items.map((s) => ({ productId: s.product_id, qty: s.suggested_qty, unitCost: N(s.cost_price) })) })}'>${icon('truck')}Create order</button></div>
          <table class="t" style="margin-top:8px"><thead><tr><th>Product</th><th class="num">In stock</th><th class="num">Reorder at</th><th class="num hide-sm">Sold (30 days)</th><th class="num">Suggest</th></tr></thead><tbody>
          ${g.items.map((s) => `<tr><td>${esc(s.name)}<div class="tiny muted">${esc(s.brand || s.category)}</div></td><td class="num"><span class="pill ${s.qty <= 0 ? 'bad' : 'warn'}">${s.qty}</span></td><td class="num">${s.reorder_point}</td><td class="num hide-sm">${s.sold_30d}</td><td class="num"><b>${s.suggested_qty}</b></td></tr>`).join('')}
          </tbody></table></div>`).join('');
      } else if (tab === 'orders') {
        const { purchaseOrders } = await get('/purchase-orders');
        body.innerHTML = purchaseOrders.length ? `<div class="table-wrap"><table class="t responsive"><thead><tr><th>Order</th><th>Supplier</th><th class="hide-sm">Date</th><th class="num">Value</th><th>Status</th></tr></thead><tbody>
          ${purchaseOrders.map((p) => `<tr class="click" data-id="${p.id}"><td><b>${esc(p.po_no)}</b><div class="tiny muted">${p.line_count} items</div></td><td>${esc(p.supplier_name || '—')}</td>
            <td class="hide-sm small">${fmtDate(p.created_at)}</td><td class="num">${naira(p.total_cost)}</td><td><span class="pill ${STATUS[p.status][0]}">${STATUS[p.status][1]}</span></td></tr>`).join('')}</tbody></table></div>`
          : emptyState('truck', 'No purchase orders yet', 'Create one from "What to buy", or start a new one.');
      } else {
        const { suppliers } = await get('/suppliers');
        body.innerHTML = `<div class="row" style="margin-bottom:10px"><button class="btn" id="add-sup">${icon('plus')}Add supplier</button></div>` + (suppliers.length ? `<div class="grid g3">
          ${suppliers.map((s) => `<div class="card tight flat click" data-sup="${s.id}" style="background:var(--input);cursor:pointer"><div class="row"><div class="avatar">${icon('truck')}</div><div class="grow"><b>${esc(s.name)}</b><div class="tiny muted">${esc([s.contact_person, s.phone].filter(Boolean).join(' · '))}</div></div></div>
            <div class="tiny muted" style="margin-top:8px">${s.product_count} products${s.address ? ' · ' + esc(s.address) : ''}</div></div>`).join('')}</div>` : emptyState('truck', 'No suppliers yet'));
        $('#add-sup', body).onclick = () => supplierForm().then(draw);
        body.querySelectorAll('[data-sup]').forEach((el) => { el.onclick = () => supplierForm(suppliers.find((x) => x.id === Number(el.dataset.sup))).then(draw); });
      }
    } catch (e) { body.innerHTML = emptyState('wifiOff', 'Purchasing needs internet', e.message); }
  }
  $('#tabs', root).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; tab = b.dataset.t; draw(); };
  $('#new-po', root).onclick = () => poForm({}, draw);
  body.addEventListener('click', (e) => {
    const b = e.target.closest('[data-po]'); if (b) { poForm(JSON.parse(b.dataset.po), () => { tab = 'orders'; draw(); }); return; }
    const tr = e.target.closest('tr[data-id]'); if (tr) openPO(Number(tr.dataset.id), draw);
  });
  draw();
}

function supplierForm(s = null) {
  return new Promise((resolve) => modal({
    title: s ? 'Edit supplier' : 'New supplier',
    body: `<div class="form-grid"><label class="field full"><span>Name *</span><input class="input" id="s-n" value="${esc(s?.name || '')}"></label>
      <label class="field"><span>Contact person</span><input class="input" id="s-c" value="${esc(s?.contact_person || '')}"></label><label class="field"><span>Phone</span><input class="input" id="s-p" value="${esc(s?.phone || '')}"></label>
      <label class="field full"><span>Address</span><input class="input" id="s-a" value="${esc(s?.address || '')}"></label><label class="field full"><span>Notes</span><input class="input" id="s-no" value="${esc(s?.notes || '')}"></label></div>`,
    foot: `${s ? `<button class="btn danger" id="s-del" style="margin-right:auto">${icon('trash')}</button>` : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="s-ok">Save</button>`,
    onOpen: (m, close) => {
      const d = m.querySelector('#s-del'); if (d) d.onclick = async () => { if (confirm('Delete this supplier?')) { await del(`/suppliers/${s.id}`); await refresh(); close(); resolve(); } };
      m.querySelector('#s-ok').onclick = async () => {
        const b = { name: m.querySelector('#s-n').value.trim(), contactPerson: m.querySelector('#s-c').value, phone: m.querySelector('#s-p').value, address: m.querySelector('#s-a').value, notes: m.querySelector('#s-no').value };
        if (!b.name) return toast('Enter the supplier name', 'bad');
        try { if (s) await put(`/suppliers/${s.id}`, b); else await post('/suppliers', b); await refresh(); toast('Saved', 'ok'); close(); resolve(); } catch (e) { toast(e.message, 'bad'); }
      };
    },
    onClose: () => resolve(),
  }));
}

function poForm({ supplierId = null, items = [] }, after) {
  let lines = items.map((i) => ({ ...i, product: S.products.get(i.productId) })).filter((l) => l.product);
  const sups = [...S.suppliers.values()].filter((s) => !s.deleted_at);
  modal({
    title: 'New purchase order', size: 'wide',
    body: `<div class="form-grid"><label class="field"><span>Supplier</span><select class="input" id="po-s"><option value="">—</option>${sups.map((s) => `<option value="${s.id}" ${s.id === supplierId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
      <label class="field"><span>Expected date</span><input class="input" type="date" id="po-d"></label></div>
      <label class="search" style="margin:12px 0">${icon('search')}<input id="po-q" placeholder="Add a product…"></label><div class="list" id="po-hits"></div>
      <table class="t"><thead><tr><th>Product</th><th class="num">In stock</th><th class="num">Qty</th><th class="num">Cost each</th><th class="num">Total</th><th></th></tr></thead><tbody id="po-lines"></tbody></table>
      <div class="row between" style="margin-top:10px"><label class="field grow"><span>Note</span><input class="input" id="po-n"></label><div class="due-box ok" style="margin-left:12px">Total <span class="num" id="po-t"></span></div></div>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn" id="po-draft">Save as draft</button><button class="btn primary" id="po-ok">Place order</button>',
    onOpen: (m, close) => {
      const drawLines = () => {
        m.querySelector('#po-lines').innerHTML = lines.map((l, i) => `<tr data-i="${i}"><td>${esc(l.product.name)}</td><td class="num">${int(qtyOf(l.productId))}</td>
          <td class="num"><input class="input count-input" data-f="qty" type="number" min="1" value="${l.qty}"></td><td class="num"><input class="input count-input" style="width:110px" data-f="unitCost" type="number" min="0" value="${l.unitCost}"></td>
          <td class="num">${naira(N(l.qty) * N(l.unitCost))}</td><td><button class="icon-btn" data-rm style="width:32px;height:32px">${icon('x')}</button></td></tr>`).join('') || `<tr><td colspan="6" class="muted small center">Add products above</td></tr>`;
        m.querySelector('#po-t').textContent = naira(lines.reduce((a, l) => a + N(l.qty) * N(l.unitCost), 0));
      };
      m.querySelector('#po-q').oninput = debounce((e) => {
        const w = e.target.value.toLowerCase().split(/\s+/).filter(Boolean);
        m.querySelector('#po-hits').innerHTML = w.length ? productList().filter((p) => p.track_stock !== false && w.every((x) => `${p.name} ${p.brand} ${p.barcode}`.toLowerCase().includes(x))).slice(0, 6)
          .map((p) => `<div class="li click" data-pid="${p.id}"><div class="grow"><b class="small">${esc(p.name)}</b><div class="tiny muted">in stock ${int(qtyOf(p.id))}</div></div>${icon('plus')}</div>`).join('') : '';
      }, 120);
      m.querySelector('#po-hits').onclick = (e) => {
        const li = e.target.closest('[data-pid]'); if (!li) return; const p = S.products.get(Number(li.dataset.pid));
        if (!lines.some((l) => l.productId === p.id)) lines.push({ productId: p.id, product: p, qty: 1, unitCost: N(p.cost_price) });
        m.querySelector('#po-q').value = ''; m.querySelector('#po-hits').innerHTML = ''; drawLines();
      };
      m.querySelector('#po-lines').oninput = (e) => { const tr = e.target.closest('tr'); if (!tr || !e.target.dataset.f) return; lines[Number(tr.dataset.i)][e.target.dataset.f] = N(e.target.value); m.querySelector('#po-t').textContent = naira(lines.reduce((a, l) => a + N(l.qty) * N(l.unitCost), 0)); };
      m.querySelector('#po-lines').onchange = drawLines;
      m.querySelector('#po-lines').onclick = (e) => { if (e.target.closest('[data-rm]')) { lines.splice(Number(e.target.closest('tr').dataset.i), 1); drawLines(); } };
      const save = async (status) => {
        if (!lines.length) return toast('Add at least one product', 'bad');
        try {
          const { purchaseOrder } = await post('/purchase-orders', { clientId: 'po' + Date.now(), supplierId: Number(m.querySelector('#po-s').value) || null, status, expectedDate: m.querySelector('#po-d').value || null,
            note: m.querySelector('#po-n').value, lines: lines.map((l) => ({ productId: l.productId, qty: l.qty, unitCost: l.unitCost })) });
          toast(`${purchaseOrder.po_no} saved`, 'ok'); close(); after && after(); openPO(purchaseOrder.id, after);
        } catch (e) { toast(e.message, 'bad'); }
      };
      m.querySelector('#po-draft').onclick = () => save('draft');
      m.querySelector('#po-ok').onclick = () => save('ordered');
      drawLines();
    },
  });
}

async function openPO(id, after) {
  let po;
  try { po = (await get(`/purchase-orders/${id}`)).purchaseOrder; } catch (e) { return toast(e.message, 'bad'); }
  const open = ['ordered', 'partial', 'draft'].includes(po.status);
  const text = `*Purchase order ${po.po_no}*\nFrom ${setting('business').name || 'M-Tech'} — ${branchName(po.location_id)}\n\n${po.lines.map((l) => `• ${l.name} × ${l.qty_ordered}`).join('\n')}\n\nThank you.`;
  modal({
    title: `${esc(po.po_no)} <span class="pill ${STATUS[po.status][0]}">${STATUS[po.status][1]}</span>`, size: 'wide',
    body: `<div class="small muted" style="margin-bottom:10px">${esc(po.supplier_name || 'No supplier')} · ${fmtDateTime(po.created_at)} · ${esc(po.user_name || '')}${po.expected_date ? ' · expected ' + fmtDate(po.expected_date) : ''}</div>
      <table class="t"><thead><tr><th>Product</th><th class="num">Ordered</th><th class="num">Received</th><th class="num">Cost each</th>${open ? '<th class="num">Arrived now</th>' : ''}</tr></thead><tbody>
      ${po.lines.map((l) => `<tr data-l="${l.id}"><td>${esc(l.name)}</td><td class="num">${l.qty_ordered}</td><td class="num">${l.qty_received}</td>
        <td class="num">${open ? `<input class="input count-input" style="width:110px" data-c type="number" value="${N(l.unit_cost)}">` : naira(l.unit_cost)}</td>
        ${open ? `<td class="num"><input class="input count-input" data-q type="number" min="0" value="${Math.max(0, l.qty_ordered - l.qty_received)}"></td>` : ''}</tr>`).join('')}</tbody></table>
      <div class="row between" style="margin-top:10px"><span class="small muted">${esc(po.note || '')}</span><b>Total ${naira(po.total_cost)}</b></div>`,
    foot: `${po.supplier_phone ? `<button class="btn" id="po-wa">${icon('whatsapp')}Send to supplier</button>` : ''}
      ${open ? `<button class="btn danger" id="po-x">Cancel order</button><button class="btn gold" id="po-rcv">${icon('check')}Receive goods</button>` : ''}`,
    onOpen: (m, close) => {
      const wa = m.querySelector('#po-wa'); if (wa) wa.onclick = () => openExternal(waLink(po.supplier_phone, text));
      const x = m.querySelector('#po-x'); if (x) x.onclick = async () => { if (!confirm('Cancel this purchase order?')) return; await put(`/purchase-orders/${po.id}/status`, { status: 'cancelled' }); close(); after && after(); };
      const r = m.querySelector('#po-rcv');
      if (r) r.onclick = async () => {
        const lines = [...m.querySelectorAll('tr[data-l]')].map((tr) => ({ lineId: Number(tr.dataset.l), qty: N(tr.querySelector('[data-q]').value), unitCost: N(tr.querySelector('[data-c]').value) })).filter((l) => l.qty > 0);
        if (!lines.length) return toast('Enter how many arrived', 'bad');
        try { const res = await post(`/purchase-orders/${po.id}/receive`, { lines }); await refresh(); toast(res.purchaseOrder.status === 'received' ? 'All goods received — stock updated' : 'Part received — stock updated', 'ok'); close(); after && after(); } catch (e) { toast(e.message, 'bad'); }
      };
    },
  });
}
