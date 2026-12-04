// TILL & EXPENSES — open the day with a float, record expenses, end-of-day count (Z report)
import { icon } from '../icons.js';
import { $, esc, naira, N, toast, modal, emptyState, fmtDateTime, fmtTime, animateCounts } from '../util.js';
import { S, isManager, get, post, del, recordExpense, branchName } from '../store.js';
import { nativePrint } from '../native.js';

const CATS = ['Transport', 'Food', 'Electricity / fuel', 'Rent', 'Salary / wages', 'Repairs', 'Packaging', 'Data / airtime', 'Other'];

export async function render(root) {
  root.innerHTML = `<div class="grid" style="grid-template-columns:minmax(0,1.3fr) minmax(0,1fr)" id="g">
    <div class="card" id="till"><div class="skel" style="height:200px"></div></div>
    <div class="card"><div class="card-head"><h3>Expenses</h3><button class="btn sm gold" id="add-exp" style="margin-left:auto">${icon('plus')}Add expense</button></div><div id="exp"></div></div>
  </div>${isManager() ? '<div class="card" style="margin-top:16px"><div class="card-head"><h3>Past days</h3></div><div id="hist"></div></div>' : ''}`;
  if (window.innerWidth <= 980) $('#g', root).style.gridTemplateColumns = 'minmax(0,1fr)';

  async function drawTill() {
    const el = $('#till', root);
    let r;
    try { r = await get('/till/current'); } catch (e) { el.innerHTML = emptyState('wifiOff', 'Till needs internet', e.message); return; }
    if (!r.session) {
      el.innerHTML = `<div class="hero card" style="margin:-20px -20px 0;border-radius:var(--r-lg)"><span class="orb a"></span><span class="orb b"></span>
        <div style="position:relative"><div class="eyebrow">${esc(branchName(S.branchId))}</div><h2>The till is closed</h2>
        <p style="opacity:.8;margin-top:-6px">Count the cash in the drawer to start the day.</p>
        <div class="row" style="max-width:420px"><input class="input big" id="float" type="number" min="0" placeholder="Opening cash ₦" style="background:#fff;color:#0f1d33">
        <button class="btn gold lg" id="open">Open till</button></div></div></div>`;
      $('#open', el).onclick = async () => { try { await post('/till/open', { openingFloat: N($('#float', el).value), clientId: 'ts' + Date.now() }); toast('Till opened — good sales today!', 'ok'); drawTill(); drawExp(); } catch (e) { toast(e.message, 'bad'); } };
      return;
    }
    const s = r.session;
    el.innerHTML = `<div class="card-head"><h3>Till open</h3><span class="pill ok">since ${fmtTime(s.opened_at)} · ${esc(s.opened_by_name || '')}</span></div>
      <div class="grid g3 keep2 stagger">
        <div class="stat"><div class="lbl">Sales</div><div class="val num" data-count="${N(r.sales.total)}" data-fmt="money">₦0</div><div class="sub">${r.sales.count} sales${r.sales.voids ? ` · ${r.sales.voids} cancelled` : ''}</div></div>
        <div class="stat"><div class="lbl">Credit given</div><div class="val num" data-count="${N(r.sales.credit_given)}" data-fmt="money">₦0</div></div>
        <div class="stat"><div class="lbl">Debts collected</div><div class="val num" data-count="${N(r.byKind.debt)}" data-fmt="money">₦0</div></div>
      </div>
      <table class="t" style="margin-top:14px"><tbody>
        <tr><td>Opening cash</td><td class="num">${naira(s.opening_float)}</td></tr>
        <tr><td>Cash in</td><td class="num">${naira(r.moneyIn.cash)}</td></tr>
        <tr><td>Cash expenses</td><td class="num" style="color:var(--bad)">−${naira(r.expenses.cash)}</td></tr>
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
          try { const z = await post('/till/close', { countedCash: N(cc.value), note: m.querySelector('#cn').value }); close(); zReport(z); drawTill(); drawHist(); } catch (e) { toast(e.message, 'bad'); }
        };
      },
    });
  }

  async function drawExp() {
    const el = $('#exp', root);
    let list = [];
    if (isManager()) { try { list = (await get(`/expenses?from=${encodeURIComponent(new Date(Date.now() - 7 * 864e5).toISOString())}`)).expenses; } catch { /* offline */ } }
    const pending = S.outbox.filter((o) => o.kind === 'expense').map((o) => ({ ...o.body, pending: true, user_name: S.user.name }));
    const all = [...pending, ...list];
    el.innerHTML = all.length ? `<div class="list">${all.map((e) => `<div class="li"><div class="avatar" style="width:36px;height:36px">${icon('wallet').replace('<svg', '<svg style="width:18px;height:18px"')}</div>
      <div class="grow"><b class="small">${esc(e.category)}</b><div class="tiny muted">${esc(e.note || '')} · ${fmtDateTime(e.timestamp)} · ${esc(e.user_name || '')}${e.pending ? ' · not sent' : ''}</div></div>
      <b class="num small" style="color:var(--bad)">−${naira(e.amount)}</b>${isManager() && e.id ? `<button class="icon-btn" data-del="${e.id}" style="width:32px;height:32px">${icon('trash')}</button>` : ''}</div>`).join('')}</div>`
      : emptyState('wallet', 'No expenses recorded', isManager() ? 'Last 7 days' : 'Record money spent from the till.');
    el.onclick = async (ev) => { const b = ev.target.closest('[data-del]'); if (b && confirm('Delete this expense?')) { await del(`/expenses/${b.dataset.del}`); drawExp(); drawTill(); } };
  }
  $('#add-exp', root).onclick = () => modal({
    title: 'Add expense',
    body: `<div class="form-grid"><label class="field"><span>Amount (₦)</span><input class="input big" id="ea" type="number" min="0"></label>
      <label class="field"><span>Paid with</span><select class="input" id="em"><option value="cash">Cash from till</option><option value="transfer">Transfer</option><option value="pos">POS</option></select></label>
      <label class="field"><span>What for</span><select class="input" id="ec">${CATS.map((c) => `<option>${c}</option>`).join('')}</select></label>
      <label class="field"><span>Note</span><input class="input" id="en"></label></div>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn gold" id="eok">Save</button>',
    onOpen: (m, close) => {
      m.querySelector('#eok').onclick = async () => {
        const amount = N(m.querySelector('#ea').value); if (amount <= 0) return toast('Enter the amount', 'bad');
        await recordExpense({ amount, method: m.querySelector('#em').value, category: m.querySelector('#ec').value, note: m.querySelector('#en').value });
        toast('Expense saved', 'ok'); close(); setTimeout(() => { drawExp(); drawTill(); }, 800);
      };
    },
  });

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
  drawTill(); drawExp(); drawHist();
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
