// ITEM REQUESTS — a branch asks another branch for items. The other branch sends them (it becomes a transfer)
// or says it cannot. Red dot = requests waiting for this branch to answer.
import { icon } from '../icons.js';
import { $, esc, naira, N, toast, modal, fmtDateTime, emptyState } from '../util.js';
import { S, on, get, post, refresh, productList, qtyOf, branchName, isOwner, pollNotes, resetDevice, sendOrQueue, getCached } from '../store.js';

const STATUS = { open: ['Waiting', 'warn'], sent: ['Sent — on the way', 'info'], received: ['Received', 'ok'], declined: ['Declined', 'bad'], cancelled: ['Cancelled', 'grey'] };
const others = () => S.locations.filter((l) => l.active !== false && l.id !== S.branchId);

export async function render(root) {
  let box = 'incoming'; let data = [];
  root.innerHTML = `<div class="card"><div class="card-head"><h3>Item requests — ${esc(branchName(S.branchId))}</h3>
      <button class="btn primary" id="new" style="margin-left:auto">${icon('send')}Request items</button></div>
    <p class="small muted" style="margin-top:0">Ask another branch to send you items. They send them as a transfer, or tell you they cannot — you get a notification either way.</p>
    <div class="tabs" id="box" style="margin-bottom:12px"><button data-b="incoming" class="on">Asked of us <i class="ndot n hide" data-cnt></i></button><button data-b="outgoing">Our requests</button><button data-b="all">All</button></div>
    <div id="list"><div class="skel" style="height:120px"></div></div></div>`;

  const draw = () => {
    const waiting = data.filter((q) => q.status === 'open' && q.to_location_id === S.branchId).length;
    const cnt = root.querySelector('[data-cnt]'); cnt.textContent = waiting; cnt.classList.toggle('hide', !waiting);
    const rows = data.filter((q) => box === 'all' || (box === 'incoming' ? q.to_location_id === S.branchId : q.from_location_id === S.branchId));
    $('#list', root).innerHTML = rows.length ? `<div class="list">${rows.map((q) => {
      const forUs = q.to_location_id === S.branchId && q.status === 'open';
      return `<div class="li click" data-id="${q.id}" style="align-items:flex-start">
        <span class="avatar" style="flex:none;${forUs ? 'background:var(--bad);color:#fff' : ''}">${icon(q.to_location_id === S.branchId ? 'download' : 'upload')}</span>
        <div class="grow" style="min-width:0"><div class="row wrap" style="gap:6px"><b>${esc(q.request_no)}</b><span class="pill ${STATUS[q.status][1]}">${STATUS[q.status][0]}</span>${forUs ? '<i class="ndot"></i>' : ''}</div>
          <div class="small">${q.to_location_id === S.branchId ? `<b>${esc(q.from_name)}</b> asks us` : `We asked <b>${esc(q.to_name)}</b>`} · ${q.units} piece${q.units === 1 ? '' : 's'}</div>
          <div class="tiny muted" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(q.summary || '')}</div>
          <div class="tiny muted">${fmtDateTime(q.created_at)} · ${esc(q.user_name || '')}${q.note ? ' · “' + esc(q.note) + '”' : ''}</div></div>
        ${forUs ? `<button class="btn sm primary" data-act>${icon('send')}Answer</button>` : ''}</div>`;
    }).join('')}</div>`
      : emptyState('send', box === 'incoming' ? 'No requests from other branches' : 'No requests yet', 'Tap “Request items” to ask another branch for stock.');
    root.querySelectorAll('.avatar svg').forEach((s) => { s.style.width = '18px'; s.style.height = '18px'; });
  };
  const load = async () => {
    try { data = (await getCached('/requests')).requests; draw(); } catch (e) { $('#list', root).innerHTML = emptyState('wifiOff', 'Requests need internet', e.message); }
  };
  $('#box', root).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; box = b.dataset.b; root.querySelectorAll('#box button').forEach((x) => x.classList.toggle('on', x === b)); draw(); };
  $('#list', root).onclick = (e) => { const li = e.target.closest('[data-id]'); if (li) openRequest(Number(li.dataset.id), load); };
  $('#new', root).onclick = () => newRequest({ after: load });
  await load();
  const want = Number((S.routeParams && S.routeParams.get('id')) || 0); if (want) openRequest(want, load); // opened from a notification
  let seen = JSON.stringify(S.notes && S.notes.counts);
  return on((w) => { if (w === 'notes') { const now = JSON.stringify(S.notes.counts); if (now !== seen) { seen = now; load(); } } });
}

// ---- Ask another branch (can be opened from anywhere with items already chosen) ----
export function newRequest({ after, items = [], toLocationId } = {}) {
  if (!S.branchId) return toast('Choose your branch at the top first', 'bad');
  const lines = items.map((p) => ({ p, qty: 1 }));
  let to = toLocationId || null;
  modal({
    title: 'Request items from a branch', size: 'wide',
    body: `<label class="field"><span>Ask which branch?</span><div class="tabs" id="q-to" style="flex-wrap:wrap;height:auto">${others().map((l) => `<button data-l="${l.id}">${esc(l.name.replace(/^M-Tech /, ''))}</button>`).join('')}</div></label>
      <div style="position:relative;margin-top:12px"><label class="search">${icon('search')}<input id="q-q" placeholder="Type the item you need…" autocomplete="off"></label>
        <div class="list card tight hide" id="q-drop" style="position:absolute;left:0;right:0;z-index:5;max-height:260px;overflow:auto;margin-top:4px"></div></div>
      <div class="table-wrap" style="margin-top:10px"><table class="t"><thead><tr><th>Item</th><th class="num hide-sm">We have</th><th class="num" id="q-th">They have</th><th class="num">Need</th><th class="hide-sm"></th></tr></thead><tbody id="q-lines"></tbody></table></div>
      <label class="field" style="margin-top:12px"><span>Message (optional)</span><input class="input" id="q-note" placeholder="e.g. customer waiting, send today"></label>`,
    foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="q-ok">${icon('send')}Send request</button>`,
    onOpen: (m, close) => {
      const g = (q) => m.querySelector(q);
      const drawTo = () => { g('#q-to').querySelectorAll('button').forEach((b) => b.classList.toggle('on', Number(b.dataset.l) === to)); g('#q-th').textContent = to ? `${branchName(to).replace(/^M-Tech /, '')} has` : 'They have'; };
      const drawLines = () => {
        g('#q-lines').innerHTML = lines.map((l, i) => `<tr data-i="${i}"><td><b class="small">${esc(l.p.name)}</b></td><td class="num hide-sm">${qtyOf(l.p.id)}</td>
          <td class="num">${to ? `<b style="color:${qtyOf(l.p.id, to) >= l.qty ? 'var(--ok)' : 'var(--bad)'}">${qtyOf(l.p.id, to)}</b>` : '—'}</td>
          <td class="num"><div class="qty" style="display:inline-flex"><button data-d>−</button><input data-q value="${l.qty}" inputmode="numeric"><button data-u>+</button></div></td>
          <td class="num hide-sm"><button class="btn sm" data-x>${icon('trash')}</button></td></tr>`).join('') || '<tr><td colspan="5" class="small muted">Search above and pick the items you need</td></tr>';
      };
      // suggest the branch that has the most of the first item
      if (!to && lines.length) { const best = others().map((l) => ({ id: l.id, q: qtyOf(lines[0].p.id, l.id) })).sort((a, b) => b.q - a.q)[0]; if (best && best.q > 0) to = best.id; }
      g('#q-to').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; to = Number(b.dataset.l); drawTo(); drawLines(); };
      let hits = []; const drop = g('#q-drop');
      g('#q-q').oninput = () => {
        const w = g('#q-q').value.toLowerCase().split(/\s+/).filter(Boolean);
        if (!w.length) { drop.classList.add('hide'); return; }
        hits = productList().filter((p) => p.active !== false && p.track_stock !== false && w.every((t) => `${p.name} ${p.brand} ${p.compatibility} ${p.sku} ${p.barcode}`.toLowerCase().includes(t))).slice(0, 12);
        drop.innerHTML = hits.map((p, i) => {
          const where = others().map((l) => ({ n: l.name.replace(/^M-Tech /, ''), q: qtyOf(p.id, l.id) })).filter((x) => x.q > 0);
          return `<div class="li click" data-h="${i}"><div class="grow"><b class="small">${esc(p.name)}</b><div class="tiny muted">${where.length ? 'At: ' + where.map((x) => `${esc(x.n)} (${x.q})`).join(', ') : 'No other branch has it'}</div></div><span class="tiny muted">we have ${qtyOf(p.id)}</span></div>`;
        }).join('') || '<div class="small muted" style="padding:8px">No item found</div>';
        drop.classList.remove('hide');
      };
      drop.onclick = (e) => {
        const li = e.target.closest('[data-h]'); if (!li) return; const p = hits[Number(li.dataset.h)];
        const ex = lines.find((l) => l.p.id === p.id); if (ex) ex.qty += 1; else lines.push({ p, qty: 1 });
        if (!to) { const best = others().map((l) => ({ id: l.id, q: qtyOf(p.id, l.id) })).sort((a, b) => b.q - a.q)[0]; if (best && best.q > 0) { to = best.id; drawTo(); } }
        g('#q-q').value = ''; drop.classList.add('hide'); drawLines();
      };
      g('#q-lines').onclick = (e) => {
        const tr = e.target.closest('tr[data-i]'); if (!tr) return; const i = Number(tr.dataset.i);
        if (e.target.closest('[data-u]')) lines[i].qty += 1; else if (e.target.closest('[data-d]')) lines[i].qty = Math.max(1, lines[i].qty - 1); else if (e.target.closest('[data-x]')) lines.splice(i, 1); else return;
        drawLines();
      };
      g('#q-lines').onchange = (e) => { const tr = e.target.closest('tr[data-i]'); if (tr) { lines[Number(tr.dataset.i)].qty = Math.max(1, Math.round(N(e.target.value)) || 1); drawLines(); } };
      g('#q-ok').onclick = async () => {
        if (!to) return toast('Choose the branch you are asking', 'bad');
        if (!lines.length) return toast('Add the items you need', 'bad');
        const btn = g('#q-ok'); btn.disabled = true;
        try {
          const r = await sendOrQueue('POST', '/requests', { toLocationId: to, note: g('#q-note').value, lines: lines.map((l) => ({ productId: l.p.id, qty: l.qty })) }, { label: 'Item request' });
          if (r.queued) { toast('Request saved on this device — sent when the internet is back', 'ok'); close(); return; }
          toast(`Request ${r.request.request_no} sent to ${branchName(to)}`, 'ok'); close(); if (after) after();
        } catch (e) { toast(e.message, 'bad'); btn.disabled = false; if (e.code === 'STALE_ITEM') { await resetDevice(); close(); } }
      };
      drawTo(); drawLines();
    },
  });
}

// ---- One request: answer it (send / decline), cancel it, or follow its transfer ----
async function openRequest(id, after) {
  let q;
  try { q = (await getCached(`/requests/${id}`)).request; } catch (e) { return toast(e.message, 'bad'); }
  const forUs = q.to_location_id === S.branchId || (isOwner() && q.to_location_id === S.branchId);
  const ours = q.from_location_id === S.branchId;
  const canAnswer = forUs && q.status === 'open';
  modal({
    title: `${esc(q.request_no)} <span class="pill ${STATUS[q.status][1]}">${STATUS[q.status][0]}</span>`, size: 'wide',
    body: `<p class="small" style="margin-top:0"><b>${esc(q.from_name)}</b> asked <b>${esc(q.to_name)}</b> · ${fmtDateTime(q.created_at)} · ${esc(q.user_name || '')}</p>
      ${q.note ? `<div class="card tight flat small" style="background:var(--input);margin-bottom:10px">“${esc(q.note)}”</div>` : ''}
      <div class="table-wrap"><table class="t"><thead><tr><th>Item</th><th class="num">Asked</th><th class="num">${esc(q.to_name.replace(/^M-Tech /, ''))} has</th>${canAnswer ? '<th class="num">Send</th>' : ''}</tr></thead><tbody>
      ${q.lines.map((l) => `<tr data-p="${l.product_id}"><td>${esc(l.name)}</td><td class="num"><b>${l.qty}</b></td><td class="num" style="color:${N(l.their_stock) >= l.qty ? 'var(--ok)' : 'var(--bad)'}">${N(l.their_stock)}</td>
        ${canAnswer ? `<td class="num"><div class="qty" style="display:inline-flex"><button data-d>−</button><input data-q value="${Math.max(0, Math.min(l.qty, N(l.their_stock)))}" inputmode="numeric"><button data-u>+</button></div></td>` : ''}</tr>`).join('')}</tbody></table></div>
      ${q.status === 'declined' ? `<p class="small" style="color:var(--bad)"><b>Declined</b> by ${esc(q.responded_by_name || '')}${q.response_note ? ': ' + esc(q.response_note) : ''}</p>` : ''}
      ${q.transfer_no ? `<p class="small">Sent as transfer <a href="#/transfers?id=${q.transfer_id}" data-close><b>${esc(q.transfer_no)}</b></a> ${q.transfer_status === 'sent' ? '— on the way' : q.transfer_status === 'received' ? '— received' : ''}${q.response_note ? ` · “${esc(q.response_note)}”` : ''}</p>` : ''}
      ${canAnswer ? `<label class="field" style="margin-top:10px"><span>Message back (optional)</span><input class="input" id="a-note" placeholder="e.g. only 2 left, sending with the bike now"></label>` : ''}`,
    foot: `<button class="btn" data-close>Close</button>
      ${canAnswer ? `<button class="btn danger" id="a-no">${icon('ban')}Cannot send</button><button class="btn primary" id="a-yes">${icon('truck')}Send items</button>` : ''}
      ${ours && q.status === 'open' ? `<button class="btn danger" id="a-cancel">Cancel request</button>` : ''}
      ${ours && q.status === 'sent' && q.transfer_status === 'sent' ? `<a class="btn primary" href="#/transfers?id=${q.transfer_id}" data-close>${icon('check')}Receive the items</a>` : ''}`,
    onOpen: (m, close) => {
      m.onclick = (e) => {
        const tr = e.target.closest('tr[data-p]'); if (!tr) return; const inp = tr.querySelector('[data-q]'); if (!inp) return;
        if (e.target.closest('[data-u]')) inp.value = N(inp.value) + 1; if (e.target.closest('[data-d]')) inp.value = Math.max(0, N(inp.value) - 1);
      };
      m.querySelectorAll('a[data-close]').forEach((a) => a.addEventListener('click', () => close()));
      const yes = m.querySelector('#a-yes');
      if (yes) yes.onclick = async () => {
        const lines = [...m.querySelectorAll('tr[data-p]')].map((tr) => ({ productId: Number(tr.dataset.p), qty: Math.round(N(tr.querySelector('[data-q]').value)) })).filter((l) => l.qty > 0);
        if (!lines.length) return toast('Nothing to send — use “Cannot send” instead', 'bad');
        yes.disabled = true;
        try {
          const r = await post(`/requests/${q.id}/send`, { clientId: 'rs' + Date.now(), lines, note: m.querySelector('#a-note').value });
          await refresh(); toast(`Sent as ${r.transfer.transfer_no} — ${q.from_name} will confirm when it arrives`, 'ok'); close(); pollNotes(); if (after) after();
        } catch (e) { toast(e.message, 'bad'); yes.disabled = false; }
      };
      const no = m.querySelector('#a-no');
      if (no) no.onclick = async () => {
        try { await post(`/requests/${q.id}/decline`, { note: m.querySelector('#a-note').value }); toast(`${q.from_name} has been told`, 'ok'); close(); pollNotes(); if (after) after(); } catch (e) { toast(e.message, 'bad'); }
      };
      const cancel = m.querySelector('#a-cancel');
      if (cancel) cancel.onclick = async () => {
        try { await post(`/requests/${q.id}/cancel`); toast('Request cancelled', 'ok'); close(); if (after) after(); } catch (e) { toast(e.message, 'bad'); }
      };
    },
  });
}
