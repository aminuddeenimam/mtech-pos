// Receipts (58/80mm till printer) and A4 invoices / statements in the M-Tech navy & gold wave style
import { S, setting, branchName } from './store.js';
import { esc, naira, fmtDate, fmtDateTime, N, waLink, modal, toast } from './util.js';
import { nativePrint, openExternal, isAndroidApp, saveBinaryFile } from './native.js';

const biz = () => setting('business', { name: 'M-Tech General Merchandise', legalName: 'Muhammad M-Tech Mobile Parts Hub', phone: '' });
const branchOf = (id) => S.locations.find((l) => l.id === id) || {};
const METHOD = { cash: 'Cash', transfer: 'Transfer', pos: 'POS', other: 'Other' };

export function printHTML(html, css) {
  const box = document.getElementById('print');
  box.innerHTML = `<style>${css}</style>${html}`;
  const imgs = [...box.querySelectorAll('img')];
  Promise.all(imgs.map((i) => (i.complete ? 1 : new Promise((r) => { i.onload = r; i.onerror = r; })))).then(() => {
    if (/size:\s*A4/.test(css)) { saveOrPrint(box); return; } // A4 documents: real PDF file or print
    nativePrint();
    // the Android print service reads the page later, so keep it there until the next print
    if (!isAndroidApp()) setTimeout(() => { box.innerHTML = ''; }, 1500);
  });
}

// A4 documents: download a real PDF file (opens in any PDF reader on PC or phone) or print on paper
const safeName = (s) => String(s || '').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 90);
function saveOrPrint(box) {
  const title = (box.querySelector('.lh .doc b, .a4 .doc b') || {}).textContent || 'Document';
  modal({
    title: 'Download or print',
    body: `<p class="small" style="margin-top:0"><b>${esc(title.trim())}</b></p>
      <p class="small muted">The PDF file opens in any PDF reader — Adobe, Edge, Chrome, WPS, Foxit — on a computer or a phone, and can be sent on WhatsApp or email.</p>`,
    foot: `<button class="btn" id="sp-print">${'Print'}</button><button class="btn primary" id="sp-pdf">Download PDF</button>`,
    onClose: () => { if (!isAndroidApp()) setTimeout(() => { if (!box.dataset.busy) box.innerHTML = ''; }, 300); },
    onOpen: (m, close) => {
      m.querySelector('#sp-print').onclick = () => { close(); setTimeout(() => nativePrint(title), 150); };
      m.querySelector('#sp-pdf').onclick = async () => {
        const btn = m.querySelector('#sp-pdf'); btn.disabled = true; btn.textContent = 'Making PDF…';
        box.dataset.busy = '1';
        const prev = box.getAttribute('style') || '';
        box.setAttribute('style', 'display:block;position:fixed;left:-12000px;top:0;width:794px'); // laid out (not shown) so text reads correctly
        try {
          const { buildPdf } = await import('./pdf.js');
          const { blob } = await buildPdf(box, { business: biz().name });
          const sub = (box.querySelector('.lh .sub') || {}).textContent || '';
          const no = [...(box.querySelector('.a4 .doc') || { childNodes: [] }).childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).filter(Boolean)[0] || '';
          const day = new Date().toISOString().slice(0, 10);
          const name = `${safeName([title.trim(), no || sub].filter(Boolean).join(' - '))} ${day}.pdf`;
          const ok = await saveBinaryFile(name, blob, 'application/pdf');
          if (ok) { toast(isAndroidApp() ? 'PDF saved to Downloads' : 'PDF downloaded — check your Downloads folder', 'ok'); close(); }
          else { toast('Update the M-Tech POS phone app to save PDF files — opening Print instead (choose "Save as PDF")', 'bad'); close(); setTimeout(() => nativePrint(title), 200); }
        } catch (e) { toast(e.message || 'Could not make the PDF', 'bad'); btn.disabled = false; btn.textContent = 'Download PDF'; }
        finally { box.setAttribute('style', prev); delete box.dataset.busy; }
      };
    },
  });
}

// ---------- Till receipt ----------
const RECEIPT_CSS = `
@page { size: 80mm auto; margin: 3mm; }
#print .rc { width: 72mm; margin: 0 auto; font: 12px/1.35 'Plus Jakarta Sans', Arial, sans-serif; color: #000; }
#print .rc .c { text-align: center; } #print .rc img { width: 46px; height: 46px; }
#print .rc h3 { margin: 2px 0; font-size: 15px; } #print .rc .sm { font-size: 10.5px; }
#print .rc hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
#print .rc table { width: 100%; border-collapse: collapse; } #print .rc td { padding: 2px 0; vertical-align: top; }
#print .rc .r { text-align: right; white-space: nowrap; } #print .rc .b { font-weight: 800; }
#print .rc .tot td { font-size: 15px; font-weight: 800; padding-top: 4px; }`;

export function receiptHTML(sale) {
  const b = biz(); const br = branchOf(sale.location_id);
  const lines = (sale.lines || []).map((l) => `
    <tr><td colspan="2">${esc(l.name)}</td></tr>
    <tr><td class="sm">${l.qty} × ${naira(l.unit_price)}${N(l.discount) ? ` <i>(−${naira(l.discount)})</i>` : ''}</td><td class="r">${naira(l.line_total)}</td></tr>`).join('');
  const pays = (sale.payments || []).filter((p) => N(p.amount) > 0).map((p) => `<tr><td>${METHOD[p.method] || p.method}</td><td class="r">${naira(p.amount)}</td></tr>`).join('');
  return `<div class="rc">
    <div class="c"><img src="icons/crest.png" alt=""><h3>${esc(b.name)}</h3>
      <div class="sm">${esc(br.name || '')}${br.address ? '<br>' + esc(br.address) : ''}${br.phone || b.phone ? '<br>Tel: ' + esc(br.phone || b.phone) : ''}</div></div>
    <hr><div class="sm">Receipt: <b>${esc(sale.receipt_no || '')}</b><br>${fmtDateTime(sale.timestamp)}<br>Served by: ${esc(sale.cashier_name || '')}
      ${sale.customer_name ? '<br>Customer: ' + esc(sale.customer_name) : ''}</div>
    ${sale.status === 'layaway' ? '<div class="c b">LAYAWAY — goods held until paid</div>' : ''}${sale.status === 'voided' ? '<div class="c b">*** CANCELLED ***</div>' : ''}
    <hr><table>${lines}</table><hr>
    <table>
      ${N(sale.discount_total) ? `<tr><td>Subtotal</td><td class="r">${naira(sale.subtotal)}</td></tr><tr><td>Discount</td><td class="r">−${naira(sale.discount_total)}</td></tr>` : ''}
      <tr class="tot"><td>TOTAL</td><td class="r">${naira(sale.total)}</td></tr>
      ${pays}
      ${N(sale.change_given) ? `<tr><td>Change</td><td class="r">${naira(sale.change_given)}</td></tr>` : ''}
      ${N(sale.balance_due) ? `<tr class="b"><td>Balance owed</td><td class="r">${naira(sale.balance_due)}</td></tr>` : ''}
    </table>
    <hr><div class="c sm">${esc(setting('receipt', {}).footer || 'Thank you for your patronage!')}</div>
    <div class="c sm" style="margin-top:4px">${esc(b.legalName || '')}</div></div>`;
}
export const printReceipt = (sale) => printHTML(receiptHTML(sale), RECEIPT_CSS);

// ---------- A4 invoice / statement (wave style, navy & gold) ----------
const A4_CSS = `
@page { size: A4; margin: 0; }
#print .a4 { width: 210mm; min-height: 297mm; position: relative; font: 11pt/1.45 'Plus Jakarta Sans', Arial, sans-serif; color: #0f1d33; padding: 0 0 40mm; box-sizing: border-box; }
#print .a4 .wave-top { height: 48mm; position: relative; color: #fff; }
#print .a4 .wave-top svg, #print .a4 .wave-bot svg { position: absolute; inset: 0; width: 100%; height: 100%; }
#print .a4 .head { position: relative; z-index: 1; display: flex; align-items: center; gap: 5mm; padding: 9mm 14mm 0; }
#print .a4 .head img { width: 20mm; height: 20mm; border-radius: 5mm; background: #fff; padding: 1mm; }
#print .a4 .head h1 { margin: 0; font-size: 18pt; letter-spacing: -.3pt; } #print .a4 .head .sub { font-size: 9pt; opacity: .85; }
#print .a4 .head .doc { margin-left: auto; text-align: right; } #print .a4 .head .doc b { display: block; font-size: 20pt; color: #e5c66e; letter-spacing: 1pt; }
#print .a4 .body { padding: 6mm 14mm 0; }
#print .a4 .meta { display: flex; justify-content: space-between; gap: 10mm; margin-bottom: 6mm; }
#print .a4 .meta .box { flex: 1; } #print .a4 .meta .lbl { font-size: 8pt; letter-spacing: 1pt; text-transform: uppercase; color: #c9a23f; font-weight: 800; }
#print .a4 table { width: 100%; border-collapse: collapse; font-size: 10pt; }
#print .a4 th { background: #0b1f3a; color: #fff; padding: 2.4mm 3mm; text-align: left; font-size: 8.5pt; letter-spacing: .5pt; text-transform: uppercase; }
#print .a4 th:first-child { border-radius: 2mm 0 0 2mm; } #print .a4 th:last-child { border-radius: 0 2mm 2mm 0; }
#print .a4 td { padding: 2.2mm 3mm; border-bottom: .3mm solid #e3e8f0; } #print .a4 .r { text-align: right; white-space: nowrap; }
#print .a4 tr.inv td { background: #f4f1e6; font-weight: 800; border-bottom: 0; }
#print .a4 .totals { margin-left: auto; width: 80mm; margin-top: 5mm; } #print .a4 .totals td { border: 0; padding: 1.4mm 3mm; }
#print .a4 .totals .grand td { background: #0b1f3a; color: #fff; font-size: 13pt; font-weight: 800; border-radius: 2mm; }
#print .a4 .note { margin-top: 8mm; font-size: 9pt; color: #44546e; }
#print .a4 .wave-bot { position: absolute; left: 0; right: 0; bottom: 0; height: 30mm; color: #fff; }
#print .a4 .wave-bot .foot { position: absolute; z-index: 1; bottom: 6mm; left: 14mm; right: 14mm; display: flex; justify-content: space-between; font-size: 8.5pt; }`;

const WAVE_TOP = `<svg viewBox="0 0 800 190" preserveAspectRatio="none"><path d="M0 0h800v130c-120 40-230 55-360 30S170 90 0 150z" fill="#0b1f3a"/><path d="M0 150c170-60 300-40 440-10s240 10 360-20v12c-120 34-230 46-360 20S170 102 0 162z" fill="#c9a23f"/></svg>`;
const WAVE_BOT = `<svg viewBox="0 0 800 120" preserveAspectRatio="none"><path d="M0 40c140-30 270-30 400 0s260 30 400 0v80H0z" fill="#0b1f3a"/><path d="M0 30c140-30 270-30 400 0s260 30 400 0v8c-140 30-270 30-400 0S140 8 0 38z" fill="#c9a23f"/></svg>`;

function a4Shell({ docTitle, docNo, date, billTo, from, tableHead, rows, totals, note }) {
  const b = biz();
  return `<div class="a4">
    <div class="wave-top">${WAVE_TOP}<div class="head"><img src="icons/crest.png" alt=""><div><h1>${esc(b.name)}</h1><div class="sub">${esc(b.legalName || '')}</div></div>
      <div class="doc"><b>${docTitle}</b>${esc(docNo)}<br>${esc(date)}</div></div></div>
    <div class="body">
      <div class="meta"><div class="box"><div class="lbl">Bill to</div>${billTo}</div><div class="box" style="text-align:right"><div class="lbl">From</div>${from}</div></div>
      <table><thead><tr>${tableHead}</tr></thead><tbody>${rows}</tbody></table>
      <table class="totals">${totals}</table>
      ${note ? `<div class="note">${note}</div>` : ''}
    </div>
    <div class="wave-bot">${WAVE_BOT}<div class="foot"><span>${esc(b.phone ? 'Tel: ' + b.phone : '')}</span><span>${esc(setting('receipt', {}).footer || 'Thank you for your patronage!')}</span><span>${esc(b.tiktok ? 'TikTok: ' + b.tiktok : '')}</span></div></div>
  </div>`;
}

function billToHTML(c, fallbackName) {
  if (!c) return `<b>${esc(fallbackName || 'Walk-in customer')}</b>`;
  return `<b>${esc(c.name)}</b>${c.business_name ? '<br>' + esc(c.business_name) : ''}${c.phone ? '<br>' + esc(c.phone) : ''}${c.address ? '<br>' + esc(c.address) : ''}`;
}
function fromHTML(locationId) {
  const br = branchOf(locationId); const b = biz();
  return `<b>${esc(br.name || b.name)}</b>${br.address ? '<br>' + esc(br.address) : ''}${br.phone || b.phone ? '<br>' + esc(br.phone || b.phone) : ''}`;
}

// One sale as an A4 invoice
export function printInvoice(sale, customer) {
  let sl = 0;
  const rows = (sale.lines || []).map((l) => `<tr><td>${++sl}</td><td>${esc(l.name)}</td><td class="r">${naira(l.unit_price)}</td><td class="r">${l.qty}</td><td class="r">${naira(l.line_total)}</td></tr>`).join('');
  const paid = N(sale.total) - N(sale.balance_due) - N(sale.refunded_total);
  const totals = `${N(sale.discount_total) ? `<tr><td>Subtotal</td><td class="r">${naira(sale.subtotal)}</td></tr><tr><td>Discount</td><td class="r">−${naira(sale.discount_total)}</td></tr>` : ''}
    ${N(sale.refunded_total) ? `<tr><td>Returned</td><td class="r">−${naira(sale.refunded_total)}</td></tr>` : ''}
    <tr><td>Paid</td><td class="r">${naira(Math.max(paid, 0))}</td></tr>
    <tr class="grand"><td>${N(sale.balance_due) > 0 ? 'Balance due' : 'Total'}</td><td class="r">${naira(N(sale.balance_due) > 0 ? sale.balance_due : sale.total)}</td></tr>`;
  printHTML(a4Shell({
    docTitle: 'INVOICE', docNo: sale.receipt_no || '', date: fmtDate(sale.timestamp), billTo: billToHTML(customer, sale.customer_name),
    from: fromHTML(sale.location_id), tableHead: '<th>SL</th><th>Item description</th><th class="r">Price</th><th class="r">Qty</th><th class="r">Total</th>',
    rows, totals,
  }), A4_CSS);
}

// Every unpaid invoice for one customer, with all items — the "outstanding" statement
export function printOutstanding(data) {
  const c = data.customer; let sl = 0;
  const rows = data.invoices.map((inv) => `
    <tr class="inv"><td colspan="3">${esc(inv.receipt_no)} · ${fmtDate(inv.timestamp)} · ${esc(inv.location_name || '')}</td><td class="r">${inv.age_days} days</td><td class="r">${naira(inv.balance_due)}</td></tr>
    ${(inv.lines || []).map((l) => `<tr><td>${++sl}</td><td>${esc(l.name)}</td><td class="r">${naira(l.unit_price)}</td><td class="r">${l.qty}</td><td class="r">${naira(l.line_total)}</td></tr>`).join('')}
    <tr><td></td><td colspan="3" class="r" style="color:#44546e">Invoice ${naira(inv.total)} · paid ${naira(inv.paid_so_far)}</td><td class="r"><b>Owes ${naira(inv.balance_due)}</b></td></tr>`).join('');
  const extra = N(data.accountBalance) - N(data.totalOutstanding);
  const totals = `<tr><td>Unpaid invoices</td><td class="r">${data.invoices.length}</td></tr>
    ${Math.abs(extra) >= 0.01 ? `<tr><td>${extra > 0 ? 'Earlier balance' : 'Credit on account'}</td><td class="r">${naira(extra)}</td></tr>` : ''}
    <tr class="grand"><td>Total owed</td><td class="r">${naira(data.accountBalance)}</td></tr>`;
  printHTML(a4Shell({
    docTitle: 'STATEMENT', docNo: 'Outstanding invoices', date: fmtDate(data.generatedAt), billTo: billToHTML(c), from: fromHTML(S.branchId),
    tableHead: '<th>SL</th><th>Item description</th><th class="r">Price</th><th class="r">Qty</th><th class="r">Total</th>', rows, totals,
    note: 'Payments are applied to the oldest invoice first. Please quote the invoice number when paying by transfer.',
  }), A4_CSS);
}

// ---------- WhatsApp ----------
export function receiptText(sale) {
  const b = biz();
  const lines = (sale.lines || []).map((l) => `• ${l.name} × ${l.qty} = ${naira(l.line_total)}`).join('\n');
  return `*${b.name}*\n${branchName(sale.location_id)}\nReceipt ${sale.receipt_no}\n${fmtDateTime(sale.timestamp)}\n\n${lines}\n\n*Total: ${naira(sale.total)}*`
    + (N(sale.balance_due) ? `\nPaid: ${naira(N(sale.total) - N(sale.balance_due))}\n*Balance owed: ${naira(sale.balance_due)}*` : '')
    + `\n\n${setting('receipt', {}).footer || 'Thank you for your patronage!'}`;
}
export function outstandingText(data) {
  const b = biz();
  const inv = data.invoices.map((i) => `• ${i.receipt_no} (${fmtDate(i.timestamp)}): ${naira(i.balance_due)}\n${(i.lines || []).map((l) => `   - ${l.name} × ${l.qty}`).join('\n')}`).join('\n');
  return `*${b.name}*\nHello ${data.customer.name}, here is your outstanding balance:\n\n${inv}\n\n*Total owed: ${naira(data.accountBalance)}*\n\nThank you.`;
}
export const shareWhatsApp = (phone, text) => openExternal(waLink(phone, text));

// ---------- Letterhead for A4 reports (navy & gold wave, like the invoices) ----------
const LETTERHEAD_CSS = `
#print .lh { position: relative; height: 32mm; margin: 0 0 5mm; color: #fff; border-radius: 3mm; overflow: hidden; }
#print .lh svg { position: absolute; inset: 0; width: 100%; height: 100%; }
#print .lh .in { position: relative; z-index: 1; display: flex; align-items: center; gap: 4mm; padding: 4.5mm 6mm 0; }
#print .lh img { width: 17mm; height: 17mm; border-radius: 4mm; background: #fff; padding: .8mm; }
#print .lh h1 { margin: 0; font-size: 16pt; letter-spacing: -.2pt; } #print .lh .sub { font-size: 8.5pt; opacity: .85; }
#print .lh .doc { margin-left: auto; text-align: right; font-size: 8.5pt; } #print .lh .doc b { display: block; font-size: 14pt; color: #e5c66e; letter-spacing: .6pt; text-transform: uppercase; }
#print .rp { font: 8.8pt/1.3 'Plus Jakarta Sans', Arial, sans-serif; color: #0f1d33; }
#print .rp h2 { font-size: 11pt; color: #0b1f3a; margin: 5mm 0 2mm; border-left: 1.2mm solid #c9a23f; padding-left: 2mm; }
#print .rp .sum { display: flex; flex-wrap: wrap; gap: 3mm; margin-bottom: 3mm; }
#print .rp .sum div { flex: 1; min-width: 32mm; background: #f4f1e6; border-radius: 2mm; padding: 2mm 3mm; font-size: 8pt; } #print .rp .sum b { display: block; font-size: 11.5pt; color: #0b1f3a; }
#print .rp table { width: 100%; border-collapse: collapse; }
#print .rp th { background: #0b1f3a; color: #fff; text-align: left; padding: 1.5mm 2mm; font-size: 7.8pt; letter-spacing: .3pt; }
#print .rp td { padding: .6mm 2mm; border-bottom: .2mm solid #e3e8f0; line-height: 1.2; } #print .rp .r { text-align: right; white-space: nowrap; }
#print .rp tr.gt td { font-weight: 800; background: #0b1f3a; color: #fff; padding: 1.4mm 2mm; } #print .rp tr.st td { font-weight: 800; border-top: .4mm solid #0b1f3a; }
#print .rp .neg { color: #d23f3f; font-weight: 700; } #print .rp .pos { color: #16865a; font-weight: 700; } #print .rp .muted { color: #7b8aa3; }
#print .rp thead { display: table-header-group; } #print .rp tr { page-break-inside: avoid; }
#print .rp .sign { margin-top: 10mm; display: flex; justify-content: space-between; font-size: 9pt; }`;

export function letterhead(docTitle, subLine = '', right = '') {
  const b = biz();
  return `<div class="lh"><svg viewBox="0 0 800 150" preserveAspectRatio="none"><path d="M0 0h800v100c-120 34-230 46-360 24S170 70 0 120z" fill="#0b1f3a"/><path d="M0 120c170-50 300-34 440-8s240 8 360-16v10c-120 28-230 38-360 16S170 82 0 130z" fill="#c9a23f"/></svg>
    <div class="in"><img src="icons/crest.png" alt=""><div><h1>${esc(b.name)}</h1><div class="sub">${esc(subLine || b.legalName || '')}</div></div>
    <div class="doc"><b>${esc(docTitle)}</b>${right}</div></div></div>`;
}

// Generic A4 report: printReport({ title, sub, right, html })
export function printReport({ title, sub = '', right = '', html }) {
  printHTML(`<div class="rp">${letterhead(title, sub, right || `Printed ${fmtDateTime(new Date())}`)}${html}</div>`, `@page { size: A4; margin: 12mm 12mm 14mm; }` + LETTERHEAD_CSS);
}

// ---------- Stock list (A4, grouped by category, like the QuickBooks inventory report) ----------
const STOCK_CSS = `
@page { size: A4; margin: 12mm 12mm 14mm; }
#print .sr { font: 8.8pt/1.25 'Plus Jakarta Sans', Arial, sans-serif; color: #0f1d33; }
#print .sr .hd { display: flex; align-items: center; gap: 4mm; border-bottom: .8mm solid #c9a23f; padding-bottom: 3mm; margin-bottom: 4mm; }
#print .sr .hd img { width: 15mm; height: 15mm; }
#print .sr .hd h1 { margin: 0; font-size: 15pt; color: #0b1f3a; } #print .sr .hd .sub { font-size: 9pt; color: #44546e; }
#print .sr .hd .right { margin-left: auto; text-align: right; font-size: 9pt; }
#print .sr .sum { display: flex; gap: 4mm; margin-bottom: 4mm; }
#print .sr .sum div { flex: 1; background: #f4f1e6; border-radius: 2mm; padding: 2mm 3mm; } #print .sr .sum b { display: block; font-size: 12pt; color: #0b1f3a; }
#print .sr table { width: 100%; border-collapse: collapse; }
#print .sr th { background: #0b1f3a; color: #fff; text-align: left; padding: 1.6mm 2mm; font-size: 8pt; letter-spacing: .3pt; }
#print .sr td { padding: .55mm 2mm; border-bottom: .2mm solid #e3e8f0; line-height: 1.2; } #print .sr .r { text-align: right; white-space: nowrap; }
#print .sr tr.cat td { background: #e9eef5; font-weight: 800; color: #0b1f3a; padding-top: 2mm; border-bottom: 0; }
#print .sr tr.ct td { font-weight: 800; border-top: .4mm solid #0b1f3a; border-bottom: 0; padding-bottom: 3mm; }
#print .sr tr.gt td { font-weight: 800; font-size: 11pt; background: #0b1f3a; color: #fff; }
#print .sr thead { display: table-header-group; } #print .sr tr { page-break-inside: avoid; }
#print .sr .low { color: #c27c0e; font-weight: 700; } #print .sr .neg { color: #d23f3f; font-weight: 700; }`;

// rows: [{ name, category, brand, qty, price, cost }]; opts: { branch, showCost, title }
export function printStockList(rows, { branch = '', showCost = false, title = 'Stock list' } = {}) {
  const b = biz();
  const groups = {};
  rows.forEach((r) => { (groups[r.category || 'Uncategorized'] = groups[r.category || 'Uncategorized'] || []).push(r); });
  const cats = Object.keys(groups).sort();
  let tQty = 0; let tVal = 0; let tCost = 0;
  const cols = showCost ? 6 : 4;
  const body = cats.map((c) => {
    const list = groups[c].sort((a, b2) => a.name.localeCompare(b2.name));
    let q = 0; let v = 0; let cv = 0;
    const lines = list.map((r) => {
      const val = N(r.qty) * N(r.price); const cval = N(r.qty) * N(r.cost);
      q += N(r.qty); v += val; cv += cval;
      return `<tr><td>${esc(r.name)}${r.brand ? ` <span style="color:#7b8aa3">· ${esc(r.brand)}</span>` : ''}</td>
        <td class="r ${N(r.qty) < 0 ? 'neg' : r.low ? 'low' : ''}">${N(r.qty).toLocaleString('en-NG')}</td><td class="r">${naira(r.price)}</td><td class="r">${naira(val)}</td>
        ${showCost ? `<td class="r">${naira(r.cost)}</td><td class="r">${naira(cval)}</td>` : ''}</tr>`;
    }).join('');
    tQty += q; tVal += v; tCost += cv;
    return `<tr class="cat"><td colspan="${cols}">${esc(c)} <span style="font-weight:600;color:#44546e">(${list.length} items)</span></td></tr>${lines}
      <tr class="ct"><td>Total ${esc(c)}</td><td class="r">${q.toLocaleString('en-NG')}</td><td></td><td class="r">${naira(v)}</td>${showCost ? `<td></td><td class="r">${naira(cv)}</td>` : ''}</tr>`;
  }).join('');
  const now = new Date();
  printHTML(`<div class="sr">
    ${letterhead(title, branch, `As of ${fmtDateTime(now)}<br>${rows.length} products`)}
    <div class="sum"><div>Products<b>${rows.length.toLocaleString('en-NG')}</b></div><div>Pieces on hand<b>${tQty.toLocaleString('en-NG')}</b></div>
      <div>Value at selling price<b>${naira(tVal)}</b></div>${showCost ? `<div>Value at cost<b>${naira(tCost)}</b></div>` : ''}</div>
    <table><thead><tr><th>Product</th><th class="r">On hand</th><th class="r">Selling price</th><th class="r">Value</th>${showCost ? '<th class="r">Cost</th><th class="r">Cost value</th>' : ''}</tr></thead>
    <tbody>${body}<tr class="gt"><td>GRAND TOTAL</td><td class="r">${tQty.toLocaleString('en-NG')}</td><td></td><td class="r">${naira(tVal)}</td>${showCost ? `<td></td><td class="r">${naira(tCost)}</td>` : ''}</tr></tbody></table>
  </div>`, STOCK_CSS + LETTERHEAD_CSS);
}
