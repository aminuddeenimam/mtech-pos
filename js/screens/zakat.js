// ZAKAT — owner only. Works out zakat on the business the way most scholars teach for trade:
//   (stock valued on the zakat day + cash + bank + money customers will pay) − debts the business must pay now
//   If that is at or above the nisab (the value of 85 g of gold), zakat is 2.5% of it, once a lunar year (hawl).
// Stock value and customer debts come from the server; cash, bank, other assets, debts owed and the gold price
// are typed in by the owner and kept private (never sent to staff devices).
import { icon } from '../icons.js';
import { $, esc, naira, N, int, toast, isoDate, emptyState } from '../util.js';
import { get, put } from '../store.js';
import { printReport } from '../print.js';

const LUNAR_YEAR_DAYS = 354;

export async function render(root) {
  root.innerHTML = '<div class="skel" style="height:320px"></div>';
  let d;
  try { d = await get('/reports/zakat'); } catch (e) { root.innerHTML = `<div class="card">${emptyState('wifiOff', e.offline ? 'Zakat needs internet' : 'Could not load', e.offline ? 'Stock values, gold price and customer debts come from the server. Open this again when the internet is back.' : e.message)}</div>`; return; }
  const s = d.saved || {};
  const live = d.live || {};
  const f = {
    basis: s.basis || 'owner', goldPrice: s.goldPrice || '', cash: s.cash || '', bank: s.bank || '', other: s.other || '',
    payables: s.payables || '', includeOld: !!s.includeOld, hawlDate: s.hawlDate || '',
    useLive: s.useLive !== false && !!live.goldNgnGram, nisabBy: s.nisabBy || 'gold', useTills: s.useTills !== false,
    lines: Array.isArray(s.lines) ? s.lines.map((l) => ({ ...l })) : [],
  };
  const stockBy = { owner: d.stock.ownerValue, wholesale: d.stock.wholesaleValue, cost: d.stock.costValue };
  const transitBy = { owner: d.transit.ownerValue, wholesale: d.transit.wholesaleValue, cost: d.transit.costValue };
  const liveAt = live.at ? new Date(live.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

  root.innerHTML = `
    <div class="card" style="margin-bottom:16px"><div class="row wrap" style="gap:14px;align-items:flex-start">
      <div class="ico i-gold" style="flex:none">${icon('moon')}</div>
      <div class="grow"><h3 style="margin:0 0 4px">Zakat on the business</h3>
        <p class="small muted" style="margin:0">Zakat is <b>2.5%</b> of what the business owns for trade, once every lunar year (354 days), when it is at or above the <b>nisab</b> — the value of <b>85 g of gold</b> (or 595 g of silver).
        Stock and customer debts are filled in from the app. Type in the cash, bank and what the business owes. These figures stay private: only you see them.</p></div>
      <button class="btn" id="zk-print">${icon('print')}Print / PDF</button></div></div>
    <div class="grid" style="grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:16px" id="zk-grid">
      <div class="card">
        <h3 style="margin-top:0">1. What the business owns</h3>
        <div class="zk-row"><div><b>Stock (all branches)</b><div class="tiny muted">${int(d.stock.units)} pieces · valued at:</div>
          <div class="tabs sm" id="zk-basis" style="margin-top:6px;flex-wrap:wrap">
            <button data-b="owner">Owner's price</button><button data-b="wholesale">Wholesale price</button><button data-b="cost">Cost price</button></div></div>
          <b class="num" id="zk-stock"></b></div>
        <p class="tiny muted" id="zk-basis-help" style="margin:-4px 0 10px"></p>
        <div class="zk-row"><div><b>Goods in transit</b><div class="tiny muted">${int(d.transit.units)} pieces sent between branches, not yet received</div></div><b class="num" id="zk-transit"></b></div>
        <div class="zk-row"><div><b>Cash in the open tills</b><div class="tiny muted">${d.tills.open.length ? d.tills.open.map((t) => `${esc(t.branch.replace(/^M-Tech\s+/i, ''))} ${naira(t.expectedCash)}`).join(' · ') : 'No till is open right now'}</div>
          <label class="check tiny" style="margin-top:4px"><input type="checkbox" id="zk-tills"> Count it (untick if you count all cash yourself below)</label></div><b class="num">${naira(d.tills.total)}</b></div>
        <label class="zk-row field"><span><b>Other cash</b><div class="tiny muted">Cash kept outside the tills (safe, at home for the business)</div></span><input class="input num" id="zk-cash" type="number" min="0" placeholder="0"></label>
        <label class="zk-row field"><span><b>Money in the bank</b><div class="tiny muted">Business accounts, POS and mobile money balances</div></span><input class="input num" id="zk-bank" type="number" min="0" placeholder="0"></label>
        <label class="zk-row field"><span><b>Other trade assets</b><div class="tiny muted">Money paid to suppliers in advance, goods kept outside the shops…</div></span><input class="input num" id="zk-other" type="number" min="0" placeholder="0"></label>
        <div class="zk-row"><div><b>Money customers owe (last 12 months)</b><div class="tiny muted">Debts you expect to be paid</div></div><b class="num">${naira(d.receivables.recent)}</b></div>
        <div class="zk-row"><div><b>Old debts (over 12 months)</b><div class="tiny muted">Doubtful: most scholars count these only when they are paid</div>
          <label class="check tiny" style="margin-top:4px"><input type="checkbox" id="zk-old"> Count them anyway</label></div><b class="num muted">${naira(d.receivables.old)}</b></div>
        ${d.faultyUnits ? `<p class="tiny muted" style="margin:8px 0 0">${int(d.faultyUnits)} faulty pieces kept in the shop are left out (not for sale).</p>` : ''}
        <h3>2. What the business owes now</h3>
        <label class="zk-row field"><span><b>Debts to pay</b><div class="tiny muted">Money owed to suppliers and others, due now (not long-term loans)</div></span><input class="input num" id="zk-pay" type="number" min="0" placeholder="0"></label>
        <h3>3. Other items <span class="tiny muted" style="font-weight:600">— add anything else</span></h3>
        <p class="tiny muted" style="margin:-4px 0 8px">Things the business owns (money lent out, goods kept elsewhere…) or must pay (rent due, salaries owed, other expenses due now).</p>
        <div id="zk-lines"></div>
        <button class="btn sm" id="zk-add" style="margin-top:8px">${icon('plus')}Add an item</button>
        <h3>4. Nisab and date</h3>
        <div class="zk-row"><div><b>Nisab measured by</b><div class="tabs sm" id="zk-nb" style="margin-top:6px"><button data-n="gold">Gold — 85 g</button><button data-n="silver">Silver — 595 g</button></div></div></div>
        <label class="zk-row field"><span><b>Price per gram (₦)</b><div class="tiny muted" id="zk-live-txt"></div>
          ${live.goldNgnGram ? '<label class="check tiny" style="margin-top:4px"><input type="checkbox" id="zk-live"> Use the live price (updates by itself)</label>' : ''}</span><input class="input num" id="zk-gold" type="number" min="0" placeholder="e.g. 150000"></label>
        <label class="zk-row field"><span><b>Zakat year started on</b><div class="tiny muted">The day the business first reached nisab, or your last zakat day</div></span><input class="input" id="zk-hawl" type="date" max="${isoDate(new Date())}"></label>
        <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn primary" id="zk-save">${icon('check')}Save figures</button></div>
      </div>
      <div class="col" style="gap:16px">
        <div class="card zk-result" id="zk-result"></div>
        <div class="card"><h3 style="margin-top:0">How it is worked out</h3>
          <ol class="small" style="margin:0;padding-left:18px;line-height:1.6">
            <li>Add up stock, cash, bank, other trade assets and the debts customers will pay.</li>
            <li>Take away the debts the business must pay now.</li>
            <li>If what is left is at or above the nisab (85 g × gold price), zakat is <b>2.5%</b> of it.</li>
            <li>It is due once a lunar year (354 days) from the start of your zakat year.</li></ol>
          <p class="tiny muted" style="margin:10px 0 0">Shop fittings, furniture, computers and the shop building are not counted — only what is kept for trade. Scholars differ on some details (for example whether stock is valued at selling or cost price), so ask your scholar if unsure.</p></div>
      </div>
    </div>`;
  if (window.innerWidth <= 980) $('#zk-grid', root).style.gridTemplateColumns = 'minmax(0,1fr)';

  const set = (id, v) => { $(id, root).value = v; };
  set('#zk-cash', f.cash); set('#zk-bank', f.bank); set('#zk-other', f.other); set('#zk-pay', f.payables); set('#zk-gold', f.goldPrice); set('#zk-hawl', f.hawlDate);
  $('#zk-old', root).checked = f.includeOld;
  $('#zk-tills', root).checked = f.useTills;
  if ($('#zk-live', root)) $('#zk-live', root).checked = f.useLive;
  const lineRow = (l, i) => `<div class="zk-line-row" data-i="${i}"><input class="input" data-k="name" placeholder="e.g. Rent due" maxlength="80" value="${esc(l.name || '')}">
      <select class="input" data-k="kind"><option value="own" ${l.kind !== 'owe' ? 'selected' : ''}>+ Owns</option><option value="owe" ${l.kind === 'owe' ? 'selected' : ''}>− Must pay</option></select>
      <input class="input num" data-k="amount" type="number" min="0" placeholder="0" value="${l.amount || ''}"><button class="icon-btn" data-del="${i}" aria-label="Remove">${icon('x')}</button></div>`;
  const drawLines = () => { $('#zk-lines', root).innerHTML = f.lines.length ? f.lines.map(lineRow).join('') : '<p class="tiny muted" style="margin:0">No other items.</p>'; };
  drawLines();
  $('#zk-add', root).onclick = () => { f.lines.push({ name: '', amount: '', kind: 'owe' }); drawLines(); draw(); const r = $('#zk-lines', root).lastElementChild; if (r) r.querySelector('input').focus(); };
  $('#zk-lines', root).addEventListener('input', (e) => { const row = e.target.closest('[data-i]'); if (!row) return; const l = f.lines[Number(row.dataset.i)]; l[e.target.dataset.k] = e.target.dataset.k === 'amount' ? N(e.target.value) : e.target.value; draw(); });
  $('#zk-lines', root).addEventListener('change', (e) => { const row = e.target.closest('[data-i]'); if (!row) return; f.lines[Number(row.dataset.i)][e.target.dataset.k] = e.target.value; draw(); });
  $('#zk-lines', root).addEventListener('click', (e) => { const b = e.target.closest('[data-del]'); if (!b) return; f.lines.splice(Number(b.dataset.del), 1); drawLines(); draw(); });
  $('#zk-nb', root).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; f.nisabBy = b.dataset.n; draw(); };
  const BASIS_HELP = {
    owner: "The price you would sell at today. Most scholars value trade goods at their selling (market) price on the zakat day.",
    wholesale: 'The price you would get selling in bulk. A good choice if you mostly sell wholesale.',
    cost: d.stock.missingCost ? `What the stock cost you. ${int(d.stock.missingCost)} items have no cost price yet, so this is too low until costs are added.` : 'What the stock cost you to buy. Some scholars allow this; it gives a lower figure.',
  };

  function calc() {
    f.cash = N($('#zk-cash', root).value); f.bank = N($('#zk-bank', root).value); f.other = N($('#zk-other', root).value);
    f.payables = N($('#zk-pay', root).value); f.includeOld = $('#zk-old', root).checked; f.hawlDate = $('#zk-hawl', root).value;
    f.useTills = $('#zk-tills', root).checked; f.useLive = !!($('#zk-live', root) && $('#zk-live', root).checked);
    const livePrice = f.nisabBy === 'silver' ? live.silverNgnGram : live.goldNgnGram;
    const gi = $('#zk-gold', root);
    if (f.useLive && livePrice) { gi.value = livePrice; gi.readOnly = true; } else gi.readOnly = false;
    f.goldPrice = N(gi.value);
    const grams = f.nisabBy === 'silver' ? 595 : 85;
    const stock = N(stockBy[f.basis]); const transit = N(transitBy[f.basis]); const tills = f.useTills ? N(d.tills.total) : 0;
    const owed = N(d.receivables.recent) + (f.includeOld ? N(d.receivables.old) : 0);
    const extraOwn = f.lines.filter((l) => l.kind !== 'owe').reduce((a, l) => a + N(l.amount), 0);
    const extraOwe = f.lines.filter((l) => l.kind === 'owe').reduce((a, l) => a + N(l.amount), 0);
    const assets = stock + transit + tills + f.cash + f.bank + f.other + owed + extraOwn;
    const debts = f.payables + extraOwe;
    const net = Math.max(0, assets - debts);
    const nisab = Math.round(f.goldPrice * grams);
    const reached = nisab > 0 && net >= nisab;
    const due = reached ? Math.round(net * 0.025) : 0;
    let dueDate = null; let daysLeft = null;
    if (f.hawlDate) { dueDate = new Date(new Date(f.hawlDate).getTime() + LUNAR_YEAR_DAYS * 864e5); daysLeft = Math.ceil((dueDate - Date.now()) / 864e5); }
    return { stock, transit, tills, owed, extraOwn, extraOwe, debts, grams, assets, net, nisab, reached, due, dueDate, daysLeft };
  }

  function draw() {
    $('#zk-basis', root).querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.b === f.basis));
    $('#zk-basis-help', root).textContent = BASIS_HELP[f.basis];
    $('#zk-nb', root).querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.n === f.nisabBy));
    const c = calc();
    $('#zk-stock', root).textContent = naira(c.stock); $('#zk-transit', root).textContent = naira(c.transit);
    const metal = f.nisabBy === 'silver' ? 'silver' : '24-carat gold';
    $('#zk-live-txt', root).innerHTML = live.goldNgnGram
      ? (f.useLive ? `Live ${metal} price: world price × $1 = ₦${int(live.usdNgn)} · updated ${esc(liveAt)}${live.stale ? ' (last known)' : ''}` : `Your own price for ${metal}. Live price: ${naira(f.nisabBy === 'silver' ? live.silverNgnGram : live.goldNgnGram)}/g`)
      : `${esc(live.error || 'Live price not available')} — type today's ${metal} price in Kano`;
    $('#zk-result', root).innerHTML = `
      <div class="lbl">Zakat to pay</div>
      <div class="zk-due num">${c.nisab ? naira(c.due) : '—'}</div>
      <div class="small" style="margin-bottom:12px">${!c.nisab ? 'Enter today\'s gold price to check the nisab.' : c.reached ? '2.5% of the zakatable wealth below.' : '<b>Below the nisab</b> — no zakat is due on the business this year.'}</div>
      <div class="zk-line"><span>Total owned for trade</span><b class="num">${naira(c.assets)}</b></div>
      <div class="zk-line"><span>Less debts and amounts to pay now</span><b class="num">− ${naira(c.debts)}</b></div>
      <div class="zk-line big"><span>Zakatable wealth</span><b class="num">${naira(c.net)}</b></div>
      <div class="zk-line"><span>Nisab (${c.grams} g ${f.nisabBy})</span><b class="num">${c.nisab ? naira(c.nisab) : '—'}</b></div>
      ${c.nisab ? `<div class="bar" style="height:8px;margin:8px 0 4px"><i style="width:${Math.min(100, (c.net / c.nisab) * 100)}%;background:var(--gold)"></i></div><div class="tiny muted">${c.reached ? `${(c.net / c.nisab).toFixed(1)}× the nisab` : `${((c.net / c.nisab) * 100).toFixed(0)}% of the nisab`}</div>` : ''}
      ${c.dueDate ? `<div class="zk-when ${c.daysLeft <= 0 ? 'now' : ''}">${icon('clock')} ${c.daysLeft <= 0 ? `<b>Due now</b> — the lunar year ended on ${c.dueDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}` : `Due on <b>${c.dueDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</b> · ${c.daysLeft} days from now`}</div>` : '<div class="tiny muted" style="margin-top:10px">Add the date your zakat year started to see when it is due.</div>'}`;
  }

  $('#zk-basis', root).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; f.basis = b.dataset.b; draw(); };
  root.querySelectorAll('input').forEach((i) => { i.oninput = draw; i.onchange = draw; });
  $('#zk-save', root).onclick = async () => {
    calc();
    try { await put('/reports/zakat', { ...f }); toast('Zakat figures saved (private to you)', 'ok'); } catch (e) { toast(e.message, 'bad'); }
  };
  $('#zk-print', root).onclick = () => {
    const c = calc();
    const basisName = { owner: "owner's price", wholesale: 'wholesale price', cost: 'cost price' }[f.basis];
    printReport({ title: 'Zakat calculation', sub: `All branches · ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`, html: `
      <div class="sum"><div>Zakatable wealth<b>${naira(c.net)}</b></div><div>Nisab (85 g gold)<b>${c.nisab ? naira(c.nisab) : '—'}</b></div><div>Zakat to pay (2.5%)<b>${c.nisab ? naira(c.due) : '—'}</b></div></div>
      <table><thead><tr><th>Item</th><th class="r">Amount</th></tr></thead><tbody>
        <tr><td>Stock, all branches (${int(d.stock.units)} pieces, at ${basisName})</td><td class="r">${naira(c.stock)}</td></tr>
        <tr><td>Goods in transit between branches</td><td class="r">${naira(c.transit)}</td></tr>
        <tr><td>Cash in the open tills</td><td class="r">${naira(c.tills)}</td></tr>
        <tr><td>Other cash (outside the tills)</td><td class="r">${naira(f.cash)}</td></tr>
        <tr><td>Money in the bank</td><td class="r">${naira(f.bank)}</td></tr>
        <tr><td>Other trade assets</td><td class="r">${naira(f.other)}</td></tr>
        <tr><td>Money customers owe${f.includeOld ? ' (including old debts)' : ' (last 12 months)'}</td><td class="r">${naira(c.owed)}</td></tr>
        ${f.lines.filter((l) => l.kind !== 'owe' && N(l.amount)).map((l) => `<tr><td>${esc(l.name || 'Other item')}</td><td class="r">${naira(l.amount)}</td></tr>`).join('')}
        <tr class="st"><td>Total owned for trade</td><td class="r">${naira(c.assets)}</td></tr>
        <tr><td>Less: debts to pay now</td><td class="r neg">− ${naira(f.payables)}</td></tr>
        ${f.lines.filter((l) => l.kind === 'owe' && N(l.amount)).map((l) => `<tr><td>Less: ${esc(l.name || 'Other amount to pay')}</td><td class="r neg">− ${naira(l.amount)}</td></tr>`).join('')}
        <tr class="gt"><td>Zakatable wealth</td><td class="r">${naira(c.net)}</td></tr>
        <tr><td>${f.nisabBy === 'silver' ? 'Silver' : 'Gold'} price per gram × ${c.grams} g${f.useLive ? ' (live price, ' + esc(liveAt) + ')' : ''}</td><td class="r">${naira(f.goldPrice)} × ${c.grams} = ${naira(c.nisab)}</td></tr>
        <tr class="gt"><td>ZAKAT DUE (2.5%)</td><td class="r">${c.reached ? naira(c.due) : 'Below nisab — none due'}</td></tr>
      </tbody></table>
      ${c.dueDate ? `<p>Zakat year: ${new Date(f.hawlDate).toLocaleDateString('en-GB')} to ${c.dueDate.toLocaleDateString('en-GB')} (354 days).</p>` : ''}
      <p class="muted" style="font-size:8pt">Worked out on what the business holds for trade on the day. Old debts (over 12 months) ${f.includeOld ? 'are included' : 'are left out until they are paid'}. Ask your scholar about anything you are unsure of.</p>
      <div class="sign"><span>Prepared by: ____________________</span><span>Paid on: ____________________</span></div>` });
  };
  draw();
}
