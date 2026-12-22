// ITEM HISTORY — everything that happened to one item: purchases, transfers between branches and sales.
// Used inside an item's details (Stock) and in Reports → Item history.
import { icon } from '../icons.js';
import { $, esc, naira, int, emptyState, fmtDateTime, dayStart, monthStart, downloadCSV } from '../util.js';
import { S, get, getAll, isManager, isOwner, productList } from '../store.js';

const PERIODS = [['all', 'All time'], ['today', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['month', 'This month'], ['year', 'This year']];
function range(p) {
  if (p === 'today') return [dayStart(), null];
  if (p === '7') return [dayStart(-6), null];
  if (p === '30') return [dayStart(-29), null];
  if (p === 'month') return [monthStart(), null];
  if (p === 'year') { const d = new Date(); return [new Date(d.getFullYear(), 0, 1), null]; }
  return [null, null];
}
const REASON = { opening: 'Opening stock', sale: 'Sold', void: 'Sale cancelled', return: 'Returned', receive: 'Received (purchase)', transfer_out: 'Sent to branch', transfer_in: 'Received from branch', count: 'Stock take', damage: 'Damaged / lost', correction: 'Correction', restock: 'Restocked' };

// Fill `el` with the history of product `p` ({ id, name })
export function mountItemHistory(el, p, opts = {}) {
  let period = opts.period || 'all';
  let scope = isOwner() && !S.branchId ? 'all' : 'branch';
  let tab = 'sales';
  let data = null;
  const mgr = isManager();

  el.innerHTML = `
    <div class="row wrap" style="gap:8px;margin-bottom:12px">
      <select class="input" id="ih-p" style="width:auto">${PERIODS.map(([k, l]) => `<option value="${k}" ${k === period ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${isOwner() && S.branchId ? `<div class="tabs" id="ih-s"><button data-s="branch" class="on">This branch</button><button data-s="all">All branches</button></div>` : ''}
      <button class="btn sm ghost" id="ih-csv" style="margin-left:auto">${icon('download')}Download</button>
    </div>
    <div id="ih-tiles" class="grid g4 keep2" style="margin-bottom:12px"><div class="skel" style="height:70px"></div><div class="skel" style="height:70px"></div><div class="skel" style="height:70px"></div><div class="skel" style="height:70px"></div></div>
    <div class="underline-tabs" id="ih-tabs">
      <button data-t="sales" class="on">Sales</button><button data-t="purchases">Purchases</button><button data-t="transfers">Transfers</button><button data-t="moves">All stock changes</button>
    </div>
    <div id="ih-body"><div class="skel" style="height:140px"></div></div>`;

  const body = $('#ih-body', el);
  const tiles = $('#ih-tiles', el);

  async function load() {
    body.innerHTML = '<div class="skel" style="height:140px"></div>';
    const [from] = range(period);
    const qs = from ? `?from=${encodeURIComponent(from.toISOString())}` : '';
    try {
      data = await (scope === 'all' ? getAll(`/products/${p.id}/activity${qs}`) : get(`/products/${p.id}/activity${qs}`));
    } catch (e) {
      tiles.innerHTML = '';
      body.innerHTML = emptyState('wifiOff', 'Item history needs internet', e.offline ? 'Connect, then open it again.' : esc(e.message));
      return;
    }
    const t = data.totals;
    const here = data.stock.reduce((a, x) => a + x.qty, 0);
    tiles.innerHTML = `
      <div class="card tight stat"><div class="lbl">Bought</div><div class="val num">${int(t.bought)}</div><div class="tiny muted">${mgr && t.bought_cost ? 'cost ' + naira(t.bought_cost) : 'from suppliers / restocks'}</div></div>
      <div class="card tight stat"><div class="lbl">Sold</div><div class="val num">${int(t.sold)}</div><div class="tiny muted">${naira(t.revenue)}${t.returned ? ` · ${int(t.returned)} returned` : ''}</div></div>
      <div class="card tight stat"><div class="lbl">Transfers</div><div class="val num" style="font-size:1.2rem"><span class="diff-pos">+${int(t.received)}</span> / <span class="diff-neg">−${int(t.sent)}</span></div><div class="tiny muted">received / sent${t.damaged ? ` · ${int(t.damaged)} damaged` : ''}</div></div>
      <div class="card tight stat"><div class="lbl">${data.scope === 'all' ? 'In stock, all branches' : 'In stock now'}</div><div class="val num">${int(here)}</div>
        ${data.scope === 'all' ? `<div class="tiny muted">${data.stock.filter((x) => x.qty).map((x) => `${esc(x.name.replace(/^M-Tech\s+/i, ''))}: ${int(x.qty)}`).join(' · ') || 'none anywhere'}</div>` : '<div class="tiny muted">at this branch</div>'}</div>`;
    const counts = { sales: data.sales.length, purchases: data.purchases.length, transfers: data.transfers.length };
    el.querySelectorAll('#ih-tabs button').forEach((b) => { const n = counts[b.dataset.t]; b.textContent = b.textContent.replace(/ \(\d+\+?\)$/, '') + (n != null ? ` (${n}${n >= 300 ? '+' : ''})` : ''); });
    draw();
  }

  const all = () => data && data.scope === 'all';
  const sold = (x) => x.qty - x.returned_qty;

  async function draw() {
    if (!data) return;
    if (tab === 'sales') {
      const rows = data.sales;
      body.innerHTML = rows.length ? `<div class="table-wrap" style="max-height:340px"><table class="t"><thead><tr><th>When</th><th>Receipt</th><th>Customer</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Total</th><th>Paid</th>${all() ? '<th class="hide-sm">Branch</th>' : ''}<th class="hide-sm">Sold by</th></tr></thead><tbody>
        ${rows.map((x) => `<tr class="click" data-sale="${x.sale_id}"><td class="small">${fmtDateTime(x.timestamp)}</td><td><b>${esc(x.receipt_no)}</b>${x.status === 'voided' ? ' <span class="pill bad">cancelled</span>' : x.status === 'layaway' ? ' <span class="pill info">layaway</span>' : ''}</td>
          <td class="small">${esc(x.customer || 'Walk-in')}</td><td class="num">${int(x.qty)}${x.returned_qty ? `<div class="tiny muted">${x.returned_qty} returned</div>` : ''}</td><td class="num">${naira(x.unit_price)}</td><td class="num">${naira(x.line_total)}</td>
          <td>${x.status === 'voided' ? '—' : x.balance_due > 0 ? `<span class="pill warn">owes ${naira(x.balance_due)}</span>` : '<span class="pill ok">paid</span>'}</td>${all() ? `<td class="hide-sm small">${esc(x.branch)}</td>` : ''}<td class="hide-sm small">${esc(x.cashier || '')}</td></tr>`).join('')}</tbody></table></div>`
        : emptyState('receipt', 'No sales of this item', period === 'all' ? '' : 'Try a longer period.');
      body.querySelectorAll('[data-sale]').forEach((tr) => { tr.onclick = () => import('./sales.js').then((m) => m.openSale({ id: Number(tr.dataset.sale) })); });
    } else if (tab === 'purchases') {
      const rows = data.purchases;
      body.innerHTML = rows.length ? `<div class="table-wrap" style="max-height:340px"><table class="t"><thead><tr><th>When</th><th>From</th><th>Purchase order</th><th class="num">Qty</th>${mgr ? '<th class="num">Cost each</th><th class="num">Total cost</th>' : ''}${all() ? '<th class="hide-sm">Branch</th>' : ''}<th class="hide-sm">Received by</th></tr></thead><tbody>
        ${rows.map((x) => `<tr><td class="small">${fmtDateTime(x.timestamp)}</td><td>${x.po_no ? esc(x.supplier || 'Supplier') : 'Restocked'}${x.note ? `<div class="tiny muted">${esc(x.note)}</div>` : ''}</td><td>${x.po_no ? `<b>${esc(x.po_no)}</b>` : '<span class="muted small">—</span>'}</td>
          <td class="num"><b class="diff-pos">+${int(x.qty)}</b></td>${mgr ? `<td class="num">${x.unit_cost ? naira(x.unit_cost) : '—'}</td><td class="num">${x.unit_cost ? naira(x.unit_cost * x.qty) : '—'}</td>` : ''}${all() ? `<td class="hide-sm small">${esc(x.branch)}</td>` : ''}<td class="hide-sm small">${esc(x.by_name || '')}</td></tr>`).join('')}</tbody></table></div>`
        : emptyState('box', 'No purchases of this item', 'Stock received on a purchase order or restocked shows here.');
    } else if (tab === 'transfers') {
      const rows = data.transfers;
      const dirPill = (x) => x.direction === 'out' ? '<span class="pill grey">sent out</span>' : x.direction === 'in' ? '<span class="pill info">coming in</span>' : '';
      const st = (x) => x.status === 'received' ? '<span class="pill ok">received</span>' : x.status === 'cancelled' ? '<span class="pill bad">cancelled</span>' : '<span class="pill warn">on the way</span>';
      body.innerHTML = rows.length ? `<div class="table-wrap" style="max-height:340px"><table class="t"><thead><tr><th>When</th><th>Transfer</th><th>From → To</th><th class="num">Qty</th><th>Status</th><th class="hide-sm">Sent / received by</th></tr></thead><tbody>
        ${rows.map((x) => `<tr class="click" data-tr="${x.id}"><td class="small">${fmtDateTime(x.created_at)}</td><td><b>${esc(x.transfer_no)}</b> ${dirPill(x)}</td><td class="small">${esc(x.from_branch)} → ${esc(x.to_branch)}</td>
          <td class="num"><b class="${x.direction === 'out' ? 'diff-neg' : x.direction === 'in' ? 'diff-pos' : ''}">${x.direction === 'out' ? '−' : x.direction === 'in' ? '+' : ''}${int(x.qty)}</b></td><td>${st(x)}</td>
          <td class="hide-sm small">${esc(x.sent_by || '')}${x.received_by ? ` / ${esc(x.received_by)}` : ''}</td></tr>`).join('')}</tbody></table></div>`
        : emptyState('swap', 'No transfers of this item');
      body.querySelectorAll('[data-tr]').forEach((tr) => { tr.onclick = () => { document.querySelectorAll('.modal-back').forEach((m) => m.remove()); location.hash = `#/transfers?id=${tr.dataset.tr}`; }; });
    } else {
      body.innerHTML = '<div class="skel" style="height:140px"></div>';
      try {
        const h = await (scope === 'all' ? getAll(`/products/${p.id}/history`) : get(`/products/${p.id}/history`));
        const [from] = range(period);
        const mv = from ? h.movements.filter((x) => new Date(x.timestamp) >= from) : h.movements;
        body.innerHTML = mv.length ? `<div class="table-wrap" style="max-height:340px"><table class="t"><thead><tr><th>When</th><th>What</th><th class="num">Change</th><th class="num">After</th>${all() ? '<th class="hide-sm">Branch</th>' : ''}<th class="hide-sm">By</th></tr></thead><tbody>
          ${mv.map((x) => `<tr><td class="small">${fmtDateTime(x.timestamp)}</td><td>${REASON[x.reason] || esc(x.reason)}${x.note ? `<div class="tiny muted">${esc(x.note)}</div>` : ''}</td>
            <td class="num"><b class="${x.qty_change > 0 ? 'diff-pos' : 'diff-neg'}">${x.qty_change > 0 ? '+' : ''}${x.qty_change}</b></td><td class="num">${x.qty_after}</td>${all() ? `<td class="hide-sm small">${esc(x.location_name || '')}</td>` : ''}<td class="hide-sm small">${esc(x.user_name || '')}</td></tr>`).join('')}</tbody></table></div>`
          : emptyState('history', 'No stock changes');
      } catch (e) { body.innerHTML = emptyState('wifiOff', 'Needs internet'); }
    }
  }

  $('#ih-p', el).onchange = (e) => { period = e.target.value; load(); };
  const sc = $('#ih-s', el);
  if (sc) sc.onclick = (e) => { const b = e.target.closest('[data-s]'); if (!b) return; scope = b.dataset.s; sc.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); load(); };
  $('#ih-tabs', el).onclick = (e) => { const b = e.target.closest('[data-t]'); if (!b) return; tab = b.dataset.t; el.querySelectorAll('#ih-tabs button').forEach((x) => x.classList.toggle('on', x === b)); draw(); };
  $('#ih-csv', el).onclick = () => {
    if (!data) return;
    const name = (p.name || 'item').replace(/[^\w]+/g, '-').slice(0, 40);
    const rows = [['Type', 'Date', 'Reference', 'Party', 'Qty', 'Price/Cost each', 'Total', 'Branch', 'Status', 'By']];
    data.sales.forEach((x) => rows.push(['Sale', fmtDateTime(x.timestamp), x.receipt_no, x.customer || 'Walk-in', sold(x), x.unit_price, x.line_total, x.branch, x.status === 'voided' ? 'cancelled' : x.balance_due > 0 ? `owes ${x.balance_due}` : 'paid', x.cashier || '']));
    data.purchases.forEach((x) => rows.push(['Purchase', fmtDateTime(x.timestamp), x.po_no || 'Restock', x.supplier || '', x.qty, mgr ? x.unit_cost || '' : '', mgr && x.unit_cost ? x.unit_cost * x.qty : '', x.branch, '', x.by_name || '']));
    data.transfers.forEach((x) => rows.push(['Transfer', fmtDateTime(x.created_at), x.transfer_no, `${x.from_branch} -> ${x.to_branch}`, x.direction === 'out' ? -x.qty : x.qty, '', '', '', x.status, x.sent_by || '']));
    downloadCSV(`item-history-${name}.csv`, rows);
  };
  load();
}

// Reports → Item history: pick an item, then its history
export function itemPicker(root) {
  root.innerHTML = `<div class="card">
    <div class="card-head"><h3>${icon('history')} Item history</h3></div>
    <p class="small muted" style="margin-top:-6px">Pick an item to see every purchase, transfer and sale of it.</p>
    <div style="position:relative;max-width:520px"><input class="input" id="ip-q" placeholder="Type an item name, brand or barcode…" autocomplete="off"><div class="list" id="ip-list" style="max-height:260px;overflow:auto"></div></div>
    <div id="ip-sel" style="margin-top:14px"></div></div>`;
  const q = $('#ip-q', root); const list = $('#ip-list', root); const sel = $('#ip-sel', root);
  const find = () => {
    const s = q.value.trim().toLowerCase();
    if (!s) { list.innerHTML = ''; return; }
    const words = s.split(/\s+/);
    const hits = productList().filter((p) => { const t = `${p.name} ${p.brand || ''} ${p.barcode || ''} ${p.sku || ''}`.toLowerCase(); return words.every((w) => t.includes(w)); }).slice(0, 30);
    list.innerHTML = hits.length ? hits.map((p) => `<button class="li" data-id="${p.id}" style="width:100%;text-align:left;border:0;background:none;cursor:pointer"><div class="grow"><b>${esc(p.name)}</b><div class="tiny muted">${esc([p.brand, p.category].filter(Boolean).join(' · '))}</div></div></button>`).join('')
      : '<div class="small muted" style="padding:10px">No item matches</div>';
  };
  q.oninput = find;
  list.onclick = (e) => {
    const b = e.target.closest('[data-id]'); if (!b) return;
    const p = productList().find((x) => String(x.id) === b.dataset.id); if (!p) return;
    list.innerHTML = ''; q.value = p.name;
    sel.innerHTML = `<h3 style="margin:0 0 10px">${esc(p.name)}</h3><div id="ip-h"></div>`;
    mountItemHistory($('#ip-h', sel), p);
  };
  q.focus();
}
