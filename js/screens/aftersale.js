// AFTER THE SALE — edit an invoice (change / add / remove items, exchange), return items (back to stock or faulty),
// swap a faulty item under warranty, cancel a sale, see the invoice history, print a return slip.
import { icon } from '../icons.js';
import { $, esc, naira, N, toast, modal, fmtDateTime, fmtDate } from '../util.js';
import { S, productList, findCustomer, post, get, refresh, isManager, setting, sellPriceOf, qtyOf, sendOrQueue } from '../store.js';
import { printReport } from '../print.js';
import { pickCustomer } from './customers.js';

const METHOD = { cash: 'Cash', transfer: 'Transfer', pos: 'POS', other: 'Other', credit: 'Added to their debt', account: 'Put on their account' };
const RETURN_REASONS = ['Faulty / not working', 'Wrong item or model', 'Customer changed mind', 'Damaged on arrival', 'Other'];
const EDIT_REASONS = ['Customer added more items', 'Exchange for another item', 'Item came back', 'Wrong price entered', 'Wrong quantity entered', 'Wrong customer', 'Other'];
const reasonSelect = (id, list) => `<select class="input" id="${id}">${list.map((r) => `<option>${r}</option>`).join('')}</select>`;

// ======================= EDIT INVOICE =======================
export function editInvoice(s) {
  let customer = s.customer_id ? (findCustomer(s.customer_id) || { id: s.customer_id, name: s.customer_name, phone: s.customer_phone }) : null;
  const orig = Object.fromEntries((s.lines || []).map((l) => [l.id, l]));
  const lines = (s.lines || []).map((l) => ({ id: l.id, productId: l.product_id, name: l.name, qty: Number(l.qty), unitPrice: N(l.unit_price), discount: N(l.discount), faulty: false }));
  const lineDisc0 = (s.lines || []).reduce((a, l) => a + N(l.discount), 0);
  let invDiscount = Math.max(0, N(s.discount_total) - lineDisc0);
  const priceOf = (p) => (s.price_level === 'wholesale' && N(p.wholesale_price) > 0 ? N(p.wholesale_price) : (sellPriceOf(p.id) || N(p.retail_price)));

  modal({
    title: `Edit invoice ${esc(s.receipt_no)}`, size: 'wide',
    body: `<p class="small muted" style="margin-top:0">Change quantities or prices, remove items, or add new ones (also for an exchange). Stock and the customer's balance update by themselves, and the change is kept in the invoice history.</p>
      <div class="row wrap" style="gap:8px;margin-bottom:12px"><span class="small muted">Customer:</span><b id="e-cust"></b><button class="btn sm" id="e-cust-ch">${icon('user')}Change</button></div>
      <div class="table-wrap"><table class="t"><thead><tr><th>Item</th><th class="num">Price</th><th class="num">Qty</th><th class="num">Total</th><th></th></tr></thead><tbody id="e-lines"></tbody></table></div>
      <div style="position:relative;margin-top:10px"><label class="search">${icon('plus')}<input id="e-q" placeholder="Add an item — type its name or model…" autocomplete="off"></label>
        <div class="list card tight hide" id="e-drop" style="position:absolute;left:0;right:0;z-index:5;max-height:260px;overflow:auto;margin-top:4px"></div></div>
      <div class="form-grid" style="margin-top:14px">
        <label class="field"><span>Discount on the whole invoice (₦)</span><input class="input" id="e-disc" type="number" min="0" value="${invDiscount || ''}"></label>
        <label class="field"><span>Why is it being changed?</span>${reasonSelect('e-why', EDIT_REASONS)}</label>
        <label class="field full"><span>Note (optional)</span><input class="input" id="e-note" value="${esc(s.note || '')}"></label>
      </div>
      <div class="card tight flat" style="background:var(--input);margin-top:14px" id="e-sum"></div>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="e-ok">Save changes</button>',
    onOpen: (m, close) => {
      const g = (q) => m.querySelector(q);
      const drawCust = () => { g('#e-cust').textContent = customer ? customer.name : 'Walk-in'; };
      const newTotal = () => Math.max(0, lines.filter((l) => !l.removed).reduce((a, l) => a + l.unitPrice * l.qty - l.discount, 0) - invDiscount);
      const backQty = (l) => (l.id && orig[l.id] ? Math.max(0, Number(orig[l.id].qty) - (l.removed ? 0 : l.qty)) : 0);

      function drawLines() {
        g('#e-lines').innerHTML = lines.map((l, i) => {
          const back = backQty(l); const isNew = !l.id;
          if (l.removed) {
            return `<tr data-i="${i}" style="opacity:.6"><td><s>${esc(l.name)}</s> <span class="pill bad">removed</span>
              ${l.productId ? `<label class="check tiny" style="margin-top:4px"><input type="checkbox" data-f="faulty" ${l.faulty ? 'checked' : ''}> ${back} came back faulty (not back to stock)</label>` : ''}</td>
              <td></td><td></td><td></td><td class="num"><button class="btn sm" data-undo>${icon('undo')}</button></td></tr>`;
          }
          return `<tr data-i="${i}"><td><b class="small">${esc(l.name)}</b> ${isNew ? '<span class="pill ok">new</span>' : ''}
              ${back > 0 && l.productId ? `<label class="check tiny" style="margin-top:4px"><input type="checkbox" data-f="faulty" ${l.faulty ? 'checked' : ''}> ${back} coming back are faulty</label>` : ''}</td>
            <td class="num"><input class="input" data-f="price" type="number" min="0" value="${l.unitPrice}" style="width:110px;text-align:right"></td>
            <td class="num"><div class="qty" style="display:inline-flex"><button data-d>−</button><input data-f="qty" value="${l.qty}" inputmode="numeric"><button data-u>+</button></div></td>
            <td class="num"><b>${naira(l.unitPrice * l.qty - l.discount)}</b></td>
            <td class="num"><button class="btn sm" data-del title="Remove">${icon('trash')}</button></td></tr>`;
        }).join('');
        drawSum();
      }
      function drawSum() {
        const diff = Math.round(newTotal() - N(s.total));
        const owed = N(s.balance_due);
        let h = `<div class="row between small"><span>Old total</span><span class="num">${naira(s.total)}</span></div>
          <div class="row between"><b>New total</b><b class="num">${naira(newTotal())}</b></div>`;
        if (diff > 0) {
          h += `<div class="row between" style="color:var(--bad);margin-top:6px"><b>Customer pays ${naira(diff)} more</b></div>
            <label class="field" style="margin-top:8px"><span>How do they pay the difference?</span><select class="input" id="e-settle">
              <option value="cash">Cash</option><option value="transfer">Transfer</option><option value="pos">POS</option>
              ${customer ? '<option value="credit">Add to their debt</option>' : ''}</select></label>`;
        } else if (diff < 0) {
          const cut = Math.min(owed, -diff); const give = -diff - cut;
          h += `<div class="row between" style="color:var(--ok);margin-top:6px"><b>${naira(-diff)} less</b></div>
            ${cut ? `<div class="small muted">${naira(cut)} comes off what they still owe on this invoice.</div>` : ''}
            ${give ? `<label class="field" style="margin-top:8px"><span>Give back ${naira(give)} by</span><select class="input" id="e-refund">
              <option value="cash">Cash</option><option value="transfer">Transfer</option><option value="pos">POS</option>
              ${customer ? '<option value="account">Keep it on their account (store credit)</option>' : ''}</select></label>` : ''}`;
        } else h += '<div class="small muted" style="margin-top:6px">Same total — no money changes hands.</div>';
        const back = lines.reduce((a, l) => a + (l.productId ? backQty(l) : 0), 0);
        const faulty = lines.reduce((a, l) => a + (l.productId && l.faulty ? backQty(l) : 0), 0);
        if (back) h += `<div class="small" style="margin-top:8px">${icon('box')} ${back - faulty} back to stock${faulty ? ` · <b style="color:var(--bad)">${faulty} to the faulty list</b>` : ''}</div>`;
        g('#e-sum').innerHTML = h;
      }

      g('#e-lines').onclick = (e) => {
        const tr = e.target.closest('tr[data-i]'); if (!tr) return; const l = lines[Number(tr.dataset.i)];
        if (e.target.closest('[data-u]')) l.qty += 1;
        else if (e.target.closest('[data-d]')) l.qty = Math.max(1, l.qty - 1);
        else if (e.target.closest('[data-del]')) { if (l.id) l.removed = true; else lines.splice(Number(tr.dataset.i), 1); }
        else if (e.target.closest('[data-undo]')) l.removed = false;
        else return;
        drawLines();
      };
      g('#e-lines').onchange = (e) => {
        const tr = e.target.closest('tr[data-i]'); if (!tr) return; const l = lines[Number(tr.dataset.i)]; const f = e.target.dataset.f;
        if (f === 'price') l.unitPrice = Math.max(0, N(e.target.value));
        if (f === 'qty') l.qty = Math.max(1, Math.round(N(e.target.value)) || 1);
        if (f === 'faulty') l.faulty = e.target.checked;
        drawLines();
      };
      g('#e-disc').oninput = (e) => { invDiscount = Math.max(0, N(e.target.value)); drawSum(); };
      g('#e-cust-ch').onclick = async () => { const c = await pickCustomer({ allowNew: true }); if (c) { customer = c; drawCust(); drawSum(); } };

      // add an item
      const drop = g('#e-drop'); let hits = [];
      g('#e-q').oninput = () => {
        const w = g('#e-q').value.toLowerCase().split(/\s+/).filter(Boolean);
        if (!w.length) { drop.classList.add('hide'); return; }
        hits = productList().filter((p) => p.active !== false && w.every((t) => `${p.name} ${p.brand} ${p.compatibility} ${p.sku} ${p.barcode}`.toLowerCase().includes(t))).slice(0, 12);
        drop.innerHTML = hits.map((p, i) => `<div class="li click" data-h="${i}"><div class="grow"><b class="small">${esc(p.name)}</b><div class="tiny muted">${qtyOf(p.id)} in stock</div></div><b class="num small">${naira(priceOf(p))}</b></div>`).join('') || '<div class="small muted" style="padding:8px">No item found</div>';
        drop.classList.remove('hide');
      };
      drop.onclick = (e) => {
        const li = e.target.closest('[data-h]'); if (!li) return; const p = hits[Number(li.dataset.h)];
        const same = lines.find((l) => !l.removed && l.productId === p.id);
        if (same) same.qty += 1; else lines.push({ id: null, productId: p.id, name: p.name, qty: 1, unitPrice: priceOf(p), discount: 0 });
        g('#e-q').value = ''; drop.classList.add('hide'); drawLines();
      };

      g('#e-ok').onclick = async () => {
        const keep = lines.filter((l) => !l.removed);
        if (!keep.length) return toast('An invoice needs at least one item. To undo the whole sale use Cancel sale.', 'bad');
        const diff = Math.round(newTotal() - N(s.total));
        const changed = diff || keep.length !== (s.lines || []).length || lines.some((l) => l.removed || !l.id || l.qty !== Number(orig[l.id]?.qty) || l.unitPrice !== N(orig[l.id]?.unit_price))
          || (customer ? customer.id : null) !== (s.customer_id || null) || g('#e-note').value !== (s.note || '') || invDiscount !== Math.max(0, N(s.discount_total) - lineDisc0);
        if (!changed) return toast('Nothing was changed', 'bad');
        const faulty = lines.filter((l) => l.productId && l.faulty && backQty(l) > 0).map((l) => ({ productId: l.productId, qty: backQty(l) }));
        const body = {
          clientId: 'ed' + Date.now(), reason: g('#e-why').value, note: g('#e-note').value, discount: invDiscount,
          customerId: customer ? customer.id : null,
          lines: keep.map((l) => ({ id: l.id || undefined, productId: l.productId, name: l.name, qty: l.qty, unitPrice: l.unitPrice, discount: l.discount })),
          faulty,
        };
        if (diff > 0) body.settle = { method: g('#e-settle').value };
        const rf = g('#e-refund'); if (diff < 0 && rf) body.refund = { method: rf.value };
        const btn = g('#e-ok'); btn.disabled = true; btn.textContent = 'Saving…';
        try {
          const r = await post(`/sales/${s.id}/edit`, body);
          await refresh(); close();
          toast(r.difference > 0 ? `Invoice updated — collected ${naira(r.difference)}` : r.difference < 0 ? `Invoice updated — ${naira(-r.difference)} given back / taken off` : 'Invoice updated', 'ok');
          const { openSale } = await import('./sales.js'); openSale(r.sale);
        } catch (e) { toast(e.message, 'bad'); btn.disabled = false; btn.textContent = 'Save changes'; }
      };
      drawCust(); drawLines();
    },
  });
}

// ======================= RETURN ITEMS =======================
export function returnDialog(s) {
  const lines = (s.lines || []).filter((l) => l.qty - N(l.returned_qty) > 0);
  const days = N(setting('sales').returnDays);
  const age = Math.floor((Date.now() - new Date(s.timestamp).getTime()) / 86400000);
  modal({
    title: `Return from ${esc(s.receipt_no)}`, size: 'wide',
    body: `${days && age > days ? `<div class="card tight flat small" style="background:var(--bad-bg, #fde8e8);color:var(--bad);margin-bottom:10px">${icon('alert')} This sale is ${age} days old — your return limit is ${days} days.${isManager() ? ' As a manager you can still go ahead.' : ''}</div>` : ''}
      <div class="table-wrap"><table class="t"><thead><tr><th>Item</th><th class="num">Bought</th><th class="num">Return</th><th>Condition</th><th class="num">Refund</th></tr></thead><tbody>
      ${lines.map((l) => `<tr data-id="${l.id}"><td>${esc(l.name)}</td><td class="num">${l.qty - N(l.returned_qty)}</td>
        <td class="num"><div class="qty" style="display:inline-flex"><button data-d>−</button><input data-q value="0" inputmode="numeric"><button data-u>+</button></div></td>
        <td><div class="tabs sm" data-cond><button data-c="stock" class="on">Good → stock</button><button data-c="faulty">Faulty</button></div></td>
        <td class="num" data-amt>₦0</td></tr>`).join('')}</tbody></table></div>
      <div class="form-grid" style="margin-top:14px">
        <label class="field"><span>Reason</span>${reasonSelect('r-why', RETURN_REASONS)}</label>
        <label class="field"><span>Refund how?</span><select class="input" id="r-m">
          <option value="cash">Cash</option><option value="transfer">Transfer</option><option value="pos">POS</option>
          ${s.customer_id ? '<option value="account">Take off their debt / keep on their account</option>' : ''}</select></label>
        <label class="field full"><span>Note (optional)</span><input class="input" id="r-note" placeholder="e.g. touch not working"></label></div>
      <div class="due-box change" style="margin-top:12px">Refund <span class="num" id="r-tot">₦0</span></div>
      ${N(s.balance_due) > 0 ? `<p class="small muted">This sale still has ${naira(s.balance_due)} unpaid — the return clears that first.</p>` : ''}
      <p class="small muted">Faulty items do not go back into stock; they go to <b>Faulty items</b> so you can send them back to the supplier. If the customer wants a working one instead of money, use <b>Swap faulty</b>.</p>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="r-ok">Process return</button>',
    onOpen: (m, close) => {
      const recalc = () => {
        let t = 0;
        m.querySelectorAll('tr[data-id]').forEach((tr) => {
          const l = lines.find((x) => String(x.id) === tr.dataset.id); const q = Math.min(Math.max(0, Math.round(N(tr.querySelector('[data-q]').value))), l.qty - N(l.returned_qty));
          tr.querySelector('[data-q]').value = q; const a = (N(l.line_total) / l.qty) * q; t += a; tr.querySelector('[data-amt]').textContent = naira(a);
        });
        m.querySelector('#r-tot').textContent = naira(t);
      };
      m.onclick = (e) => {
        const c = e.target.closest('[data-cond] button');
        if (c) { c.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === c)); return; }
        const tr = e.target.closest('tr[data-id]'); if (!tr) return; const inp = tr.querySelector('[data-q]');
        if (e.target.closest('[data-u]')) inp.value = N(inp.value) + 1; if (e.target.closest('[data-d]')) inp.value = Math.max(0, N(inp.value) - 1);
        recalc();
      };
      m.oninput = recalc;
      m.querySelector('#r-why').onchange = (e) => { // faulty reason → mark rows faulty by default
        const f = /faulty|damaged/i.test(e.target.value);
        m.querySelectorAll('[data-cond]').forEach((t) => t.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.c === (f ? 'faulty' : 'stock'))));
      };
      m.querySelector('#r-why').onchange({ target: m.querySelector('#r-why') });
      m.querySelector('#r-ok').onclick = async () => {
        const rl = [...m.querySelectorAll('tr[data-id]')].map((tr) => ({ saleLineId: Number(tr.dataset.id), qty: N(tr.querySelector('[data-q]').value), toStock: tr.querySelector('[data-cond] .on').dataset.c === 'stock' })).filter((x) => x.qty > 0);
        if (!rl.length) return toast('Choose what is being returned', 'bad');
        const reason = [m.querySelector('#r-why').value, m.querySelector('#r-note').value].filter(Boolean).join(' — ');
        const method = m.querySelector('#r-m').value;
        const btn = m.querySelector('#r-ok'); btn.disabled = true;
        try {
          const items = rl.map((x) => { const l = lines.find((y) => y.id === x.saleLineId); return { name: l.name, qty: x.qty, amount: (N(l.line_total) / l.qty) * x.qty, toStock: x.toStock, productId: l.product_id }; });
          const r = await sendOrQueue('POST', `/sales/${s.id}/returns`, { lines: rl, refundMethod: method, reason }, { label: `Return on ${s.receipt_no}`,
            local: { stock: items.filter((x) => x.toStock && x.productId).map((x) => ({ productId: x.productId, locationId: s.location_id, change: x.qty })) } });
          const amount = r.queued ? items.reduce((a, x) => a + x.amount, 0) : r.amount;
          if (!r.queued) await refresh();
          close(); toast(r.queued ? `Return of ${naira(amount)} saved on this device — sent when the internet is back` : `Return done — ${naira(amount)}`, 'ok');
          returnDone(s, { items, amount, method, reason });
        } catch (e) { toast(e.message, 'bad'); btn.disabled = false; }
      };
    },
  });
}

function returnDone(s, ret) {
  modal({
    title: 'Return done',
    body: `<div class="due-box change">Refund <span class="num">${naira(ret.amount)}</span></div><p class="small muted" style="text-align:center">${esc(METHOD[ret.method] || ret.method)}</p>`,
    foot: `<button class="btn" data-close>Close</button><button class="btn primary" id="rd-p">${icon('print')}Print return slip</button>`,
    onOpen: (m) => { m.querySelector('#rd-p').onclick = () => printReturnSlip(s, ret); },
  });
}

export function printReturnSlip(s, ret) {
  printReport({
    title: 'Return slip', sub: `For invoice ${s.receipt_no} · ${fmtDate(s.timestamp)}`, right: `${fmtDateTime(new Date())}<br>${esc(s.customer_name || 'Walk-in')}`,
    html: `<table><thead><tr><th>Item</th><th class="r">Qty</th><th>Condition</th><th class="r">Amount</th></tr></thead><tbody>
      ${ret.items.map((i) => `<tr><td>${esc(i.name)}</td><td class="r">${i.qty}</td><td>${i.toStock ? 'Good — back to stock' : 'Faulty'}</td><td class="r">${naira(i.amount)}</td></tr>`).join('')}
      <tr class="gt"><td colspan="3">REFUND (${esc(METHOD[ret.method] || ret.method)})</td><td class="r">${naira(ret.amount)}</td></tr></tbody></table>
      <p>Reason: ${esc(ret.reason || '—')}</p>
      <p style="margin-top:30px">Customer signature: ______________________ &nbsp;&nbsp; Staff: ${esc(S.user.name)}</p>`,
  });
}

// ======================= SWAP A FAULTY ITEM (warranty) =======================
export function replaceDialog(s) {
  const lines = (s.lines || []).filter((l) => l.product_id && l.qty - N(l.returned_qty) > 0);
  if (!lines.length) return toast('There is no stock item on this invoice to swap', 'bad');
  modal({
    title: `Swap faulty item — ${esc(s.receipt_no)}`,
    body: `<p class="small muted" style="margin-top:0">The customer brings back a faulty item and takes a working one of the same item. No money changes hands. One leaves your stock and the faulty one goes to <b>Faulty items</b>.</p>
      <div class="list">${lines.map((l) => `<div class="li" data-id="${l.id}"><div class="grow"><b class="small">${esc(l.name)}</b><div class="tiny muted">${l.qty - N(l.returned_qty)} on this invoice · ${qtyOf(l.product_id)} in stock</div></div>
        <div class="qty" style="display:inline-flex"><button data-d>−</button><input data-q value="0" inputmode="numeric"><button data-u>+</button></div></div>`).join('')}</div>
      <label class="field" style="margin-top:12px"><span>What is wrong with it?</span><input class="input" id="x-why" placeholder="e.g. no display, touch not working"></label>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="x-ok">${icon('swap')}Swap</button>`,
    onOpen: (m, close) => {
      m.onclick = (e) => {
        const li = e.target.closest('.li[data-id]'); if (!li) return; const inp = li.querySelector('[data-q]'); const l = lines.find((x) => String(x.id) === li.dataset.id);
        if (e.target.closest('[data-u]')) inp.value = Math.min(l.qty - N(l.returned_qty), N(inp.value) + 1);
        if (e.target.closest('[data-d]')) inp.value = Math.max(0, N(inp.value) - 1);
      };
      m.querySelector('#x-ok').onclick = async () => {
        const sel = [...m.querySelectorAll('.li[data-id]')].map((li) => ({ saleLineId: Number(li.dataset.id), qty: N(li.querySelector('[data-q]').value) })).filter((x) => x.qty > 0);
        if (!sel.length) return toast('Choose the faulty item and how many', 'bad');
        try {
          await post(`/sales/${s.id}/replace`, { clientId: 'rp' + Date.now(), lines: sel, reason: m.querySelector('#x-why').value || 'Faulty' });
          await refresh(); close(); toast('Swapped — the faulty one is on the Faulty items list', 'ok');
        } catch (e) { toast(e.message, 'bad'); }
      };
    },
  });
}

// ======================= CANCEL A SALE =======================
export function cancelDialog(s, after) {
  modal({
    title: `Cancel sale ${esc(s.receipt_no)}`,
    body: `<p class="small" style="margin-top:0">Everything goes back to stock and the money that was paid is refunded. ${N(s.balance_due) ? `Their debt of ${naira(s.balance_due)} on this sale is removed.` : ''} This cannot be undone.</p>
      <label class="field"><span>Why?</span>${reasonSelect('v-why', ['Entered by mistake', 'Customer did not take the goods', 'Duplicate sale', 'Other'])}</label>
      <label class="field" style="margin-top:10px"><span>Note (optional)</span><input class="input" id="v-note"></label>`,
    foot: '<button class="btn" data-close>Keep the sale</button><button class="btn danger" id="v-ok">Cancel sale</button>',
    onOpen: (m, close) => {
      m.querySelector('#v-ok').onclick = async () => {
        const reason = [m.querySelector('#v-why').value, m.querySelector('#v-note').value].filter(Boolean).join(' — ');
        try {
          const r = await sendOrQueue('POST', `/sales/${s.id}/void`, { reason }, { label: `Cancel ${s.receipt_no}`, local: { stock: (s.lines || []).filter((l) => l.product_id).map((l) => ({ productId: l.product_id, locationId: s.location_id, change: N(l.qty) })) } });
          if (!r.queued) await refresh();
          toast(r.queued ? 'Cancel saved on this device — sent when the internet is back' : 'Sale cancelled', 'ok'); close(); if (after) after();
        } catch (e) { toast(e.message, 'bad'); }
      };
    },
  });
}

// ======================= INVOICE HISTORY =======================
export async function historyDialog(s) {
  let h;
  try { h = await get(`/sales/${s.id}/history`); } catch (e) { return toast(e.message, 'bad'); }
  const ev = [
    ...h.edits.map((e) => ({ t: e.timestamp, html: e.kind === 'replace'
      ? `<b>${icon('swap')} Faulty item swapped</b><div class="small">${(e.after?.swapped || []).map((x) => `${x.qty} × ${esc(x.name)}`).join(', ')} — ${esc(e.reason)}</div>`
      : `<b>${icon('edit')} Invoice edited</b> <span class="small muted">— ${esc(e.reason)}</span>
        <div class="small">Total ${naira(e.before?.total)} → <b>${naira(e.after?.total)}</b>${N(e.difference) ? ` · ${N(e.difference) > 0 ? (e.settle_method === 'credit' ? 'added' : 'collected') : 'given back / taken off'} ${naira(Math.abs(N(e.difference)))}${e.settle_method ? ` (${esc(METHOD[e.settle_method] || e.settle_method)})` : ''}` : ''}</div>
        <div class="tiny muted">Before: ${(e.before?.lines || []).map((l) => `${l.qty}× ${esc(l.name)} @ ${naira(l.price)}`).join(', ')}</div>
        <div class="tiny muted">After: ${(e.after?.lines || []).map((l) => `${l.qty}× ${esc(l.name)} @ ${naira(l.price)}`).join(', ')}</div>`, who: e.user_name })),
    ...h.returns.map((r) => ({ t: r.timestamp, html: `<b>${icon('undo')} Return ${esc(r.return_no)}</b> — ${naira(r.amount)} (${esc(METHOD[r.refund_method] || r.refund_method)})
        <div class="small">${(r.lines || []).map((l) => `${l.qty} × ${esc(l.name)}${l.to_stock ? '' : ' <span class="pill bad">faulty</span>'}`).join(', ')}</div><div class="tiny muted">${esc(r.reason || '')}</div>`, who: r.user_name })),
  ].sort((a, b) => new Date(a.t) - new Date(b.t));
  modal({
    title: `History — ${esc(s.receipt_no)}`,
    body: `<div class="list"><div class="li"><div class="grow"><b>${icon('receipt')} Sold</b><div class="tiny muted">${fmtDateTime(s.timestamp)} · ${esc(s.cashier_name || '')}</div></div></div>
      ${ev.map((e) => `<div class="li" style="align-items:flex-start"><div class="grow">${e.html}<div class="tiny muted">${fmtDateTime(e.t)} · ${esc(e.who || '')}</div></div></div>`).join('') || ''}
      ${s.status === 'voided' ? `<div class="li"><div class="grow"><b style="color:var(--bad)">${icon('ban')} Cancelled</b><div class="small">${esc(s.void_reason)}</div></div></div>` : ''}</div>
      ${!ev.length ? '<p class="small muted">No changes since the sale.</p>' : ''}`,
    foot: '<button class="btn" data-close>Close</button>',
  });
}
