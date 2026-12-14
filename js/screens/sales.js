// SALES & INVOICES — history with filters (Orders-screen style), details, returns, cancel, layaway
import { icon } from '../icons.js';
import { $, $$, esc, naira, N, toast, modal, debounce, fmtDateTime, fmtDate, emptyState, isoDate, dayStart, downloadCSV, confirmBox } from '../util.js';
import { S, on, salesList, isManager, get, post, refresh, findCustomer, setting, sendOrQueue } from '../store.js';
import { printReceipt, printInvoice, receiptText, shareWhatsApp } from '../print.js';
import { editInvoice, returnDialog, replaceDialog, cancelDialog, historyDialog } from './aftersale.js';

const METHOD = { cash: 'Cash', transfer: 'Transfer', pos: 'POS', other: 'Other' };

export async function render(root) {
  let tab = 'all'; let q = ''; let page = 0; const PER = 25;
  let from = isoDate(dayStart(-29)); let to = isoDate(new Date());
  let remote = null; // results fetched from the server for older dates

  root.innerHTML = `
    <div class="card">
      <div class="row wrap between" style="margin-bottom:6px">
        <div class="underline-tabs" id="tabs" style="margin:0;border:0">
          <button data-t="all" class="on">All sales</button><button data-t="credit">On credit</button><button data-t="layaway">Layaway</button>
          <button data-t="returned">Returned</button><button data-t="voided">Cancelled</button><button data-t="summary">Summary</button></div>
        <div class="row wrap">
          <label class="pill grey" style="padding:6px 10px">${icon('calendar')}<input type="date" id="from" value="${from}" style="border:0;background:none;font-weight:700"></label>
          <span class="muted small">to</span>
          <label class="pill grey" style="padding:6px 10px">${icon('calendar')}<input type="date" id="to" value="${to}" style="border:0;background:none;font-weight:700"></label>
        </div>
      </div>
      <div class="row wrap" style="margin-bottom:12px">
        <label class="search grow">${icon('search')}<input id="q" placeholder="Receipt number, customer name or phone…"></label>
        <button class="btn" id="exp">${icon('download')}Export</button>
      </div>
      <div id="body"></div>
      <div class="row" style="justify-content:center;margin-top:12px" id="pager"></div>
    </div>`;

  async function source() {
    const f = new Date(from); const t = new Date(to); t.setDate(t.getDate() + 1);
    const localOldest = salesList().reduce((m, s) => Math.min(m, new Date(s.timestamp).getTime()), Date.now());
    if (f.getTime() < localOldest - 86400000 && S.online) {
      try {
        const key = `${from}|${to}|${S.branchId}`;
        if (!remote || remote.key !== key) {
          const r = await get(`/sales?from=${encodeURIComponent(f.toISOString())}&to=${encodeURIComponent(t.toISOString())}&limit=1000`);
          remote = { key, list: r.sales };
        }
        return remote.list;
      } catch { /* fall back to device copy */ }
    }
    return salesList().filter((s) => s.location_id === S.branchId && new Date(s.timestamp) >= f && new Date(s.timestamp) < t);
  }

  async function draw() {
    const all = await source();
    const w = q.toLowerCase();
    let list = all.filter((s) => !w || `${s.receipt_no} ${s.customer_name} ${s.customer_phone || ''}`.toLowerCase().includes(w));
    const body = $('#body', root);
    if (tab === 'summary') {
      const done = list.filter((s) => s.status === 'completed');
      const sum = (f) => done.reduce((a, s) => a + f(s), 0);
      const pays = {}; done.forEach((s) => (s.payments || []).forEach((p) => { if (N(p.amount) > 0) pays[p.method] = (pays[p.method] || 0) + N(p.amount); }));
      body.innerHTML = `<div class="grid g4 keep2 stagger">
        ${[['Sales', done.length, ''], ['Total sold', sum((s) => N(s.total)), 'm'], ['Returned', sum((s) => N(s.refunded_total)), 'm'], ['Still owed', sum((s) => N(s.balance_due)), 'm'],
          ['Discounts given', sum((s) => N(s.discount_total)), 'm'], ['Cancelled', list.filter((s) => s.status === 'voided').length, ''], ...Object.entries(pays).map(([k, v]) => [`Paid by ${METHOD[k]}`, v, 'm'])]
          .map(([l, v, f]) => `<div class="card tight stat flat" style="background:var(--input)"><div class="lbl">${l}</div><div class="val num" style="font-size:1.3rem">${f ? naira(v) : v}</div></div>`).join('')}</div>`;
      $('#pager', root).innerHTML = '';
      return;
    }
    list = list.filter((s) => tab === 'all' || (tab === 'credit' && s.status === 'completed' && N(s.balance_due) > 0) || (tab === 'layaway' && s.status === 'layaway')
      || (tab === 'returned' && N(s.refunded_total) > 0) || (tab === 'voided' && s.status === 'voided'));
    const pages = Math.max(1, Math.ceil(list.length / PER)); page = Math.min(page, pages - 1);
    const shown = list.slice(page * PER, page * PER + PER);
    body.innerHTML = shown.length ? `<div class="table-wrap"><table class="t responsive"><thead><tr>
        <th>Receipt</th><th>Customer</th><th class="hide-sm">Date</th><th class="hide-sm">Paid by</th><th class="num">Total</th><th>Status</th></tr></thead><tbody>
      ${shown.map((s) => `<tr class="click" data-k="${s.key || s.id}">
        <td><b>${esc(s.receipt_no)}</b><div class="tiny muted">${esc(s.cashier_name || '')}</div></td>
        <td>${esc(s.customer_name || 'Walk-in')}</td>
        <td class="hide-sm small">${fmtDateTime(s.timestamp)}</td>
        <td class="hide-sm small">${esc(s.methods ? s.methods.split(',').map((m) => METHOD[m]).join(', ') : [...new Set((s.payments || []).filter((p) => N(p.amount) > 0).map((p) => METHOD[p.method]))].join(', ') || (N(s.balance_due) ? 'Credit' : ''))}</td>
        <td class="num"><b>${naira(s.total)}</b></td>
        <td>${statusPill(s)}</td></tr>`).join('')}</tbody></table></div>`
      : emptyState('receipt', 'No sales here', 'Change the dates or filter.');
    $('#pager', root).innerHTML = pages > 1 ? `<button class="icon-btn" data-p="-1" ${page ? '' : 'disabled'}>‹</button>
      ${Array.from({ length: pages }, (_, i) => i).filter((i) => Math.abs(i - page) < 3 || i === 0 || i === pages - 1).map((i) => `<button class="btn sm ${i === page ? 'primary' : 'ghost'}" data-pg="${i}">${i + 1}</button>`).join('')}
      <button class="icon-btn" data-p="1" ${page < pages - 1 ? '' : 'disabled'}>›</button>` : '';
    root._list = list;
  }

  $('#tabs', root).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; tab = b.dataset.t; page = 0; $$('#tabs button', root).forEach((x) => x.classList.toggle('on', x === b)); draw(); };
  $('#q', root).oninput = debounce((e) => { q = e.target.value; page = 0; draw(); }, 150);
  $('#from', root).onchange = (e) => { from = e.target.value; page = 0; draw(); };
  $('#to', root).onchange = (e) => { to = e.target.value; page = 0; draw(); };
  $('#pager', root).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; page = b.dataset.pg != null ? Number(b.dataset.pg) : page + Number(b.dataset.p); draw(); };
  $('#body', root).onclick = (e) => {
    const tr = e.target.closest('tr[data-k]'); if (!tr) return;
    const s = (root._list || []).find((x) => String(x.key || x.id) === tr.dataset.k);
    if (s) openSale(s);
  };
  $('#exp', root).onclick = () => downloadCSV(`mtech-sales-${from}-to-${to}.csv`, [['Receipt', 'Date', 'Customer', 'Cashier', 'Status', 'Subtotal', 'Discount', 'Total', 'Paid', 'Owed', 'Returned'],
    ...(root._list || []).map((s) => [s.receipt_no, fmtDateTime(s.timestamp), s.customer_name, s.cashier_name, s.status, N(s.subtotal), N(s.discount_total), N(s.total), N(s.paid), N(s.balance_due), N(s.refunded_total)])]);
  await draw();
  const off = on((w) => { if (w === 'data' || w === 'branch') { remote = null; draw(); } });
  return () => off();
}

export function statusPill(s) {
  if (s.pending) return '<span class="pill warn">not sent yet</span>';
  if (s.status === 'voided') return '<span class="pill grey">cancelled</span>';
  if (s.status === 'layaway') return `<span class="pill info">layaway · ${naira(s.balance_due)} left</span>`;
  if (N(s.balance_due) > 0) return `<span class="pill bad">owes ${naira(s.balance_due)}</span>`;
  if (N(s.refunded_total) > 0) return '<span class="pill warn">part returned</span>';
  return '<span class="pill ok">paid</span>';
}

export async function openSale(s0) {
  let s = s0;
  if (s.id && !s.pending) { try { s = (await get(`/sales/${s.id}`)).sale; } catch { /* offline: use device copy */ } }
  const cust = s.customer_id ? findCustomer(s.customer_id) : null;
  const live = s.id && !s.pending;
  const canReturn = live && s.status === 'completed' && (isManager() || setting('sales').cashierCanReturn);
  const canEdit = live && isManager() && s.status === 'completed' && !N(s.refunded_total);
  const hasHistory = live && (N(s.edit_count) > 0 || N(s.refunded_total) > 0 || s.status === 'voided');
  modal({
    title: `${esc(s.receipt_no)} ${statusPill(s)}${N(s.edit_count) ? ` <span class="pill info">edited${N(s.edit_count) > 1 ? ' ×' + s.edit_count : ''}</span>` : ''}`, size: 'wide',
    body: `<div class="row wrap small muted" style="margin-bottom:12px">${fmtDateTime(s.timestamp)} · ${esc(s.cashier_name || '')} · ${esc(s.customer_name || 'Walk-in')} ${s.price_level === 'wholesale' ? '<span class="pill gold">wholesale</span>' : ''}</div>
      <div class="table-wrap"><table class="t"><thead><tr><th>Item</th><th class="num">Price</th><th class="num">Qty</th><th class="num">Total</th></tr></thead><tbody>
        ${(s.lines || []).map((l) => `<tr><td>${esc(l.name)}${N(l.returned_qty) ? ` <span class="pill warn">${l.returned_qty} returned</span>` : ''}${N(l.discount) ? ` <span class="pill bad">−${naira(l.discount)}</span>` : ''}</td><td class="num">${naira(l.unit_price)}</td><td class="num">${l.qty}</td><td class="num">${naira(l.line_total)}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="grid g2" style="margin-top:14px">
        <div class="card tight flat" style="background:var(--input)"><b class="small">Payments</b>
          ${(s.payments || []).map((p) => `<div class="row between small"><span>${METHOD[p.method]} ${p.kind === 'refund' ? '(refund)' : p.kind === 'debt' ? '(debt payment)' : p.kind === 'deposit' ? '(deposit)' : ''}${p.reference ? ` · ${esc(p.reference)}` : ''}</span><b class="num" style="color:${N(p.amount) < 0 ? 'var(--bad)' : ''}">${naira(p.amount)}</b></div>`).join('') || '<div class="small muted">None — full credit</div>'}
          ${N(s.change_given) ? `<div class="row between small"><span>Change given</span><b>${naira(s.change_given)}</b></div>` : ''}</div>
        <div class="card tight flat" style="background:var(--input)">
          ${N(s.discount_total) ? `<div class="row between small"><span>Subtotal</span><span>${naira(s.subtotal)}</span></div><div class="row between small"><span>Discount</span><span>−${naira(s.discount_total)}</span></div>` : ''}
          <div class="row between"><b>Total</b><b class="num">${naira(s.total)}</b></div>
          ${N(s.refunded_total) ? `<div class="row between small"><span>Returned</span><span>−${naira(s.refunded_total)}</span></div>` : ''}
          ${N(s.balance_due) ? `<div class="row between" style="color:var(--bad)"><b>Still owed</b><b class="num">${naira(s.balance_due)}</b></div>` : ''}
          ${s.void_reason ? `<div class="small" style="color:var(--bad);margin-top:6px">Cancelled: ${esc(s.void_reason)}</div>` : ''}
          ${s.note ? `<div class="small muted" style="margin-top:6px">Note: ${esc(s.note)}</div>` : ''}</div>
      </div>`,
    foot: `<button class="btn" id="s-rc">${icon('print')}Receipt</button><button class="btn" id="s-inv">${icon('fileText')}A4 invoice</button><button class="btn" id="s-wa">${icon('whatsapp')}WhatsApp</button>
      ${s.status === 'layaway' && s.id ? `<button class="btn gold" id="s-lay">${icon('coins')}Take payment</button>` : ''}
      ${hasHistory ? `<button class="btn" id="s-his">${icon('history')}History</button>` : ''}
      ${canReturn ? `<button class="btn" id="s-ret">${icon('undo')}Return</button><button class="btn" id="s-swap">${icon('swap')}Swap faulty</button>` : ''}
      ${canEdit ? `<button class="btn primary" id="s-edit">${icon('edit')}Edit invoice</button>` : ''}
      ${isManager() && live && s.status !== 'voided' && !N(s.refunded_total) ? `<button class="btn danger" id="s-void">${icon('ban')}Cancel sale</button>` : ''}
      ${!live && s.pending ? '<span class="small muted">Not sent yet — edit and returns open once it reaches the server</span>' : ''}`,
    onOpen: (m, close) => {
      m.querySelector('#s-rc').onclick = () => printReceipt(s);
      m.querySelector('#s-inv').onclick = () => printInvoice(s, cust);
      m.querySelector('#s-wa').onclick = () => shareWhatsApp(cust ? cust.phone : s.customer_phone, receiptText(s));
      const lay = m.querySelector('#s-lay'); if (lay) lay.onclick = () => { close(); layawayPay(s); };
      const on = (id, fn) => { const b = m.querySelector(id); if (b) b.onclick = () => { close(); setTimeout(fn, 50); }; };
      on('#s-ret', () => returnDialog(s));
      on('#s-swap', () => replaceDialog(s));
      on('#s-edit', () => editInvoice(s));
      on('#s-void', () => cancelDialog(s));
      const hi = m.querySelector('#s-his'); if (hi) hi.onclick = () => historyDialog(s);
    },
  });
}

function layawayPay(s) {
  modal({
    title: 'Layaway payment',
    body: `<div class="due-box credit" style="margin-bottom:12px">Left to pay <span class="num">${naira(s.balance_due)}</span></div>
      <label class="field"><span>Amount (₦)</span><input class="input big" id="l-a" type="number" value="${N(s.balance_due)}"></label>
      <label class="field" style="margin-top:10px"><span>Method</span><select class="input" id="l-m"><option value="cash">Cash</option><option value="transfer">Transfer</option><option value="pos">POS</option></select></label>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn gold" id="l-ok">Save</button>',
    onOpen: (m, close) => {
      m.querySelector('#l-ok').onclick = async () => {
        try {
          const r = await sendOrQueue('POST', `/sales/${s.id}/pay`, { amount: N(m.querySelector('#l-a').value), method: m.querySelector('#l-m').value }, { label: `Payment on ${s.receipt_no}` });
          if (r.queued) { toast('Payment saved on this device — sent when the internet is back', 'ok'); close(); return; }
          await refresh(); toast(r.sale.status === 'completed' ? 'Fully paid — hand over the goods!' : 'Payment saved', 'ok'); close();
        } catch (e) { toast(e.message, 'bad'); }
      };
    },
  });
}
