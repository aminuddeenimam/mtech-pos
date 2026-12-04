// TRANSFERS — send stock between branches; the receiving branch confirms
import { icon } from '../icons.js';
import { $, esc, N, int, toast, modal, emptyState, fmtDateTime, debounce } from '../util.js';
import { S, productList, qtyOf, get, post, refresh, branchName, isOwner } from '../store.js';

export async function render(root) {
  root.innerHTML = `<div class="card"><div class="card-head"><h3>Transfers for ${esc(branchName(S.branchId))}</h3>
    <button class="btn primary" id="new" style="margin-left:auto">${icon('swap')}Send stock to a branch</button></div><div id="list"><div class="skel" style="height:120px"></div></div></div>`;
  const load = async () => {
    try {
      const { transfers } = await get('/transfers');
      $('#list', root).innerHTML = transfers.length ? `<div class="table-wrap"><table class="t responsive"><thead><tr><th>Transfer</th><th>From → To</th><th class="num">Items</th><th class="hide-sm">Sent</th><th>Status</th></tr></thead><tbody>
        ${transfers.map((t) => `<tr class="click" data-id="${t.id}"><td><b>${esc(t.transfer_no)}</b></td><td>${esc(t.from_name)} → ${esc(t.to_name)}</td><td class="num">${t.item_count}</td><td class="hide-sm small">${fmtDateTime(t.created_at)}</td>
          <td>${t.status === 'sent' ? (t.to_location_id === S.branchId ? '<span class="pill warn">waiting for you</span>' : '<span class="pill info">on the way</span>') : t.status === 'received' ? '<span class="pill ok">received</span>' : '<span class="pill grey">cancelled</span>'}</td></tr>`).join('')}</tbody></table></div>`
        : emptyState('swap', 'No transfers yet', 'Move stock from one branch to another. The other branch confirms when it arrives.');
    } catch (e) { $('#list', root).innerHTML = emptyState('wifiOff', 'Transfers need internet', e.message); }
  };
  $('#list', root).onclick = (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) openTransfer(Number(tr.dataset.id), load); };
  $('#new', root).onclick = () => newTransfer(load);
  load();
}

function newTransfer(after) {
  const lines = [];
  modal({
    title: 'Send stock', size: 'wide',
    body: `<div class="row wrap"><span class="pill gold">From ${esc(branchName(S.branchId))}</span>${icon('chevron')}
      <select class="input" id="t-to" style="width:auto">${S.locations.filter((l) => l.id !== S.branchId && l.active !== false).map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></div>
      <label class="search" style="margin:12px 0">${icon('search')}<input id="t-q" placeholder="Add a product…"></label><div class="list" id="t-hits"></div>
      <table class="t"><thead><tr><th>Product</th><th class="num">Here</th><th class="num">Send</th><th></th></tr></thead><tbody id="t-lines"></tbody></table>
      <label class="field" style="margin-top:10px"><span>Note</span><input class="input" id="t-n" placeholder="e.g. sent with Sani"></label>`,
    foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="t-ok">Send</button>',
    onOpen: (m, close) => {
      const draw = () => { m.querySelector('#t-lines').innerHTML = lines.map((l, i) => `<tr data-i="${i}"><td>${esc(l.p.name)}</td><td class="num">${int(qtyOf(l.p.id))}</td><td class="num"><input class="input count-input" type="number" min="1" value="${l.qty}"></td><td><button class="icon-btn" data-rm style="width:32px;height:32px">${icon('x')}</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted small center">Add products above</td></tr>'; };
      m.querySelector('#t-q').oninput = debounce((e) => {
        const w = e.target.value.toLowerCase().split(/\s+/).filter(Boolean);
        m.querySelector('#t-hits').innerHTML = w.length ? productList().filter((p) => p.track_stock !== false && w.every((x) => `${p.name} ${p.brand} ${p.barcode}`.toLowerCase().includes(x))).slice(0, 6)
          .map((p) => `<div class="li click" data-pid="${p.id}"><div class="grow"><b class="small">${esc(p.name)}</b><div class="tiny muted">${int(qtyOf(p.id))} here</div></div>${icon('plus')}</div>`).join('') : '';
      }, 120);
      m.querySelector('#t-hits').onclick = (e) => { const li = e.target.closest('[data-pid]'); if (!li) return; const p = S.products.get(Number(li.dataset.pid)); if (!lines.some((l) => l.p.id === p.id)) lines.push({ p, qty: 1 }); m.querySelector('#t-q').value = ''; m.querySelector('#t-hits').innerHTML = ''; draw(); };
      m.querySelector('#t-lines').oninput = (e) => { const tr = e.target.closest('tr'); if (tr) lines[Number(tr.dataset.i)].qty = N(e.target.value); };
      m.querySelector('#t-lines').onclick = (e) => { if (e.target.closest('[data-rm]')) { lines.splice(Number(e.target.closest('tr').dataset.i), 1); draw(); } };
      m.querySelector('#t-ok').onclick = async () => {
        if (!lines.length) return toast('Add products to send', 'bad');
        const over = lines.find((l) => l.qty > qtyOf(l.p.id));
        if (over && !confirm(`Only ${qtyOf(over.p.id)} ${over.p.name} here. Send anyway?`)) return;
        try {
          await post('/transfers', { clientId: 'tr' + Date.now(), toLocationId: Number(m.querySelector('#t-to').value), note: m.querySelector('#t-n').value, lines: lines.map((l) => ({ productId: l.p.id, qty: l.qty })) });
          await refresh(); toast('Sent — the other branch confirms when it arrives', 'ok'); close(); after();
        } catch (e) { toast(e.message, 'bad'); }
      };
      draw();
    },
  });
}

async function openTransfer(id, after) {
  let t; try { t = (await get(`/transfers/${id}`)).transfer; } catch (e) { return toast(e.message, 'bad'); }
  const canReceive = t.status === 'sent' && (isOwner() || t.to_location_id === S.user.locationId);
  const canCancel = t.status === 'sent' && (isOwner() || t.from_location_id === S.user.locationId);
  modal({
    title: esc(t.transfer_no),
    body: `<div class="row wrap" style="margin-bottom:10px"><span class="pill grey">${esc(t.from_name)}</span>${icon('chevron')}<span class="pill gold">${esc(t.to_name)}</span></div>
      <div class="small muted" style="margin-bottom:10px">Sent ${fmtDateTime(t.created_at)} by ${esc(t.user_name || '')}${t.received_at ? ` · received ${fmtDateTime(t.received_at)} by ${esc(t.received_by_name || '')}` : ''}${t.note ? ' · ' + esc(t.note) : ''}</div>
      <table class="t"><thead><tr><th>Product</th><th class="num">Qty</th></tr></thead><tbody>${t.lines.map((l) => `<tr><td>${esc(l.name)}</td><td class="num">${l.qty}</td></tr>`).join('')}</tbody></table>`,
    foot: `${canCancel ? '<button class="btn danger" id="tx">Cancel</button>' : ''}${canReceive ? `<button class="btn gold" id="tr">${icon('check')}Confirm received</button>` : ''}`,
    onOpen: (m, close) => {
      const r = m.querySelector('#tr'); if (r) r.onclick = async () => { try { await post(`/transfers/${t.id}/receive`); await refresh(); toast('Received — stock added', 'ok'); close(); after(); } catch (e) { toast(e.message, 'bad'); } };
      const x = m.querySelector('#tx'); if (x) x.onclick = async () => { if (!confirm('Cancel? The stock goes back to the sending branch.')) return; try { await post(`/transfers/${t.id}/cancel`); await refresh(); close(); after(); } catch (e) { toast(e.message, 'bad'); } };
    },
  });
}
