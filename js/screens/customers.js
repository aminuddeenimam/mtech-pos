// CUSTOMERS & DEBTS — invoices per customer, one-click outstanding statement, payments
import { icon } from '../icons.js';
import { $, $$, esc, naira, N, toast, modal, debounce, initials, emptyState, fmtDate, fmtDateTime, ago, animateCounts, waLink, downloadCSV } from '../util.js';
import { S, on, customerList, addCustomer, recordDebtPayment, findCustomer, isManager, get, post, put, refresh, salesList, sendOrQueue } from '../store.js';
import { printOutstanding, outstandingText, shareWhatsApp, printInvoice, printReport } from '../print.js';

export function customerForm(existing = null) {
  const c = existing || {};
  return new Promise((resolve) => {
    modal({
      title: existing ? 'Edit customer' : 'New customer',
      body: `<div class="form-grid">
        <label class="field full"><span>Name *</span><input class="input" id="cf-name" value="${esc(c.name || '')}" placeholder="e.g. Musa Phones"></label>
        <label class="field"><span>Phone (WhatsApp)</span><input class="input" id="cf-phone" inputmode="tel" value="${esc(c.phone || '')}"></label>
        <label class="field"><span>Business name</span><input class="input" id="cf-biz" value="${esc(c.business_name || '')}"></label>
        <label class="field full"><span>Address</span><input class="input" id="cf-addr" value="${esc(c.address || '')}"></label>
        ${isManager() ? `<label class="field"><span>Customer type</span><select class="input" id="cf-type"><option value="retail">Retail</option><option value="wholesale" ${c.type === 'wholesale' ? 'selected' : ''}>Wholesale (gets wholesale prices)</option></select></label>
        <label class="field"><span>Credit limit (₦, 0 = none)</span><input class="input" id="cf-limit" type="number" min="0" value="${N(c.credit_limit) || ''}"></label>
        <label class="field"><span>Automatic discount (%)</span><input class="input" id="cf-disc" type="number" min="0" max="100" value="${N(c.discount_pct) || ''}"></label>` : ''}
        <label class="field full"><span>Notes</span><input class="input" id="cf-notes" value="${esc(c.notes || '')}"></label></div>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="cf-ok">${existing ? 'Save' : 'Add customer'}</button>`,
      onOpen: (m, close) => {
        m.querySelector('#cf-ok').onclick = async () => {
          const v = (id) => { const el = m.querySelector(id); return el ? el.value.trim() : undefined; };
          const data = { name: v('#cf-name'), phone: v('#cf-phone'), businessName: v('#cf-biz'), address: v('#cf-addr'), notes: v('#cf-notes') };
          if (isManager()) Object.assign(data, { type: v('#cf-type'), creditLimit: N(v('#cf-limit')), discountPct: N(v('#cf-disc')) });
          if (!data.name) return toast('Enter the customer name', 'bad');
          if (!existing && data.phone && customerList().some((x) => x.phone && x.phone.replace(/\D/g, '') === data.phone.replace(/\D/g, ''))) {
            toast('A customer with this phone number already exists', 'bad'); return;
          }
          try {
            let out;
            if (existing) { const r = await sendOrQueue('PUT', `/customers/${existing.id}`, { ...data }, { label: `Edit ${existing.name}` }); if (r.queued) { Object.assign(existing, data); toast('Saved on this device — sent when the internet is back', 'ok'); } else await refresh(); out = findCustomer(existing.id) || existing; }
            else out = await addCustomer(data);
            close(); toast(existing ? 'Saved' : 'Customer added', 'ok'); resolve(out);
          } catch (e) { toast(e.message, 'bad'); }
        };
      },
      onClose: () => resolve(null),
    });
  });
}

// Quick picker used by the Sell screen
export function pickCustomer({ allowNew = true } = {}) {
  return new Promise((resolve) => {
    let resolved = false;
    modal({
      title: 'Choose customer',
      body: `<label class="search" style="margin-bottom:10px">${icon('search')}<input id="pc-q" placeholder="Name, phone or business…"></label>
        ${allowNew ? `<button class="btn block" id="pc-new" style="margin-bottom:8px">${icon('plus')}New customer</button>` : ''}
        <div class="list" id="pc-list" style="max-height:52dvh;overflow:auto"></div>`,
      onOpen: (m, close) => {
        const list = m.querySelector('#pc-list');
        const draw = (q = '') => {
          const w = q.toLowerCase();
          const rows = customerList().filter((c) => !w || `${c.name} ${c.phone} ${c.business_name}`.toLowerCase().includes(w)).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 80);
          list.innerHTML = rows.length ? rows.map((c) => `<div class="li click" data-k="${c.key}"><div class="avatar ${c.type === 'wholesale' ? 'gold' : ''}">${esc(initials(c.name))}</div>
            <div class="grow"><b>${esc(c.name)}</b><div class="tiny muted">${esc(c.phone || '')}${c.type === 'wholesale' ? ' · wholesale' : ''}</div></div>
            ${N(c.balance) > 0 ? `<span class="pill warn">owes ${naira(c.balance)}</span>` : ''}</div>`).join('') : emptyState('users', 'No customers found');
        };
        m.querySelector('#pc-q').oninput = debounce((e) => draw(e.target.value), 100);
        list.onclick = (e) => { const li = e.target.closest('.li'); if (!li) return; resolved = true; resolve(findCustomer(li.dataset.k)); close(); };
        const nb = m.querySelector('#pc-new');
        if (nb) nb.onclick = async () => { resolved = true; close(); const c = await customerForm(); resolve(c); };
        draw();
      },
      onClose: () => { if (!resolved) resolve(null); },
    });
  });
}

export async function render(root) {
  let filter = 'all'; let q = '';
  root.innerHTML = `
    <div class="grid g4 keep2 stagger" id="kpis" style="margin-bottom:16px"></div>
    <div class="card">
      <div class="row wrap" style="margin-bottom:14px">
        <div class="tabs" id="f"><button data-f="all" class="on">All</button><button data-f="owing">Owing</button><button data-f="wholesale">Wholesale</button><button data-f="over">Over limit</button></div>
        <label class="search grow" style="min-width:200px">${icon('search')}<input id="q" placeholder="Search customers…"></label>
        <button class="btn hide-sm" id="exp">${icon('download')}Export</button>
        <button class="btn primary" id="add">${icon('plus')}New customer</button>
      </div>
      <div class="table-wrap"><table class="t responsive"><thead><tr><th>Customer</th><th class="hide-sm">Phone</th><th class="hide-sm">Type</th><th class="hide-sm">Last purchase</th><th class="num">Owes</th></tr></thead><tbody id="rows"></tbody></table></div>
    </div>`;

  function kpis() {
    const all = customerList(); const owing = all.filter((c) => N(c.balance) > 0);
    const total = owing.reduce((a, c) => a + N(c.balance), 0);
    const over = all.filter((c) => N(c.credit_limit) > 0 && N(c.balance) > N(c.credit_limit));
    $('#kpis', root).innerHTML = [
      ['users', 'i-navy', 'Customers', all.length, ''],
      ['coins', 'i-orange', 'Total owed to you', total, 'money'],
      ['alert', 'i-red', 'Customers owing', owing.length, ''],
      ['shield', 'i-violet', 'Over credit limit', over.length, ''],
    ].map(([ic, c, l, v, f]) => `<div class="card stat"><div class="ico ${c}">${icon(ic)}</div><div class="lbl">${l}</div><div class="val num" data-count="${v}" data-fmt="${f}">0</div></div>`).join('');
    animateCounts($('#kpis', root));
  }
  function rows() {
    const w = q.toLowerCase();
    const list = customerList().filter((c) => (!w || `${c.name} ${c.phone} ${c.business_name}`.toLowerCase().includes(w))
      && (filter === 'all' || (filter === 'owing' && N(c.balance) > 0) || (filter === 'wholesale' && c.type === 'wholesale') || (filter === 'over' && N(c.credit_limit) > 0 && N(c.balance) > N(c.credit_limit))))
      .sort((a, b) => N(b.balance) - N(a.balance) || a.name.localeCompare(b.name));
    $('#rows', root).innerHTML = list.length ? list.slice(0, 500).map((c) => `<tr class="click" data-k="${c.key}">
      <td><div class="row"><div class="avatar ${c.type === 'wholesale' ? 'gold' : ''}" style="width:34px;height:34px;font-size:.8rem">${esc(initials(c.name))}</div><div><b>${esc(c.name)}</b>${c.pending ? ' <span class="pill warn">not sent</span>' : ''}<div class="tiny muted">${esc(c.business_name || '')}</div></div></div></td>
      <td class="hide-sm">${esc(c.phone || '')}</td><td class="hide-sm"><span class="pill ${c.type === 'wholesale' ? 'gold' : 'grey'}">${c.type}</span></td>
      <td class="hide-sm muted small">${c.last_purchase ? ago(c.last_purchase) : '—'}</td>
      <td class="num"><b style="color:${N(c.balance) > 0 ? 'var(--bad)' : 'var(--ink-3)'}">${N(c.balance) ? naira(c.balance) : '—'}</b></td></tr>`).join('')
      : `<tr><td colspan="5">${emptyState('users', 'No customers here', 'Add customers when you sell on credit, or to track their purchases.')}</td></tr>`;
  }
  $('#f', root).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; filter = b.dataset.f; $$('#f button', root).forEach((x) => x.classList.toggle('on', x === b)); rows(); };
  $('#q', root).oninput = debounce((e) => { q = e.target.value; rows(); }, 120);
  $('#add', root).onclick = async () => { const c = await customerForm(); if (c) { rows(); kpis(); openCustomer(c); } };
  $('#rows', root).onclick = (e) => { const tr = e.target.closest('tr[data-k]'); if (tr) openCustomer(findCustomer(tr.dataset.k)); };
  $('#exp', root).onclick = () => downloadCSV('mtech-customers.csv', [['Name', 'Business', 'Phone', 'Type', 'Owes', 'Credit limit'], ...customerList().map((c) => [c.name, c.business_name, c.phone, c.type, N(c.balance), N(c.credit_limit)])]);
  kpis(); rows();
  const off = on((w) => { if (w === 'data') { kpis(); rows(); } });
  return () => off();
}

// ---------- One customer ----------
export async function openCustomer(c) {
  if (!c) return;
  let tab = N(c.balance) > 0 ? 'outstanding' : 'invoices';
  let data = null;
  const close = modal({
    title: `<div class="row"><div class="avatar ${c.type === 'wholesale' ? 'gold' : ''}">${esc(initials(c.name))}</div><div><div>${esc(c.name)}</div><div class="tiny muted" style="font-weight:600">${esc([c.phone, c.business_name].filter(Boolean).join(' · '))}</div></div></div>`,
    size: 'wide',
    body: `<div class="grid g3 keep2" id="cs" style="margin-bottom:14px"></div>
      <div class="row wrap" style="margin-bottom:6px">
        <button class="btn gold" id="pay">${icon('coins')}Record payment</button>
        <button class="btn primary" id="out">${icon('fileText')}Outstanding invoices</button>
        <button class="btn" id="book">${icon('print')}Print book</button>
        ${c.phone ? `<a class="btn" id="call" href="tel:${esc(c.phone)}">${icon('phone')}Call</a>` : ''}
        <button class="btn ghost" id="edit">${icon('edit')}Edit</button>
        ${isManager() ? `<button class="btn ghost" id="adj">${icon('layers')}Opening balance / adjust</button>` : ''}
      </div>
      <div class="underline-tabs" id="tabs"><button data-t="outstanding">Unpaid invoices</button><button data-t="invoices">All invoices</button><button data-t="statement">Statement</button></div>
      <div id="tab-body"><div class="skel" style="height:140px"></div></div>`,
    onOpen: async (m) => {
      const cs = m.querySelector('#cs');
      const drawStats = () => {
        const cur = findCustomer(c.key) || c;
        cs.innerHTML = `
          <div class="card tight stat"><div class="lbl">Owes now</div><div class="val num" style="color:${N(cur.balance) > 0 ? 'var(--bad)' : 'var(--ok)'}">${naira(cur.balance)}</div>
            ${N(cur.credit_limit) ? `<div class="bar" style="margin-top:4px"><i style="width:${Math.min(100, (N(cur.balance) / N(cur.credit_limit)) * 100)}%;background:${N(cur.balance) > N(cur.credit_limit) ? 'var(--bad)' : 'var(--gold)'}"></i></div><div class="tiny muted">Limit ${naira(cur.credit_limit)}</div>` : ''}</div>
          <div class="card tight stat"><div class="lbl">Bought in total</div><div class="val num">${naira(cur.lifetime_spend || (data ? data.sales.filter((s) => s.status === 'completed').reduce((a, s) => a + N(s.total) - N(s.refunded_total), 0) : 0))}</div><div class="tiny muted">${data ? data.sales.length : '…'} invoices</div></div>
          <div class="card tight stat"><div class="lbl">Total money received</div><div class="val num" style="color:var(--ok)">${data ? naira(data.received.total) : '…'}</div><div class="tiny muted">${data ? `${naira(data.received.at_sale)} at sale · ${naira(data.received.debt_payments)} in ${data.received.debt_payment_count} debt payment${data.received.debt_payment_count === 1 ? '' : 's'}` : ''}</div></div>`;
      };
      const body = m.querySelector('#tab-body');
      const drawTab = () => {
        $$('#tabs button', m).forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
        if (!c.id) { body.innerHTML = emptyState('wifiOff', 'Not sent yet', 'This customer was added offline. Their history appears once it reaches the server.'); return; }
        if (!data) { body.innerHTML = '<div class="skel" style="height:140px"></div>'; return; }
        if (tab === 'outstanding') {
          const unpaid = data.sales.filter((s) => s.status === 'completed' && N(s.balance_due) > 0).reverse();
          body.innerHTML = unpaid.length ? `<div class="col">${unpaid.map((s) => invoiceCard(s, true)).join('')}</div>` : emptyState('check', 'Nothing unpaid', 'All invoices are fully paid.');
        } else if (tab === 'invoices') {
          body.innerHTML = data.sales.length ? `<div class="col">${data.sales.map((s) => invoiceCard(s, false)).join('')}</div>` : emptyState('receipt', 'No invoices yet');
        } else {
          body.innerHTML = data.statement.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Date</th><th>What</th><th class="num">Added</th><th class="num">Paid / taken off</th><th class="num">Balance</th></tr></thead><tbody>
            ${data.statement.map((e) => `<tr><td class="small">${fmtDateTime(e.timestamp)}</td><td><b>${{ credit_sale: 'Credit sale', payment: 'Payment', return: 'Return', void: 'Sale cancelled', adjustment: 'Adjustment' }[e.type]}</b><div class="tiny muted">${esc(e.ref || '')}${e.user_name ? ' · ' + esc(e.user_name) : ''}</div></td>
              <td class="num">${N(e.amount) > 0 ? naira(e.amount) : ''}</td><td class="num" style="color:var(--ok)">${N(e.amount) < 0 ? naira(-N(e.amount)) : ''}</td><td class="num"><b>${naira(e.balance_after)}</b></td></tr>`).join('')}
            </tbody></table></div>` : emptyState('fileText', 'No credit history', 'Credit sales and payments will appear here.');
        }
      };
      const invoiceCard = (s, unpaidView) => `<div class="card tight flat" style="background:var(--input)">
        <div class="row wrap"><b>${esc(s.receipt_no)}</b><span class="muted small">${fmtDate(s.timestamp)} · ${esc(s.location_name || '')}</span>
          ${s.status === 'voided' ? '<span class="pill grey">cancelled</span>' : s.status === 'layaway' ? '<span class="pill info">layaway</span>' : N(s.balance_due) > 0 ? `<span class="pill bad">owes ${naira(s.balance_due)}</span>` : '<span class="pill ok">paid</span>'}
          <span class="grow"></span><b class="num">${naira(s.total)}</b>
          ${unpaidView ? `<button class="btn sm gold" data-payinv="${s.id}" data-due="${s.balance_due}">Pay this</button>` : ''}
          <button class="icon-btn" style="width:34px;height:34px" data-print="${s.id}" title="Print invoice">${icon('print')}</button></div>
        <div class="small" style="margin-top:6px">${(s.lines || []).map((l) => `${esc(l.name)} <span class="muted">× ${l.qty}</span> — ${naira(l.line_total)}`).join('<br>')}</div>
        ${N(s.total) - N(s.balance_due) > 0 && N(s.balance_due) > 0 ? `<div class="tiny muted" style="margin-top:4px">Paid so far: ${naira(N(s.total) - N(s.balance_due) - N(s.refunded_total))}</div>` : ''}</div>`;

      const load = async () => {
        if (!c.id) { drawStats(); drawTab(); return; }
        try { data = await get(`/customers/${c.id}`); } catch (e) { body.innerHTML = emptyState('wifiOff', 'Needs internet', e.message); drawStats(); return; }
        drawStats(); drawTab();
      };
      m.querySelector('#tabs').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; tab = b.dataset.t; drawTab(); };
      body.onclick = async (e) => {
        const p = e.target.closest('[data-print]');
        if (p) { const s = await get(`/sales/${p.dataset.print}`).catch(() => null); if (s) printInvoice(s.sale, c); return; }
        const pi = e.target.closest('[data-payinv]');
        if (pi) { await paymentDialog(c, { saleIds: [Number(pi.dataset.payinv)], amount: N(pi.dataset.due) }); await load(); }
      };
      m.querySelector('#pay').onclick = async () => { await paymentDialog(c); drawStats(); await load(); };
      m.querySelector('#out').onclick = () => outstandingDialog(c);
      m.querySelector('#book').onclick = () => { if (data) printBook(findCustomer(c.key) || c, data); else toast('Still loading — needs internet', 'bad'); };
      m.querySelector('#edit').onclick = async () => { if (!c.id) return toast('Wait until this customer is sent to the server', 'bad'); const x = await customerForm(c); if (x) { close(); openCustomer(x); } };
      const adj = m.querySelector('#adj');
      if (adj) adj.onclick = () => adjustDialog(c).then(load);
      drawStats(); drawTab(); load();
    },
  });
}

export function paymentDialog(c, { saleIds, amount } = {}) {
  return new Promise((resolve) => {
    const cur = findCustomer(c.key) || c;
    modal({
      title: `Payment from ${esc(cur.name)}`,
      body: `<div class="due-box credit" style="margin-bottom:12px">Owes now <span class="num">${naira(cur.balance)}</span></div>
        <label class="field"><span>Amount paid (₦)</span><input class="input big" id="pd-a" type="number" min="0" inputmode="decimal" value="${amount || ''}"></label>
        <div class="quick-cash" style="margin:8px 0">${N(cur.balance) > 0 ? `<button data-v="${N(cur.balance)}">Full: ${naira(cur.balance)}</button>` : ''}${[5000, 10000, 20000, 50000].filter((v) => v < N(cur.balance)).map((v) => `<button data-v="${v}">${naira(v)}</button>`).join('')}</div>
        <div class="pay-methods" id="pd-m" style="margin-top:6px">${[['cash', 'cash', 'Cash'], ['transfer', 'bank', 'Transfer'], ['pos', 'card', 'POS'], ['other', 'wallet', 'Other']].map(([k, ic, l], i) => `<button class="pm ${i === 0 ? 'on' : ''}" data-m="${k}">${icon(ic)}${l}</button>`).join('')}</div>
        <div class="form-grid" style="margin-top:12px"><label class="field"><span>Reference</span><input class="input" id="pd-r" placeholder="optional"></label><label class="field"><span>Note</span><input class="input" id="pd-n" placeholder="optional"></label></div>
        <p class="small muted">${saleIds ? 'This payment goes to the chosen invoice first.' : 'This payment clears the oldest unpaid invoice first.'}</p>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn gold" id="pd-ok">Save payment</button>',
      onOpen: (m, close) => {
        let method = 'cash';
        m.querySelector('.quick-cash').onclick = (e) => { const b = e.target.closest('[data-v]'); if (b) m.querySelector('#pd-a').value = b.dataset.v; };
        m.querySelector('#pd-m').onclick = (e) => { const b = e.target.closest('.pm'); if (!b) return; method = b.dataset.m; $$('.pm', m).forEach((x) => x.classList.toggle('on', x === b)); };
        m.querySelector('#pd-ok').onclick = async () => {
          const a = N(m.querySelector('#pd-a').value);
          if (a <= 0) return toast('Enter the amount', 'bad');
          if (a > N(cur.balance) + 0.01 && !confirm(`${naira(a)} is more than they owe (${naira(cur.balance)}). The extra becomes credit on their account. Continue?`)) return;
          await recordDebtPayment(cur, { amount: a, method, reference: m.querySelector('#pd-r').value, note: m.querySelector('#pd-n').value, saleIds });
          toast(`Payment of ${naira(a)} saved`, 'ok'); close(); resolve(true);
        };
      },
      onClose: () => resolve(false),
    });
  });
}

async function outstandingDialog(c) {
  if (!c.id) return toast('This customer has not reached the server yet', 'bad');
  let data;
  try { data = await get(`/customers/${c.id}/outstanding`); } catch (e) { return toast(e.message, 'bad'); }
  modal({
    title: 'Outstanding invoices', size: 'wide',
    body: `<div class="row wrap" style="margin-bottom:12px"><div class="due-box credit grow">Total owed <span class="num">${naira(data.accountBalance)}</span></div>
      <span class="pill grey">${data.invoices.length} unpaid invoice${data.invoices.length === 1 ? '' : 's'}</span></div>
      ${data.invoices.length ? data.invoices.map((inv) => `<div class="card tight flat" style="background:var(--input);margin-bottom:10px">
        <div class="row wrap"><b>${esc(inv.receipt_no)}</b><span class="small muted">${fmtDate(inv.timestamp)} · ${inv.age_days} days ago · ${esc(inv.location_name || '')}</span><span class="grow"></span>
          <span class="small muted">Invoice ${naira(inv.total)} · paid ${naira(inv.paid_so_far)}</span><span class="pill bad">owes ${naira(inv.balance_due)}</span></div>
        <table class="t" style="margin-top:8px"><thead><tr><th>Item</th><th class="num">Price</th><th class="num">Qty</th><th class="num">Total</th></tr></thead><tbody>
          ${(inv.lines || []).map((l) => `<tr><td>${esc(l.name)}</td><td class="num">${naira(l.unit_price)}</td><td class="num">${l.qty}</td><td class="num">${naira(l.line_total)}</td></tr>`).join('')}</tbody></table></div>`).join('')
      : emptyState('check', 'No unpaid invoices')}
      ${Math.abs(N(data.accountBalance) - N(data.totalOutstanding)) >= 0.01 ? `<p class="small muted">Includes ${naira(N(data.accountBalance) - N(data.totalOutstanding))} from an opening balance or adjustment.</p>` : ''}`,
    foot: `<button class="btn" id="o-wa" ${c.phone ? '' : 'disabled'}>${icon('whatsapp')}Send on WhatsApp</button><button class="btn primary" id="o-pr">${icon('print')}Print / PDF</button>`,
    onOpen: (m) => {
      m.querySelector('#o-pr').onclick = () => printOutstanding(data);
      m.querySelector('#o-wa').onclick = () => shareWhatsApp(c.phone, outstandingText(data));
    },
  });
}

function adjustDialog(c) {
  return new Promise((resolve) => {
    modal({
      title: 'Opening balance / adjustment',
      body: `<p class="small muted" style="margin-top:0">Use this for debts carried over from the paper book, or to fix a mistake. It is recorded with your name.</p>
        <div class="tabs" id="aj-d" style="margin-bottom:10px"><button data-s="1" class="on">They owe more (+)</button><button data-s="-1">They owe less (−)</button></div>
        <label class="field"><span>Amount (₦)</span><input class="input big" id="aj-a" type="number" min="0"></label>
        <label class="field" style="margin-top:10px"><span>Reason *</span><input class="input" id="aj-n" placeholder="e.g. Carried over from 2026 debt book"></label>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="aj-ok">Save</button>',
      onOpen: (m, close) => {
        let sign = 1;
        m.querySelector('#aj-d').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; sign = Number(b.dataset.s); $$('#aj-d button', m).forEach((x) => x.classList.toggle('on', x === b)); };
        m.querySelector('#aj-ok').onclick = async () => {
          try { await post(`/customers/${c.id}/adjust`, { amount: sign * N(m.querySelector('#aj-a').value), note: m.querySelector('#aj-n').value }); await refresh(); toast('Saved', 'ok'); close(); resolve(true); } catch (e) { toast(e.message, 'bad'); }
        };
      },
      onClose: () => resolve(false),
    });
  });
}

export { salesList };

// The customer's book: every invoice, every payment, running balance, and totals
function printBook(c, data) {
  const T = { credit_sale: 'Credit sale', payment: 'Payment received', return: 'Return', void: 'Sale cancelled', adjustment: 'Adjustment' };
  const added = data.statement.filter((e) => N(e.amount) > 0).reduce((a, e) => a + N(e.amount), 0);
  const paid = -data.statement.filter((e) => N(e.amount) < 0).reduce((a, e) => a + N(e.amount), 0);
  const sales = data.sales.filter((s) => s.status === 'completed');
  printReport({ title: 'Customer book', sub: `${c.name}${c.phone ? ' · ' + c.phone : ''}${c.business_name ? ' · ' + c.business_name : ''}`, html: `
    <div class="sum"><div>Bought in total<b>${naira(sales.reduce((a, s) => a + N(s.total) - N(s.refunded_total), 0))}</b></div>
      <div>Total money received<b>${naira(data.received.total)}</b></div><div>Debt part-payments<b>${naira(data.received.debt_payments)}</b></div><div>Owes now<b>${naira(c.balance)}</b></div></div>
    <h2>Debt account (running balance)</h2><table><thead><tr><th>Date</th><th>What</th><th>Reference</th><th class="r">Added to debt</th><th class="r">Paid / taken off</th><th class="r">Balance</th></tr></thead><tbody>
      ${data.statement.map((e) => `<tr><td>${fmtDateTime(e.timestamp)}</td><td>${T[e.type] || e.type}</td><td>${esc(e.ref || '')}</td><td class="r">${N(e.amount) > 0 ? naira(e.amount) : ''}</td><td class="r pos">${N(e.amount) < 0 ? naira(-N(e.amount)) : ''}</td><td class="r"><b>${naira(e.balance_after)}</b></td></tr>`).join('') || '<tr><td colspan="6">No credit history</td></tr>'}
      <tr class="gt"><td colspan="3">TOTAL</td><td class="r">${naira(added)}</td><td class="r">${naira(paid)}</td><td class="r">${naira(c.balance)}</td></tr></tbody></table>
    <h2>All invoices</h2><table><thead><tr><th>Invoice</th><th>Date</th><th>Branch</th><th>Items</th><th class="r">Total</th><th class="r">Still owed</th></tr></thead><tbody>
      ${data.sales.map((s) => `<tr><td>${esc(s.receipt_no)}${s.status === 'voided' ? ' (cancelled)' : ''}</td><td>${fmtDate(s.timestamp)}</td><td>${esc(s.location_name || '')}</td><td>${(s.lines || []).map((l) => `${esc(l.name)} × ${l.qty}`).join(', ')}</td><td class="r">${naira(s.total)}</td><td class="r ${N(s.balance_due) ? 'neg' : ''}">${N(s.balance_due) ? naira(s.balance_due) : '—'}</td></tr>`).join('')}</tbody></table>
    <div class="sign"><span>Customer: ____________________</span><span>For M-Tech: ____________________</span></div>` });
}
