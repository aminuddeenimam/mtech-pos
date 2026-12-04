// REPORTS — overview, mark-up, debtors, stock value, staff, slow sellers
import { icon } from '../icons.js';
import { $, $$, esc, naira, N, int, compact, emptyState, fmtDate, isoDate, dayStart, monthStart, animateCounts, downloadCSV } from '../util.js';
import { S, isManager, isOwner, get, getAll, setting } from '../store.js';
import { areaChart, barChart } from '../chart.js';
import { openCustomer } from './customers.js';

const PRESETS = [['today', 'Today'], ['7', '7 days'], ['30', '30 days'], ['month', 'This month'], ['lastmonth', 'Last month'], ['year', 'This year']];

export async function render(root) {
  let tab = 'overview'; let preset = '30'; let scope = 'branch';
  const range = () => {
    const now = new Date(Date.now() + 1000);
    if (preset === 'today') return [dayStart(), now];
    if (preset === '7') return [dayStart(-6), now];
    if (preset === '30') return [dayStart(-29), now];
    if (preset === 'month') return [monthStart(), now];
    if (preset === 'lastmonth') return [monthStart(-1), monthStart()];
    const y = new Date(); return [new Date(y.getFullYear(), 0, 1), now];
  };
  const tabs = [['overview', 'Overview'], ...(isManager() ? [['markup', 'Mark-up'], ['staff', 'Staff']] : []), ['debtors', 'Debtors'], ['stock', 'Stock value'], ...(isManager() ? [['slow', 'Slow sellers']] : [])];
  root.innerHTML = `<div class="row wrap between" style="margin-bottom:14px">
      <div class="tabs" id="tabs">${tabs.map(([k, l]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="row wrap"><div class="tabs" id="pre">${PRESETS.map(([k, l]) => `<button data-p="${k}" class="${k === preset ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${isOwner() ? '<div class="tabs" id="scope"><button data-s="branch" class="on">This branch</button><button data-s="all">All branches</button></div>' : ''}</div></div>
    <div id="body"></div>`;
  const body = $('#body', root);
  const q = () => { const [f, t] = range(); return `from=${encodeURIComponent(f.toISOString())}&to=${encodeURIComponent(t.toISOString())}`; };
  const fetchR = (path) => (scope === 'all' ? getAll(path) : get(path));

  async function draw() {
    body.innerHTML = '<div class="grid g4 keep2"><div class="skel" style="height:110px"></div><div class="skel" style="height:110px"></div><div class="skel" style="height:110px"></div><div class="skel" style="height:110px"></div></div>';
    try {
      if (tab === 'overview') await overview(); else if (tab === 'markup') await markup(); else if (tab === 'staff') await staff();
      else if (tab === 'debtors') await debtors(); else if (tab === 'stock') await stock(); else await slow();
    } catch (e) { body.innerHTML = emptyState('wifiOff', 'Reports need internet', e.message); }
  }

  async function overview() {
    const r = await fetchR(`/reports/summary?${q()}`); const t = r.totals; const m = isManager();
    const pays = {}; r.moneyIn.forEach((p) => { if (p.kind !== 'refund') pays[p.method] = (pays[p.method] || 0) + N(p.total); });
    body.innerHTML = `<div class="grid g4 keep2 stagger">
      ${tile('trending', 'i-navy', 'Net sales', t.netSales, 'compact', `${t.salesCount} sales · avg ${naira(t.averageSale)}`)}
      ${m ? tile('coins', 'i-green', 'Gross profit', t.grossProfit, 'compact', N(t.netSales) && !N(t.cost) ? '<span style="color:var(--warn)">Cost prices missing — profit not real yet</span>' : `${t.marginPct}% margin · cost ${compact(t.cost)}`) : tile('box', 'i-green', 'Sales count', t.salesCount, '', '')}
      ${m ? tile('wallet', 'i-orange', 'Expenses', t.expenses, 'compact', `Net profit <b>${naira(t.netProfit)}</b>`) : tile('percent', 'i-orange', 'Discounts', t.discounts, 'compact', '')}
      ${tile('clock', 'i-red', 'Credit given', t.creditGiven, 'compact', `Refunds ${naira(t.refunds)} · ${t.voids} cancelled`)}
    </div>
    <div class="grid" style="grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);margin-top:16px" id="r2">
      <div class="card"><div class="card-head"><h3>Sales by day</h3></div><div id="c1"></div></div>
      <div class="card"><div class="card-head"><h3>Money in</h3></div><div id="c2"></div></div></div>
    <div class="grid g2" style="margin-top:16px">
      <div class="card"><div class="card-head"><h3>Best sellers</h3><button class="link" id="exp-top">Export</button></div><div class="list">
        ${r.topProducts.map((p, i) => `<div class="li"><span class="rank">${i + 1}</span><div class="grow"><b class="small">${esc(p.name)}</b><div class="tiny muted">${int(p.qty)} sold${m ? ` · profit ${naira(p.profit)}` : ''}</div></div><b class="num small">${naira(p.revenue)}</b></div>`).join('') || emptyState('box', 'No sales in this period')}</div></div>
      <div class="card"><div class="card-head"><h3>By category</h3></div><div id="c3"></div>
        ${r.branches && scope === 'all' ? `<div class="card-head" style="margin-top:16px"><h3>By branch</h3></div><div class="list">${r.branches.map((b) => `<div class="li"><div class="grow"><b class="small">${esc(b.name)}</b><div class="tiny muted">${b.sales} sales · profit ${naira(b.profit)}</div></div><b class="num small">${naira(b.revenue)}</b></div>`).join('')}</div>` : ''}</div>
    </div>`;
    if (window.innerWidth <= 980) $('#r2', body).style.gridTemplateColumns = 'minmax(0,1fr)';
    animateCounts(body);
    areaChart($('#c1', body), r.byDay.map((d) => ({ label: fmtDate(d.day, { year: false }), value: N(d.revenue) })));
    barChart($('#c2', body), [['cash', 'Cash', '#16865a'], ['transfer', 'Transfer', '#2a6fdb'], ['pos', 'POS', '#c9a23f'], ['other', 'Other', '#7c5cff']].map(([k, l, c]) => ({ label: l, value: pays[k] || 0, color: c })));
    barChart($('#c3', body), r.byCategory.slice(0, 8).map((c) => ({ label: c.category, value: c.revenue, color: 'var(--gold)' })));
    $('#exp-top', body).onclick = () => downloadCSV('best-sellers.csv', [['Product', 'Qty', 'Revenue', ...(m ? ['Profit'] : [])], ...r.topProducts.map((p) => [p.name, p.qty, N(p.revenue), ...(m ? [N(p.profit)] : [])])]);
  }

  async function markup() {
    const r = await fetchR(`/reports/markup?${q()}`); const t = r.totals;
    body.innerHTML = `<p class="small muted" style="margin-top:0">Mark-up = selling above the owner's price. Under-selling = selling below it. Staff share is ${r.staffSharePct}% of mark-up (change it in Settings → Sales rules).</p>
    <div class="grid g4 keep2 stagger">
      ${tile('trending', 'i-gold', 'Mark-up earned', t.markup_up, 'compact', `${t.lines_above} sales lines above owner's price`)}
      ${tile('alert', 'i-red', 'Sold below owner price', -N(t.markup_down), 'compact', `${t.lines_below} lines`)}
      ${tile('coins', 'i-green', 'Net mark-up', t.markup_net, 'compact', `Over wholesale: ${naira(t.over_wholesale)}`)}
      ${tile('users', 'i-violet', 'Staff share', t.staff_share_total, 'compact', `${r.staffSharePct}% of mark-up`)}
    </div>
    <div class="grid g2" style="margin-top:16px">
      <div class="card"><div class="card-head"><h3>Mark-up by staff</h3></div><div class="table-wrap"><table class="t"><thead><tr><th>Staff</th><th class="num">Above</th><th class="num">Below</th><th class="num">Net</th><th class="num">Their share</th></tr></thead><tbody>
        ${r.staff.map((s) => `<tr><td><b>${esc(s.name)}</b></td><td class="num diff-pos">${naira(s.markup_up)}</td><td class="num diff-neg">${naira(s.markup_down)}</td><td class="num"><b>${naira(s.markup_net)}</b></td><td class="num">${naira(s.staff_share)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted small">No sales in this period</td></tr>'}</tbody></table></div></div>
      <div class="card"><div class="card-head"><h3>Mark-up by day</h3></div><div id="mk"></div></div>
    </div>
    <div class="grid g2" style="margin-top:16px">
      <div class="card"><div class="card-head"><h3>Products with most mark-up</h3></div><div class="list">${r.products.filter((p) => N(p.markup_net)).slice(0, 12).map((p, i) => `<div class="li"><span class="rank">${i + 1}</span><div class="grow"><b class="small">${esc(p.name)}</b><div class="tiny muted">${p.qty} sold · over wholesale ${naira(p.over_wholesale)}</div></div><b class="num small ${N(p.markup_net) < 0 ? 'diff-neg' : 'diff-pos'}">${naira(p.markup_net)}</b></div>`).join('') || emptyState('tag', 'No mark-up yet')}</div></div>
      <div class="card"><div class="card-head"><h3>Sold below owner's price</h3></div><div class="list">${r.belowOwnerPrice.map((b) => `<div class="li"><div class="grow"><b class="small">${esc(b.name)} × ${b.qty}</b><div class="tiny muted">${esc(b.receipt_no)} · ${esc(b.staff || '')} · owner ${naira(b.list_price)} → sold ${naira(b.sold_at)}</div></div><b class="num small diff-neg">${naira(b.markup)}</b></div>`).join('') || emptyState('check', 'Nothing sold below price')}</div></div>
    </div>`;
    animateCounts(body);
    areaChart($('#mk', body), r.byDay.map((d) => ({ label: fmtDate(d.day, { year: false }), value: N(d.markup_net) })), { color: 'var(--gold)' });
  }

  async function staff() {
    const r = await fetchR(`/reports/summary?${q()}`);
    body.innerHTML = `<div class="card"><div class="card-head"><h3>Staff performance</h3></div><div class="table-wrap"><table class="t responsive"><thead><tr><th>Staff</th><th class="num">Sales</th><th class="num">Revenue</th><th class="num">Profit</th><th class="num">Commission</th></tr></thead><tbody>
      ${(r.staff || []).map((s) => `<tr><td><b>${esc(s.name)}</b><div class="tiny muted">${N(s.commission_rate)}% commission</div></td><td class="num">${s.sales}</td><td class="num">${naira(s.revenue)}</td><td class="num">${naira(s.profit)}</td><td class="num"><b>${naira(s.commission)}</b></td></tr>`).join('') || '<tr><td colspan="5" class="muted small">No sales</td></tr>'}</tbody></table></div>
      <div id="sc" style="margin-top:16px"></div></div>`;
    barChart($('#sc', body), (r.staff || []).map((s) => ({ label: s.name, value: N(s.revenue) })));
  }

  async function debtors() {
    const r = await get('/reports/debtors');
    const labels = { d0_30: '0–30 days', d31_60: '31–60 days', d61_90: '61–90 days', d90_plus: 'Over 90 days' };
    body.innerHTML = `<div class="grid g4 keep2 stagger">${r.aging.map((a, i) => tile('clock', ['i-green', 'i-gold', 'i-orange', 'i-red'][i], labels[a.bucket], a.total, 'compact', i === 3 ? 'oldest — chase these first' : '')).join('')}</div>
      <div class="card" style="margin-top:16px"><div class="card-head"><h3>Who owes ${naira(r.total)}</h3><button class="link" id="exp-d">Export</button></div>
      <div class="table-wrap"><table class="t responsive"><thead><tr><th>Customer</th><th class="num">Owes</th><th class="num hide-sm">0–30</th><th class="num hide-sm">31–60</th><th class="num hide-sm">61–90</th><th class="num hide-sm">90+</th><th class="hide-sm">Last paid</th></tr></thead><tbody>
      ${r.debtors.map((d) => `<tr class="click" data-id="${d.id}"><td><b>${esc(d.name)}</b><div class="tiny muted">${esc(d.phone || '')}</div></td><td class="num"><b style="color:var(--bad)">${naira(d.balance)}</b></td>
        ${['d0_30', 'd31_60', 'd61_90', 'd90_plus'].map((k) => `<td class="num hide-sm">${N(d[k]) ? naira(d[k]) : '—'}</td>`).join('')}<td class="hide-sm small">${d.last_payment ? fmtDate(d.last_payment) : 'never'}</td></tr>`).join('') || `<tr><td colspan="7">${emptyState('check', 'Nobody owes you')}</td></tr>`}</tbody></table></div></div>`;
    animateCounts(body);
    body.querySelector('tbody').onclick = (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) openCustomer([...S.customers.values()].find((c) => c.id === Number(tr.dataset.id))); };
    $('#exp-d', body).onclick = () => downloadCSV('debtors.csv', [['Customer', 'Phone', 'Owes', '0-30', '31-60', '61-90', '90+'], ...r.debtors.map((d) => [d.name, d.phone, N(d.balance), N(d.d0_30), N(d.d31_60), N(d.d61_90), N(d.d90_plus)])]);
  }

  async function stock() {
    const r = await (isOwner() && scope === 'all' ? getAll('/reports/stock') : get('/reports/stock'));
    const mv = isManager() ? await fetchR(`/reports/stock-movements?${q()}`).catch(() => null) : null;
    const names = { sale: 'Sold', receive: 'Received from suppliers', restock: 'Restocked', count: 'Stock-take corrections', damage: 'Damaged / lost', correction: 'Corrections', transfer_in: 'From other branches', transfer_out: 'To other branches', return: 'Customer returns', void: 'Cancelled sales', opening: 'Opening stock / import' };
    body.innerHTML = `<div class="grid g3">${r.branches.map((b) => `<div class="card stat"><div class="row"><div class="ico i-navy">${icon('store')}</div><b>${esc(b.location_name)}</b></div>
      <div class="lbl" style="margin-top:6px">Stock at selling price</div><div class="val num">${compact(b.retail_value)}</div>
      <div class="sub">${int(b.units)} units · ${b.products_in_stock} products${b.cost_value !== undefined ? ` · cost ${compact(b.cost_value)}` : ''}</div>
      <div class="row wrap" style="margin-top:6px"><span class="pill warn">${b.low} low</span><span class="pill bad">${b.out_of_stock} out</span>${b.negative ? `<span class="pill bad">${b.negative} negative</span>` : ''}</div></div>`).join('')}</div>
      ${mv ? `<div class="card" style="margin-top:16px"><div class="card-head"><h3>Stock movements in this period</h3></div><table class="t"><thead><tr><th>Reason</th><th class="num">Times</th><th class="num">Units</th><th class="num">Value at cost</th></tr></thead><tbody>
        ${mv.movements.map((x) => `<tr><td>${names[x.reason] || x.reason}</td><td class="num">${x.n}</td><td class="num ${x.qty < 0 ? 'diff-neg' : 'diff-pos'}">${x.qty > 0 ? '+' : ''}${int(x.qty)}</td><td class="num">${naira(x.value)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted small">No movements</td></tr>'}</tbody></table></div>` : ''}`;
  }

  async function slow() {
    const r = await get('/reports/slow-movers?days=60');
    body.innerHTML = `<div class="card"><div class="card-head"><h3>In stock but not sold for ${r.days} days</h3><span class="pill bad">${naira(r.products.reduce((a, p) => a + N(p.tied_up), 0))} tied up</span></div>
      <p class="small muted" style="margin-top:-6px">Think about discounts, moving them to another branch, or not buying more.</p>
      <div class="table-wrap"><table class="t responsive"><thead><tr><th>Product</th><th class="num">Qty</th><th class="num">Money tied up</th><th class="hide-sm">Last sold</th></tr></thead><tbody>
      ${r.products.map((p) => `<tr><td><b>${esc(p.name)}</b><div class="tiny muted">${esc(p.category)}</div></td><td class="num">${p.qty}</td><td class="num">${naira(p.tied_up)}</td><td class="hide-sm small">${p.last_sold ? fmtDate(p.last_sold) : 'never'}</td></tr>`).join('') || `<tr><td colspan="4">${emptyState('check', 'Everything is selling')}</td></tr>`}</tbody></table></div></div>`;
  }

  $('#tabs', root).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; tab = b.dataset.t; $$('#tabs button', root).forEach((x) => x.classList.toggle('on', x === b)); draw(); };
  $('#pre', root).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; preset = b.dataset.p; $$('#pre button', root).forEach((x) => x.classList.toggle('on', x === b)); draw(); };
  const sc = $('#scope', root); if (sc) sc.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; scope = b.dataset.s; $$('#scope button', root).forEach((x) => x.classList.toggle('on', x === b)); draw(); };
  draw();
}

function tile(ic, c, label, v, fmt, sub) {
  return `<div class="card stat"><div class="ico ${c}">${icon(ic)}</div><div class="lbl">${label}</div><div class="val num" data-count="${N(v)}" data-fmt="${fmt}">0</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
}
