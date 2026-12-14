// TILL & EXPENSES — open the day with a float, record expenses, end-of-day count (Z report)
import { icon } from '../icons.js';
import { $, $$, esc, naira, N, toast, modal, emptyState, fmtDateTime, fmtTime, fmtDate, animateCounts, compressImage, isoDate, waLink, offlineNote } from '../util.js';
import { printReport } from '../print.js';
import { openExternal } from '../native.js';
import { S, isManager, get, post, del, recordExpense, branchName, sendOrQueue, getCached } from '../store.js';
import { nativePrint } from '../native.js';

const CATS = ['Transport', 'Food', 'Electricity / fuel', 'Rent', 'Salary / wages', 'Repairs', 'Packaging', 'Data / airtime', 'Other'];

export async function render(root) {
  root.innerHTML = `<div class="grid" style="grid-template-columns:minmax(0,1.3fr) minmax(0,1fr)" id="g">
    <div class="card" id="till"><div class="skel" style="height:200px"></div></div>
    <div class="card"><div class="card-head"><h3>Money out</h3><button class="btn sm gold" id="add-exp" style="margin-left:auto">${icon('plus')}Add</button></div>
      <div class="row wrap" style="margin:-4px 0 10px;gap:6px"><button class="btn sm" data-new="expense">Expense</button><button class="btn sm" data-new="boss">Boss request</button><button class="btn sm primary" data-new="remittance">${icon('coins')}Paid to boss</button></div><div id="exp"></div></div>
  </div>
  <div class="card" style="margin-top:16px"><div class="card-head"><h3>Daily money report</h3><input type="date" class="input" id="d-date" style="width:auto;margin-left:auto" value="${isoDate(new Date())}"></div><div id="daily"></div></div>
  ${isManager() ? '<div class="card" style="margin-top:16px"><div class="card-head"><h3>Past days (till)</h3></div><div id="hist"></div></div>' : ''}`;
  if (window.innerWidth <= 980) $('#g', root).style.gridTemplateColumns = 'minmax(0,1fr)';

  async function drawTill() {
    const el = $('#till', root);
    let r;
    try { r = await getCached('/till/current'); } catch (e) {
      // never loaded on this device: still let them open or close the till offline
      el.innerHTML = `${emptyState('wifiOff', 'No internet', 'The till summary shows when the internet is back. You can still open or close the till — it is saved and sent later.')}
        <div class="row wrap" style="gap:10px;justify-content:center;margin-top:10px"><input class="input" id="off-float" type="number" min="0" placeholder="Opening cash ₦" style="max-width:180px"><button class="btn primary" id="off-open">Open till</button>
        <input class="input" id="off-count" type="number" min="0" placeholder="Cash counted ₦" style="max-width:180px"><button class="btn" id="off-close">Close till</button></div>`;
      $('#off-open', el).onclick = async () => { await sendOrQueue('POST', '/till/open', { openingFloat: N($('#off-float', el).value) }, { label: 'Open till' }); toast('Till opening saved on this device — sent when the internet is back', 'ok'); };
      $('#off-close', el).onclick = async () => { if ($('#off-count', el).value === '') return toast('Enter the cash you counted', 'bad'); await sendOrQueue('POST', '/till/close', { countedCash: N($('#off-count', el).value) }, { label: 'Close till' }); toast('Till closing saved on this device — sent when the internet is back', 'ok'); };
      return;
    }
    if (!r.session) {
      el.innerHTML = `${offlineNote(r)}<div class="hero card" style="margin:-20px -20px 0;border-radius:var(--r-lg)"><span class="orb a"></span><span class="orb b"></span>
        <div style="position:relative"><div class="eyebrow">${esc(branchName(S.branchId))}</div><h2>The till is closed</h2>
        <p style="opacity:.8;margin-top:-6px">Count the cash in the drawer to start the day.</p>
        <div class="row" style="max-width:420px"><input class="input big" id="float" type="number" min="0" placeholder="Opening cash ₦" style="background:#fff;color:#0f1d33">
        <button class="btn gold lg" id="open">Open till</button></div></div></div>`;
      $('#open', el).onclick = async () => { try { const r = await sendOrQueue('POST', '/till/open', { openingFloat: N($('#float', el).value) }, { label: 'Open till' }); toast(r.queued ? 'Till opening saved on this device — sent when the internet is back' : 'Till opened — good sales today!', 'ok'); drawTill(); drawExp(); } catch (e) { toast(e.message, 'bad'); } };
      return;
    }
    const s = r.session;
    el.innerHTML = `${offlineNote(r)}<div class="card-head"><h3>Till open</h3><span class="pill ok">since ${fmtTime(s.opened_at)} · ${esc(s.opened_by_name || '')}</span></div>
      <div class="grid g3 keep2 stagger">
        <div class="stat"><div class="lbl">Sales</div><div class="val num" data-count="${N(r.sales.total)}" data-fmt="money">₦0</div><div class="sub">${r.sales.count} sales${r.sales.voids ? ` · ${r.sales.voids} cancelled` : ''}</div></div>
        <div class="stat"><div class="lbl">Credit given</div><div class="val num" data-count="${N(r.sales.credit_given)}" data-fmt="money">₦0</div></div>
        <div class="stat"><div class="lbl">Debts collected</div><div class="val num" data-count="${N(r.byKind.debt)}" data-fmt="money">₦0</div></div>
      </div>
      <table class="t" style="margin-top:14px"><tbody>
        <tr><td>Opening cash</td><td class="num">${naira(s.opening_float)}</td></tr>
        <tr><td>Cash in</td><td class="num">${naira(r.moneyIn.cash)}</td></tr>
        <tr><td>Cash paid out <span class="tiny muted">(expenses ${naira(r.outByKind.expense)} · boss requests ${naira(r.outByKind.boss)} · paid to boss ${naira(r.outByKind.remittance)})</span></td><td class="num" style="color:var(--bad)">−${naira(r.expenses.cash)}</td></tr>
        <tr><td><b>Cash that should be in the drawer</b></td><td class="num"><b>${naira(r.expectedCash)}</b></td></tr>
        <tr><td class="muted">Transfers in</td><td class="num muted">${naira(r.moneyIn.transfer)}</td></tr>
        <tr><td class="muted">POS in</td><td class="num muted">${naira(r.moneyIn.pos)}</td></tr>
      </tbody></table>
      <button class="btn primary lg block" id="close" style="margin-top:14px">${icon('clock')}End of day — count & close</button>`;
    animateCounts(el);
    $('#close', el).onclick = () => closeDialog(r);
  }

  function closeDialog(r) {
    modal({
      title: 'End of day',
      body: `<div class="due-box ok" style="margin-bottom:12px">Expected cash <span class="num">${naira(r.expectedCash)}</span></div>
        <label class="field"><span>Cash you counted in the drawer (₦)</span><input class="input big" id="cc" type="number" min="0"></label>
        <div id="diff" class="due-box" style="margin-top:10px"></div>
        <label class="field" style="margin-top:10px"><span>Note</span><input class="input" id="cn" placeholder="optional"></label>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="cok">Close till</button>',
      onOpen: (m, close) => {
        const cc = m.querySelector('#cc'); const d = m.querySelector('#diff');
        cc.oninput = () => {
          const diff = N(cc.value) - r.expectedCash;
          d.className = 'due-box ' + (Math.abs(diff) < 1 ? 'ok' : diff < 0 ? 'credit' : 'change');
          d.innerHTML = cc.value === '' ? '' : Math.abs(diff) < 1 ? '<span>Balanced</span><span>✓</span>' : `<span>${diff < 0 ? 'Short' : 'Over'}</span><span class="num">${naira(Math.abs(diff))}</span>`;
        };
        m.querySelector('#cok').onclick = async () => {
          if (cc.value === '') return toast('Enter the cash you counted', 'bad');
          try { const z = await sendOrQueue('POST', '/till/close', { countedCash: N(cc.value), note: m.querySelector('#cn').value }, { label: 'Close till' }); close(); if (z.queued) toast('Till closing saved on this device — the closing report appears in Till history when the internet is back', 'ok'); else zReport(z); drawTill(); drawHist(); } catch (e) { toast(e.message, 'bad'); }
        };
      },
    });
  }

  const KIND = { expense: ['Expense', 'grey'], boss: ['Boss request', 'gold'], remittance: ['Paid to boss', 'info'] };
  async function drawExp() {
    const el = $('#exp', root);
    let list = [];
    try { list = (await get(`/expenses?from=${encodeURIComponent(new Date(Date.now() - 7 * 864e5).toISOString())}`)).expenses; } catch { /* offline */ }
    const pending = S.outbox.filter((o) => o.kind === 'expense').map((o) => ({ ...o.body, pending: true, user_name: S.user.name }));
    const all = [...pending, ...list];
    el.innerHTML = all.length ? `<div class="list">${all.map((e) => `<div class="li"><div class="avatar ${e.kind === 'remittance' ? '' : e.kind === 'boss' ? 'gold' : ''}" style="width:36px;height:36px">${icon(e.kind === 'remittance' ? 'coins' : e.kind === 'boss' ? 'user' : 'wallet').replace('<svg', '<svg style="width:18px;height:18px"')}</div>
      <div class="grow"><b class="small">${esc(e.category || '')}</b> <span class="pill ${KIND[e.kind || 'expense'][1]}">${KIND[e.kind || 'expense'][0]}</span>
        <div class="tiny muted">${esc([e.note, e.reference && 'Ref ' + e.reference].filter(Boolean).join(' · '))} · ${fmtDateTime(e.timestamp)} · ${esc(e.user_name || '')} · ${{ cash: 'cash', transfer: 'transfer', pos: 'POS', other: 'other' }[e.method] || ''}${e.pending ? ' · not sent' : ''}</div></div>
      ${e.attachment_id ? `<button class="icon-btn" data-photo="${e.attachment_id}" title="View photo" style="width:34px;height:34px">${icon('fileText')}</button>` : ''}
      <b class="num small" style="color:var(--bad)">−${naira(e.amount)}</b>${isManager() && e.id ? `<button class="icon-btn" data-del="${e.id}" style="width:32px;height:32px">${icon('trash')}</button>` : ''}</div>`).join('')}</div>`
      : emptyState('wallet', 'Nothing paid out yet', 'Last 7 days');
    el.onclick = async (ev) => {
      const ph = ev.target.closest('[data-photo]'); if (ph) return showPhoto(ph.dataset.photo);
      const b = ev.target.closest('[data-del]'); if (b && confirm('Delete this?')) { await del(`/expenses/${b.dataset.del}`); drawExp(); drawTill(); drawDaily(); }
    };
  }
  async function showPhoto(id) {
    try { const { data } = await get(`/attachments/${id}`); modal({ title: 'Photo', size: 'wide', body: `<img src="${data}" alt="" style="width:100%;border-radius:14px">` }); } catch (e) { toast(e.message, 'bad'); }
  }

  function outDialog(kind = 'expense') {
    let photo = null;
    modal({
      title: 'Money out',
      body: `<div class="tabs" id="ok" style="margin-bottom:12px">${Object.entries(KIND).map(([k, [l]]) => `<button data-k="${k}" class="${k === kind ? 'on' : ''}">${l}</button>`).join('')}</div>
        <p class="small muted" id="o-help" style="margin-top:0"></p>
        <div class="form-grid"><label class="field"><span>Amount (₦)</span><input class="input big" id="ea" type="number" min="0"></label>
        <label class="field"><span id="ed-l">Day</span><input class="input" id="ed" type="date" value="${isoDate(new Date())}" max="${isoDate(new Date())}"></label>
        <label class="field"><span>Paid with</span><select class="input" id="em"><option value="cash">Cash from till</option><option value="transfer">Transfer</option><option value="pos">POS</option><option value="other">Other</option></select></label>
        <label class="field" id="ec-f"><span>What for</span><select class="input" id="ec">${CATS.map((c) => `<option>${c}</option>`).join('')}</select></label>
        <label class="field"><span id="en-l">Note</span><input class="input" id="en"></label>
        <label class="field" id="er-f"><span>Transfer / receipt reference</span><input class="input" id="er" placeholder="optional"></label>
        <label class="field full"><span>Photo of proof (transfer receipt, receipt)</span><input class="input" id="ep" type="file" accept="image/*" capture="environment"></label>
        <div class="full" id="ep-prev"></div></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn gold" id="eok">Save</button>',
      onOpen: (m, close) => {
        const help = { expense: 'Money spent for the shop (transport, food, light…). It is taken off the day\'s money.',
          boss: 'The boss asked this branch to buy or pay for something for him. It is taken off the day\'s money and shown to the boss.',
          remittance: 'Money handed or sent to the boss. Pick the day it was paid (today, or an earlier day you are recording late). Add a photo of the transfer receipt so it can be traced.' };
        const setKind = (k) => {
          kind = k; $$('#ok button', m).forEach((b) => b.classList.toggle('on', b.dataset.k === k));
          m.querySelector('#o-help').textContent = help[k];
          m.querySelector('#ec-f').classList.toggle('hide', k !== 'expense');
          m.querySelector('#en-l').textContent = k === 'boss' ? 'What did the boss ask for?' : 'Note';
          if (k === 'remittance') m.querySelector('#em').value = 'transfer';
          m.querySelector('#ed-l').textContent = k === 'remittance' ? 'Day paid to the boss' : 'Day';
        };
        m.querySelector('#ok').onclick = (e) => { const b = e.target.closest('button'); if (b) setKind(b.dataset.k); };
        m.querySelector('#ep').onchange = async (e) => {
          const f = e.target.files[0]; if (!f) return;
          try { photo = await compressImage(f); m.querySelector('#ep-prev').innerHTML = `<img src="${photo}" alt="" style="max-height:160px;border-radius:12px">`; } catch (err) { toast(err.message, 'bad'); }
        };
        m.querySelector('#eok').onclick = async () => {
          const amount = N(m.querySelector('#ea').value); if (amount <= 0) return toast('Enter the amount', 'bad');
          if (kind === 'boss' && !m.querySelector('#en').value.trim()) return toast('Write what the boss asked for', 'bad');
          const day = m.querySelector('#ed').value || isoDate(new Date());
          if (day > isoDate(new Date())) return toast('The day cannot be in the future', 'bad');
          // today = the time now; an earlier day = midday of that day (Nigeria time)
          const timestamp = day === isoDate(new Date()) ? new Date().toISOString() : new Date(day + 'T12:00:00+01:00').toISOString();
          await recordExpense({ kind, amount, timestamp, method: m.querySelector('#em').value, category: kind === 'expense' ? m.querySelector('#ec').value : undefined,
            note: m.querySelector('#en').value, reference: m.querySelector('#er').value, photo: photo || undefined });
          toast(kind === 'remittance' ? `Payment to boss saved for ${fmtDate(timestamp)}` : 'Saved', 'ok'); close();
          if (day !== isoDate(new Date())) { const dd = $('#d-date', root); if (dd) dd.value = day; } // show that day's report
          setTimeout(() => { drawExp(); drawTill(); drawDaily(); }, 900);
        };
        setKind(kind);
      },
    });
  }
  $('#add-exp', root).onclick = () => outDialog('expense');
  root.querySelectorAll('[data-new]').forEach((b) => { b.onclick = () => outDialog(b.dataset.new); });

  // ---- Daily money report: received − expenses − boss − paid to boss = left ----
  async function drawDaily() {
    const el = $('#daily', root); const date = $('#d-date', root).value;
    let r;
    try { r = await get(`/reports/daily?date=${date}`); } catch (e) { el.innerHTML = emptyState('wifiOff', 'Needs internet', e.message); return; }
    const t = r.totals; const neg = (v) => (N(v) ? '−' : '') + naira(v);
    el.innerHTML = `<div class="grid g4 keep2 stagger">
        <div class="card tight stat flat" style="background:var(--input)"><div class="lbl">Money received</div><div class="val num" style="font-size:1.35rem">${naira(t.received)}</div><div class="tiny muted">at sale ${naira(t.atSale)} · debts ${naira(t.debtPayments)}</div></div>
        <div class="card tight stat flat" style="background:var(--input)"><div class="lbl">Expenses + boss requests</div><div class="val num" style="font-size:1.35rem;color:var(--bad)">${neg(N(t.expenses) + N(t.boss))}</div><div class="tiny muted">expenses ${naira(t.expenses)} · boss ${naira(t.boss)}</div></div>
        <div class="card tight stat flat" style="background:var(--input)"><div class="lbl">Paid to boss</div><div class="val num" style="font-size:1.35rem;color:var(--info)">${neg(t.paidToBoss)}</div></div>
        <div class="card tight stat flat" style="background:var(--gold-soft)"><div class="lbl">Left at the branch</div><div class="val num" style="font-size:1.35rem">${naira(t.left)}</div><div class="tiny muted">cash in hand ${naira(t.cashLeft)}</div></div></div>
      <div class="row wrap small muted" style="margin:10px 0">Cash ${naira(t.cash)} · Transfer ${naira(t.transfer)} · POS ${naira(t.pos)}${t.refunds ? ` · Refunds ${naira(t.refunds)}` : ''} · ${r.sales.count} sales${N(r.sales.credit) ? ` · credit given ${naira(r.sales.credit)}` : ''}</div>
      ${r.out.length ? `<table class="t"><thead><tr><th>Time</th><th>Money out</th><th class="hide-sm">By</th><th class="num">Amount</th><th></th></tr></thead><tbody>
        ${r.out.map((e) => `<tr><td class="small">${fmtTime(e.timestamp)}</td><td><span class="pill ${KIND[e.kind][1]}">${KIND[e.kind][0]}</span> ${esc(e.category)}${e.note ? `<div class="tiny muted">${esc(e.note)}${e.reference ? ' · Ref ' + esc(e.reference) : ''}</div>` : ''}</td><td class="hide-sm small">${esc(e.user_name || '')}</td>
          <td class="num"><b>${naira(e.amount)}</b></td><td>${e.attachment_id ? `<button class="btn sm" data-photo="${e.attachment_id}">${icon('fileText')}Photo</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="small muted">No money out on this day.</p>'}
      <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" id="d-wa">${icon('whatsapp')}Send to boss</button><button class="btn primary" id="d-pr">${icon('print')}Print / PDF</button></div>`;
    el.onclick = (ev) => { const ph = ev.target.closest('[data-photo]'); if (ph) showPhoto(ph.dataset.photo); };
    const text = `*${r.branch} — daily report ${fmtDate(r.date)}*\nMoney received: ${naira(t.received)}\n  (at sale ${naira(t.atSale)}, debt payments ${naira(t.debtPayments)})\n  Cash ${naira(t.cash)} · Transfer ${naira(t.transfer)} · POS ${naira(t.pos)}\nExpenses: −${naira(t.expenses)}\nBoss requests: −${naira(t.boss)}\nPaid to boss: −${naira(t.paidToBoss)}\n*Left at branch: ${naira(t.left)}*`
      + (r.out.filter((e) => e.kind === 'remittance').length ? `\n\nPayments to boss:\n${r.out.filter((e) => e.kind === 'remittance').map((e) => `• ${naira(e.amount)} by ${e.method}${e.reference ? ' (ref ' + e.reference + ')' : ''}${e.attachment_id ? ' — photo saved in POS' : ''}`).join('\n')}` : '');
    $('#d-wa', el).onclick = () => openExternal(waLink((S.settings.business || {}).phone || '', text));
    $('#d-pr', el).onclick = async () => {
      const photos = [];
      for (const e of r.out.filter((x) => x.attachment_id)) { try { photos.push({ e, data: (await get(`/attachments/${e.attachment_id}`)).data }); } catch { /* skip */ } }
      printReport({ title: 'Daily report', sub: `${r.branch} · ${fmtDate(r.date)}`, html: `
        <div class="sum"><div>Money received<b>${naira(t.received)}</b></div><div>Expenses<b>${neg(t.expenses)}</b></div><div>Boss requests<b>${neg(t.boss)}</b></div><div>Paid to boss<b>${neg(t.paidToBoss)}</b></div><div>Left at branch<b>${naira(t.left)}</b></div></div>
        <h2>Money received</h2><table><tbody><tr><td>At the time of sale</td><td class="r">${naira(t.atSale)}</td></tr><tr><td>Debt part-payments</td><td class="r">${naira(t.debtPayments)}</td></tr>
          <tr><td>Refunds</td><td class="r">${naira(t.refunds)}</td></tr><tr><td>Cash / Transfer / POS</td><td class="r">${naira(t.cash)} / ${naira(t.transfer)} / ${naira(t.pos)}</td></tr>
          <tr class="gt"><td>TOTAL RECEIVED</td><td class="r">${naira(t.received)}</td></tr></tbody></table>
        <h2>Money out</h2><table><thead><tr><th>Time</th><th>Type</th><th>Details</th><th>By</th><th>Method</th><th class="r">Amount</th></tr></thead><tbody>
          ${r.out.map((e) => `<tr><td>${fmtTime(e.timestamp)}</td><td>${KIND[e.kind][0]}</td><td>${esc([e.category, e.note, e.reference && 'Ref ' + e.reference].filter(Boolean).join(' · '))}</td><td>${esc(e.user_name || '')}</td><td>${e.method}</td><td class="r">${naira(e.amount)}</td></tr>`).join('') || '<tr><td colspan="6">None</td></tr>'}
          <tr class="gt"><td colspan="5">LEFT AT BRANCH (cash in hand ${naira(t.cashLeft)})</td><td class="r">${naira(t.left)}</td></tr></tbody></table>
        ${photos.length ? `<h2>Proof of payment</h2>${photos.map((p) => `<div style="display:inline-block;width:48%;margin:0 1% 4mm;vertical-align:top;page-break-inside:avoid"><img src="${p.data}" style="width:100%;border-radius:2mm"><div class="muted">${KIND[p.e.kind][0]} · ${naira(p.e.amount)}${p.e.reference ? ' · Ref ' + esc(p.e.reference) : ''}</div></div>`).join('')}` : ''}
        <div class="sign"><span>Prepared by: ____________________</span><span>Received by (boss): ____________________</span></div>` });
    };
  }
  $('#d-date', root).onchange = drawDaily;

  async function drawHist() {
    const el = $('#hist', root); if (!el) return;
    try {
      const { sessions } = await get('/till/sessions');
      const closed = sessions.filter((s) => s.status === 'closed');
      el.innerHTML = closed.length ? `<div class="table-wrap"><table class="t responsive"><thead><tr><th>Day</th><th class="hide-sm">Closed by</th><th class="num">Expected</th><th class="num">Counted</th><th class="num">Difference</th></tr></thead><tbody>
        ${closed.map((s) => `<tr class="click" data-id="${s.id}"><td>${fmtDateTime(s.opened_at)}</td><td class="hide-sm">${esc(s.closed_by_name || '')}</td><td class="num">${naira(s.expected_cash)}</td><td class="num">${naira(s.counted_cash)}</td>
          <td class="num"><b class="${Math.abs(N(s.difference)) < 1 ? 'diff-zero' : N(s.difference) < 0 ? 'diff-neg' : 'diff-pos'}">${naira(s.difference)}</b></td></tr>`).join('')}</tbody></table></div>` : emptyState('clock', 'No closed days yet');
      el.onclick = async (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) zReport(await get(`/till/sessions/${tr.dataset.id}`)); };
    } catch (e) { el.innerHTML = emptyState('wifiOff', 'Needs internet'); }
  }
  drawTill(); drawExp(); drawHist(); drawDaily();
}

function zReport(z) {
  const s = z.session;
  modal({
    title: 'End of day report',
    body: `<div class="small muted" style="margin-bottom:10px">${esc(s.location_name || branchName(s.location_id))} · ${fmtDateTime(s.opened_at)} → ${fmtDateTime(s.closed_at)}</div>
      <table class="t"><tbody>
        <tr><td>Sales</td><td class="num">${z.sales.count} · <b>${naira(z.sales.total)}</b></td></tr><tr><td>Discounts</td><td class="num">${naira(z.sales.discounts)}</td></tr>
        <tr><td>Credit given</td><td class="num">${naira(z.sales.credit_given)}</td></tr><tr><td>Debts collected</td><td class="num">${naira(z.byKind.debt)}</td></tr>
        <tr><td>Refunds</td><td class="num">${naira(z.byKind.refund)}</td></tr>
        <tr><td>Cash in</td><td class="num">${naira(z.moneyIn.cash)}</td></tr><tr><td>Transfer in</td><td class="num">${naira(z.moneyIn.transfer)}</td></tr><tr><td>POS in</td><td class="num">${naira(z.moneyIn.pos)}</td></tr>
        <tr><td>Cash expenses</td><td class="num">−${naira(z.expenses.cash)}</td></tr>
        <tr><td>Opening cash</td><td class="num">${naira(s.opening_float)}</td></tr><tr><td><b>Expected cash</b></td><td class="num"><b>${naira(s.expected_cash ?? z.expectedCash)}</b></td></tr>
        ${s.counted_cash != null ? `<tr><td><b>Counted</b></td><td class="num"><b>${naira(s.counted_cash)}</b></td></tr><tr><td><b>Difference</b></td><td class="num"><b class="${Math.abs(N(s.difference)) < 1 ? 'diff-zero' : N(s.difference) < 0 ? 'diff-neg' : 'diff-pos'}">${naira(s.difference)}</b></td></tr>` : ''}
      </tbody></table>`,
    foot: `<button class="btn" id="z-pr">${icon('print')}Print</button><button class="btn primary" data-close>Done</button>`,
    onOpen: (m) => {
      m.querySelector('#z-pr').onclick = () => nativePrint(); document.getElementById('print').innerHTML = `<div style="font:11pt Arial;padding:10mm"><h2>End of day — ${esc(branchName(s.location_id))}</h2>${m.querySelector('.modal-body').innerHTML}</div>`; },
  });
}
