// FAULTY ITEMS — parts that came back faulty (returns, edits, warranty swaps) or broke in the shop.
// They are kept out of sellable stock until sent back to the supplier, written off, or repaired (back to stock).
import { icon } from '../icons.js';
import { $, esc, naira, N, int, toast, modal, fmtDateTime, fmtDate, emptyState, confirmBox } from '../util.js';
import { S, get, post, put, del, refresh, isManager, isOwner, productList, qtyOf, branchName, sendOrQueue, getCached } from '../store.js';
import { printReport } from '../print.js';

const STATUS = { held: ['In the shop', 'warn'], supplier: ['Sent to supplier', 'info'], written_off: ['Written off', 'grey'], repaired: ['Repaired → stock', 'ok'], good: ['Good return → stock', 'ok'] };
const SOURCE = { return: 'Return', edit: 'Invoice edit', replace: 'Warranty swap', shop: 'Broke in shop' };

export async function render(root) {
  let tab = 'held';
  root.innerHTML = `
    <div class="row wrap between" style="margin-bottom:14px;gap:10px">
      <div class="tabs" id="tabs">${Object.entries({ held: 'In the shop', supplier: 'Sent to supplier', written_off: 'Written off', repaired: 'Repaired', good: 'Good returns', all: 'All' }).map(([k, v]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${v}</button>`).join('')}</div>
      <div class="row" style="gap:8px"><button class="btn" id="pr">${icon('print')}Print list</button>${isManager() ? `<button class="btn primary" id="add">${icon('plus')}Record damaged item</button>` : ''}</div>
    </div>
    <div class="grid g3 keep2 stagger" id="tiles" style="margin-bottom:14px"></div>
    <div class="card" style="padding:0"><div class="table-wrap"><table class="t"><thead><tr><th>Item</th><th class="num">Qty</th><th class="hide-sm">From</th><th class="hide-sm">Reason</th>${isOwner() ? '<th class="hide-sm">Branch</th>' : ''}<th>Status</th><th></th></tr></thead><tbody id="rows"></tbody></table></div></div>`;
  let items = [];
  const branchQ = () => (isOwner() && S.branchId ? `&locationId=${S.branchId}` : '');

  async function load() {
    try { items = (await getCached(`/damaged?${tab === 'all' ? '' : 'status=' + tab}${branchQ()}`)).items; } catch (e) { toast(e.message, 'bad'); items = []; }
    draw();
  }
  function draw() {
    const qty = items.reduce((a, d) => a + d.qty, 0); const value = items.reduce((a, d) => a + d.qty * N(d.cost_price), 0);
    $('#tiles', root).innerHTML = `<div class="card tight stat"><div class="lbl">Items</div><div class="val num" style="font-size:1.5rem">${qty}</div><div class="tiny muted">${items.length} records</div></div>
      ${isManager() ? `<div class="card tight stat"><div class="lbl">Value at cost</div><div class="val num" style="font-size:1.5rem;color:var(--bad)">${naira(value)}</div><div class="tiny muted">money tied up in faulty parts</div></div>` : ''}
      <div class="card tight stat"><div class="lbl">Branch</div><div class="val" style="font-size:1.1rem">${esc(isOwner() && !S.branchId ? 'All branches' : branchName(S.branchId))}</div></div>`;
    $('#rows', root).innerHTML = items.map((d) => `<tr data-id="${d.id}"><td><b class="small">${esc(d.name)}</b><div class="tiny muted">${fmtDateTime(d.created_at)} · ${esc(d.user_name || '')}</div></td>
      <td class="num"><b>${d.qty}</b></td>
      <td class="hide-sm small">${esc(SOURCE[d.source] || d.source)}${d.ref ? `<div class="tiny muted">${esc(d.ref)}</div>` : ''}</td>
      <td class="hide-sm small">${esc(d.reason || '')}${d.status_note ? `<div class="tiny muted">${esc(d.status_note)}</div>` : ''}</td>
      ${isOwner() ? `<td class="hide-sm small">${esc(d.location_name)}</td>` : ''}
      <td><span class="pill ${STATUS[d.status][1]}">${STATUS[d.status][0]}</span></td>
      <td class="num">${isManager() ? `<button class="btn sm" data-act>${icon('edit')}${d.status === 'repaired' || d.status === 'good' ? 'Correct' : 'Update'}</button>` : ''}</td></tr>`).join('')
      || `<tr><td colspan="7">${emptyState('shield', tab === 'held' ? 'No faulty items in the shop' : 'Nothing here', 'Faulty parts from returns, edits and warranty swaps appear here.')}</td></tr>`;
  }

  $('#tabs', root).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; tab = b.dataset.t; $('#tabs', root).querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); load(); };
  $('#rows', root).onclick = (e) => { const b = e.target.closest('[data-act]'); if (!b) return; const d = items.find((x) => String(x.id) === b.closest('tr').dataset.id); update(d); };
  $('#pr', root).onclick = () => printReport({
    title: 'Faulty items', sub: `${isOwner() && !S.branchId ? 'All branches' : branchName(S.branchId)} · ${tab === 'all' ? 'all' : STATUS[tab][0].toLowerCase()} · ${fmtDate(new Date())}`,
    html: `<table><thead><tr><th>Item</th><th class="r">Qty</th><th>Date</th><th>From</th><th>Reason</th>${isOwner() ? '<th>Branch</th>' : ''}</tr></thead><tbody>
      ${items.map((d) => `<tr><td>${esc(d.name)}</td><td class="r">${d.qty}</td><td>${fmtDate(d.created_at)}</td><td>${esc(SOURCE[d.source] || '')} ${esc(d.ref || '')}</td><td>${esc(d.reason || '')}</td>${isOwner() ? `<td>${esc(d.location_name)}</td>` : ''}</tr>`).join('')}
      <tr class="gt"><td>TOTAL</td><td class="r">${items.reduce((a, d) => a + d.qty, 0)}</td><td colspan="${isOwner() ? 4 : 3}"></td></tr></tbody></table>`,
  });
  const add = $('#add', root); if (add) add.onclick = () => recordDamaged(load);

  function update(d) {
    modal({
      title: `${esc(d.name)} × ${d.qty}`,
      body: `<p class="small muted" style="margin-top:0">${esc(SOURCE[d.source] || '')} ${esc(d.ref || '')} · ${esc(d.reason || '')} · now: <b>${STATUS[d.status][0]}</b></p>
        <div class="tabs" id="u-s" style="margin-bottom:12px;flex-wrap:wrap">${['good', 'repaired', 'supplier', 'written_off', 'held'].filter((k) => k !== d.status).map((k, i) => `<button data-s="${k}" class="${i === 0 ? 'on' : ''}">${k === 'good' ? 'Not faulty — good return' : STATUS[k][0]}</button>`).join('')}</div>
        <label class="field"><span>Note (e.g. supplier name, waybill)</span><input class="input" id="u-n"></label>
        <p class="small muted" id="u-h"></p>
        <details class="fix-box"><summary>Fix this record (made by mistake?)</summary>
          <div class="form-grid" style="margin-top:10px"><label class="field"><span>How many are really faulty</span><input class="input" id="u-q" type="number" min="1" max="${d.qty}" value="${d.qty}"></label>
          <label class="field"><span>Reason</span><input class="input" id="u-r" value="${esc(d.reason || '')}"></label></div>
          <p class="tiny muted" style="margin:4px 0 8px">Lowering the number puts the others back into sellable stock.</p>
          <div class="row" style="gap:8px"><button class="btn sm" id="u-edit">${icon('check')}Save fix</button><button class="btn sm danger" id="u-del">${icon('trash')}Delete this record</button></div>
        </details>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="u-ok">Save</button>',
      onOpen: (m, close) => {
        const inStock = (s) => s === 'repaired' || s === 'good';
        const help = () => {
          const s = m.querySelector('#u-s .on').dataset.s; const from = inStock(d.status); const to = inStock(s);
          const move = !from && to ? ` ${d.qty} go back into sellable stock.` : from && !to ? ` ${d.qty} come out of sellable stock again.` : ' Stock does not change.';
          m.querySelector('#u-h').textContent = (s === 'good' ? 'It was not faulty (customer changed their mind, wrong item…).' : s === 'repaired' ? 'Fixed and ready to sell.' : s === 'written_off' ? 'Counted as a loss.' : s === 'supplier' ? 'Sent back to the supplier for a replacement or credit.' : 'Still in the shop as faulty.') + move;
        };
        m.querySelector('#u-edit').onclick = async () => {
          try { await put(`/damaged/${d.id}/edit`, { qty: int(m.querySelector('#u-q').value), reason: m.querySelector('#u-r').value }); close(); toast('Record fixed', 'ok'); await refresh(); load(); } catch (e) { toast(e.message, 'bad'); }
        };
        m.querySelector('#u-del').onclick = async () => {
          const back = !inStock(d.status);
          if (!(await confirmBox('Delete this faulty record?', `Only if it was recorded by mistake.${back ? ` ${d.qty} × ${d.name} go back into sellable stock.` : ''} The change is kept in the history.`, { ok: 'Delete', danger: true }))) return;
          try { await del(`/damaged/${d.id}`); close(); toast('Deleted', 'ok'); await refresh(); load(); } catch (e) { toast(e.message, 'bad'); }
        };
        m.querySelector('#u-s').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; m.querySelectorAll('#u-s button').forEach((x) => x.classList.toggle('on', x === b)); help(); };
        help();
        m.querySelector('#u-ok').onclick = async () => {
          try { await put(`/damaged/${d.id}`, { status: m.querySelector('#u-s .on').dataset.s, note: m.querySelector('#u-n').value }); close(); toast('Saved', 'ok'); await refresh(); load(); } catch (e) { toast(e.message, 'bad'); }
        };
      },
    });
  }
  load();
}

function recordDamaged(after) {
  let pick = null;
  modal({
    title: 'Record a damaged item',
    body: `<p class="small muted" style="margin-top:0">Something broke in the shop (dropped, cracked…). It comes out of sellable stock and goes on this list.</p>
      <div style="position:relative"><label class="search">${icon('search')}<input id="d-q" placeholder="Type the item name…" autocomplete="off"></label>
        <div class="list card tight hide" id="d-drop" style="position:absolute;left:0;right:0;z-index:5;max-height:240px;overflow:auto;margin-top:4px"></div></div>
      <div id="d-pick" class="small" style="margin:10px 0;font-weight:700"></div>
      <div class="form-grid"><label class="field"><span>How many</span><input class="input" id="d-n" type="number" min="1" value="1"></label>
        <label class="field"><span>What happened?</span><input class="input" id="d-r" placeholder="e.g. dropped, cracked screen"></label></div>
      ${isOwner() ? `<p class="small muted">Branch: <b>${esc(branchName(S.branchId) || 'choose a branch at the top first')}</b></p>` : ''}`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn danger" id="d-ok">Record</button>',
    onOpen: (m, close) => {
      let hits = []; const drop = m.querySelector('#d-drop');
      m.querySelector('#d-q').oninput = (e) => {
        const w = e.target.value.toLowerCase().split(/\s+/).filter(Boolean);
        if (!w.length) { drop.classList.add('hide'); return; }
        hits = productList().filter((p) => p.track_stock !== false && w.every((t) => `${p.name} ${p.brand} ${p.compatibility}`.toLowerCase().includes(t))).slice(0, 12);
        drop.innerHTML = hits.map((p, i) => `<div class="li click" data-h="${i}"><div class="grow"><b class="small">${esc(p.name)}</b></div><span class="tiny muted">${qtyOf(p.id)} in stock</span></div>`).join('') || '<div class="small muted" style="padding:8px">No item found</div>';
        drop.classList.remove('hide');
      };
      drop.onclick = (e) => { const li = e.target.closest('[data-h]'); if (!li) return; pick = hits[Number(li.dataset.h)]; drop.classList.add('hide'); m.querySelector('#d-q').value = pick.name; m.querySelector('#d-pick').textContent = `${pick.name} — ${qtyOf(pick.id)} in stock`; };
      m.querySelector('#d-ok').onclick = async () => {
        if (!pick) return toast('Choose the item', 'bad');
        try { const r = await sendOrQueue('POST', '/damaged', { productId: pick.id, qty: N(m.querySelector('#d-n').value), reason: m.querySelector('#d-r').value, locationId: S.branchId }, { label: `Faulty: ${pick.name}`, local: { stock: [{ productId: pick.id, locationId: S.branchId, change: -N(m.querySelector('#d-n').value) }] } }); close(); toast(r.queued ? 'Saved on this device — sent when the internet is back' : 'Recorded', 'ok'); if (!r.queued) await refresh(); after(); } catch (e) { toast(e.message, 'bad'); }
      };
    },
  });
}
