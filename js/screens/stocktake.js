// STOCK TAKE — count what's really on the shelf, compare with the system, fix the difference
import { icon } from '../icons.js';
import { $, $$, esc, naira, N, int, toast, modal, debounce, emptyState, fmtDateTime, fmtDate, downloadCSV, animateCounts, confirmBox } from '../util.js';
import { S, productList, get, post, put, refresh, branchName, isManager, isOwner, getCached } from '../store.js';
import { scanWithCamera } from './sell.js';
import { openAI } from './ai.js';
import { nativePrint } from '../native.js';

export async function render(root) {
  root.innerHTML = `<div class="card"><div class="card-head"><h3>Stock takes at ${esc(branchName(S.branchId))}</h3>
      ${isManager() ? `<button class="btn primary" id="new" style="margin-left:auto">${icon('plus')}Start a stock take</button>` : ''}</div>
      <p class="small muted" style="margin-top:-6px">Count what is really on the shelves. The POS compares your count with what it expected and shows every gap and its ₦ value. Sales can continue while you count.</p>
      <div id="list"><div class="skel" style="height:120px"></div></div></div>
    <div class="card" id="money-card" style="margin-top:16px"><div class="card-head"><h3>${icon('wallet')} Money from stock takes</h3>
      <div class="tabs" id="mtab" style="margin-left:auto"><button data-s="open" class="on">To settle</button><button data-s="closed">Settled</button></div></div>
      <p class="small muted" style="margin-top:-6px">Missing value that staff must pay, and values kept separate for the owner to decide. Kept apart from customer debts and the till.</p>
      <div id="money"><div class="skel" style="height:80px"></div></div></div>`;
  let mtab = 'open';
  const TREAT = { loss: 'Shop loss', gain: 'Shop gain', charge: 'Staff must pay', offset: 'Covered by extra', separate: 'Kept separate' };
  const loadMoney = async () => {
    const box = $('#money', root); if (!box) return;
    try {
      const { settlements } = await getCached(`/stock-take-settlements?status=${mtab}`);
      box.innerHTML = settlements.length ? `<div class="table-wrap"><table class="t responsive"><thead><tr><th>Stock take</th><th>What</th><th class="r">Amount</th><th class="r">Paid</th><th></th></tr></thead><tbody>
        ${settlements.map((x) => {
          const due = N(x.amount) - N(x.paid);
          const canPay = x.status === 'open' && x.treatment === 'charge' && isManager() && (x.person_id !== S.user.id || isOwner());
          const canDecide = x.status === 'open' && isOwner();
          return `<tr><td><b>${esc(x.take_no)}</b><div class="tiny muted">${esc(x.location_name)} · ${fmtDate(x.created_at)}</div></td>
            <td><span class="pill ${x.kind === 'short' ? 'bad' : 'ok'}">${x.kind === 'short' ? 'Missing' : 'Extra'}</span> ${TREAT[x.treatment] || x.treatment}${x.person_name ? ` — <b>${esc(x.person_name)}</b>` : ''}${x.note ? `<div class="tiny muted">${esc(x.note)}</div>` : ''}</td>
            <td class="r num">${naira(x.amount)}</td><td class="r num">${x.treatment === 'charge' ? naira(x.paid) + (x.status === 'open' ? `<div class="tiny" style="color:var(--bad)">${naira(due)} left</div>` : '') : '—'}</td>
            <td class="r" style="white-space:nowrap">${canPay ? `<button class="btn sm primary" data-pay="${x.id}">Record payment</button>` : ''} ${canDecide ? `<button class="btn sm" data-decide="${x.id}">Decide</button>` : ''}</td></tr>`;
        }).join('')}</tbody></table></div>`
        : emptyState('check', mtab === 'open' ? 'Nothing to settle' : 'Nothing settled yet', mtab === 'open' ? 'When a stock take finds missing items that staff must pay, or values kept for the owner to decide, they appear here.' : '');
      box.onclick = (e) => {
        const p = e.target.closest('[data-pay]'); const d = e.target.closest('[data-decide]');
        const x = settlements.find((y) => y.id === Number((p || d || {}).dataset?.pay || (p || d || {}).dataset?.decide));
        if (p && x) payDialog(x); if (d && x) decideDialog(x);
      };
    } catch (e) { box.innerHTML = emptyState('wifiOff', 'Needs internet', e.message); }
  };
  const payDialog = (x) => {
    const due = N(x.amount) - N(x.paid);
    modal({
      title: `Payment from ${esc(x.person_name)}`,
      body: `<p style="margin-top:0">For missing items in <b>${esc(x.take_no)}</b>. Left to pay: <b>${naira(due)}</b></p>
        <div class="form-grid"><label class="field"><span>Amount paid (₦)</span><input class="input big" id="sp-a" type="number" min="1" max="${due}" value="${due}"></label>
        <label class="field"><span>How</span><select class="input" id="sp-m"><option value="cash">Cash</option><option value="transfer">Transfer</option><option value="pos">POS</option><option value="deduction">Taken from salary</option></select></label></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="sp-ok">Save payment</button>',
      onOpen: (m, close) => {
        m.querySelector('#sp-ok').onclick = async () => {
          try { await post(`/stock-take-settlements/${x.id}/pay`, { clientId: 'sp' + Date.now(), amount: N(m.querySelector('#sp-a').value), method: m.querySelector('#sp-m').value }); close(); toast('Payment saved', 'ok'); loadMoney(); }
          catch (e) { toast(e.message, 'bad'); }
        };
      },
    });
  };
  const decideDialog = async (x) => {
    let staff = []; try { staff = (await getCached('/users')).users.filter((u) => u.active && u.role !== 'viewer'); } catch { /* offline */ }
    const short = x.kind === 'short';
    modal({
      title: short ? 'Missing value: decide' : 'Extra value: decide',
      body: `<p style="margin-top:0"><b>${naira(x.amount)}</b> from ${esc(x.take_no)} (${esc(x.location_name)}).${N(x.paid) ? ` Already paid: ${naira(x.paid)}.` : ''}</p>
        ${short ? `<div class="choice-list">
          <label class="choice"><input type="radio" name="dd" value="loss" checked><span><b>Shop carries ${N(x.paid) ? 'the rest' : 'it'}</b><small>${N(x.paid) ? 'What is still unpaid is forgiven.' : 'Counted as a shop loss.'}</small></span></label>
          <label class="choice"><input type="radio" name="dd" value="charge"><span><b>Someone must pay</b></span></label></div>
          <div id="dd-c" class="form-grid hide" style="margin-top:10px"><label class="field"><span>Who</span><select class="input" id="dd-p"><option value="">Choose…</option>${staff.map((u) => `<option value="${u.id}" ${u.id === x.person_id ? 'selected' : ''}>${esc(u.name)}${u.locationId ? ' · ' + esc(branchName(u.locationId)) : ''}</option>`).join('')}</select></label>
          <label class="field"><span>Amount (₦)</span><input class="input" id="dd-a" type="number" min="1" value="${N(x.amount)}"></label></div>`
        : '<p>The extra items stay in stock and their value goes to the shop.</p>'}`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn gold" id="dd-ok">${short ? 'Save decision' : 'Add to shop gain'}</button>`,
      onOpen: (m, close) => {
        const sel = () => (m.querySelector('input[name="dd"]:checked') || {}).value || 'gain';
        m.addEventListener('change', () => { const c = m.querySelector('#dd-c'); if (c) c.classList.toggle('hide', sel() !== 'charge'); });
        m.querySelector('#dd-ok').onclick = async () => {
          const body = { treatment: short ? sel() : 'gain' };
          if (body.treatment === 'charge') { body.personId = Number(m.querySelector('#dd-p').value) || null; if (!body.personId) return toast('Choose who must pay', 'bad'); body.amount = N(m.querySelector('#dd-a').value); }
          try { await post(`/stock-take-settlements/${x.id}/decide`, body); close(); toast('Saved', 'ok'); loadMoney(); } catch (e) { toast(e.message, 'bad'); }
        };
      },
    });
  };
  $('#mtab', root).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; mtab = b.dataset.s; $$('#mtab button', root).forEach((x) => x.classList.toggle('on', x === b)); loadMoney(); };
  const onMoney = () => loadMoney();
  window.addEventListener('mtech:stmoney', onMoney);
  const load = async () => {
    try {
      const { stockTakes } = await getCached('/stock-takes');
      $('#list', root).innerHTML = stockTakes.length ? `<div class="table-wrap"><table class="t responsive"><thead><tr><th>Stock take</th><th class="hide-sm">Started</th><th>Progress</th><th>Status</th></tr></thead><tbody>
        ${stockTakes.map((t) => `<tr class="click" data-id="${t.id}"><td><b>${esc(t.title)}</b><div class="tiny muted">${esc(t.take_no)}${t.scope_category ? ' · ' + esc(t.scope_category) : ' · all products'}</div></td>
          <td class="hide-sm small">${fmtDateTime(t.started_at)}</td>
          <td style="min-width:140px"><div class="bar"><i style="width:${t.total_lines ? (t.counted_lines / t.total_lines) * 100 : 0}%;background:var(--gold)"></i></div><div class="tiny muted">${t.counted_lines} of ${t.total_lines} counted</div></td>
          <td>${t.status === 'counting' ? '<span class="pill warn">counting</span>' : t.status === 'applied' ? '<span class="pill ok">done</span>' : '<span class="pill grey">cancelled</span>'}</td></tr>`).join('')}</tbody></table></div>`
        : emptyState('clipboard', 'No stock takes yet', 'Start one at the end of the month, or any time you want to check the shelves.');
    } catch (e) { $('#list', root).innerHTML = emptyState('wifiOff', 'Stock take needs internet', e.message); }
  };
  $('#list', root).onclick = (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) openTake(Number(tr.dataset.id), load); };
  if ($('#new', root)) $('#new', root).onclick = () => {
    const cats = [...new Set(productList().map((p) => p.category))].sort();
    modal({
      title: 'Start a stock take',
      body: `<div class="col"><label class="field"><span>Name</span><input class="input" id="st-t" value="${new Date().toLocaleString('en-GB', { month: 'long', year: 'numeric' })} count"></label>
        <label class="field"><span>What to count</span><select class="input" id="st-c"><option value="">Every product</option>${cats.map((c) => `<option>${esc(c)}</option>`).join('')}</select></label>
        <p class="small muted">Tip: for a big shop, count one category at a time.</p></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="st-ok">Start counting</button>',
      onOpen: (m, close) => {
        m.querySelector('#st-ok').onclick = async () => {
          try {
            const { stockTake } = await post('/stock-takes', { clientId: 'st' + Date.now(), title: m.querySelector('#st-t').value, category: m.querySelector('#st-c').value || undefined });
            close(); load(); openTake(stockTake.id, load);
          } catch (e) { toast(e.message, 'bad'); }
        };
      },
    });
  };
  load(); loadMoney();
  return () => window.removeEventListener('mtech:stmoney', onMoney);
}

function openTake(id, onChange) {
  let take = null; let filter = 'todo'; let q = '';
  const close = modal({
    title: '<span id="tk-title">Stock take</span>', size: 'xwide',
    body: `<div class="grid g4 keep2" id="tk-sum" style="margin-bottom:14px"></div>
      <div class="row wrap" style="margin-bottom:10px">
        <div class="tabs" id="tk-f"><button data-f="todo" class="on">Not counted</button><button data-f="diff">Differences</button><button data-f="short">Missing</button><button data-f="over">Extra</button><button data-f="all">All</button></div>
        <label class="search grow" style="min-width:200px">${icon('search')}<input id="tk-q" placeholder="Search, or scan a barcode and press Enter (adds 1)"></label>
        <button class="icon-btn" id="tk-cam" title="Scan with camera">${icon('scan')}</button>
      </div>
      <div class="table-wrap" style="max-height:52dvh"><table class="t"><thead><tr><th>Product</th><th class="num">System says</th><th class="num">Counted</th><th class="num">Difference</th><th class="num hide-sm">Value</th></tr></thead><tbody id="tk-rows"></tbody></table></div>`,
    foot: `<button class="btn" id="tk-exp">${icon('download')}Export</button><button class="btn" id="tk-print">${icon('print')}Print report</button>
      ${S.aiEnabled ? `<button class="btn" id="tk-ai">${icon('sparkles')}Ask AI about the gaps</button>` : ''}
      <span class="grow"></span><button class="btn danger" id="tk-cancel">Cancel take</button><button class="btn gold" id="tk-apply">${icon('check')}Finish & correct stock</button>`,
    onClose: () => onChange && onChange(),
    onOpen: (m) => {
      const draw = () => {
        if (!take) return;
        const s = take.summary; const open = take.status === 'counting';
        m.querySelector('#tk-title').innerHTML = `${esc(take.title)} <span class="pill ${open ? 'warn' : 'ok'}">${open ? 'counting' : take.status === 'applied' ? 'done ' + fmtDate(take.applied_at) : 'cancelled'}</span>`;
        m.querySelector('#tk-sum').innerHTML = `
          <div class="card tight stat"><div class="lbl">Counted</div><div class="val num">${s.counted}<small> / ${s.totalLines}</small></div><div class="bar"><i style="width:${s.totalLines ? (s.counted / s.totalLines) * 100 : 0}%;background:var(--gold)"></i></div></div>
          <div class="card tight stat"><div class="lbl">Accuracy</div><div class="val num" style="color:${s.accuracyPct >= 95 ? 'var(--ok)' : s.accuracyPct >= 85 ? 'var(--warn)' : 'var(--bad)'}">${s.accuracyPct == null ? '—' : s.accuracyPct + '%'}</div><div class="tiny muted">${s.matching} items match exactly</div></div>
          <div class="card tight stat"><div class="lbl">Missing</div><div class="val num" style="color:var(--bad)">${naira(-s.shortValue)}</div><div class="tiny muted">${s.short} items · ${-s.shortQty} pcs short</div></div>
          <div class="card tight stat"><div class="lbl">Extra found</div><div class="val num" style="color:var(--ok)">${naira(s.overValue)}</div><div class="tiny muted">${s.over} items · ${s.overQty} pcs over</div></div>`;
        const w = q.toLowerCase().split(/\s+/).filter(Boolean);
        const rows = take.lines.filter((l) => (!w.length || w.every((x) => `${l.name} ${l.brand} ${l.barcode || ''} ${l.category}`.toLowerCase().includes(x)))
          && (filter === 'all' || (filter === 'todo' && l.counted_qty == null) || (filter === 'diff' && l.diff) || (filter === 'short' && l.diff < 0) || (filter === 'over' && l.diff > 0)));
        m.querySelector('#tk-rows').innerHTML = rows.slice(0, 400).map((l) => `<tr data-p="${l.product_id}">
          <td><b>${esc(l.name)}</b><div class="tiny muted">${esc([l.category, l.brand, l.barcode].filter(Boolean).join(' · '))}${l.counted_by_name ? ' · counted by ' + esc(l.counted_by_name) : ''}</div></td>
          <td class="num">${int(l.expected)}</td>
          <td class="num">${open ? `<input class="input count-input" type="number" min="0" inputmode="numeric" data-count value="${l.counted_qty ?? ''}" placeholder="—">` : (l.counted_qty ?? '—')}</td>
          <td class="num">${l.diff == null ? '<span class="muted">—</span>' : `<span class="${l.diff > 0 ? 'diff-pos' : l.diff < 0 ? 'diff-neg' : 'diff-zero'}">${l.diff > 0 ? '+' : ''}${l.diff}</span>`}</td>
          <td class="num hide-sm">${l.diff_value ? `<span class="${l.diff_value > 0 ? 'diff-pos' : 'diff-neg'}">${naira(l.diff_value)}</span>` : ''}</td></tr>`).join('')
          || `<tr><td colspan="5">${emptyState('check', filter === 'todo' ? 'Everything is counted' : 'Nothing here')}</td></tr>`;
        m.querySelector('#tk-apply').classList.toggle('hide', !open || !isManager());
        m.querySelector('#tk-cancel').classList.toggle('hide', !open || !isManager());
      };
      const load = async () => { try { take = (await getCached(`/stock-takes/${id}`)).stockTake; draw(); } catch (e) { toast(e.message, 'bad'); } };
      const send = async (lines) => {
        try { await put(`/stock-takes/${id}/count`, { lines }); await load(); } catch (e) { toast(e.message, 'bad'); }
      };
      m.querySelector('#tk-f').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; filter = b.dataset.f; $$('#tk-f button', m).forEach((x) => x.classList.toggle('on', x === b)); draw(); };
      const qi = m.querySelector('#tk-q');
      qi.oninput = debounce(() => { q = qi.value.trim(); draw(); }, 150);
      qi.onkeydown = async (e) => {
        if (e.key !== 'Enter' || !qi.value.trim()) return;
        const code = qi.value.trim(); const p = productList().find((x) => x.barcode === code || x.sku === code);
        if (!p) return toast('Unknown barcode — search by name instead', 'bad');
        qi.value = ''; q = ''; await send([{ productId: p.id, qty: 1, mode: 'add' }]); toast(`+1 ${p.name}`, 'ok');
      };
      m.querySelector('#tk-cam').onclick = () => scanWithCamera(async (code) => {
        const p = productList().find((x) => x.barcode === code); if (!p) return toast('Unknown barcode', 'bad');
        await send([{ productId: p.id, qty: 1, mode: 'add' }]); toast(`+1 ${p.name}`, 'ok');
      });
      m.querySelector('#tk-rows').addEventListener('change', (e) => {
        if (!e.target.matches('[data-count]') || e.target.value === '') return;
        send([{ productId: Number(e.target.closest('tr').dataset.p), qty: N(e.target.value), mode: 'set' }]);
      });
      m.querySelector('#tk-rows').addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.target.matches('[data-count]')) { e.target.blur(); const next = e.target.closest('tr').nextElementSibling; const ni = next && next.querySelector('[data-count]'); if (ni) ni.focus(); }
      });
      m.querySelector('#tk-exp').onclick = () => take && downloadCSV(`stock-take-${take.take_no}.csv`, [['Product', 'Category', 'Brand', 'Barcode', 'System', 'Counted', 'Difference', 'Value'],
        ...take.lines.map((l) => [l.name, l.category, l.brand, l.barcode, l.expected, l.counted_qty ?? '', l.diff ?? '', l.diff_value ?? ''])]);
      m.querySelector('#tk-print').onclick = () => take && printTake(take);
      const ai = m.querySelector('#tk-ai'); if (ai) ai.onclick = () => openAI('Look at the latest stock take. Which gaps look suspicious, what could explain them, and what should I check first?');
      m.querySelector('#tk-cancel').onclick = async () => {
        if (!(await confirmBox('Cancel this stock take?', 'Counts are discarded and stock is not changed.', { ok: 'Cancel it', danger: true }))) return;
        try { await post(`/stock-takes/${id}/cancel`); await load(); } catch (e) { toast(e.message, 'bad'); }
      };
      m.querySelector('#tk-apply').onclick = async () => {
        const s = take.summary;
        let staff = [];
        try { staff = (await getCached('/users')).users.filter((u) => u.active && u.role !== 'viewer'); } catch { /* offline: no list */ }
        const short = -s.shortValue; const over = s.overValue;
        modal({
          title: 'Finish & correct stock',
          body: `<p style="margin-top:0">Stock will be changed to match your count for <b>${s.counted}</b> counted items:</p>
            <div class="grid g2 keep2"><div class="due-box credit">Missing <span class="num">${naira(short)}</span></div><div class="due-box ok">Extra <span class="num">${naira(over)}</span></div></div>
            ${s.notCounted ? `<label class="check" style="margin-top:14px"><input type="checkbox" id="ap-zero"> ${s.notCounted} items were not counted — set them to 0 (only if you're sure they're not in the shop). This adds their value to the missing amount.</label>` : ''}
            <div id="ap-short-box">
              <h4 class="st-q">Where does the missing value go?</h4>
              <div class="choice-list" id="ap-short">
                <label class="choice"><input type="radio" name="aps" value="loss" checked><span><b>Shop loss</b><small>The business carries it (counted against profit).</small></span></label>
                <label class="choice"><input type="radio" name="aps" value="charge"><span><b>Staff must pay</b><small>Becomes money that person owes. Kept apart from customer debts.</small></span></label>
                <label class="choice"><input type="radio" name="aps" value="separate"><span><b>Keep separate — the owner decides later</b><small>Stays in "Money from stock takes" until the owner chooses.</small></span></label>
              </div>
              <div id="ap-charge" class="hide" style="margin-top:10px">
                <div class="form-grid">
                  <label class="field"><span>Who must pay?</span><select class="input" id="ap-person"><option value="">Choose…</option>${staff.map((u) => `<option value="${u.id}">${esc(u.name)} · ${esc(u.role)}${u.locationId ? ' · ' + esc(branchName(u.locationId)) : ''}</option>`).join('')}</select></label>
                  <label class="field"><span>Amount to pay (₦)</span><input class="input" id="ap-amt" type="number" min="1" placeholder="${Math.round(short)}"></label>
                </div>
                <p class="tiny muted" style="margin:4px 0 0">Leave the amount empty to use the counted value. You can set a different amount, for example at selling price.</p>
              </div>
            </div>
            <div id="ap-over-box" class="${over > 0 ? '' : 'hide'}">
              <h4 class="st-q">Where does the extra value go?</h4>
              <div class="choice-list">
                <label class="choice"><input type="radio" name="apo" value="gain" checked><span><b>Shop gain</b><small>Extra items are added to stock as normal.</small></span></label>
                <label class="choice"><input type="radio" name="apo" value="offset"><span><b>Use it to cover the missing value</b><small>The missing amount is reduced by the extra first.</small></span></label>
                <label class="choice"><input type="radio" name="apo" value="separate"><span><b>Keep separate — the owner decides later</b></span></label>
              </div>
            </div>
            <label class="field" style="margin-top:12px"><span>Note (optional)</span><input class="input" id="ap-note" maxlength="200" placeholder="e.g. 2 screens missing from the glass case"></label>
            <p class="small muted">Every change is recorded in each product's history as "Stock take".</p>`,
          foot: '<button class="btn" data-close>Back</button><button class="btn gold" id="ap-ok">Correct stock now</button>',
          onOpen: (mm, cl) => {
            const sel = (n) => (mm.querySelector(`input[name="${n}"]:checked`) || {}).value;
            const z = mm.querySelector('#ap-zero');
            const sync = () => {
              const zeroing = !!(z && z.checked);
              mm.querySelector('#ap-short-box').classList.toggle('hide', !(short > 0 || zeroing));
              mm.querySelector('#ap-charge').classList.toggle('hide', sel('aps') !== 'charge');
            };
            mm.addEventListener('change', sync); sync();
            mm.querySelector('#ap-ok').onclick = async () => {
              const shortage = { treatment: sel('aps'), note: mm.querySelector('#ap-note').value.trim() };
              if (shortage.treatment === 'charge') {
                shortage.personId = Number(mm.querySelector('#ap-person').value) || null;
                if (!shortage.personId) return toast('Choose who must pay', 'bad');
                const a = mm.querySelector('#ap-amt').value; if (a) shortage.amount = N(a);
              }
              const btn = mm.querySelector('#ap-ok'); btn.disabled = true;
              try {
                const r = await post(`/stock-takes/${id}/apply`, { zeroUncounted: !!(z && z.checked), shortage, surplus: { treatment: sel('apo'), note: shortage.note } });
                take = r.stockTake; draw(); cl(); await refresh(); toast(`Done — ${r.changed} products corrected`, 'ok'); window.dispatchEvent(new Event('mtech:stmoney'));
              } catch (e) { toast(e.message, 'bad'); btn.disabled = false; }
            };
          },
        });
      };
      load();
    },
  });
  return close;
}

function printTake(t) {
  const s = t.summary;
  const diffs = t.lines.filter((l) => l.diff).sort((a, b) => a.diff_value - b.diff_value);
  const box = document.getElementById('print');
  box.innerHTML = `<style>@page{size:A4;margin:14mm}#print{font:10pt/1.4 'Plus Jakarta Sans',Arial,sans-serif;color:#0f1d33}#print h1{margin:0;color:#0b1f3a}
    #print table{width:100%;border-collapse:collapse;margin-top:10px}#print th{background:#0b1f3a;color:#fff;text-align:left;padding:5px 7px;font-size:8.5pt}#print td{padding:5px 7px;border-bottom:1px solid #e3e8f0}
    #print .r{text-align:right}#print .neg{color:#d23f3f;font-weight:700}#print .pos{color:#16865a;font-weight:700}#print .k{display:inline-block;margin-right:18px}</style>
    <h1>Stock take report</h1><div>${esc(t.title)} · ${esc(t.location_name)} · ${esc(t.take_no)} · started ${fmtDateTime(t.started_at)}${t.applied_at ? ' · applied ' + fmtDateTime(t.applied_at) : ''}</div>
    <p><span class="k">Counted: <b>${s.counted}/${s.totalLines}</b></span><span class="k">Accuracy: <b>${s.accuracyPct ?? '—'}%</b></span>
      <span class="k">Missing: <b class="neg">${naira(-s.shortValue)}</b></span><span class="k">Extra: <b class="pos">${naira(s.overValue)}</b></span><span class="k">Net: <b>${naira(s.netValue)}</b></span></p>
    <table><thead><tr><th>Product</th><th>Category</th><th class="r">System</th><th class="r">Counted</th><th class="r">Diff</th><th class="r">Value</th></tr></thead><tbody>
    ${diffs.map((l) => `<tr><td>${esc(l.name)}</td><td>${esc(l.category)}</td><td class="r">${l.expected}</td><td class="r">${l.counted_qty}</td><td class="r ${l.diff < 0 ? 'neg' : 'pos'}">${l.diff > 0 ? '+' : ''}${l.diff}</td><td class="r ${l.diff < 0 ? 'neg' : 'pos'}">${naira(l.diff_value)}</td></tr>`).join('') || '<tr><td colspan="6">No differences — everything matches.</td></tr>'}
    </tbody></table><p style="margin-top:24px">Counted by: ____________________ &nbsp;&nbsp; Checked by: ____________________</p>`;
  nativePrint();
}
