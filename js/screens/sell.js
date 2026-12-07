// SELL — fast checkout that works offline
import { icon } from '../icons.js';
import { $, $$, esc, naira, N, int, toast, modal, confirmBox, debounce, colorFor, initials, confetti, emptyState, uid } from '../util.js';
import { S, on, productList, customerList, qtyOf, recordSale, addCustomer, setting, isManager, isOwner, sellPriceOf, findCustomer } from '../store.js';
import { printReceipt, printInvoice, receiptText, shareWhatsApp } from '../print.js';
import { pickCustomer, customerForm } from './customers.js';

const HELD_KEY = 'mtech_held_carts';

// Where else is this product in stock? e.g. "3 at Main Branch, 1 at Store"
function elsewhere(p) {
  return S.locations.filter((l) => l.id !== S.branchId && l.active !== false)
    .map((l) => ({ l, q: qtyOf(p.id, l.id) })).filter((x) => x.q > 0).sort((a, b) => b.q - a.q)
    .map((x) => `${x.q} at ${x.l.name.replace(/^M-Tech /, '')}`);
}
let cart;
const newCart = () => ({ lines: [], customer: null, priceLevel: 'retail', priceMode: 'selling', discount: 0, note: '' });
// Selling price = this branch's own price for the item (incl. mark-up); falls back to the owner's price when not set
const retailOf = (p) => (cart && cart.priceMode === 'owner' ? 0 : sellPriceOf(p.id)) || N(p.retail_price);

function priceFor(p, level) {
  if (level === 'wholesale' && N(p.wholesale_price) > 0) return N(p.wholesale_price);
  if (N(p.wholesale_min_qty) > 0 && N(p.wholesale_price) > 0) return retailOf(p); // qty rule applied per line
  return retailOf(p);
}
function linePrice(l) {
  if (l.manualPrice) return l.unitPrice;
  const p = l.product;
  if (cart.priceLevel === 'wholesale' && N(p.wholesale_price) > 0) return N(p.wholesale_price);
  if (N(p.wholesale_min_qty) > 0 && l.qty >= N(p.wholesale_min_qty) && N(p.wholesale_price) > 0) return N(p.wholesale_price);
  return retailOf(p);
}
function listPrice(l) { // owner's set price for this line (for the mark-up report)
  const p = l.product; if (!p.id) return l.unitPrice;
  if (cart.priceLevel === 'wholesale' && N(p.wholesale_price) > 0) return N(p.wholesale_price);
  if (N(p.wholesale_min_qty) > 0 && l.qty >= N(p.wholesale_min_qty) && N(p.wholesale_price) > 0) return N(p.wholesale_price);
  return N(p.retail_price);
}
const totals = () => {
  const subtotal = cart.lines.reduce((a, l) => a + l.unitPrice * l.qty, 0);
  const lineDisc = cart.lines.reduce((a, l) => a + N(l.discount), 0);
  const custDisc = cart.customer && N(cart.customer.discount_pct) > 0 && !cart.discountTouched ? Math.round((subtotal - lineDisc) * N(cart.customer.discount_pct)) / 100 : 0;
  const orderDisc = cart.discountTouched ? N(cart.discount) : custDisc;
  const total = Math.max(0, subtotal - lineDisc - orderDisc);
  return { subtotal, lineDisc, orderDisc, discount: lineDisc + orderDisc, total, items: cart.lines.reduce((a, l) => a + l.qty, 0) };
};

export async function render(root) {
  cart = cart || newCart();
  let category = 'All'; let query = '';
  root.innerHTML = `
  <div class="sell">
    <div class="catalog">
      <div class="row">
        <label class="search grow">${icon('search')}<input id="q" placeholder="Search name, brand, phone model or scan barcode…" autocomplete="off"></label>
        <button class="icon-btn" id="cam" title="Scan with camera">${icon('scan')}</button>
        <button class="btn hide-sm" id="custom">${icon('plus')}Custom item</button>
      </div>
      <div class="chips" id="cats"></div>
      <div class="products" id="grid"></div>
    </div>
    <div class="card cart" id="cart"></div>
  </div>`;

  const grid = $('#grid', root); const cats = $('#cats', root); const q = $('#q', root);

  function drawCats() {
    const counts = {};
    productList().filter((p) => p.active !== false).forEach((p) => { counts[p.category] = (counts[p.category] || 0) + 1; });
    const list = ['All', ...Object.keys(counts).sort()];
    cats.innerHTML = list.map((c) => `<button class="chip ${c === category ? 'on' : ''}" data-c="${esc(c)}">${esc(c)}${c !== 'All' ? ` <span class="muted">${counts[c]}</span>` : ''}</button>`).join('');
  }
  cats.onclick = (e) => { const b = e.target.closest('.chip'); if (!b) return; category = b.dataset.c; drawCats(); drawGrid(); };

  function matches(p, words) {
    const hay = `${p.name} ${p.brand} ${p.compatibility} ${p.category} ${p.sku} ${p.barcode}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  }
  function drawGrid() {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    let list = productList().filter((p) => p.active !== false && (category === 'All' || p.category === category) && (!words.length || matches(p, words)));
    list.sort((a, b) => (qtyOf(b.id) > 0) - (qtyOf(a.id) > 0) || a.name.localeCompare(b.name));
    const total = list.length; list = list.slice(0, 120);
    if (!list.length) {
      grid.innerHTML = emptyState('box', productList().length ? 'Nothing matches' : 'No products yet', productList().length ? 'Try another word, or add a custom item.' : (isManager() ? 'Add products in Stock, or import your list.' : 'Ask a manager to add products.'));
      return;
    }
    grid.innerHTML = list.map((p) => {
      const qty = qtyOf(p.id); const tracked = p.track_stock !== false;
      const low = tracked && qty <= N((S.stock.get(`${p.id}:${S.branchId}`) || {}).reorder_point ?? 3);
      return `<button class="pcard ${tracked && qty <= 0 ? 'out' : ''}" data-id="${p.id}">
        <div class="pc-top"><span class="pc-ico ${colorFor(p.category)}">${esc(initials(p.brand || p.category || p.name))}</span>
          <span class="pc-sub ellipsis">${esc(p.brand || p.category)}</span></div>
        <div class="pc-name">${esc(p.name)}</div>
        ${p.compatibility ? `<div class="pc-sub ellipsis">${esc(p.compatibility)}</div>` : ''}
        ${tracked && qty <= 0 && elsewhere(p).length ? `<div class="tiny ellipsis" style="color:var(--info);font-weight:700">${icon('store').replace('<svg', '<svg style="width:12px;height:12px;vertical-align:-2px"')} ${esc(elsewhere(p).slice(0, 2).join(', '))}</div>` : ''}
        <div class="pc-price">${naira(priceFor(p, cart.priceLevel))}</div>
        ${tracked ? `<span class="pill ${qty <= 0 ? 'bad' : low ? 'warn' : 'ok'} pc-qty">${int(qty)}</span>` : '<span class="pill info pc-qty">service</span>'}
      </button>`;
    }).join('') + (total > 120 ? `<div class="muted small center" style="grid-column:1/-1">Showing 120 of ${total} — search to narrow down</div>` : '');
  }
  grid.onclick = (e) => {
    const b = e.target.closest('.pcard'); if (!b) return;
    const p = S.products.get(Number(b.dataset.id));
    addToCart(p); b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump');
  };

  // Typing + barcode scanners (they type fast and press Enter)
  q.oninput = debounce(() => { query = q.value.trim(); drawGrid(); }, 120);
  q.onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    const v = q.value.trim(); if (!v) return;
    const exact = productList().find((p) => p.barcode === v || (p.sku && p.sku === v));
    if (exact) { addToCart(exact); q.value = ''; query = ''; drawGrid(); return; }
    const words = v.toLowerCase().split(/\s+/);
    const hits = productList().filter((p) => p.active !== false && matches(p, words));
    if (hits.length === 1) { addToCart(hits[0]); q.value = ''; query = ''; drawGrid(); } else if (!hits.length) toast('No product with that barcode', 'bad');
  };
  $('#cam', root).onclick = () => scanWithCamera((code) => {
    const p = productList().find((x) => x.barcode === code || x.sku === code);
    if (p) { addToCart(p); toast(`Added ${p.name}`, 'ok'); } else toast(`Unknown barcode ${code}`, 'bad');
  });
  $('#custom', root).onclick = customItem;

  // ---------- Cart ----------
  const cartEl = $('#cart', root);
  function addToCart(p, qty = 1) {
    if (p.track_stock !== false && qtyOf(p.id) - qty - (cart.lines.find((l) => l.product.id === p.id)?.qty || 0) < 0) {
      const els = elsewhere(p);
      toast(`Only ${int(qtyOf(p.id))} ${p.name} here${els.length ? ` — available: ${els.slice(0, 3).join(', ')}` : ''}`, 'bad');
      if (setting('sales').allowNegativeStock === false) {
        if (els.length) confirmBox('Not in stock here', `${esc(p.name)} is at ${esc(els.slice(0, 3).join(', '))}. Ask that branch to send it?`, { ok: 'Request it' })
          .then((yes) => yes && import('./requests.js').then((m) => m.newRequest({ items: [p] })));
        return;
      }
    }
    const ex = cart.lines.find((l) => l.product.id === p.id && !l.manualPrice);
    if (ex) { ex.qty += qty; ex.unitPrice = linePrice(ex); } else {
      const l = { key: uid('l'), product: p, qty, discount: 0 }; l.unitPrice = linePrice(l); cart.lines.push(l);
    }
    drawCart(true);
    if (window.innerWidth <= 760) { cartEl.classList.add('pulse-once'); }
  }
  function customItem() {
    modal({
      title: 'Custom item', size: '',
      body: `<p class="muted small" style="margin-top:0">For something not in your stock list, e.g. a repair or a one-off part.</p>
        <div class="form-grid"><label class="field full"><span>Description</span><input class="input" id="ci-n" placeholder="e.g. Charging port repair"></label>
        <label class="field"><span>Price (₦)</span><input class="input" id="ci-p" type="number" min="0" inputmode="decimal"></label>
        <label class="field"><span>Qty</span><input class="input" id="ci-q" type="number" min="1" value="1"></label></div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="ci-ok">Add to cart</button>',
      onOpen: (m, close) => {
        m.querySelector('#ci-ok').onclick = () => {
          const name = m.querySelector('#ci-n').value.trim(); const price = N(m.querySelector('#ci-p').value); const qty = Math.max(1, N(m.querySelector('#ci-q').value));
          if (!name || price <= 0) return toast('Enter a description and price', 'bad');
          cart.lines.push({ key: uid('l'), product: { id: null, name, track_stock: false, retail_price: price }, qty, unitPrice: price, discount: 0, manualPrice: true });
          close(); drawCart(true);
        };
      },
    });
  }

  function drawCart(animateLast = false) {
    const t = totals();
    const c = cart.customer;
    const held = JSON.parse(localStorage.getItem(HELD_KEY) || '[]');
    window.__mtechCartBusy = cart.lines.length > 0; // automatic updates wait until the sale is finished
    cartEl.innerHTML = `
      <div class="cart-head" id="cart-head">
        <div class="row between">
          <b style="font-size:1.05rem">Current sale <span class="pill gold">${t.items} item${t.items === 1 ? '' : 's'}</span></b>
          <div class="row" style="gap:6px">
            ${held.length ? `<button class="btn sm" id="recall" title="Held sales">${icon('pause')}${held.length}</button>` : ''}
            <button class="btn sm ghost" id="hold" title="Hold this sale" ${cart.lines.length ? '' : 'disabled'}>${icon('pause')}Hold</button>
            <button class="btn sm ghost" id="clear" title="Clear" ${cart.lines.length ? '' : 'disabled'}>${icon('trash')}</button>
          </div>
        </div>
        <div class="row">
          <button class="btn grow" id="cust" style="justify-content:flex-start">
            <span class="avatar ${c ? 'gold' : ''}" style="width:30px;height:30px;border-radius:10px;font-size:.75rem">${c ? esc(initials(c.name)) : icon('user')}</span>
            <span class="grow ellipsis" style="text-align:left">${c ? esc(c.name) : 'Walk-in customer'}${c && N(c.balance) > 0 ? ` <span class="pill warn">owes ${naira(c.balance)}</span>` : ''}</span>
            ${c ? `<span class="icon-btn" id="cust-x" style="width:28px;height:28px;border-radius:9px">${icon('x')}</span>` : icon('chevron')}
          </button>
          <div class="tabs" id="level"><button data-l="retail" class="${cart.priceLevel === 'retail' ? 'on' : ''}">Retail</button><button data-l="wholesale" class="${cart.priceLevel === 'wholesale' ? 'on' : ''}">Wholesale</button></div>
        </div>
        ${!isOwner() && cart.priceLevel === 'retail' ? `<div class="tabs full" id="pmode" style="margin-top:8px"><button data-m="selling" class="${cart.priceMode !== 'owner' ? 'on' : ''}" style="flex:1">Selling price</button><button data-m="owner" class="${cart.priceMode === 'owner' ? 'on' : ''}" style="flex:1">Owner's price</button></div>` : ''}
      </div>
      <div class="cart-lines" id="lines">
        ${cart.lines.length ? cart.lines.map((l, i) => {
          const lp = listPrice(l); const mk = l.unitPrice - lp;
          return `<div class="cline" data-k="${l.key}" style="${animateLast && i === cart.lines.length - 1 ? '' : 'animation:none'}">
            <div class="grow"><div class="n">${esc(l.product.name)}</div>
              <div class="p"><button class="btn ghost sm" data-price style="padding:2px 6px;margin-left:-6px">${naira(l.unitPrice)} ${icon('edit')}</button>
              ${l.product.id && Math.abs(mk) >= 1 ? `<span class="pill ${mk > 0 ? 'gold' : 'bad'}" title="Compared with the owner's price ${naira(lp)}">${mk > 0 ? '+' : ''}${naira(mk)}</span>` : ''}
              ${N(l.discount) ? `<span class="pill bad">−${naira(l.discount)}</span>` : ''}</div></div>
            <div class="t">${naira(l.unitPrice * l.qty - N(l.discount))}</div>
            <div class="qty"><button data-dec>${l.qty === 1 ? icon('trash').replace('<svg', '<svg style="width:15px;height:15px"') : '−'}</button><input data-qty value="${l.qty}" inputmode="numeric"><button data-inc>+</button></div>
            <div></div>
          </div>`;
        }).join('') : emptyState('cart', 'Cart is empty', 'Tap a product or scan a barcode to start.')}
      </div>
      <div class="cart-foot">
        <div class="sumrow"><span>Subtotal</span><span class="num">${naira(t.subtotal)}</span></div>
        <div class="sumrow"><button class="btn ghost sm" id="disc" style="padding:2px 6px;margin-left:-6px">${icon('percent')}Discount${c && N(c.discount_pct) && !cart.discountTouched ? ` (${c.discount_pct}% customer)` : ''}</button><span class="num">${t.discount ? '−' + naira(t.discount) : '—'}</span></div>
        <div class="sumrow total"><span>Total</span><span class="num" id="tot">${naira(t.total)}</span></div>
        <button class="btn gold lg block" id="pay" ${cart.lines.length ? '' : 'disabled'}>${icon('wallet')}Charge ${naira(t.total)}</button>
      </div>`;

    $('#cust', cartEl).onclick = async (e) => {
      if (e.target.closest('#cust-x')) { cart.customer = null; cart.discountTouched = false; cart.priceLevel = 'retail'; reprice(); return; }
      const picked = await pickCustomer({ allowNew: true });
      if (picked) { cart.customer = picked; cart.discountTouched = false; if (picked.type === 'wholesale') cart.priceLevel = 'wholesale'; reprice(); }
    };
    $('#level', cartEl).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; cart.priceLevel = b.dataset.l; reprice(); drawGrid(); };
    const pm = $('#pmode', cartEl); if (pm) pm.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; cart.priceMode = b.dataset.m; cart.lines.forEach((l) => { l.manualPrice = false; }); reprice(); drawGrid(); };
    $('#clear', cartEl).onclick = async () => { if (await confirmBox('Clear this sale?', 'All items will be removed from the cart.', { ok: 'Clear', danger: true })) { cart = newCart(); drawCart(); drawGrid(); } };
    $('#hold', cartEl).onclick = () => {
      const h = JSON.parse(localStorage.getItem(HELD_KEY) || '[]');
      h.push({ at: Date.now(), cart: { ...cart, lines: cart.lines.map((l) => ({ ...l, productId: l.product.id, product: l.product.id ? undefined : l.product })) } });
      localStorage.setItem(HELD_KEY, JSON.stringify(h)); cart = newCart(); drawCart(); toast('Sale held — recall it any time', 'ok');
    };
    const rb = $('#recall', cartEl); if (rb) rb.onclick = recallHeld;
    $('#disc', cartEl).onclick = discountDialog;
    $('#pay', cartEl).onclick = checkout;
    $('#cart-head', cartEl).addEventListener('click', (e) => { if (window.innerWidth <= 760 && !e.target.closest('button')) cartEl.classList.toggle('open'); });
    $('#lines', cartEl).onclick = (e) => {
      const row = e.target.closest('.cline'); if (!row) return;
      const l = cart.lines.find((x) => x.key === row.dataset.k);
      if (e.target.closest('[data-inc]')) { l.qty++; l.unitPrice = linePrice(l); drawCart(); }
      else if (e.target.closest('[data-dec]')) { l.qty--; if (l.qty <= 0) cart.lines = cart.lines.filter((x) => x !== l); else l.unitPrice = linePrice(l); drawCart(); }
      else if (e.target.closest('[data-price]')) editLine(l);
    };
    $('#lines', cartEl).onchange = (e) => {
      if (!e.target.matches('[data-qty]')) return;
      const l = cart.lines.find((x) => x.key === e.target.closest('.cline').dataset.k);
      const v = Math.max(0, Math.round(N(e.target.value)));
      if (!v) cart.lines = cart.lines.filter((x) => x !== l); else { l.qty = v; l.unitPrice = linePrice(l); }
      drawCart();
    };
  }
  function reprice() { cart.lines.forEach((l) => { l.unitPrice = linePrice(l); }); drawCart(); }

  function editLine(l) {
    const lp = listPrice(l);
    modal({
      title: esc(l.product.name),
      body: `<div class="form-grid">
        <label class="field"><span>Selling price each (₦)</span><input class="input big" id="el-p" type="number" min="0" inputmode="decimal" value="${l.unitPrice}"></label>
        <label class="field"><span>Discount on this line (₦)</span><input class="input big" id="el-d" type="number" min="0" inputmode="decimal" value="${N(l.discount) || ''}"></label></div>
        ${l.product.id ? `<div class="card tight flat" style="margin-top:12px;background:var(--input)">
          <div class="row between small"><span class="muted">Owner's price</span><b>${naira(lp)}</b></div>
          ${l.product.id && sellPriceOf(l.product.id) ? `<div class="row between small"><span class="muted">This branch's selling price</span><b style="color:var(--ok)">${naira(sellPriceOf(l.product.id))}</b></div>` : ''}
          ${N(l.product.wholesale_price) ? `<div class="row between small"><span class="muted">Wholesale price</span><b>${naira(l.product.wholesale_price)}</b></div>` : ''}
          <div class="row between small" style="margin-top:4px"><span class="muted">Mark-up per item</span><b id="el-mk">—</b></div></div>` : ''}`,
      foot: `${l.manualPrice ? '<button class="btn" id="el-reset">Use normal price</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="el-ok">Apply</button>`,
      onOpen: (m, close) => {
        const p = m.querySelector('#el-p'); const mk = m.querySelector('#el-mk');
        const upd = () => { if (!mk) return; const d = N(p.value) - lp; mk.textContent = `${d > 0 ? '+' : ''}${naira(d)}`; mk.style.color = d > 0 ? 'var(--gold)' : d < 0 ? 'var(--bad)' : ''; };
        p.oninput = upd; upd();
        const rs = m.querySelector('#el-reset'); if (rs) rs.onclick = () => { l.manualPrice = false; l.unitPrice = linePrice(l); close(); drawCart(); };
        m.querySelector('#el-ok').onclick = () => {
          const price = N(p.value); const disc = N(m.querySelector('#el-d').value);
          if (price < 0) return;
          if (!isManager() && price < lp) {
            const maxPct = N(setting('sales').cashierMaxDiscountPct ?? 10);
            if (lp > 0 && ((lp - price) / lp) * 100 > maxPct + 0.01) return toast(`You can sell at most ${maxPct}% below the owner's price`, 'bad');
          }
          l.unitPrice = price; l.manualPrice = price !== linePrice({ ...l, manualPrice: false }); l.discount = Math.min(disc, price * l.qty);
          close(); drawCart();
        };
      },
    });
  }

  function discountDialog() {
    const t = totals();
    modal({
      title: 'Discount on whole sale',
      body: `<div class="tabs" id="dm" style="margin-bottom:12px"><button data-m="amt" class="on">₦ Amount</button><button data-m="pct">% Percent</button></div>
        <input class="input big" id="dv" type="number" min="0" inputmode="decimal" value="${N(t.orderDisc) || ''}" placeholder="0">
        <p class="small muted">${isManager() ? '' : `Cashiers can give up to ${N(setting('sales').cashierMaxDiscountPct ?? 10)}%.`}</p>`,
      foot: '<button class="btn" id="d0">Remove</button><button class="btn primary" id="dok">Apply</button>',
      onOpen: (m, close) => {
        let mode = 'amt';
        m.querySelector('#dm').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; mode = b.dataset.m; $$('#dm button', m).forEach((x) => x.classList.toggle('on', x === b)); };
        m.querySelector('#d0').onclick = () => { cart.discount = 0; cart.discountTouched = true; close(); drawCart(); };
        m.querySelector('#dok').onclick = () => {
          const base = t.subtotal - t.lineDisc; let v = N(m.querySelector('#dv').value);
          if (mode === 'pct') v = Math.round(base * v) / 100;
          v = Math.min(v, base);
          const maxPct = N(setting('sales').cashierMaxDiscountPct ?? 10);
          if (!isManager() && base > 0 && ((v + t.lineDisc) / t.subtotal) * 100 > maxPct + 0.01) return toast(`Cashiers can give at most ${maxPct}% discount`, 'bad');
          cart.discount = v; cart.discountTouched = true; close(); drawCart();
        };
      },
    });
  }

  function recallHeld() {
    const h = JSON.parse(localStorage.getItem(HELD_KEY) || '[]');
    modal({
      title: 'Held sales',
      body: `<div class="list">${h.map((x, i) => `<div class="li click" data-i="${i}"><span class="rank">${i + 1}</span><div class="grow"><b>${esc(x.cart.customer ? x.cart.customer.name : 'Walk-in')}</b>
        <div class="tiny muted">${x.cart.lines.length} line(s) · held ${new Date(x.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</div></div>
        <button class="icon-btn" data-del="${i}">${icon('trash')}</button></div>`).join('')}</div>`,
      onOpen: (m, close) => {
        m.onclick = (e) => {
          const d = e.target.closest('[data-del]');
          const all = JSON.parse(localStorage.getItem(HELD_KEY) || '[]');
          if (d) { all.splice(Number(d.dataset.del), 1); localStorage.setItem(HELD_KEY, JSON.stringify(all)); close(); drawCart(); return; }
          const li = e.target.closest('.li'); if (!li) return;
          const [x] = all.splice(Number(li.dataset.i), 1);
          if (cart.lines.length) all.push({ at: Date.now(), cart: { ...cart, lines: cart.lines.map((l) => ({ ...l, productId: l.product.id, product: l.product.id ? undefined : l.product })) } });
          localStorage.setItem(HELD_KEY, JSON.stringify(all));
          cart = { ...x.cart, customer: x.cart.customer ? (findCustomer(x.cart.customer.key) || x.cart.customer) : null,
            lines: x.cart.lines.map((l) => ({ ...l, product: l.product || S.products.get(l.productId) })).filter((l) => l.product) };
          close(); drawCart();
        };
      },
    });
  }

  // ---------- Checkout ----------
  function checkout() {
    const t = totals();
    const c = cart.customer;
    let pays = [{ method: 'cash', amount: '' }];
    let layaway = false;
    const close = modal({
      title: `Charge ${naira(t.total)}`, size: '',
      body: `
        <div class="pay-methods" id="pm">
          ${[['cash', 'cash', 'Cash'], ['transfer', 'bank', 'Transfer'], ['pos', 'card', 'POS'], ['credit', 'clock', 'Credit']].map(([k, ic, l]) => `<button class="pm ${k === 'cash' ? 'on' : ''}" data-m="${k}">${icon(ic)}${l}</button>`).join('')}
        </div>
        <div id="lines" class="col" style="margin-top:14px"></div>
        <button class="btn sm ghost" id="split" style="align-self:flex-start;margin-top:6px">${icon('plus')}Split payment (add another method)</button>
        <div class="quick-cash" id="qc" style="margin-top:8px"></div>
        <div class="due-box" id="due" style="margin-top:14px"></div>
        <div id="cust-warn" class="small" style="margin-top:8px"></div>
        <details style="margin-top:10px"><summary class="small bold" style="cursor:pointer">More options</summary>
          <div class="col" style="margin-top:10px">
            <label class="check"><input type="checkbox" id="lay"> Layaway — keep the goods aside until fully paid</label>
            <label class="field"><span>Note on receipt</span><input class="input" id="note" value="${esc(cart.note)}" placeholder="optional"></label>
          </div></details>`,
      foot: `<button class="btn" data-close>Back</button><button class="btn gold lg" id="done">${icon('check')}Complete sale</button>`,
      onOpen: (m) => {
        const linesEl = m.querySelector('#lines');
        const draw = () => {
          linesEl.innerHTML = pays.map((p, i) => `<div class="pay-line" data-i="${i}">
            <select class="input" data-meth>${['cash', 'transfer', 'pos', 'other'].map((x) => `<option value="${x}" ${x === p.method ? 'selected' : ''}>${{ cash: 'Cash', transfer: 'Transfer', pos: 'POS', other: 'Other' }[x]}</option>`).join('')}</select>
            <input class="input big" data-amt type="number" min="0" inputmode="decimal" placeholder="${naira(Math.max(0, t.total - pays.reduce((a, x, j) => a + (j === i ? 0 : N(x.amount)), 0)))}" value="${p.amount}">
            ${pays.length > 1 ? `<button class="icon-btn" data-rm>${icon('x')}</button>` : '<span></span>'}</div>
            ${p.method !== 'cash' ? `<input class="input small" data-ref placeholder="Reference (optional)" value="${esc(p.reference || '')}" style="margin-top:-4px">` : ''}`).join('');
          const cash = [t.total, ...[500, 1000, 2000, 5000, 10000, 20000, 50000].map((d) => Math.ceil(t.total / d) * d)].filter((v, i, a) => v > 0 && a.indexOf(v) === i).slice(0, 5);
          m.querySelector('#qc').innerHTML = pays.length === 1 && pays[0].method === 'cash' ? cash.map((v) => `<button data-v="${v}">${naira(v)}</button>`).join('') : '';
          upd();
        };
        const upd = () => {
          const paid = pays.reduce((a, p) => a + N(p.amount), 0);
          const due = m.querySelector('#due'); const left = t.total - paid;
          const hasCash = pays.some((p) => p.method === 'cash');
          if (left > 0.009) {
            due.className = 'due-box credit';
            due.innerHTML = `<span>${layaway ? 'Left to pay (layaway)' : paid ? 'Remaining on credit' : 'Full amount on credit'}</span><span class="num">${naira(left)}</span>`;
          } else if (left < -0.009) {
            due.className = hasCash ? 'due-box change' : 'due-box credit';
            due.innerHTML = hasCash ? `<span>Change to give</span><span class="num">${naira(-left)}</span>` : '<span>Too much entered — only cash can give change</span>';
          } else { due.className = 'due-box ok'; due.innerHTML = `<span>Fully paid</span><span>${icon('check').replace('<svg', '<svg style="width:22px;height:22px"')}</span>`; }
          const w = m.querySelector('#cust-warn');
          if (left > 0.009 && !c) w.innerHTML = `<span style="color:var(--bad)">${icon('alert').replace('<svg', '<svg style="width:15px;height:15px;vertical-align:-3px"')} Choose the customer to sell on credit.</span> <button class="btn sm" id="pick-c">Choose customer</button>`;
          else if (left > 0.009 && c && N(c.credit_limit) > 0 && N(c.balance) + left > N(c.credit_limit)) w.innerHTML = `<span style="color:var(--warn)">Over ${esc(c.name)}'s credit limit of ${naira(c.credit_limit)} (already owes ${naira(c.balance)}).</span>`;
          else if (c && left > 0.009) w.innerHTML = `<span class="muted">${esc(c.name)} will owe ${naira(N(c.balance) + left)} in total.</span>`;
          else w.innerHTML = '';
          const pc = m.querySelector('#pick-c'); if (pc) pc.onclick = async () => { const p = await pickCustomer({ allowNew: true }); if (p) { cart.customer = p; close(); drawCart(); checkout(); } };
        };
        m.querySelector('#pm').onclick = (e) => {
          const b = e.target.closest('.pm'); if (!b) return;
          $$('.pm', m).forEach((x) => x.classList.toggle('on', x === b));
          if (b.dataset.m === 'credit') pays = [{ method: 'cash', amount: '' }];
          else pays = [{ method: b.dataset.m, amount: b.dataset.m === 'cash' ? '' : t.total }];
          draw();
          if (b.dataset.m !== 'credit') setTimeout(() => m.querySelector('[data-amt]').focus(), 50);
        };
        m.querySelector('#split').onclick = () => { pays.push({ method: pays[0].method === 'cash' ? 'transfer' : 'cash', amount: '' }); draw(); };
        m.querySelector('#qc').onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b) return; pays[0].amount = b.dataset.v; draw(); };
        linesEl.oninput = (e) => {
          const row = e.target.closest('.pay-line') || e.target.previousElementSibling; const i = Number((row && row.dataset.i) ?? 0);
          if (e.target.matches('[data-amt]')) pays[i].amount = e.target.value;
          if (e.target.matches('[data-ref]')) pays[Number(e.target.previousElementSibling.dataset.i)].reference = e.target.value;
          upd();
        };
        linesEl.onchange = (e) => { if (e.target.matches('[data-meth]')) { pays[Number(e.target.closest('.pay-line').dataset.i)].method = e.target.value; draw(); } };
        linesEl.onclick = (e) => { if (e.target.closest('[data-rm]')) { pays.splice(Number(e.target.closest('.pay-line').dataset.i), 1); draw(); } };
        m.querySelector('#lay').onchange = (e) => { layaway = e.target.checked; upd(); };
        m.querySelector('#done').onclick = async () => {
          const paid = pays.reduce((a, p) => a + N(p.amount), 0);
          const left = t.total - paid;
          if (left > 0.009 && !cart.customer) return toast('Choose the customer to sell on credit or layaway', 'bad');
          if (left < -0.009 && !pays.some((p) => p.method === 'cash')) return toast('Only cash can give change. Check the amounts.', 'bad');
          if (pays.filter((p) => p.method === 'cash').reduce((a, p) => a + N(p.amount), 0) < -left - 0.009) return toast('Not enough cash to give that change', 'bad');
          const btn = m.querySelector('#done'); btn.disabled = true;
          try {
            const sale = await recordSale({
              lines: cart.lines.map((l) => ({ product: l.product, qty: l.qty, unitPrice: l.unitPrice, discount: l.discount, listPrice: listPrice(l) })),
              discount: t.orderDisc, payments: pays, customer: cart.customer, priceLevel: cart.priceLevel, note: m.querySelector('#note').value, layaway,
            });
            close();
            cart = newCart(); drawCart(); drawGrid();
            done(sale);
          } catch (err) { btn.disabled = false; toast(err.message, 'bad'); }
        };
        draw();
        setTimeout(() => { const a = m.querySelector('[data-amt]'); if (a && window.innerWidth > 760) a.focus(); }, 80);
      },
    });
  }

  function done(sale) {
    confetti();
    const cust = sale.customer_id ? findCustomer(sale.customer_id) : sale.customer_client_id ? findCustomer('c:' + sale.customer_client_id) : null;
    modal({
      title: '',
      body: `<div class="success"><div class="tick"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></div>
        <h2 style="margin:6px 0 0">${sale.status === 'layaway' ? 'Layaway saved' : 'Sale complete'}</h2>
        <div class="muted">${esc(sale.receipt_no)} · ${naira(sale.total)}</div>
        ${N(sale.change_given) ? `<div class="due-box change" style="width:100%">Give change <span class="num">${naira(sale.change_given)}</span></div>` : ''}
        ${N(sale.balance_due) ? `<div class="due-box credit" style="width:100%">${sale.status === 'layaway' ? 'Left to pay' : 'Added to their debt'} <span class="num">${naira(sale.balance_due)}</span></div>` : ''}
        ${sale.pending && !S.online ? '<span class="pill warn">Saved on this device — will send when online</span>' : ''}</div>`,
      foot: `<button class="btn" id="d-rc">${icon('print')}Receipt</button><button class="btn" id="d-inv">${icon('fileText')}A4 invoice</button>
        <button class="btn" id="d-wa">${icon('whatsapp')}WhatsApp</button><button class="btn primary" id="d-new" data-close>${icon('plus')}New sale</button>`,
      onOpen: (m) => {
        m.querySelector('#d-rc').onclick = () => printReceipt(sale);
        m.querySelector('#d-inv').onclick = () => printInvoice(sale, cust);
        m.querySelector('#d-wa').onclick = () => shareWhatsApp(cust ? cust.phone : '', receiptText(sale));
        setTimeout(() => m.querySelector('#d-new').focus(), 100);
      },
    });
  }

  drawCats(); drawGrid(); drawCart();
  if (window.innerWidth > 760) q.focus();
  const off = on((w) => { if (w === 'data' || w === 'branch') { drawCats(); drawGrid(); } });
  return () => off();
}

// Camera barcode scanning (Chrome on Android supports BarcodeDetector)
export async function scanWithCamera(onCode) {
  if (!('BarcodeDetector' in window)) { toast('Camera scanning is not supported on this browser — use a barcode scanner or type the code', 'bad'); return; }
  let stream; let stop = false;
  const close = modal({
    title: 'Scan barcode',
    body: '<video id="cam-v" playsinline style="width:100%;border-radius:16px;background:#000;aspect-ratio:4/3;object-fit:cover"></video><p class="muted small center">Point the camera at the barcode</p>',
    onClose: () => { stop = true; stream && stream.getTracks().forEach((t) => t.stop()); },
    onOpen: async (m) => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        const v = m.querySelector('#cam-v'); v.srcObject = stream; await v.play();
        const det = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'qr_code'] });
        let last = '';
        const tick = async () => {
          if (stop) return;
          try {
            const codes = await det.detect(v);
            if (codes[0] && codes[0].rawValue !== last) { last = codes[0].rawValue; navigator.vibrate && navigator.vibrate(60); onCode(last); setTimeout(() => { last = ''; }, 1500); }
          } catch { /* frame not ready */ }
          setTimeout(tick, 250);
        };
        tick();
      } catch (e) { toast('Could not open the camera: ' + e.message, 'bad'); close(); }
    },
  });
}
