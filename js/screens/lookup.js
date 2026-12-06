// Price check: search an item, see its selling price and how many are available here and at other branches.
// Used by "viewer" accounts (shop members). Read-only: no buying price, wholesale price, stock value or mark-up.
import { icon } from '../icons.js';
import { $, esc, naira, N, debounce, emptyState } from '../util.js';
import { S, on, qtyOf, stockRow, productList, branch, sellPriceOf } from '../store.js';

const words = (s) => String(s || '').toLowerCase();

export async function render(root) {
  root.innerHTML = `
  <div class="card" style="margin-bottom:16px">
    <label class="search" style="font-size:1.05rem">${icon('search')}<input id="q" placeholder="Type item name, phone model, brand or barcode…" autocomplete="off" autofocus></label>
    <div class="row between tiny muted" style="margin-top:10px"><span id="count"></span><span>${icon('store')} ${esc((branch() || {}).name || '')}</span></div>
  </div>
  <div id="list" class="grid g3 stagger"></div>`;
  const q = $('#q', root); const list = $('#list', root);

  function draw() {
    const terms = words(q.value).split(/\s+/).filter(Boolean);
    const all = productList().filter((p) => p.active !== false);
    let found = all;
    if (terms.length) {
      found = all.filter((p) => {
        const hay = words(`${p.name} ${p.brand} ${p.compatibility} ${p.category} ${p.sku} ${p.barcode}`);
        return terms.every((t) => hay.includes(t));
      });
      // exact barcode first
      found.sort((a, b) => (b.barcode === q.value.trim()) - (a.barcode === q.value.trim()) || a.name.localeCompare(b.name));
    } else {
      found = all.filter((p) => p.track_stock === false || qtyOf(p.id) > 0).sort((a, b) => a.name.localeCompare(b.name));
    }
    $('#count', root).textContent = terms.length ? `${found.length} item${found.length === 1 ? '' : 's'} found` : `${all.length} items · type to search`;
    const shown = found.slice(0, 60);
    list.innerHTML = shown.map((p) => {
      const here = qtyOf(p.id); const shelf = stockRow(p.id).shelf;
      const other = S.locations.filter((l) => l.id !== S.branchId && l.active !== false)
        .map((l) => ({ name: l.name.replace(/^M-Tech /, ''), q: qtyOf(p.id, l.id) })).filter((x) => x.q > 0).sort((a, b) => b.q - a.q);
      const avail = p.track_stock === false ? '<span class="pill info">Service</span>'
        : here > 0 ? `<span class="pill ok">${here} available</span>` : '<span class="pill bad">Out of stock here</span>';
      return `<div class="card tight">
        <div class="row between" style="align-items:flex-start;gap:10px"><div class="grow" style="min-width:0">
          <b>${esc(p.name)}</b>
          <div class="tiny muted">${esc([p.brand, p.compatibility, p.category].filter(Boolean).join(' · '))}</div></div>
          <div class="num" style="font-size:1.25rem;font-weight:800;white-space:nowrap">${naira(sellPriceOf(p.id) || N(p.retail_price))}</div></div>
        <div class="row wrap" style="margin-top:10px;gap:6px">${avail}${shelf ? `<span class="pill grey">Shelf ${esc(shelf)}</span>` : ''}</div>
        ${p.track_stock !== false && other.length ? `<div class="tiny" style="margin-top:8px;color:var(--info);font-weight:700">Also at: ${other.map((x) => `${esc(x.name)} (${x.q})`).join(', ')}</div>` : ''}
      </div>`;
    }).join('') || `<div style="grid-column:1/-1">${emptyState('search', 'No item found', 'Try another word, e.g. the phone model')}</div>`;
    if (found.length > shown.length) list.insertAdjacentHTML('beforeend', `<div class="tiny muted center" style="grid-column:1/-1">Showing 60 of ${found.length} — type more to narrow it down</div>`);
  }
  q.oninput = debounce(draw, 150);
  draw();
  const off = on((ev) => { if (ev === 'data') draw(); });
  setTimeout(() => q.focus(), 100);
  return () => { if (typeof off === 'function') off(); };
}
