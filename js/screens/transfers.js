// TRANSFERS — any branch sends stock to another; the receiving branch confirms.
// Type to search → pick from the drop-down → price (owner's price or selling price) × qty = line total → grand total
import { icon } from '../icons.js';
import { $, esc, N, int, naira, toast, modal, emptyState, fmtDateTime, debounce, offlineNote } from '../util.js';
import { S, on, productList, qtyOf, get, post, refresh, resetDevice, branchName, isOwner, sendOrQueue, getCached } from '../store.js';
import { printReport } from '../print.js';

export async function render(root) {
  root.innerHTML = `<div class="card"><div class="card-head"><h3>Transfers for ${esc(branchName(S.branchId))}</h3>
    <button class="btn primary" id="new" style="margin-left:auto">${icon('swap')}Send stock to a branch</button></div>
    <div class="tabs" id="f" style="margin-bottom:12px"><button data-f="all" class="on">All</button><button data-f="in">Coming in</button><button data-f="out">Sent out</button><button data-f="wait">Waiting</button></div>
    <div id="list"><div class="skel" style="height:120px"></div></div></div>`;
  let filter = 'all'; let data = [];
  const draw = () => {
    const rows = data.filter((t) => filter === 'all' || (filter === 'in' && t.to_location_id === S.branchId) || (filter === 'out' && t.from_location_id === S.branchId) || (filter === 'wait' && t.status === 'sent'));
    $('#list', root).innerHTML = rows.length ? `<div class="table-wrap"><table class="t responsive"><thead><tr><th>Transfer</th><th>From → To</th><th class="num">Pieces</th><th class="num">Value</th><th class="hide-sm">Sent</th><th>Status</th></tr></thead><tbody>
      ${rows.map((t) => `<tr class="click" data-id="${t.id}"><td><b>${esc(t.transfer_no)}</b></td><td>${esc(t.from_name)} → ${esc(t.to_name)}</td><td class="num">${t.item_count}</td><td class="num">${naira(t.total_value)}</td><td class="hide-sm small">${fmtDateTime(t.created_at)}</td>
        <td>${t.status === 'sent' ? (t.to_location_id === S.branchId ? '<span class="pill warn">waiting for you</span>' : '<span class="pill info">on the way</span>') : t.status === 'received' ? '<span class="pill ok">received</span>' : '<span class="pill grey">cancelled</span>'}</td></tr>`).join('')}</tbody></table></div>`
      : emptyState('swap', 'No transfers here', 'Send stock to another branch. The other branch confirms when it arrives.');
  };
  const load = async () => {
    try { const r = await getCached('/transfers'); data = r.transfers; draw(); if (r._cachedAt) $('#list', root).insertAdjacentHTML('afterbegin', offlineNote(r)); } catch (e) { $('#list', root).innerHTML = emptyState('wifiOff', 'Transfers need internet', e.message); }
  };
  $('#f', root).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; filter = b.dataset.f; root.querySelectorAll('#f button').forEach((x) => x.classList.toggle('on', x === b)); draw(); };
  $('#list', root).onclick = (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) openTransfer(Number(tr.dataset.id), load); };
  $('#new', root).onclick = () => newTransfer(load);
  load();
  const want = Number((S.routeParams && S.routeParams.get('id')) || 0); if (want) openTransfer(want, load); // opened from a notification
  let seen = S.notes && S.notes.counts.transfers; // reload when a transfer arrives or is received elsewhere
  const off = on((w) => { if (w === 'notes' && S.notes.counts.transfers !== seen) { seen = S.notes.counts.transfers; load(); } });
  return off;
}

function newTransfer(after) {
  const lines = [];
  let mode = 'owner'; // owner = owner's price (price on the computer); selling = selling price incl. mark-up
  let hit = 0; let hits = [];
  modal({
    title: 'Send stock to a branch', size: 'wide',
    body: `<div class="form-grid">
        <label class="field"><span>From</span><input class="input" value="${esc(branchName(S.branchId))}" disabled></label>
        <label class="field"><span>To</span><select class="input" id="t-to">${S.locations.filter((l) => l.id !== S.branchId && l.active !== false).map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></label></div>
      <div class="row wrap" style="margin:12px 0 6px"><b class="small">Price to use:</b>
        <div class="tabs" id="t-mode"><button data-m="owner" class="on">Owner's price (on computer)</button><button data-m="selling">Selling price (incl. mark-up)</button></div></div>
      <div style="position:relative">
        <label class="search">${icon('search')}<input id="t-q" placeholder="Type the item name, brand or barcode…" autocomplete="off"></label>
        <div class="card tight hide" id="t-drop" style="position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:5;max-height:300px;overflow:auto;padding:6px;box-shadow:var(--shadow-lg);background:var(--glass-strong)"></div>
      </div>
      <div class="table-wrap" style="margin-top:12px"><table class="t"><thead><tr><th>Item</th><th class="num hide-sm">Here</th><th class="num">Unit price</th><th class="num">Qty</th><th class="num">Total</th><th></th></tr></thead><tbody id="t-lines"></tbody></table></div>
      <div class="row wrap" style="margin-top:12px;align-items:flex-end"><label class="field grow"><span>Note</span><input class="input" id="t-n" placeholder="e.g. sent with Sani"></label>
        <div class="due-box ok" style="min-width:240px">Grand total <span class="num" id="t-tot">₦0</span></div></div>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="t-ok">Send</button>',
    onOpen: (m, close) => {
      const drop = m.querySelector('#t-drop'); const q = m.querySelector('#t-q');
      const priceOf = (p) => N(p.retail_price);
      const total = () => lines.reduce((a, l) => a + N(l.price) * N(l.qty), 0);
      const drawLines = () => {
        m.querySelector('#t-lines').innerHTML = lines.map((l, i) => `<tr data-i="${i}"><td><b class="small">${esc(l.p.name)}</b><div class="tiny muted">owner's price ${naira(priceOf(l.p))}</div></td>
          <td class="num hide-sm">${int(qtyOf(l.p.id))}</td>
          <td class="num"><input class="input count-input" style="width:110px" data-f="price" type="number" min="0" value="${l.price}" ${mode === 'owner' ? 'readonly title="Switch to Selling price to change it"' : ''}></td>
          <td class="num"><input class="input count-input" data-f="qty" type="number" min="1" value="${l.qty}"></td>
          <td class="num"><b data-lt>${naira(N(l.price) * N(l.qty))}</b></td>
          <td><button class="icon-btn" data-rm style="width:32px;height:32px">${icon('x')}</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted small center">Type above and pick items from the list</td></tr>';
        m.querySelector('#t-tot').textContent = naira(total());
      };
      const showDrop = () => {
        const w = q.value.toLowerCase().split(/\s+/).filter(Boolean);
        hits = w.length ? productList().filter((p) => p.track_stock !== false && w.every((x) => `${p.name} ${p.brand} ${p.category} ${p.barcode || ''}`.toLowerCase().includes(x))).slice(0, 12) : [];
        hit = 0;
        drop.classList.toggle('hide', !hits.length);
        drop.innerHTML = hits.map((p, i) => `<div class="li click" data-pid="${p.id}" style="padding:8px;${i === 0 ? 'background:var(--gold-soft)' : ''}"><div class="grow"><b class="small">${esc(p.name)}</b><div class="tiny muted">${esc(p.category)} · ${int(qtyOf(p.id))} here</div></div><b class="small num">${naira(priceOf(p))}</b></div>`).join('');
      };
      const pick = (p) => {
        const ex = lines.find((l) => l.p.id === p.id);
        if (ex) ex.qty = N(ex.qty) + 1; else lines.push({ p, qty: 1, price: priceOf(p) });
        q.value = ''; drop.classList.add('hide'); drawLines(); q.focus();
      };
      q.oninput = debounce(showDrop, 80);
      q.onkeydown = (e) => {
        if (!hits.length) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault(); hit = (hit + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length;
          drop.querySelectorAll('.li').forEach((el, i) => { el.style.background = i === hit ? 'var(--gold-soft)' : ''; if (i === hit) el.scrollIntoView({ block: 'nearest' }); });
        }
        if (e.key === 'Enter') { e.preventDefault(); pick(hits[hit]); }
      };
      drop.onclick = (e) => { const li = e.target.closest('[data-pid]'); if (li) pick(S.products.get(Number(li.dataset.pid))); };
      m.addEventListener('click', (e) => { if (!e.target.closest('#t-drop') && e.target !== q) drop.classList.add('hide'); });
      m.querySelector('#t-mode').onclick = (e) => {
        const b = e.target.closest('button'); if (!b) return; mode = b.dataset.m;
        m.querySelectorAll('#t-mode button').forEach((x) => x.classList.toggle('on', x === b));
        if (mode === 'owner') lines.forEach((l) => { l.price = priceOf(l.p); });
        drawLines();
        if (mode === 'selling') toast('Type the selling price for each item', 'ok');
      };
      const tb = m.querySelector('#t-lines');
      tb.oninput = (e) => {
        const tr = e.target.closest('tr'); if (!tr || !e.target.dataset.f) return;
        const l = lines[Number(tr.dataset.i)]; l[e.target.dataset.f] = N(e.target.value);
        tr.querySelector('[data-lt]').textContent = naira(N(l.price) * N(l.qty)); m.querySelector('#t-tot').textContent = naira(total());
      };
      tb.onclick = (e) => { if (e.target.closest('[data-rm]')) { lines.splice(Number(e.target.closest('tr').dataset.i), 1); drawLines(); } };
      m.querySelector('#t-ok').onclick = async () => {
        if (!lines.length) return toast('Add the items to send', 'bad');
        if (lines.some((l) => N(l.qty) <= 0)) return toast('Every item needs a quantity', 'bad');
        const over = lines.find((l) => N(l.qty) > qtyOf(l.p.id));
        if (over && !confirm(`Only ${qtyOf(over.p.id)} ${over.p.name} here. Send anyway?`)) return;
        const btn = m.querySelector('#t-ok'); btn.disabled = true;
        try {
          const r = await sendOrQueue('POST', '/transfers', { toLocationId: Number(m.querySelector('#t-to').value), note: m.querySelector('#t-n').value, priceMode: mode,
            lines: lines.map((l) => ({ productId: l.p.id, qty: N(l.qty), unitPrice: N(l.price) })) },
            { label: `Transfer to ${branchName(Number(m.querySelector('#t-to').value))}`, local: { stock: lines.map((l) => ({ productId: l.p.id, locationId: S.branchId, change: -N(l.qty) })) } });
          if (r.queued) { toast('Transfer saved on this device — it is sent when the internet is back', 'ok'); close(); after(); return; }
          const { transfer } = r;
          await refresh(); toast(`Sent ${transfer.transfer_no} — the other branch confirms when it arrives`, 'ok'); close(); after(); openTransfer(transfer.id, after);
        } catch (e) {
          btn.disabled = false;
          if (e.code === 'STALE_ITEM') { toast('This device had an old item list. Refreshing — please add the items again.', 'bad'); await resetDevice(); close(); after(); return; }
          toast(e.message, 'bad');
        }
      };
      drawLines(); setTimeout(() => q.focus(), 80);
    },
  });
}

async function openTransfer(id, after) {
  let t; try { t = (await getCached(`/transfers/${id}`)).transfer; } catch (e) { return toast(e.offline ? 'No internet — open this transfer once with internet first' : e.message, 'bad'); }
  const mine = (lid) => isOwner() || lid === S.user.locationId;
  const canReceive = t.status === 'sent' && mine(t.to_location_id);
  const canCancel = t.status === 'sent' && mine(t.from_location_id);
  const total = t.lines.reduce((a, l) => a + N(l.unit_price) * l.qty, 0);
  const table = (cls = 't') => `<table class="${cls}"><thead><tr><th>Item</th><th class="num r">Unit price</th><th class="num r">Qty</th><th class="num r">Total</th></tr></thead><tbody>
    ${t.lines.map((l) => `<tr><td>${esc(l.name)}</td><td class="num r">${naira(l.unit_price)}</td><td class="num r">${l.qty}</td><td class="num r">${naira(N(l.unit_price) * l.qty)}</td></tr>`).join('')}
    <tr class="gt"><td><b>Total (${t.lines.reduce((a, l) => a + l.qty, 0)} pcs)</b></td><td></td><td></td><td class="num r"><b>${naira(total)}</b></td></tr></tbody></table>`;
  modal({
    title: `${esc(t.transfer_no)} ${t.status === 'sent' ? '<span class="pill info">on the way</span>' : t.status === 'received' ? '<span class="pill ok">received</span>' : '<span class="pill grey">cancelled</span>'}`, size: 'wide',
    body: `<div class="row wrap" style="margin-bottom:10px"><span class="pill grey">${esc(t.from_name)}</span><span style="display:inline-flex;color:var(--ink-3)">${icon('chevron')}</span><span class="pill gold">${esc(t.to_name)}</span>
        <span class="pill grey">${t.price_mode === 'selling' ? 'Selling price (incl. mark-up)' : "Owner's price"}</span></div>
      <div class="small muted" style="margin-bottom:10px">Sent ${fmtDateTime(t.created_at)} by ${esc(t.user_name || '')}${t.received_at ? ` · received ${fmtDateTime(t.received_at)} by ${esc(t.received_by_name || '')}` : ''}${t.note ? ' · ' + esc(t.note) : ''}</div>
      <div class="table-wrap">${table()}</div>`,
    foot: `<button class="btn" id="tp">${icon('print')}Print / PDF</button>${canCancel ? '<button class="btn danger" id="tx">Cancel</button>' : ''}${canReceive ? `<button class="btn gold" id="tr">${icon('check')}Confirm received</button>` : ''}`,
    onOpen: (m, close) => {
      m.querySelector('#tp').onclick = () => printReport({ title: 'Stock transfer', sub: `${t.transfer_no} · ${t.from_name} → ${t.to_name}`, html: `
        <div class="sum"><div>From<b>${esc(t.from_name)}</b></div><div>To<b>${esc(t.to_name)}</b></div><div>Sent<b>${fmtDateTime(t.created_at)}</b></div><div>Value<b>${naira(total)}</b></div></div>
        ${table('')}${t.note ? `<p>Note: ${esc(t.note)}</p>` : ''}
        <div class="sign"><span>Sent by: ${esc(t.user_name || '____________________')}</span><span>Received by: ${esc(t.received_by_name || '____________________')}</span></div>` });
      const r = m.querySelector('#tr'); if (r) r.onclick = async () => { try { const q = await sendOrQueue('POST', `/transfers/${t.id}/receive`, {}, { label: `Receive ${t.transfer_no}`, local: { stock: (t.lines || []).map((l) => ({ productId: l.product_id, locationId: t.to_location_id, change: N(l.qty) })) } }); if (!q.queued) await refresh(); toast(q.queued ? 'Receipt saved on this device — sent when the internet is back' : 'Received — stock added', 'ok'); close(); after(); } catch (e) { toast(e.message, 'bad'); } };
      const x = m.querySelector('#tx'); if (x) x.onclick = async () => { if (!confirm('Cancel? The stock goes back to the sending branch.')) return; try { await post(`/transfers/${t.id}/cancel`); await refresh(); close(); after(); } catch (e) { toast(e.message, 'bad'); } };
    },
  });
}
