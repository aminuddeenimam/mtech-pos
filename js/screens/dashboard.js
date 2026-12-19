// DASHBOARD — today at a glance (CoachPro layout: stat tiles, chart card, lists, hero banner)
import { icon } from '../icons.js';
import { $, esc, naira, N, int, compact, animateCounts, dayStart, fmtTime, emptyState, ago, isoDate } from '../util.js';
import { S, on, isManager, isOwner, salesList, productList, qtyOf, stockRow, customerList, get, getAll, branch } from '../store.js';
import { areaChart } from '../chart.js';
import { openCustomer } from './customers.js';
import { openAI } from './ai.js';

export async function render(root) {
  root.innerHTML = `
    <div class="grid g4 keep2 stagger" id="tiles"></div>
    ${isManager() ? '<div id="mk-home"></div>' : ''}
    ${isManager() ? `<div class="card stock-total" id="stock-total" style="margin-top:16px"><div class="card-head"><h3>${icon('box')} ${isOwner() ? 'Total stock — all branches' : 'Total stock — this branch'}</h3><a class="link" href="#/reports">Stock report</a></div><div class="grid g4 keep2" id="st-tiles"><div class="skel" style="height:64px"></div></div></div>` : ''}
    <div class="grid" style="grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);margin-top:16px" id="row2">
      <div class="card"><div class="card-head"><h3>Sales — last 14 days</h3><a class="link" href="#/reports">View reports</a></div><div id="chart"></div></div>
      <div class="col" style="gap:16px">
        <div class="card"><div class="card-head"><h3>Today's money</h3><a class="link" href="#/till">Till</a></div><div id="money"></div></div>
        <div class="card hero" id="hero"></div>
      </div>
    </div>
    <div class="grid g3" style="margin-top:16px">
      <div class="card"><div class="card-head"><h3>Recent sales</h3><a class="link" href="#/sales">View all</a></div><div class="list" id="recent"></div></div>
      <div class="card"><div class="card-head"><h3>Running low</h3><a class="link" href="#/${isManager() ? 'purchasing' : 'products'}">${isManager() ? 'Reorder' : 'Stock'}</a></div><div class="list" id="low"></div></div>
      <div class="card"><div class="card-head"><h3>Top debtors</h3><a class="link" href="#/customers">All customers</a></div><div class="list" id="debt"></div></div>
    </div>`;
  if (window.innerWidth <= 980) $('#row2', root).style.gridTemplateColumns = 'minmax(0,1fr)';

  function local() {
    const t0 = dayStart(); const y0 = dayStart(-1);
    const sales = salesList().filter((s) => s.status !== 'voided' && s.location_id === S.branchId);
    const today = sales.filter((s) => new Date(s.timestamp) >= t0 && s.status === 'completed');
    const yday = sales.filter((s) => new Date(s.timestamp) >= y0 && new Date(s.timestamp) < t0 && s.status === 'completed');
    const sum = (l) => l.reduce((a, s) => a + N(s.total) - N(s.refunded_total), 0);
    const credit = today.reduce((a, s) => a + N(s.balance_due), 0);
    const items = today.reduce((a, s) => a + (s.lines || []).reduce((b, l) => b + l.qty, 0), 0);
    const pays = { cash: 0, transfer: 0, pos: 0, other: 0 };
    today.forEach((s) => (s.payments || []).forEach((p) => { if (N(p.amount) > 0 && p.kind !== 'refund') pays[p.method] = (pays[p.method] || 0) + N(p.amount); }));
    const days = [];
    for (let i = 13; i >= 0; i--) {
      const d0 = dayStart(-i); const d1 = dayStart(-i + 1);
      days.push({ label: d0.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), tip: d0.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }), value: sum(sales.filter((s) => s.status === 'completed' && new Date(s.timestamp) >= d0 && new Date(s.timestamp) < d1)) });
    }
    return { today, yday, revenue: sum(today), yRevenue: sum(yday), credit, items, pays, days, sales };
  }

  async function draw() {
    const L = local();
    const delta = L.yRevenue ? ((L.revenue - L.yRevenue) / L.yRevenue) * 100 : null;
    const owed = customerList().reduce((a, c) => a + Math.max(0, N(c.balance)), 0);
    const low = productList().filter((p) => p.track_stock !== false && p.active !== false && qtyOf(p.id) <= N(stockRow(p.id).reorder_point)).sort((a, b) => qtyOf(a.id) - qtyOf(b.id));
    $('#tiles', root).innerHTML = `
      <div class="card stat"><div class="ico i-navy">${icon('trending')}</div><div class="lbl">Sales today</div><div class="val num" data-count="${L.revenue}" data-fmt="compact">₦0</div>
        <div class="sub">${L.today.length} sale${L.today.length === 1 ? '' : 's'} ${delta !== null ? `· <span class="delta ${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta).toFixed(0)}% vs yesterday</span>` : ''}</div></div>
      <div class="card stat"><div class="ico i-gold">${icon('box')}</div><div class="lbl">Items sold today</div><div class="val num" data-count="${L.items}">0</div><div class="sub">${L.today.length ? naira(L.revenue / L.today.length) + ' average sale' : 'No sales yet today'}</div></div>
      <div class="card stat"><div class="ico i-orange">${icon('clock')}</div><div class="lbl">Credit given today</div><div class="val num" data-count="${L.credit}" data-fmt="compact">₦0</div><div class="sub">Total owed to you: <b>${compact(owed)}</b></div></div>
      <div class="card stat" id="profit-tile"><div class="ico i-green">${icon(isManager() ? 'coins' : 'alert')}</div><div class="lbl">${isManager() ? 'Profit today' : 'Low stock items'}</div>
        <div class="val num" ${isManager() ? '' : `data-count="${low.length}"`}>${isManager() ? '…' : '0'}</div><div class="sub">${isManager() ? 'after cost of goods' : 'at or below reorder level'}</div></div>`;
    animateCounts($('#tiles', root));
    areaChart($('#chart', root), L.days);

    const total = Object.values(L.pays).reduce((a, b) => a + b, 0) || 1;
    const segs = [['cash', 'Cash', '#16865a'], ['transfer', 'Transfer', '#2a6fdb'], ['pos', 'POS', '#c9a23f'], ['other', 'Other', '#7c5cff']];
    $('#money', root).innerHTML = `<div class="bar" style="height:12px;margin-bottom:12px">${segs.map(([k, , c]) => `<i style="width:${(L.pays[k] / total) * 100}%;background:${c}"></i>`).join('')}</div>
      <div class="grid g2 keep2" style="gap:10px">${segs.map(([k, l, c]) => `<div><div class="tiny muted bold" style="text-transform:uppercase;letter-spacing:.06em"><span style="display:inline-block;width:8px;height:8px;border-radius:3px;background:${c};margin-right:6px"></span>${l}</div><div class="bold num">${naira(L.pays[k])}</div></div>`).join('')}</div>`;

    const outbox = S.outbox.length;
    $('#hero', root).innerHTML = `<span class="orb a"></span><span class="orb b"></span><span class="orb c"></span>
      <div style="position:relative;max-width:72%">
        <div class="eyebrow">${outbox ? 'Waiting for internet' : low.length ? "Don't forget" : S.aiEnabled ? 'New' : 'Ready'}</div>
        <h2>${outbox ? `${outbox} item${outbox === 1 ? '' : 's'} will send when you're online` : low.length ? `${low.length} product${low.length === 1 ? '' : 's'} running low at ${esc((branch() || {}).name || 'this branch')}` : S.aiEnabled ? 'Ask M-Tech AI about your business' : 'Start selling — press F2 any time'}</h2>
        ${low.length && !outbox ? `<a class="btn light sm" href="#/${isManager() ? 'purchasing' : 'products'}">${isManager() ? 'Create purchase order' : 'View stock'}</a>`
          : S.aiEnabled && !outbox ? '<button class="btn light sm" id="hero-ai">Ask a question</button>' : '<a class="btn light sm" href="#/sell">Go to Sell</a>'}
      </div>`;
    const ha = $('#hero-ai', root); if (ha) ha.onclick = () => openAI();

    $('#recent', root).innerHTML = L.sales.slice(0, 6).map((s) => `<a class="li click" href="#/sales" style="text-decoration:none;color:inherit">
      <div class="avatar" style="width:36px;height:36px;font-size:.75rem">${icon('receipt').replace('<svg', '<svg style="width:18px;height:18px"')}</div>
      <div class="grow"><b class="small">${esc(s.customer_name || 'Walk-in')}</b><div class="tiny muted">${esc(s.receipt_no)} · ${fmtTime(s.timestamp)} ${new Date(s.timestamp) < dayStart() ? '· ' + ago(s.timestamp) : ''}</div></div>
      <div class="right"><b class="num small">${naira(s.total)}</b><div>${s.pending ? '<span class="pill warn">not sent</span>' : N(s.balance_due) ? '<span class="pill bad">credit</span>' : ''}</div></div></a>`).join('') || emptyState('receipt', 'No sales yet');

    $('#low', root).innerHTML = low.slice(0, 6).map((p) => `<div class="li"><span class="rank" style="color:${qtyOf(p.id) <= 0 ? 'var(--bad)' : 'var(--warn)'}">${int(qtyOf(p.id))}</span>
      <div class="grow"><b class="small ellipsis" style="display:block">${esc(p.name)}</b><div class="tiny muted">${esc(p.brand || p.category)} · reorder at ${N(stockRow(p.id).reorder_point)}</div></div></div>`).join('') || emptyState('check', 'Stock is healthy');

    const debtors = customerList().filter((c) => N(c.balance) > 0).sort((a, b) => N(b.balance) - N(a.balance)).slice(0, 6);
    $('#debt', root).innerHTML = debtors.map((c, i) => `<div class="li click" data-k="${c.key}"><span class="rank">${i + 1}</span><div class="grow"><b class="small">${esc(c.name)}</b><div class="tiny muted">${esc(c.phone || '')}</div></div><b class="num small" style="color:var(--bad)">${naira(c.balance)}</b></div>`).join('') || emptyState('check', 'Nobody owes you');
    $('#debt', root).onclick = (e) => { const li = e.target.closest('[data-k]'); if (li) openCustomer(customerList().find((c) => String(c.key) === li.dataset.k)); };

    if (isManager()) stockTotal();
    if (isManager()) markupHome();
    if (isManager()) {
      try {
        const r = await get(`/reports/summary?from=${encodeURIComponent(dayStart().toISOString())}`);
        const el = $('#profit-tile .val', root);
        if (el) { el.dataset.count = r.totals.grossProfit; el.dataset.fmt = 'compact'; animateCounts($('#profit-tile', root)); }
        const sub = $('#profit-tile .sub', root); if (sub) sub.innerHTML = N(r.totals.netSales) && !N(r.totals.cost) ? '<span style="color:var(--warn)">Cost prices missing — add them in Stock for real profit</span>' : `${r.totals.marginPct}% margin after cost of goods`;
      } catch { const el = $('#profit-tile .val', root); if (el) { el.textContent = '—'; $('#profit-tile .sub', root).textContent = 'needs internet'; } }
    }
  }
  // "Mark-up ready to cash out" card — shown only when there is something to cash out
  async function markupHome() {
    const box = $('#mk-home', root); if (!box) return;
    try {
      const bal = await get(`/markup/balance${isOwner() ? '' : `?locationId=${S.branchId}`}`);
      const can = (b, k) => b[k] && !(isOwner() && k === 'branch') ? Math.max(0, N(b[k].available)) : 0;
      const total = bal.branches.reduce((a, b) => a + can(b, 'owner') + can(b, 'branch'), 0);
      const recv = bal.branches.reduce((a, b) => a + (isOwner() ? N((b.owner || {}).receivable) : N((b.owner || {}).receivable) + N((b.branch || {}).receivable)), 0);
      if (total <= 0 && recv <= 0) { box.innerHTML = ''; return; }
      box.innerHTML = `<div class="card co-home" style="margin-top:16px"><div class="ico i-gold">${icon('wallet')}</div>
        <div class="grow"><div class="small muted">${isOwner() ? 'Your CEO share ready to cash out' : 'Mark-up ready to cash out'}</div><b class="num big-num">${naira(total)}</b>
          ${recv > 0 ? `<div class="tiny muted">+ ${naira(recv)} more once customers pay their invoices</div>` : ''}</div>
        <a class="btn gold" href="#/reports?tab=markup&cashout=1" ${total > 0 ? '' : 'aria-disabled="true" style="pointer-events:none;opacity:.5"'}>${icon('wallet')}Cash out</a></div>`;
    } catch { box.innerHTML = ''; } // offline: say nothing
  }
  async function stockTotal() {
    const box = $('#st-tiles', root); if (!box) return;
    try {
      const r = await (isOwner() ? getAll('/reports/stock') : get('/reports/stock'));
      const t = r.totals;
      box.innerHTML = `
        <div><div class="lbl">Items in stock</div><div class="val num">${int(t.items_in_stock)}</div><div class="sub">of ${int(t.catalog_items)} in the catalogue</div></div>
        <div><div class="lbl">Total quantity</div><div class="val num">${int(t.units)} pcs</div><div class="sub">${t.branches} branch${t.branches === 1 ? '' : 'es'}</div></div>
        <div><div class="lbl">Value at owner's price</div><div class="val num">${naira(t.retail_value)}</div><div class="sub">what it sells for</div></div>
        <div><div class="lbl">Value at cost</div><div class="val num">${N(t.cost_value) ? naira(t.cost_value) : '—'}</div><div class="sub">${N(t.cost_value) ? 'what it cost to buy' : 'cost prices not added yet'}</div></div>`;
    } catch { box.innerHTML = '<div class="small muted">Needs internet</div>'; }
  }
  await draw();
  const off = on((w) => { if (w === 'data' || w === 'branch') draw(); });
  return () => off();
}
