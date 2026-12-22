// REPORTS — overview, mark-up, debtors, stock value, staff, slow sellers
import { icon } from '../icons.js';
import { $, $$, esc, naira, N, int, compact, emptyState, fmtDate, fmtDateTime, isoDate, dayStart, monthStart, animateCounts, downloadCSV, toast, modal, confirmBox } from '../util.js';
import { S, isManager, isOwner, get, getAll, setting, post, del } from '../store.js';
import { areaChart, barChart, donutChart, PIE_COLORS } from '../chart.js';
import { printReport } from '../print.js';
import { openCustomer } from './customers.js';

const PRESETS = [['today', 'Today'], ['7', '7 days'], ['30', '30 days'], ['month', 'This month'], ['lastmonth', 'Last month'], ['year', 'This year']];

export async function render(root) {
  let tab = 'overview'; let preset = '30'; let scope = 'branch';
  // opened from a link like #/reports?tab=markup&cashout=1 (home screen "Cash out" card)
  const hp = new URLSearchParams(location.hash.split('?')[1] || '');
  let openCashOut = hp.get('cashout') === '1';
  const range = () => {
    const now = new Date(Date.now() + 1000);
    if (preset === 'today') return [dayStart(), now];
    if (preset === '7') return [dayStart(-6), now];
    if (preset === '30') return [dayStart(-29), now];
    if (preset === 'month') return [monthStart(), now];
    if (preset === 'lastmonth') return [monthStart(-1), monthStart()];
    const y = new Date(); return [new Date(y.getFullYear(), 0, 1), now];
  };
  const tabs0 = [['overview', 'Overview'], ...(isOwner() ? [['branches', 'Branches']] : []), ...(isManager() ? [['money', 'Money received']] : []), ['buyers', 'Who buys'], ...(isManager() ? [['markup', 'Mark-up'], ['staff', 'Staff']] : []), ['debtors', 'Debtors'], ['stock', 'Stock value'], ['item', 'Item history'], ...(isManager() ? [['received', 'Stock received'], ['slow', 'Slow sellers']] : [])];
  const tabs = tabs0; if (tabs.some(([k]) => k === hp.get('tab'))) tab = hp.get('tab');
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
      if (tab === 'overview') await overview(); else if (tab === 'branches') await branchCards(); else if (tab === 'money') await moneyReceived(); else if (tab === 'buyers') await buyers(); else if (tab === 'received') await stockReceived();
      else if (tab === 'markup') await markup(); else if (tab === 'staff') await staff();
      else if (tab === 'debtors') await debtors(); else if (tab === 'stock') await stock(); else if (tab === 'item') await itemTab(); else await slow();
    } catch (e) { body.innerHTML = emptyState('wifiOff', 'Reports need internet', e.message); }
  }

  const periodText = () => { const [f, t] = range(); return `${fmtDate(f)} – ${fmtDate(new Date(t.getTime() - 1000))}`; };
  const scopeText = () => (scope === 'all' ? 'All branches' : (S.locations.find((l) => l.id === S.branchId) || {}).name || '');
  const printBtn = (id, label = 'Print / PDF') => `<button class="btn sm" id="${id}">${icon('print')}${label}</button>`;
  let group = 'day';

  // ---- One card per branch ----
  async function branchCards() {
    const r = await getAll(`/reports/branches?${q()}`);
    const row = (l, v, c = '') => `<div class="row between small" style="padding:5px 0;border-bottom:1px solid var(--line)"><span class="muted">${l}</span><b class="num" style="${c}">${v}</b></div>`;
    body.innerHTML = `<div class="row" style="justify-content:flex-end;margin-bottom:12px">${printBtn('pr-br')}</div>
      <div class="grid g3 stagger">${r.branches.map((b) => `<div class="card">
        <div class="row" style="margin-bottom:10px"><div class="ico i-navy" style="width:40px;height:40px;border-radius:12px;display:grid;place-items:center;color:#fff">${icon('store').replace('<svg', '<svg style="width:20px;height:20px"')}</div><div><b>${esc(b.name)}</b><div class="tiny muted">${b.sales} sales</div></div></div>
        <div class="val num" style="font-size:1.6rem;font-weight:800">${compact(N(b.revenue))}</div><div class="tiny muted" style="margin-bottom:8px">sales at owner's price</div>
        ${row('Profit', naira(b.profit), 'color:var(--ok)')}${row('Money received', naira(b.received))}${row('Expenses', (N(b.expenses) ? '−' : '') + naira(b.expenses), 'color:var(--bad)')}
        ${row('Boss requests', (N(b.boss) ? '−' : '') + naira(b.boss), 'color:var(--bad)')}${row('Paid to boss', naira(b.paid_to_boss), 'color:var(--info)')}${row('Left at branch', naira(b.left))}
        ${row('Customers owe', naira(b.debts), N(b.debts) ? 'color:var(--bad)' : '')}${row('Stock value', `${compact(N(b.stock_value))} · ${int(b.units)} pcs`)}
      </div>`).join('')}</div>
      <div class="grid g2" style="margin-top:16px"><div class="card"><div class="card-head"><h3>Sales by branch</h3></div><div id="bc1"></div></div><div class="card"><div class="card-head"><h3>Paid to boss by branch</h3></div><div id="bc2"></div></div></div>`;
    donutChart($('#bc1', body), r.branches.map((b) => ({ label: b.name, value: N(b.revenue) })), { center: 'Sales' });
    donutChart($('#bc2', body), r.branches.map((b) => ({ label: b.name, value: N(b.paid_to_boss) })), { center: 'Paid to boss' });
    $('#pr-br', body).onclick = () => printReport({ title: 'Branches', sub: `All branches · ${periodText()}`, html: `<table><thead><tr><th>Branch</th><th class="r">Sales</th><th class="r">Sales value</th><th class="r">Profit</th><th class="r">Received</th><th class="r">Expenses</th><th class="r">Boss req.</th><th class="r">Paid to boss</th><th class="r">Left</th><th class="r">Owed</th><th class="r">Stock value</th></tr></thead><tbody>
      ${r.branches.map((b) => `<tr><td>${esc(b.name)}</td><td class="r">${b.sales}</td><td class="r">${naira(b.revenue)}</td><td class="r">${naira(b.profit)}</td><td class="r">${naira(b.received)}</td><td class="r">${naira(b.expenses)}</td><td class="r">${naira(b.boss)}</td><td class="r">${naira(b.paid_to_boss)}</td><td class="r">${naira(b.left)}</td><td class="r">${naira(b.debts)}</td><td class="r">${naira(b.stock_value)}</td></tr>`).join('')}</tbody></table>` });
  }

  // ---- Money received: every payment in, incl. part payments of debts ----
  async function moneyReceived() {
    const r = await fetchR(`/reports/money-received?${q()}&group=${group}`); const t = r.totals;
    const label = (p) => group === 'year' ? p.slice(0, 4) : group === 'month' ? new Date(p).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : group === 'week' ? 'Week of ' + fmtDate(p) : fmtDate(p);
    body.innerHTML = `<div class="row wrap between" style="margin-bottom:12px"><div class="tabs" id="grp">${[['day', 'Per day'], ['week', 'Per week'], ['month', 'Per month'], ['year', 'Per year']].map(([k, l]) => `<button data-g="${k}" class="${k === group ? 'on' : ''}">${l}</button>`).join('')}</div>
        <div class="row">${printBtn('pr-money')}<button class="btn sm" id="ex-money">${icon('download')}Export</button></div></div>
      <div class="grid g4 keep2 stagger">
        ${tile('coins', 'i-green', 'Total money received', t.net, 'compact', `${t.payments} payments`)}
        ${tile('cart', 'i-navy', 'Paid at the time of sale', t.atSale + t.deposits, 'compact', t.deposits ? `incl. ${naira(t.deposits)} layaway deposits` : '')}
        ${tile('clock', 'i-gold', 'Debt part-payments received', t.debtPayments, 'compact', 'customers paying what they owed')}
        ${tile('wallet', 'i-violet', 'Left after money out', t.left, 'compact', `expenses ${naira(t.expenses)} · boss ${naira(t.boss)} · paid to boss ${naira(t.paidToBoss)}`)}
      </div>
      <div class="grid" style="grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);margin-top:16px" id="m2">
        <div class="card"><div class="card-head"><h3>Money received ${group === 'day' ? 'per day' : 'per ' + group}</h3></div><div id="mc"></div></div>
        <div class="card"><div class="card-head"><h3>How it was paid</h3></div><div id="mp"></div></div></div>
      <div class="card" style="margin-top:16px"><div class="card-head"><h3>By period</h3></div><div class="table-wrap"><table class="t responsive"><thead><tr><th>Period</th><th class="num">At sale</th><th class="num">Debt payments</th><th class="num hide-sm">Cash</th><th class="num hide-sm">Transfer</th><th class="num hide-sm">POS</th><th class="num hide-sm">Refunds</th><th class="num">Total received</th><th class="num hide-sm">Expenses</th><th class="num hide-sm">Boss req.</th><th class="num hide-sm">Paid to boss</th><th class="num">Left</th></tr></thead><tbody>
        ${r.periods.map((p) => `<tr><td><b>${label(p.period)}</b></td><td class="num">${naira(N(p.at_sale) + N(p.deposits))}</td><td class="num">${naira(p.debt_payments)}</td><td class="num hide-sm">${naira(p.cash)}</td><td class="num hide-sm">${naira(p.transfer)}</td><td class="num hide-sm">${naira(p.pos)}</td><td class="num hide-sm diff-neg">${N(p.refunds) ? naira(p.refunds) : ''}</td><td class="num"><b>${naira(p.net)}</b></td>
          <td class="num hide-sm diff-neg">${p.expenses ? naira(p.expenses) : ''}</td><td class="num hide-sm diff-neg">${p.boss ? naira(p.boss) : ''}</td><td class="num hide-sm" style="color:var(--info)">${p.paid_to_boss ? naira(p.paid_to_boss) : ''}</td><td class="num"><b>${naira(p.left)}</b></td></tr>`).join('') || '<tr><td colspan="12" class="muted small">No money received in this period</td></tr>'}
        ${r.periods.length ? `<tr><td><b>Total</b></td><td class="num"><b>${naira(t.atSale + t.deposits)}</b></td><td class="num"><b>${naira(t.debtPayments)}</b></td><td class="num hide-sm"><b>${naira(t.cash)}</b></td><td class="num hide-sm"><b>${naira(t.transfer)}</b></td><td class="num hide-sm"><b>${naira(t.pos)}</b></td><td class="num hide-sm"><b>${naira(t.refunds)}</b></td><td class="num"><b>${naira(t.net)}</b></td>
          <td class="num hide-sm"><b>${naira(t.expenses)}</b></td><td class="num hide-sm"><b>${naira(t.boss)}</b></td><td class="num hide-sm"><b>${naira(t.paidToBoss)}</b></td><td class="num"><b>${naira(t.left)}</b></td></tr>` : ''}</tbody></table></div></div>
      <div class="card" style="margin-top:16px"><div class="card-head"><h3>Money received from each customer</h3></div><div class="table-wrap"><table class="t responsive"><thead><tr><th>Customer</th><th class="num">Paid at sale</th><th class="num">Debt payments</th><th class="num">Total received</th><th class="num hide-sm">Still owes</th><th class="hide-sm">Last paid</th></tr></thead><tbody>
        ${r.customers.map((c) => `<tr ${c.customer_id ? `class="click" data-id="${c.customer_id}"` : ''}><td><b>${esc(c.name)}</b><div class="tiny muted">${c.payments} payment${c.payments === 1 ? '' : 's'}${c.phone ? ' · ' + esc(c.phone) : ''}</div></td><td class="num">${naira(c.paid_at_sale)}</td><td class="num">${N(c.debt_payments) ? naira(c.debt_payments) : '—'}</td><td class="num"><b>${naira(c.total)}</b></td><td class="num hide-sm" style="color:${N(c.balance) > 0 ? 'var(--bad)' : 'var(--ink-3)'}">${c.customer_id ? naira(c.balance) : ''}</td><td class="hide-sm small">${fmtDate(c.last_payment)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted small">No payments</td></tr>'}</tbody></table></div></div>`;
    if (window.innerWidth <= 980) $('#m2', body).style.gridTemplateColumns = 'minmax(0,1fr)';
    animateCounts(body);
    barChart($('#mc', body), r.periods.slice(-14).map((p) => ({ label: group === 'day' ? fmtDate(p.period, { year: false }) : label(p.period).replace('Week of ', ''), value: N(p.net), color: 'var(--ok)' })));
    donutChart($('#mp', body), [['Cash', t.cash], ['Transfer', t.transfer], ['POS', t.pos], ['Other', t.other]].map(([l, v], i) => ({ label: l, value: v, color: ['#16865a', '#2a6fdb', '#c9a23f', '#7c5cff'][i] })), { center: 'Received' });
    $('#grp', body).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; group = b.dataset.g; draw(); };
    body.querySelectorAll('tr[data-id]').forEach((tr) => { tr.onclick = () => openCustomer([...S.customers.values()].find((c) => c.id === Number(tr.dataset.id))); });
    $('#ex-money', body).onclick = () => downloadCSV(`money-received-${group}.csv`, [['Period', 'At sale', 'Debt payments', 'Cash', 'Transfer', 'POS', 'Refunds', 'Total'], ...r.periods.map((p) => [label(p.period), N(p.at_sale) + N(p.deposits), N(p.debt_payments), N(p.cash), N(p.transfer), N(p.pos), N(p.refunds), N(p.net)]),
      [], ['Customer', 'Paid at sale', 'Debt payments', 'Total received', 'Still owes'], ...r.customers.map((c) => [c.name, N(c.paid_at_sale), N(c.debt_payments), N(c.total), N(c.balance)])]);
    $('#pr-money', body).onclick = () => printReport({ title: 'Money received', sub: `${scopeText()} · ${periodText()}`, html: `
      <div class="sum"><div>Total received<b>${naira(t.net)}</b></div><div>Paid to boss<b>${naira(t.paidToBoss)}</b></div><div>Left<b>${naira(t.left)}</b></div><div>At sale<b>${naira(t.atSale + t.deposits)}</b></div><div>Debt part-payments<b>${naira(t.debtPayments)}</b></div><div>Cash / Transfer / POS<b>${compact(t.cash)} / ${compact(t.transfer)} / ${compact(t.pos)}</b></div></div>
      <h2>${group === 'day' ? 'Per day' : 'Per ' + group}</h2><table><thead><tr><th>Period</th><th class="r">At sale</th><th class="r">Debt payments</th><th class="r">Cash</th><th class="r">Transfer</th><th class="r">POS</th><th class="r">Refunds</th><th class="r">Received</th><th class="r">Expenses</th><th class="r">Boss req.</th><th class="r">Paid to boss</th><th class="r">Left</th></tr></thead><tbody>
      ${r.periods.map((p) => `<tr><td>${label(p.period)}</td><td class="r">${naira(N(p.at_sale) + N(p.deposits))}</td><td class="r">${naira(p.debt_payments)}</td><td class="r">${naira(p.cash)}</td><td class="r">${naira(p.transfer)}</td><td class="r">${naira(p.pos)}</td><td class="r">${naira(p.refunds)}</td><td class="r"><b>${naira(p.net)}</b></td><td class="r">${naira(p.expenses)}</td><td class="r">${naira(p.boss)}</td><td class="r">${naira(p.paid_to_boss)}</td><td class="r"><b>${naira(p.left)}</b></td></tr>`).join('')}
      <tr class="gt"><td>TOTAL</td><td class="r">${naira(t.atSale + t.deposits)}</td><td class="r">${naira(t.debtPayments)}</td><td class="r">${naira(t.cash)}</td><td class="r">${naira(t.transfer)}</td><td class="r">${naira(t.pos)}</td><td class="r">${naira(t.refunds)}</td><td class="r">${naira(t.net)}</td><td class="r">${naira(t.expenses)}</td><td class="r">${naira(t.boss)}</td><td class="r">${naira(t.paidToBoss)}</td><td class="r">${naira(t.left)}</td></tr></tbody></table>
      <h2>From each customer</h2><table><thead><tr><th>Customer</th><th class="r">Payments</th><th class="r">Paid at sale</th><th class="r">Debt payments</th><th class="r">Total received</th><th class="r">Still owes</th></tr></thead><tbody>
      ${r.customers.map((c) => `<tr><td>${esc(c.name)}</td><td class="r">${c.payments}</td><td class="r">${naira(c.paid_at_sale)}</td><td class="r">${naira(c.debt_payments)}</td><td class="r"><b>${naira(c.total)}</b></td><td class="r">${c.customer_id ? naira(c.balance) : ''}</td></tr>`).join('')}</tbody></table>
      <div class="sign"><span>Prepared by: ____________________</span><span>Checked by: ____________________</span></div>` });
  }

  // ---- Who buys: pie charts ----
  async function buyers() {
    const r = await fetchR(`/reports/customers?${q()}`);
    const names = { walkin: 'Walk-in (individual)', retail: 'Retail customers', wholesale: 'Wholesale customers' };
    const seg = r.segments.map((s, i) => ({ label: names[s.segment] || s.segment, value: N(s.revenue), color: ['#163a6b', '#c9a23f', '#16865a'][['walkin', 'retail', 'wholesale'].indexOf(s.segment)] || PIE_COLORS[i] }));
    const top = r.top.slice(0, 7); const rest = r.top.slice(7).reduce((a, c) => a + N(c.revenue), 0);
    const walk = N((r.segments.find((s) => s.segment === 'walkin') || {}).revenue);
    body.innerHTML = `<div class="row" style="justify-content:flex-end;margin-bottom:12px">${printBtn('pr-buy')}</div>
      <div class="grid g2">
        <div class="card"><div class="card-head"><h3>Sales by type of customer</h3></div><div id="p1"></div>
          <div class="grid g3 keep2" style="margin-top:12px">${r.segments.map((s) => `<div class="card tight flat" style="background:var(--input)"><div class="tiny muted bold">${names[s.segment] || s.segment}</div><b class="num">${s.sales} sales</b>${s.segment !== 'walkin' ? `<div class="tiny muted">${s.customers} customers</div>` : ''}</div>`).join('')}</div></div>
        <div class="card"><div class="card-head"><h3>Who buys the most</h3></div><div id="p2"></div></div>
      </div>
      <div class="card" style="margin-top:16px"><div class="card-head"><h3>Top customers</h3></div><div class="table-wrap"><table class="t responsive"><thead><tr><th>#</th><th>Customer</th><th class="num">Bought</th><th class="num hide-sm">Paid at sale</th><th class="num hide-sm">Credit given</th><th class="num hide-sm">Debt paid</th><th class="num">Owes now</th></tr></thead><tbody>
        ${r.top.map((c, i) => `<tr class="click" data-id="${c.id}"><td>${i + 1}</td><td><b>${esc(c.name)}</b><div class="tiny muted">${c.type} · ${c.sales} sales</div></td><td class="num"><b>${naira(c.revenue)}</b></td><td class="num hide-sm">${naira(c.paid_at_sale)}</td><td class="num hide-sm">${naira(c.credit_given)}</td><td class="num hide-sm">${naira(c.debt_payments)}</td><td class="num" style="color:${N(c.balance) > 0 ? 'var(--bad)' : 'var(--ink-3)'}">${naira(c.balance)}</td></tr>`).join('') || '<tr><td colspan="7" class="muted small">No named customers bought in this period</td></tr>'}</tbody></table></div></div>`;
    donutChart($('#p1', body), seg, { center: 'Sales' });
    donutChart($('#p2', body), [...top.map((c) => ({ label: c.name, value: N(c.revenue) })), ...(rest ? [{ label: 'Other customers', value: rest }] : []), ...(walk ? [{ label: 'Walk-in', value: walk, color: '#9aa6b8' }] : [])], { center: 'Sales' });
    body.querySelectorAll('tr[data-id]').forEach((tr) => { tr.onclick = () => openCustomer([...S.customers.values()].find((c) => c.id === Number(tr.dataset.id))); });
    $('#pr-buy', body).onclick = () => printReport({ title: 'Who buys', sub: `${scopeText()} · ${periodText()}`, html: `
      <h2>By type of customer</h2><table><thead><tr><th>Type</th><th class="r">Sales</th><th class="r">Customers</th><th class="r">Amount</th></tr></thead><tbody>
      ${r.segments.map((s) => `<tr><td>${names[s.segment] || s.segment}</td><td class="r">${s.sales}</td><td class="r">${s.segment === 'walkin' ? '—' : s.customers}</td><td class="r"><b>${naira(s.revenue)}</b></td></tr>`).join('')}</tbody></table>
      <h2>Top customers</h2><table><thead><tr><th>#</th><th>Customer</th><th>Type</th><th class="r">Sales</th><th class="r">Bought</th><th class="r">Paid at sale</th><th class="r">Credit given</th><th class="r">Debt paid</th><th class="r">Owes now</th></tr></thead><tbody>
      ${r.top.map((c, i) => `<tr><td>${i + 1}</td><td>${esc(c.name)}</td><td>${c.type}</td><td class="r">${c.sales}</td><td class="r"><b>${naira(c.revenue)}</b></td><td class="r">${naira(c.paid_at_sale)}</td><td class="r">${naira(c.credit_given)}</td><td class="r">${naira(c.debt_payments)}</td><td class="r">${naira(c.balance)}</td></tr>`).join('')}</tbody></table>` });
  }

  // ---- Stock received from other branches and suppliers ----
  async function stockReceived() {
    const r = await get(`/reports/stock-received?${q()}`);
    const branchName = (S.locations.find((l) => l.id === S.branchId) || {}).name || '';
    body.innerHTML = `<div class="row" style="justify-content:flex-end;margin-bottom:12px">${printBtn('pr-rcv')}</div>
      <div class="grid g3 keep2 stagger">
        ${tile('swap', 'i-navy', 'From other branches', r.byBranch.reduce((a, b) => a + b.units, 0), '', `${r.transfers.length} transfers · ${naira(r.byBranch.reduce((a, b) => a + b.value, 0))}`)}
        ${tile('truck', 'i-gold', 'From suppliers', r.suppliers.reduce((a, s) => a + s.units, 0), '', `${r.suppliers.reduce((a, s) => a + s.orders, 0)} purchase orders`)}
        ${tile('plus', 'i-green', 'Restocked by hand', r.restock.units, '', `${r.restock.times} times`)}
      </div>
      <div class="grid g2" style="margin-top:16px">
        <div class="card"><div class="card-head"><h3>Where the stock came from</h3></div><div id="sp"></div></div>
        <div class="card"><div class="card-head"><h3>By branch</h3></div><div class="list">${r.byBranch.map((b) => `<div class="li"><div class="avatar">${icon('store').replace('<svg', '<svg style="width:18px;height:18px"')}</div><div class="grow"><b class="small">${esc(b.from)}</b><div class="tiny muted">${b.transfers} transfer${b.transfers === 1 ? '' : 's'} · worth ${naira(b.value)}</div></div><b class="num">${int(b.units)} pcs</b></div>`).join('') || emptyState('swap', 'Nothing received from other branches')}</div></div>
      </div>
      <div class="card" style="margin-top:16px"><div class="card-head"><h3>Transfers received at ${esc(branchName)}</h3></div>
        ${r.transfers.map((t) => `<div class="card tight flat" style="background:var(--input);margin-bottom:10px"><div class="row wrap"><b>${esc(t.transfer_no)}</b><span class="pill grey">from ${esc(t.from_name)}</span><span class="small muted">${fmtDateTime(t.received_at)}${t.received_by ? ' · received by ' + esc(t.received_by) : ''}</span><span class="grow"></span><b>${int(t.units)} pcs · ${naira(t.value)}</b></div>
          <div class="small" style="margin-top:6px">${(t.lines || []).map((l) => `${esc(l.name)} <span class="muted">× ${l.qty}</span>`).join(' · ')}</div></div>`).join('') || emptyState('swap', 'No transfers received in this period')}</div>`;
    animateCounts(body);
    donutChart($('#sp', body), [...r.byBranch.map((b) => ({ label: b.from, value: b.units })), ...r.suppliers.map((s) => ({ label: 'Supplier: ' + s.supplier, value: s.units })), ...(r.restock.units ? [{ label: 'Restocked by hand', value: r.restock.units }] : [])], { fmt: (v) => `${int(v)} pcs`, center: 'Pieces' });
    $('#pr-rcv', body).onclick = () => printReport({ title: 'Stock received', sub: `${branchName} · ${periodText()}`, html: `
      <div class="sum"><div>From other branches<b>${int(r.byBranch.reduce((a, b) => a + b.units, 0))} pcs</b></div><div>From suppliers<b>${int(r.suppliers.reduce((a, s) => a + s.units, 0))} pcs</b></div><div>Restocked by hand<b>${int(r.restock.units)} pcs</b></div></div>
      <h2>By branch</h2><table><thead><tr><th>From</th><th class="r">Transfers</th><th class="r">Pieces</th><th class="r">Value</th></tr></thead><tbody>${r.byBranch.map((b) => `<tr><td>${esc(b.from)}</td><td class="r">${b.transfers}</td><td class="r">${int(b.units)}</td><td class="r">${naira(b.value)}</td></tr>`).join('') || '<tr><td colspan="4">None</td></tr>'}</tbody></table>
      <h2>Transfers</h2><table><thead><tr><th>Transfer</th><th>From</th><th>Received</th><th>Items</th><th class="r">Pieces</th><th class="r">Value</th></tr></thead><tbody>
      ${r.transfers.map((t) => `<tr><td>${esc(t.transfer_no)}</td><td>${esc(t.from_name)}</td><td>${fmtDate(t.received_at)}</td><td>${(t.lines || []).map((l) => `${esc(l.name)} × ${l.qty}`).join(', ')}</td><td class="r">${int(t.units)}</td><td class="r">${naira(t.value)}</td></tr>`).join('') || '<tr><td colspan="6">None</td></tr>'}</tbody></table>
      ${r.suppliers.length ? `<h2>From suppliers</h2><table><thead><tr><th>Supplier</th><th class="r">Orders</th><th class="r">Pieces</th><th class="r">Cost</th></tr></thead><tbody>${r.suppliers.map((s) => `<tr><td>${esc(s.supplier)}</td><td class="r">${s.orders}</td><td class="r">${int(s.units)}</td><td class="r">${naira(s.cost)}</td></tr>`).join('')}</tbody></table>` : ''}
      <div class="sign"><span>Received by: ____________________</span><span>Checked by: ____________________</span></div>` });
  }

  // ---- Printable sales report: every sale, paid and on credit ----
  async function printSales() {
    const [f, t] = range();
    const qs = `/sales?from=${encodeURIComponent(f.toISOString())}&to=${encodeURIComponent(t.toISOString())}&limit=1000`;
    let list;
    try { list = (await (scope === 'all' ? getAll(qs) : get(qs))).sales; } catch (e) { return toast(e.message, 'bad'); }
    const done = list.filter((s) => s.status === 'completed' || s.status === 'layaway');
    const sum = (k) => done.reduce((a, s) => a + N(s[k]), 0);
    const credit = done.filter((s) => N(s.balance_due) > 0);
    const rows = (l) => l.map((s) => `<tr><td>${esc(s.receipt_no)}</td><td>${fmtDateTime(s.timestamp)}</td><td>${esc(s.customer_name || 'Walk-in')}</td><td>${esc(s.cashier_name || '')}</td><td>${esc((s.methods || '').replace(/,/g, ', ') || (N(s.balance_due) ? 'credit' : ''))}</td>
      <td class="r">${naira(s.total)}</td><td class="r">${naira(N(s.total) - N(s.balance_due) - N(s.refunded_total))}</td><td class="r ${N(s.balance_due) ? 'neg' : ''}">${N(s.balance_due) ? naira(s.balance_due) : '—'}</td></tr>`).join('');
    printReport({ title: 'Sales report', sub: `${scopeText()} · ${periodText()}`, html: `
      <div class="sum"><div>Sales<b>${done.length}</b></div><div>Total sold<b>${naira(sum('total'))}</b></div><div>Paid<b>${naira(sum('total') - sum('balance_due') - sum('refunded_total'))}</b></div>
        <div>Not paid yet (credit)<b>${naira(sum('balance_due'))}</b></div><div>Returned<b>${naira(sum('refunded_total'))}</b></div></div>
      <h2>All sales</h2><table><thead><tr><th>Receipt</th><th>Date</th><th>Customer</th><th>Staff</th><th>Paid by</th><th class="r">Total</th><th class="r">Paid</th><th class="r">Owing</th></tr></thead><tbody>${rows(done)}
        <tr class="gt"><td colspan="5">TOTAL (${done.length} sales)</td><td class="r">${naira(sum('total'))}</td><td class="r">${naira(sum('total') - sum('balance_due') - sum('refunded_total'))}</td><td class="r">${naira(sum('balance_due'))}</td></tr></tbody></table>
      ${credit.length ? `<h2>Sales not paid immediately (still owing)</h2><table><thead><tr><th>Receipt</th><th>Date</th><th>Customer</th><th>Staff</th><th>Paid by</th><th class="r">Total</th><th class="r">Paid</th><th class="r">Owing</th></tr></thead><tbody>${rows(credit)}
        <tr class="gt"><td colspan="7">TOTAL OWING</td><td class="r">${naira(credit.reduce((a, s) => a + N(s.balance_due), 0))}</td></tr></tbody></table>` : ''}
      ${list.length >= 1000 ? '<p class="muted">Only the first 1,000 sales are shown — choose a shorter period.</p>' : ''}
      <div class="sign"><span>Prepared by: ____________________</span><span>Checked by: ____________________</span></div>` });
  }

  async function overview() {
    const r = await fetchR(`/reports/summary?${q()}`); const t = r.totals; const m = isManager();
    const pays = {}; r.moneyIn.forEach((p) => { if (p.kind !== 'refund') pays[p.method] = (pays[p.method] || 0) + N(p.total); });
    body.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:12px"><span class="small muted">${t.atOwnerPrice ? `Figures at the owner's price · CEO share of mark-up <b>${naira(t.ceoShare)}</b>` : ''}</span>${printBtn('pr-sales', 'Print sales report')}</div><div class="grid g4 keep2 stagger">
      ${tile('trending', 'i-navy', 'Net sales', t.netSales, 'compact', `${t.salesCount} sales · avg ${naira(t.averageSale)}`)}
      ${t.atOwnerPrice ? '' : ''}${m ? tile('coins', 'i-green', 'Gross profit', t.grossProfit, 'compact', N(t.netSales) && !N(t.cost) ? '<span style="color:var(--warn)">Cost prices missing — profit not real yet</span>' : `${t.marginPct}% margin · cost ${compact(t.cost)}`) : tile('box', 'i-green', 'Sales count', t.salesCount, '', '')}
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
    $('#pr-sales', body).onclick = printSales;
    $('#exp-top', body).onclick = () => downloadCSV('best-sellers.csv', [['Product', 'Qty', 'Revenue', ...(m ? ['Profit'] : [])], ...r.topProducts.map((p) => [p.name, p.qty, N(p.revenue), ...(m ? [N(p.profit)] : [])])]);
  }

  // Item history: pick any item, see every purchase, transfer and sale of it
  async function itemTab() { const m = await import('./itemhistory.js'); m.itemPicker(body); }

  // Big "Cash out" button at the top of the Mark-up report (the cash-out card itself is at the bottom)
  function cashOutBar() {
    return `<div class="co-bar" id="co-bar"><div class="grow"><div class="tiny muted">Mark-up ready to cash out</div><b class="num" id="co-total">…</b></div>
      <button class="btn gold" id="co-go" disabled>${icon('wallet')}Cash out</button></div>`;
  }
  function goCashOut() {
    const box = $('#cashout', body); if (!box) return;
    const ready = [...box.querySelectorAll('[data-co]:not([disabled])')];
    if (ready.length === 1) { ready[0].click(); return; } // only one thing to cash out: open it straight away
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    box.firstElementChild && box.firstElementChild.animate([{ boxShadow: '0 0 0 0 rgba(201,162,63,.0)' }, { boxShadow: '0 0 0 6px rgba(201,162,63,.55)' }, { boxShadow: '0 0 0 0 rgba(201,162,63,.0)' }], { duration: 1400 });
  }

  // Cash out mark-up: balances since the start (not limited to the dates above), and the history of cash-outs
  async function cashOut() {
    const box = $('#cashout', body); if (!box) return;
    box.innerHTML = '<div class="skel" style="height:120px;margin-top:16px"></div>';
    try {
      const loc = isOwner() ? '' : `?locationId=${S.branchId}`;
      const [bal, hist] = await Promise.all([get(`/markup/balance${loc}`), get(`/markup/payouts${loc}`)]);
      const owner = isOwner();
      const side = (b, k, label) => b[k] ? `<div class="co-side"><div class="tiny muted">${label}</div>
          <div class="co-row"><span>Earned (paid)</span><b class="num">${naira(b[k].earned)}</b></div>
          <div class="co-row"><span>Cashed out</span><b class="num">− ${naira(b[k].cashedOut)}</b></div>
          <div class="co-row big"><span>Available</span><b class="num ${b[k].available < 0 ? 'diff-neg' : 'diff-pos'}">${naira(b[k].available)}</b></div>
          ${N(b[k].receivable) ? `<div class="co-row"><span class="muted">Receivable (unpaid invoices)</span><span class="num muted">${naira(b[k].receivable)}</span></div>` : ''}
          <button class="btn sm ${k === 'owner' ? 'gold' : 'primary'}" data-co="${k}" data-loc="${b.id}" ${b[k].available > 0 && !(owner && k === 'branch') ? '' : 'disabled'}>${icon('wallet')}Cash out</button></div>` : '';
      box.innerHTML = `<div class="card" style="margin-top:16px"><div class="card-head"><h3>${icon('wallet')} Cash out mark-up</h3><span class="small muted" style="margin-left:auto">All time, not only the dates above</span></div>
        <p class="small muted" style="margin-top:-6px">Only mark-up on paid invoices can be cashed out.${owner ? ' Your side is the CEO share of each branch.' : ` The CEO's side is ${bal.ceoSharePct}%; the rest is the shop's.`}</p>
        <div class="co-grid">${bal.branches.filter((b) => !owner || N(b.owner.earned) || N(b.owner.receivable) || N(b.owner.cashedOut)).map((b) => `<div class="co-branch"><b>${esc(b.name)}</b><div class="co-sides">${side(b, 'owner', "CEO's share")}${side(b, 'branch', "Shop's mark-up")}</div></div>`).join('') || emptyState('coins', 'No mark-up earned yet')}</div>
        <h4 style="margin:18px 0 8px">Cash-out history</h4>
        ${hist.payouts.length ? `<div class="table-wrap"><table class="t responsive"><thead><tr><th>Date</th><th>For</th><th>Branch</th><th class="r">Amount</th><th>How</th><th></th></tr></thead><tbody>
          ${hist.payouts.map((x) => `<tr><td class="small">${fmtDateTime(x.timestamp)}<div class="tiny muted">by ${esc(x.user_name || '')}</div></td><td>${x.party === 'owner' ? '<span class="pill warn">CEO</span>' : '<span class="pill info">Shop</span>'}${x.note ? `<div class="tiny muted">${esc(x.note)}</div>` : ''}</td>
            <td class="small">${esc(x.location_name)}</td><td class="r num"><b>${naira(x.amount)}</b></td><td class="small">${esc(x.method)}</td>
            <td class="r"><button class="btn sm ghost" data-undo="${x.id}" title="Remove a wrong entry">${icon('x')}</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="small muted">No cash-outs yet.</p>'}</div>`;
      // fill the top button: everything this person may cash out, all branches
      const can = (b, k) => b[k] && !(owner && k === 'branch') ? Math.max(0, N(b[k].available)) : 0;
      const total = bal.branches.reduce((a, b) => a + can(b, 'owner') + can(b, 'branch'), 0);
      const tEl = $('#co-total', body); const go = $('#co-go', body);
      if (tEl) tEl.textContent = naira(total);
      if (go) { go.disabled = total <= 0; go.title = total > 0 ? '' : 'Nothing to cash out yet — mark-up counts once invoices are paid'; go.onclick = goCashOut; }
      if (openCashOut) { openCashOut = false; if (total > 0) setTimeout(goCashOut, 350); }
      box.onclick = async (e) => {
        const c = e.target.closest('[data-co]'); const u = e.target.closest('[data-undo]');
        if (c) {
          const b = bal.branches.find((x) => x.id === Number(c.dataset.loc)); const k = c.dataset.co; const avail = b[k].available;
          modal({
            title: k === 'owner' ? `Cash out CEO share — ${esc(b.name)}` : `Cash out shop's mark-up — ${esc(b.name)}`,
            body: `<p style="margin-top:0">Available: <b>${naira(avail)}</b></p>
              <div class="form-grid"><label class="field"><span>Amount (₦)</span><input class="input big" id="co-a" type="number" min="1" max="${avail}" value="${Math.floor(avail)}"></label>
              <label class="field"><span>How</span><select class="input" id="co-m"><option value="cash">Cash</option><option value="transfer">Transfer</option><option value="pos">POS</option><option value="other">Other</option></select></label></div>
              <label class="field"><span>Note (optional)</span><input class="input" id="co-n" maxlength="200" placeholder="${k === 'owner' ? 'e.g. Weekly CEO share' : 'e.g. Taken by the shop occupant'}"></label>`,
            foot: '<button class="btn" data-close>Cancel</button><button class="btn gold" id="co-ok">Save cash-out</button>',
            onOpen: (m, close) => {
              m.querySelector('#co-ok').onclick = async () => {
                try {
                  await post('/markup/payouts', { clientId: 'mp' + Date.now(), party: k, locationId: b.id, amount: N(m.querySelector('#co-a').value), method: m.querySelector('#co-m').value, note: m.querySelector('#co-n').value.trim() });
                  close(); toast('Cash-out saved', 'ok'); cashOut();
                  window.dispatchEvent(new Event('mtech:markup-changed'));
                } catch (err) { toast(err.message, 'bad'); }
              };
            },
          });
        }
        if (u) {
          if (!(await confirmBox('Remove this cash-out?', 'Only for a wrong entry. The amount goes back to "available".', { ok: 'Remove', danger: true }))) return;
          try { await del(`/markup/payouts/${u.dataset.undo}`); toast('Removed', 'ok'); cashOut(); } catch (err) { toast(err.message, 'bad'); }
        }
      };
    } catch (e) { box.innerHTML = `<div class="card" style="margin-top:16px">${emptyState('wifiOff', 'Needs internet', e.message)}</div>`; }
  }

  async function markup() {
    const r = await fetchR(`/reports/markup?${q()}`);
    if (r.ownerView) {
      body.innerHTML = `<p class="small muted" style="margin-top:0">Mark-up is managed by each branch. You see only the CEO's share: <b>${r.ceoSharePct}%</b> of each branch's mark-up${r.ceoSharePct ? '' : ' (set it in Settings → Sales rules)'}. It counts only on what customers have <b>paid</b>; the share on unpaid invoices is shown as receivable.</p>
        <div class="grid g3 keep2 stagger">${tile('coins', 'i-gold', 'CEO share earned (paid)', r.ceoShare, 'compact', `${r.ceoSharePct}% of branch mark-up`)}
          ${tile('clock', 'i-violet', 'CEO share receivable', r.ceoShareReceivable || 0, 'compact', 'On invoices not yet paid')}</div>
        <div class="grid g2" style="margin-top:16px"><div class="card"><div class="card-head"><h3>CEO share by branch</h3></div><div class="list">${r.branches.map((b) => `<div class="li"><div class="grow"><b class="small">${esc(b.name)}</b>${N(b.ceo_share_receivable) ? `<div class="tiny muted">+ ${naira(b.ceo_share_receivable)} receivable</div>` : ''}</div><b class="num">${naira(b.ceo_share)}</b></div>`).join('') || emptyState('tag', 'Nothing yet')}</div></div>
        <div class="card"><div class="card-head"><h3>CEO share by day</h3></div><div id="mk"></div></div></div>
        <div id="cashout"></div>`;
      body.insertAdjacentHTML('afterbegin', cashOutBar());
      animateCounts(body); cashOut();
      areaChart($('#mk', body), r.byDay.map((d) => ({ label: fmtDate(d.day, { year: false }), value: N(d.ceo_share) })), { color: 'var(--gold)' });
      return;
    }
    const t = r.totals;
    body.innerHTML = `<p class="small muted" style="margin-top:0">Mark-up = selling above the owner's price. It belongs to this branch; <b>${r.ceoSharePct}%</b> of it is the CEO's share. Mark-up counts only on what customers have <b>paid</b> — on unpaid (credit or layaway) invoices it is <b>receivable</b> until they pay.</p>
    <div class="grid g4 keep2 stagger">
      ${tile('trending', 'i-gold', 'Mark-up earned (paid)', t.markup_up, 'compact', `${t.lines_above} sales lines above owner's price`)}
      ${tile('clock', 'i-violet', 'Receivable mark-up', t.receivable_net, 'compact', `CEO ${naira(t.ceo_share_receivable)} · branch ${naira(t.branch_receivable)}`)}
      ${tile('coins', 'i-green', 'Net mark-up earned', t.markup_net, 'compact', `Below owner price: ${naira(-N(t.markup_down))}`)}
      ${tile('users', 'i-violet', 'CEO share', t.ceo_share, 'compact', `${r.ceoSharePct}% · branch keeps ${naira(t.branch_keeps)}`)}
    </div>
    <div class="grid g2" style="margin-top:16px">
      <div class="card"><div class="card-head"><h3>Mark-up by staff</h3></div><div class="table-wrap"><table class="t"><thead><tr><th>Staff</th><th class="num">Above</th><th class="num">Below</th><th class="num">Net</th><th class="num">CEO share</th></tr></thead><tbody>
        ${r.staff.map((s) => `<tr><td><b>${esc(s.name)}</b></td><td class="num diff-pos">${naira(s.markup_up)}</td><td class="num diff-neg">${naira(s.markup_down)}</td><td class="num"><b>${naira(s.markup_net)}</b></td><td class="num">${naira(s.ceo_share)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted small">No sales in this period</td></tr>'}</tbody></table></div></div>
      <div class="card"><div class="card-head"><h3>Mark-up by day</h3></div><div id="mk"></div></div>
    </div>
    <div class="grid g2" style="margin-top:16px">
      <div class="card"><div class="card-head"><h3>Products with most mark-up</h3></div><div class="list">${r.products.filter((p) => N(p.markup_net)).slice(0, 12).map((p, i) => `<div class="li"><span class="rank">${i + 1}</span><div class="grow"><b class="small">${esc(p.name)}</b><div class="tiny muted">${p.qty} sold · over wholesale ${naira(p.over_wholesale)}</div></div><b class="num small ${N(p.markup_net) < 0 ? 'diff-neg' : 'diff-pos'}">${naira(p.markup_net)}</b></div>`).join('') || emptyState('tag', 'No mark-up yet')}</div></div>
      <div class="card"><div class="card-head"><h3>Sold below owner's price</h3></div><div class="list">${r.belowOwnerPrice.map((b) => `<div class="li"><div class="grow"><b class="small">${esc(b.name)} × ${b.qty}</b><div class="tiny muted">${esc(b.receipt_no)} · ${esc(b.staff || '')} · owner ${naira(b.list_price)} → sold ${naira(b.sold_at)}</div></div><b class="num small diff-neg">${naira(b.markup)}</b></div>`).join('') || emptyState('check', 'Nothing sold below price')}</div></div>
    </div>
    <div id="cashout"></div>`;
    body.insertAdjacentHTML('afterbegin', cashOutBar());
    animateCounts(body); cashOut();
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
    const r = await (isOwner() && scope === 'all' ? getAll('/reports/debtors') : get('/reports/debtors'));
    const labels = { d0_30: '0–30 days', d31_60: '31–60 days', d61_90: '61–90 days', d90_plus: 'Over 90 days' };
    const branchCardsHtml = r.byBranch && r.byBranch.length > 1 ? `<div class="grid g3 keep2 stagger" style="margin-bottom:16px">${r.byBranch.map((b) => `<div class="card tight stat"><div class="lbl">${esc(b.name)}</div><div class="val num" style="font-size:1.3rem;color:${N(b.owed) ? 'var(--bad)' : 'var(--ink-3)'}">${naira(b.owed)}</div><div class="tiny muted">${b.customers} customers · ${b.invoices} unpaid invoices</div></div>`).join('')}</div>` : '';
    body.innerHTML = `${branchCardsHtml}<div class="row" style="justify-content:space-between;margin-bottom:12px"><span class="small muted">${r.locationId ? 'Debts from sales at ' + esc((S.locations.find((l) => l.id === r.locationId) || {}).name || 'this branch') : 'All branches (full account balances)'}</span>${printBtn('pr-debt')}</div>
      <div class="grid g4 keep2 stagger">${r.aging.map((a, i) => tile('clock', ['i-green', 'i-gold', 'i-orange', 'i-red'][i], labels[a.bucket], a.total, 'compact', i === 3 ? 'oldest — chase these first' : '')).join('')}</div>
      <div class="card" style="margin-top:16px"><div class="card-head"><h3>Who owes ${naira(r.total)}</h3><button class="link" id="exp-d">Export</button></div>
      <div class="table-wrap"><table class="t responsive"><thead><tr><th>Customer</th><th class="num">Owes</th><th class="num hide-sm">0–30</th><th class="num hide-sm">31–60</th><th class="num hide-sm">61–90</th><th class="num hide-sm">90+</th><th class="hide-sm">Last paid</th></tr></thead><tbody>
      ${r.debtors.map((d) => `<tr class="click" data-id="${d.id}"><td><b>${esc(d.name)}</b><div class="tiny muted">${esc(d.phone || '')}</div></td><td class="num"><b style="color:var(--bad)">${naira(d.balance)}</b></td>
        ${['d0_30', 'd31_60', 'd61_90', 'd90_plus'].map((k) => `<td class="num hide-sm">${N(d[k]) ? naira(d[k]) : '—'}</td>`).join('')}<td class="hide-sm small">${d.last_payment ? fmtDate(d.last_payment) : 'never'}</td></tr>`).join('') || `<tr><td colspan="7">${emptyState('check', 'Nobody owes you')}</td></tr>`}</tbody></table></div></div>`;
    animateCounts(body);
    body.querySelector('tbody').onclick = (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) openCustomer([...S.customers.values()].find((c) => c.id === Number(tr.dataset.id))); };
    $('#pr-debt', body).onclick = () => printReport({ title: 'Customer debts', sub: `${r.locationId ? (S.locations.find((l) => l.id === r.locationId) || {}).name : 'All branches'} · as of ${fmtDate(new Date())}`, html: `
      ${r.byBranch && r.byBranch.length > 1 ? `<h2>By branch</h2><table><thead><tr><th>Branch</th><th class="r">Customers</th><th class="r">Unpaid invoices</th><th class="r">Owed</th></tr></thead><tbody>${r.byBranch.map((b) => `<tr><td>${esc(b.name)}</td><td class="r">${b.customers}</td><td class="r">${b.invoices}</td><td class="r"><b>${naira(b.owed)}</b></td></tr>`).join('')}</tbody></table>` : ''}
      <h2>Who owes</h2><table><thead><tr><th>Customer</th><th>Phone</th><th class="r">0–30 days</th><th class="r">31–60</th><th class="r">61–90</th><th class="r">90+</th><th class="r">Owes</th><th>Last paid</th></tr></thead><tbody>
      ${r.debtors.map((d) => `<tr><td>${esc(d.name)}</td><td>${esc(d.phone || '')}</td>${['d0_30', 'd31_60', 'd61_90', 'd90_plus'].map((k) => `<td class="r">${N(d[k]) ? naira(d[k]) : ''}</td>`).join('')}<td class="r"><b>${naira(d.balance)}</b></td><td>${d.last_payment ? fmtDate(d.last_payment) : 'never'}</td></tr>`).join('')}
      <tr class="gt"><td colspan="6">TOTAL OWED</td><td class="r">${naira(r.total)}</td><td></td></tr></tbody></table>` });
    $('#exp-d', body).onclick = () => downloadCSV('debtors.csv', [['Customer', 'Phone', 'Owes', '0-30', '31-60', '61-90', '90+'], ...r.debtors.map((d) => [d.name, d.phone, N(d.balance), N(d.d0_30), N(d.d31_60), N(d.d61_90), N(d.d90_plus)])]);
  }

  async function stock() {
    const r = await (isOwner() && scope === 'all' ? getAll('/reports/stock') : get('/reports/stock'));
    const bt = await (isOwner() && scope === 'all' ? getAll('/reports/stock-by-type') : get('/reports/stock-by-type')).catch(() => null);
    const mv = isManager() ? await fetchR(`/reports/stock-movements?${q()}`).catch(() => null) : null;
    const names = { sale: 'Sold', receive: 'Received from suppliers', restock: 'Restocked', count: 'Stock-take corrections', damage: 'Damaged / lost', correction: 'Corrections', transfer_in: 'From other branches', transfer_out: 'To other branches', return: 'Customer returns', void: 'Cancelled sales', opening: 'Opening stock / import' };
    const T = r.totals || {};
    body.innerHTML = `${r.branches.length > 1 && r.totals ? `<div class="card stock-total" style="margin-bottom:16px"><div class="card-head"><h3>${icon('box')} All branches together</h3>${printBtn('pr-stk')}</div><div class="grid g4 keep2">
        <div><div class="lbl">Items in stock</div><div class="val num">${int(T.items_in_stock)}</div><div class="sub">of ${int(T.catalog_items)} in the catalogue</div></div>
        <div><div class="lbl">Total quantity</div><div class="val num">${int(T.units)} pcs</div><div class="sub">${T.branches} branches</div></div>
        <div><div class="lbl">Value at owner's price</div><div class="val num">${naira(T.retail_value)}</div></div>
        ${T.cost_value !== undefined ? `<div><div class="lbl">Value at cost</div><div class="val num">${N(T.cost_value) ? naira(T.cost_value) : '—'}</div><div class="sub">${N(T.cost_value) ? '' : 'cost prices not added yet'}</div></div>` : ''}</div></div>` : ''}
      <div class="grid g3">${r.branches.map((b) => `<div class="card stat"><div class="row"><div class="ico i-navy">${icon('store')}</div><b>${esc(b.location_name)}</b></div>
      <div class="lbl" style="margin-top:6px">Stock at selling price</div><div class="val num">${compact(b.retail_value)}</div>
      <div class="sub">${int(b.units)} units · ${b.products_in_stock} products${b.cost_value !== undefined ? ` · cost ${compact(b.cost_value)}` : ''}</div>
      <div class="row wrap" style="margin-top:6px"><span class="pill warn">${b.low} low</span><span class="pill bad">${b.out_of_stock} out</span>${b.negative ? `<span class="pill bad">${b.negative} negative</span>` : ''}</div></div>`).join('')}</div>
      ${mv ? `<div class="card" style="margin-top:16px"><div class="card-head"><h3>Stock movements in this period</h3></div><table class="t"><thead><tr><th>Reason</th><th class="num">Times</th><th class="num">Units</th><th class="num">Value at cost</th></tr></thead><tbody>
        ${mv.movements.map((x) => `<tr><td>${names[x.reason] || x.reason}</td><td class="num">${x.n}</td><td class="num ${x.qty < 0 ? 'diff-neg' : 'diff-pos'}">${x.qty > 0 ? '+' : ''}${int(x.qty)}</td><td class="num">${naira(x.value)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted small">No movements</td></tr>'}</tbody></table></div>` : ''}`;
    if (bt && bt.types.length) {
      const multi = bt.branches.length > 1; const showCost = bt.types.some((x) => x.cost_value !== undefined);
      const sumU = bt.types.reduce((a, x) => a + x.units, 0); const sumV = bt.types.reduce((a, x) => a + N(x.retail_value), 0);
      const table = (forPrint) => `<table class="${forPrint ? '' : 't responsive'}"><thead><tr><th>Type</th><th class="r">Items</th>${multi ? bt.branches.map((b) => `<th class="r">${esc(b.name.replace(/^M-Tech\s+/i, ''))}</th>`).join('') : ''}<th class="r">Total pcs</th><th class="r">Value (owner's price)</th>${showCost ? '<th class="r">Value at cost</th>' : ''}</tr></thead><tbody>
        ${bt.types.map((x) => `<tr><td><b>${esc(x.type)}</b></td><td class="r">${int(x.items)}</td>${multi ? bt.branches.map((b) => `<td class="r">${x.byBranch[b.id] ? int(x.byBranch[b.id].units) : '—'}</td>`).join('') : ''}<td class="r"><b>${int(x.units)}</b></td><td class="r">${naira(x.retail_value)}</td>${showCost ? `<td class="r">${N(x.cost_value) ? naira(x.cost_value) : '—'}</td>` : ''}</tr>`).join('')}
        <tr class="${forPrint ? 'gt' : 'tot'}"><td>TOTAL</td><td class="r">${int(bt.types.reduce((a, x) => a + x.items, 0))}</td>${multi ? bt.branches.map((b) => `<td class="r">${int(bt.types.reduce((a, x) => a + (x.byBranch[b.id] ? x.byBranch[b.id].units : 0), 0))}</td>`).join('') : ''}<td class="r">${int(sumU)}</td><td class="r">${naira(sumV)}</td>${showCost ? `<td class="r">${naira(bt.types.reduce((a, x) => a + N(x.cost_value), 0))}</td>` : ''}</tr></tbody></table>`;
      body.insertAdjacentHTML('beforeend', `<div class="card" style="margin-top:16px"><div class="card-head"><h3>${icon('box')} Stock by type${multi ? ' — all branches' : ''}</h3>${printBtn('pr-type')}</div>
        <p class="small muted" style="margin-top:-6px">Pieces of each type (OCA glass, TP, iPhone screens, Samsung screens…)${multi ? ' in every branch, and the total' : ''}.</p><div class="table-wrap">${table(false)}</div></div>`);
      $('#pr-type', body).onclick = () => printReport({ title: 'Stock by type', sub: `${multi ? 'All branches' : esc(bt.branches[0]?.name || '')} · ${new Date().toLocaleString('en-GB')}`, html: table(true) });
    }
    const prs = $('#pr-stk', body);
    if (prs) prs.onclick = () => printReport({ title: 'Stock — all branches', sub: new Date().toLocaleString('en-GB'), html: `
      <div class="sum"><div>Items in stock<b>${int(T.items_in_stock)}</b></div><div>Total quantity<b>${int(T.units)} pcs</b></div><div>Value at owner's price<b>${naira(T.retail_value)}</b></div>${T.cost_value !== undefined ? `<div>Value at cost<b>${naira(T.cost_value)}</b></div>` : ''}</div>
      <table><thead><tr><th>Branch</th><th class="r">Items</th><th class="r">Pieces</th><th class="r">Value (owner's price)</th>${T.cost_value !== undefined ? '<th class="r">Value at cost</th>' : ''}</tr></thead><tbody>
      ${r.branches.map((b) => `<tr><td>${esc(b.location_name)}</td><td class="r">${int(b.products_in_stock)}</td><td class="r">${int(b.units)}</td><td class="r">${naira(b.retail_value)}</td>${T.cost_value !== undefined ? `<td class="r">${naira(b.cost_value)}</td>` : ''}</tr>`).join('')}
      <tr class="gt"><td>TOTAL</td><td class="r">${int(T.items_in_stock)}</td><td class="r">${int(T.units)}</td><td class="r">${naira(T.retail_value)}</td>${T.cost_value !== undefined ? `<td class="r">${naira(T.cost_value)}</td>` : ''}</tr></tbody></table>` });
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
