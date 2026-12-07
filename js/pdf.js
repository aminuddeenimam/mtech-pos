// REAL PDF FILES — turns any A4 document the app prints (stock list, reports, invoices, statements, transfer notes,
// return slips, daily report) into a standard PDF file with real text, the ₦ sign included, that opens in every
// PDF reader on PC and phone. Built from the same page that is printed, so they always match.
import { FONT_REGULAR, FONT_BOLD } from '../vendor/pdf-font.js';

const NAVY = [11, 31, 58]; const GOLD = [201, 162, 63]; const GOLD_L = [229, 198, 110]; const BEIGE = [244, 241, 230];
const INK = [15, 29, 51]; const MUTED = [68, 84, 110]; const LINE = [227, 232, 240]; const CAT = [233, 238, 245];
const RED = [210, 63, 63]; const GREEN = [22, 134, 90]; const AMBER = [194, 124, 14];
const PW = 210; const PH = 297; const M = 12; const W = PW - 2 * M;

let libs = null;
function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load the PDF maker — check the internet once, then it works offline')); document.head.appendChild(s); });
}
async function loadLibs() {
  if (libs) return libs;
  if (!(window.jspdf && window.jspdf.jsPDF)) await loadScript('vendor/jspdf.umd.min.js');
  const { jsPDF } = window.jspdf;
  if (!jsPDF.API.autoTable) await loadScript('vendor/jspdf.plugin.autotable.min.js');
  const at = window.jspdfAutoTable || {};
  if (!jsPDF.API.autoTable && at.applyPlugin) at.applyPlugin(jsPDF);
  const autoTable = (doc, opts) => (doc.autoTable ? doc.autoTable(opts) : (at.autoTable || at.default)(doc, opts));
  libs = { jsPDF, autoTable };
  return libs;
}
let crest = null;
async function crestImage() {
  if (crest !== null) return crest;
  try {
    const blob = await fetch('icons/crest.png').then((r) => r.blob());
    crest = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => res(''); r.readAsDataURL(blob); });
  } catch { crest = ''; }
  return crest;
}
const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
const lines = (el) => {
  if (!el) return [];
  const c = el.cloneNode(true); c.querySelectorAll('br').forEach((b) => b.replaceWith('\n'));
  c.querySelectorAll('div,p,h1,h2,h3,li,.lbl').forEach((b) => b.after('\n'));
  return c.textContent.split('\n').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
};

// the right-hand lines of a header, without the big title itself
const withoutTitle = (el) => { if (!el) return []; const c = el.cloneNode(true); const b = c.querySelector('b'); if (b) b.remove(); return lines(c); };

function newDoc(jsPDF) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  doc.addFileToVFS('DejaVuSans.ttf', FONT_REGULAR); doc.addFont('DejaVuSans.ttf', 'DV', 'normal');
  doc.addFileToVFS('DejaVuSans-Bold.ttf', FONT_BOLD); doc.addFont('DejaVuSans-Bold.ttf', 'DV', 'bold');
  doc.setFont('DV', 'normal'); doc.setTextColor(...INK);
  return doc;
}

// Navy band with a gold edge, crest, business name, document title on the right
function header(doc, { name, sub, title, right = [], img }) {
  doc.setFillColor(...NAVY); doc.rect(0, 0, PW, 30, 'F');
  doc.setFillColor(...GOLD); doc.rect(0, 30, PW, 1.4, 'F');
  let x = M;
  if (img) { doc.setFillColor(255, 255, 255); doc.roundedRect(M, 6, 18, 18, 3, 3, 'F'); try { doc.addImage(img, 'PNG', M + 0.8, 6.8, 16.4, 16.4); } catch { /* ignore */ } x = M + 22; }
  doc.setTextColor(255, 255, 255); doc.setFont('DV', 'bold'); doc.setFontSize(15); doc.text(name || '', x, 14);
  doc.setFont('DV', 'normal'); doc.setFontSize(8.5); doc.text(doc.splitTextToSize(sub || '', 95)[0] || '', x, 20);
  doc.setTextColor(...GOLD_L); doc.setFont('DV', 'bold'); doc.setFontSize(13); doc.text((title || '').toUpperCase(), PW - M, 12, { align: 'right' });
  doc.setTextColor(255, 255, 255); doc.setFont('DV', 'normal'); doc.setFontSize(8);
  right.slice(0, 3).forEach((l, i) => doc.text(l, PW - M, 17.5 + i * 4, { align: 'right' }));
  doc.setTextColor(...INK);
  return 38;
}

function footers(doc, { left, title }) {
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setDrawColor(...GOLD); doc.setLineWidth(0.4); doc.line(M, PH - 10, PW - M, PH - 10);
    doc.setFont('DV', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...MUTED);
    doc.text(left || '', M, PH - 6); doc.text(title || '', PW / 2, PH - 6, { align: 'center' });
    doc.text(`Page ${i} of ${n}`, PW - M, PH - 6, { align: 'right' });
  }
}

function room(doc, y, need) { if (y + need > PH - 16) { doc.addPage(); return 16; } return y; }

// Coloured / bold rows exactly like the printed page (grand totals, category bands, totals, red & green numbers)
function styleCell(d) {
  const el = d.cell.raw; if (!el || !el.closest) return;
  const tr = el.closest('tr'); const cl = tr ? tr.classList : { contains: () => false };
  if (el.classList.contains('r') || el.classList.contains('num') || (el.getAttribute('style') || '').includes('text-align:right')) d.cell.styles.halign = 'right';
  if (el.querySelector && el.querySelector('b,strong')) d.cell.styles.fontStyle = 'bold';
  if (d.section !== 'body') return;
  if (cl.contains('gt') || cl.contains('grand')) { d.cell.styles.fillColor = NAVY; d.cell.styles.textColor = [255, 255, 255]; d.cell.styles.fontStyle = 'bold'; }
  else if (cl.contains('cat')) { d.cell.styles.fillColor = CAT; d.cell.styles.textColor = NAVY; d.cell.styles.fontStyle = 'bold'; }
  else if (cl.contains('inv')) { d.cell.styles.fillColor = BEIGE; d.cell.styles.fontStyle = 'bold'; }
  else if (cl.contains('ct') || cl.contains('st')) { d.cell.styles.fontStyle = 'bold'; }
  const c = el.classList;
  if (c.contains('neg') || c.contains('diff-neg') || el.querySelector?.('.neg')) d.cell.styles.textColor = RED;
  else if (c.contains('pos') || c.contains('diff-pos')) d.cell.styles.textColor = GREEN;
  else if (c.contains('low')) d.cell.styles.textColor = AMBER;
}

// Each column at least as wide as its longest number and its longest header word, so figures never split
function columnWidths(doc, el, fontSize, avail) {
  const rows = [...el.querySelectorAll('tr')].filter((tr) => [...tr.children].every((c) => !(c.colSpan > 1)));
  const n = Math.max(0, ...rows.map((r) => r.children.length));
  const pad = 2.6; const mins = Array(n).fill(0);
  doc.setFont('DV', 'bold'); doc.setFontSize(fontSize);
  rows.forEach((tr) => [...tr.children].forEach((c, i) => {
    const t = txt(c); if (!t) return;
    const numeric = /^[-−₦\d.,%+\s/kKmM]+$/.test(t) && /\d/.test(t);
    const isHead = c.tagName === 'TH';
    const w = numeric ? doc.getTextWidth(t) : isHead ? Math.max(...t.split(/\s+/).map((wd) => doc.getTextWidth(wd))) : 0;
    mins[i] = Math.max(mins[i], w + pad);
  }));
  const total = mins.reduce((a, b) => a + b, 0);
  if (total > avail) return null; // too wide even at the minimum: let the table decide
  const st = {}; mins.forEach((m, i) => { if (m) st[i] = { minCellWidth: m }; });
  return st;
}

function table(doc, autoTable, el, y, opts = {}) {
  const cols = Math.max(0, ...[...el.querySelectorAll('tr')].map((r) => [...r.children].reduce((a, c) => a + (c.colSpan || 1), 0)));
  let fs = opts.fontSize || (cols >= 11 ? 6.6 : cols >= 9 ? 7.2 : 8);
  const avail = opts.width || W;
  let colStyles = columnWidths(doc, el, fs, avail);
  while (!colStyles && fs > 5.8) { fs -= 0.3; colStyles = columnWidths(doc, el, fs, avail); }
  opts = { ...opts, fontSize: fs };
  autoTable(doc, {
    columnStyles: colStyles || {},
    html: el, startY: y, theme: 'plain', useCss: false, showHead: 'everyPage',
    margin: { left: opts.left ?? M, right: opts.right ?? M, top: 16, bottom: 16 }, tableWidth: opts.width || 'auto',
    styles: { font: 'DV', fontSize: opts.fontSize || 8, cellPadding: { top: 1.1, bottom: 1.1, left: cols >= 9 ? 1.1 : 1.6, right: cols >= 9 ? 1.1 : 1.6 }, textColor: INK, lineColor: LINE, lineWidth: { bottom: 0.2 }, overflow: 'linebreak', valign: 'middle' },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: (opts.fontSize || 8) - 0.3 },
    didParseCell: styleCell,
  });
  return doc.lastAutoTable.finalY + 4;
}

function summaryBoxes(doc, el, y) {
  const boxes = [...el.children];
  const perRow = Math.min(4, boxes.length) || 1; const gap = 3; const bw = (W - gap * (perRow - 1)) / perRow;
  boxes.forEach((b, i) => {
    const col = i % perRow; if (col === 0 && i) y += 15;
    if (col === 0) y = room(doc, y, 14);
    const x = M + col * (bw + gap);
    doc.setFillColor(...BEIGE); doc.roundedRect(x, y, bw, 13, 2, 2, 'F');
    const v = b.querySelector('b'); const label = txt(b).replace(txt(v), '').trim();
    doc.setFont('DV', 'normal'); doc.setFontSize(7.3); doc.setTextColor(...MUTED); doc.text(doc.splitTextToSize(label, bw - 5)[0] || '', x + 2.5, y + 4.5);
    doc.setFont('DV', 'bold'); let fs = 11; doc.setFontSize(fs);
    while (fs > 6.5 && doc.getTextWidth(txt(v)) > bw - 5) { fs -= 0.5; doc.setFontSize(fs); } // long values shrink to fit
    doc.setTextColor(...NAVY); doc.text(txt(v), x + 2.5, y + 10.3);
  });
  doc.setTextColor(...INK);
  return y + 18;
}

async function images(doc, el, y) {
  for (const img of el.querySelectorAll('img')) {
    if (!img.src || img.closest('.lh,.head')) continue;
    const w = Math.min(80, (img.naturalWidth || 400) * 0.2645); const h = w * ((img.naturalHeight || 300) / (img.naturalWidth || 400));
    y = room(doc, y, h + 4);
    try { doc.addImage(img.src, img.src.startsWith('data:image/png') ? 'PNG' : 'JPEG', M, y, w, h); y += h + 4; } catch { /* skip unreadable picture */ }
  }
  return y;
}

function paragraph(doc, el, y, size = 8.5) {
  const t = lines(el).join('\n'); if (!t) return y;
  doc.setFont('DV', el.tagName === 'B' || el.querySelector('b:only-child') ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...INK);
  const ls = doc.splitTextToSize(t, W);
  for (const l of ls) { y = room(doc, y, 5); doc.text(l, M, y + 3.2); y += size * 0.45; }
  return y + 2;
}

// ---- Reports, stock lists, transfer notes, return slips, daily report (.rp / .sr with a letterhead) ----
async function buildReport(doc, autoTable, root, img, biz) {
  const lh = root.querySelector('.lh');
  const docB = lh && lh.querySelector('.doc b');
  const right = lh ? withoutTitle(lh.querySelector('.doc')) : [];
  const title = txt(docB) || 'Report';
  let y = header(doc, { name: lh ? txt(lh.querySelector('h1')) : biz, sub: lh ? txt(lh.querySelector('.sub')) : '', title, right, img });
  const hd = root.querySelector('.hd'); // older stock list header
  for (const el of root.children) {
    if (el.matches('.lh,.hd,style')) continue;
    if (el.matches('.sum')) { y = summaryBoxes(doc, el, y); continue; }
    if (el.tagName === 'H2' || el.tagName === 'H3') {
      y = room(doc, y + 2, 12);
      doc.setFillColor(...GOLD); doc.rect(M, y, 1.2, 5.5, 'F');
      doc.setFont('DV', 'bold'); doc.setFontSize(11); doc.setTextColor(...NAVY); doc.text(txt(el), M + 3.5, y + 4.3); doc.setTextColor(...INK);
      y += 9; continue;
    }
    if (el.tagName === 'TABLE') { y = table(doc, autoTable, el, y); continue; }
    const inner = el.querySelectorAll(':scope > table, :scope table');
    if (inner.length) { for (const t of inner) y = table(doc, autoTable, t, y); continue; }
    if (el.querySelector('img')) { y = paragraph(doc, el, y); y = await images(doc, el, y); continue; }
    y = paragraph(doc, el, y);
  }
  if (hd) { /* nothing: header already drawn */ }
  return title;
}

// ---- Invoices and statements (.a4) ----
async function buildInvoice(doc, autoTable, root, img) {
  const head = root.querySelector('.head');
  const docEl = head.querySelector('.doc'); const title = txt(docEl.querySelector('b'));
  let y = header(doc, { name: txt(head.querySelector('h1')), sub: txt(head.querySelector('.sub')), title, right: withoutTitle(docEl), img });
  const boxes = root.querySelectorAll('.meta .box');
  boxes.forEach((b, i) => {
    const ls = lines(b); const lbl = ls.shift() || '';
    const x = i === 0 ? M : PW - M; const align = i === 0 ? 'left' : 'right';
    doc.setFont('DV', 'bold'); doc.setFontSize(7.5); doc.setTextColor(...GOLD); doc.text(lbl.toUpperCase(), x, y, { align });
    doc.setTextColor(...INK);
    ls.forEach((l, j) => { doc.setFont('DV', j === 0 ? 'bold' : 'normal'); doc.setFontSize(j === 0 ? 10 : 8.5); doc.text(l, x, y + 5 + j * 4.3, { align }); });
  });
  y += 8 + Math.max(...[...boxes].map((b) => lines(b).length), 1) * 4.3;
  const tables = root.querySelectorAll('.body > table');
  for (const t of tables) {
    if (t.classList.contains('totals')) y = table(doc, autoTable, t, y, { width: 82, left: PW - M - 82, fontSize: 9.5 });
    else y = table(doc, autoTable, t, y, { fontSize: 9 });
  }
  const note = root.querySelector('.note'); if (note) y = paragraph(doc, note, y + 2, 8.5);
  const foot = root.querySelectorAll('.wave-bot .foot span');
  if (foot.length) {
    const last = doc.getNumberOfPages(); doc.setPage(last);
    doc.setFillColor(...GOLD); doc.rect(0, PH - 24.4, PW, 1.4, 'F'); doc.setFillColor(...NAVY); doc.rect(0, PH - 23, PW, 23, 'F');
    doc.setFont('DV', 'normal'); doc.setFontSize(8.5); doc.setTextColor(255, 255, 255);
    doc.text(txt(foot[0]), M, PH - 14); doc.text(txt(foot[1]), PW / 2, PH - 14, { align: 'center' }); doc.text(txt(foot[2] || null), PW - M, PH - 14, { align: 'right' });
  }
  return title;
}

// Build a PDF from the document currently rendered in the print area. Returns { blob, title }.
export async function buildPdf(box, { business = 'M-Tech General Merchandise' } = {}) {
  const { jsPDF, autoTable } = await loadLibs();
  const doc = newDoc(jsPDF);
  const img = await crestImage();
  const a4 = box.querySelector('.a4');
  const root = box.querySelector('.rp, .sr') || box;
  const title = a4 ? await buildInvoice(doc, autoTable, a4, img) : await buildReport(doc, autoTable, root, img, business);
  if (!a4) footers(doc, { left: business, title: `${title} · ${new Date().toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' })}` });
  doc.setProperties({ title, subject: title, author: business, creator: 'M-Tech POS' });
  return { blob: doc.output('blob'), title };
}
