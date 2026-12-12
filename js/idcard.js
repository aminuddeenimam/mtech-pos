// STAFF ID CARDS — printable ID cards (standard bank-card size, 54 × 85.6 mm, portrait) with the person's own profile
// picture, name, role, branch, staff number and a QR code. Front and back, one person per pair of pages.
// Made as a real PDF file that opens and prints anywhere.
import { FONT_REGULAR, FONT_BOLD } from '../vendor/pdf-font.js';
import { S, setting } from './store.js';
import { photoOf } from './photos.js';
import { saveBinaryFile, isAndroidApp } from './native.js';
import { toast } from './util.js';

const NAVY = [11, 31, 58]; const GOLD = [201, 162, 63]; const GOLD_L = [229, 198, 110]; const INK = [15, 29, 51]; const MUTED = [90, 104, 128];
const CW = 54; const CH = 85.6;
const ROLE = { owner: 'Owner / CEO', manager: 'Branch Manager', cashier: 'Sales Staff', viewer: 'Shop Member' };

function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load the card maker — open the app once with internet')); document.head.appendChild(s); });
}
async function libs() {
  if (!(window.jspdf && window.jspdf.jsPDF)) await loadScript('vendor/jspdf.umd.min.js');
  if (typeof window.qrcode !== 'function') await loadScript('vendor/qrcode.js');
  return { jsPDF: window.jspdf.jsPDF, qrcode: window.qrcode };
}
async function asDataURL(url) {
  try { const b = await fetch(url).then((r) => r.blob()); return await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => res(''); r.readAsDataURL(b); }); } catch { return ''; }
}
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
const branchName = (id) => (S.locations.find((l) => l.id === id) || {}).name || '';

function drawQR(doc, qrcode, text, x, y, size) {
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  const n = q.getModuleCount(); const cell = size / n;
  doc.setFillColor(255, 255, 255); doc.rect(x - 1, y - 1, size + 2, size + 2, 'F');
  doc.setFillColor(...NAVY);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) doc.rect(x + c * cell, y + r * cell, cell + 0.02, cell + 0.02, 'F');
}

// users: [{ id, name, role, locationId, phone, staffNo, since, hasPhoto, photoAt }]
// draw a closed shape from absolute points: ['M',x,y], ['L',x,y], ['C',x1,y1,x2,y2,x,y]
function shape(doc, cmds, style = 'F') {
  let cx = cmds[0][1]; let cy = cmds[0][2]; const sx = cx; const sy = cy; const segs = [];
  for (const c of cmds.slice(1)) {
    if (c[0] === 'L') { segs.push([c[1] - cx, c[2] - cy]); cx = c[1]; cy = c[2]; }
    else { segs.push([c[1] - cx, c[2] - cy, c[3] - cx, c[4] - cy, c[5] - cx, c[6] - cy]); cx = c[5]; cy = c[6]; }
  }
  doc.lines(segs, sx, sy, [1, 1], style, true);
}
const LIGHT = [238, 241, 246];

// users: [{ id, name, role, locationId, phone, staffNo, since, hasPhoto, photoAt }]
export async function buildIdCards(users) {
  const { jsPDF, qrcode } = await libs();
  const biz = setting('business', { name: 'M-Tech General Merchandise', legalName: 'Muhammad M-Tech Mobile Parts Hub', phone: '' });
  const crest = await asDataURL('icons/crest.png');
  const doc = new jsPDF({ unit: 'mm', format: [CW, CH], orientation: 'portrait', compress: true });
  doc.addFileToVFS('DejaVuSans.ttf', FONT_REGULAR); doc.addFont('DejaVuSans.ttf', 'DV', 'normal');
  doc.addFileToVFS('DejaVuSans-Bold.ttf', FONT_BOLD); doc.addFont('DejaVuSans-Bold.ttf', 'DV', 'bold');
  doc.setProperties({ title: `${biz.name} — staff ID cards`, creator: 'M-Tech POS' });

  let first = true;
  for (const u of users) {
    const photo = u.hasPhoto ? await photoOf(u.id, u.photoAt) : null;
    const branch = u.role === 'owner' ? 'All branches' : (branchName(u.locationId) || '').replace(/^M-Tech\s+/i, '') || '—';
    const staffNo = u.staffNo || `MT-${String(u.id).padStart(4, '0')}`;
    // ================= FRONT =================
    if (!first) doc.addPage([CW, CH], 'portrait'); first = false;
    doc.setFillColor(255, 255, 255); doc.rect(0, 0, CW, CH, 'F');
    // gold shape, top right
    doc.setFillColor(...GOLD);
    shape(doc, [['M', 33, 0], ['L', CW, 0], ['L', CW, 26], ['C', CW - 3, 22, CW - 9, 19.5, CW - 13, 15.5], ['C', CW - 17, 11.5, 35, 6, 33, 0]]);
    // lanyard slot
    doc.setDrawColor(205, 211, 222); doc.setLineWidth(0.3); doc.roundedRect(CW / 2 - 4.5, 2.6, 9, 1.8, 0.9, 0.9, 'S');
    // logo + wordmark
    if (crest) doc.addImage(crest, 'PNG', 4, 7, 8.6, 8.6);
    doc.setTextColor(...NAVY); doc.setFont('DV', 'bold'); doc.setFontSize(10.5); doc.text('M-TECH', 14, 11.6);
    doc.setTextColor(...MUTED); doc.setFont('DV', 'normal'); doc.setFontSize(4.6); doc.text('MOBILE PARTS HUB', 14.2, 14.6);
    // soft grey backdrop arch behind the photo
    doc.setFillColor(...LIGHT);
    shape(doc, [['M', 9, 56], ['L', 9, 33], ['C', 9, 24.5, 15, 19.5, 23, 19.5], ['L', CW, 19.5], ['L', CW, 56]]);
    // photo (square), clipped to an arch on the top-left
    const px = 13; const py = 19.5; const pw = CW - 13;
    doc.saveGraphicsState();
    shape(doc, [['M', px, py + pw], ['L', px, py + 9], ['C', px, py + 3.5, px + 4.5, py, px + 10, py], ['L', px + pw, py], ['L', px + pw, py + pw]], null);
    doc.clip(); doc.discardPath();
    if (photo) doc.addImage(photo, 'JPEG', px, py, pw, pw);
    else { doc.setFillColor(214, 221, 232); doc.rect(px, py, pw, pw, 'F'); doc.setTextColor(...NAVY); doc.setFont('DV', 'bold'); doc.setFontSize(26); doc.text(initials(u.name), px + pw / 2, py + pw / 2 + 4.5, { align: 'center' }); }
    doc.restoreGraphicsState();
    // white wave panel over the bottom of the photo
    doc.setFillColor(255, 255, 255);
    shape(doc, [['M', 0, 52], ['L', 26, 52], ['C', 34, 52, 36, 59, 44, 59], ['L', CW, 59], ['L', CW, CH], ['L', 0, CH]]);
    // navy wave, bottom right
    doc.setFillColor(...NAVY);
    shape(doc, [['M', 21, CH], ['C', 27, CH - 2, 29, CH - 11, 36, CH - 13.5], ['C', 42, CH - 15.5, 48, CH - 15, CW, CH - 19], ['L', CW, CH]]);
    // name (two lines), gold bar, role, branch
    const parts = String(u.name || '').trim().split(/\s+/);
    const l1 = parts.length > 1 ? parts.slice(0, Math.ceil(parts.length / 2)).join(' ') : parts[0];
    const l2 = parts.length > 1 ? parts.slice(Math.ceil(parts.length / 2)).join(' ') : '';
    doc.setTextColor(...INK); doc.setFont('DV', 'bold');
    let fs = 11.5; doc.setFontSize(fs);
    while (Math.max(doc.getTextWidth(l1), doc.getTextWidth(l2)) > CW - 9 && fs > 7) { fs -= 0.5; doc.setFontSize(fs); }
    doc.text(l1, 4.5, l2 ? 61.2 : 64);
    if (l2) doc.text(l2, 4.5, 61.2 + fs * 0.42);
    const yb = (l2 ? 61.2 + fs * 0.42 : 64) + 3;
    doc.setFillColor(...GOLD); doc.roundedRect(4.5, yb, 9, 0.9, 0.45, 0.45, 'F');
    doc.setTextColor(...INK); doc.setFont('DV', 'normal'); doc.setFontSize(5.9); doc.text(ROLE[u.role] || u.role, 4.5, yb + 5);
    doc.setTextColor(...MUTED); doc.setFontSize(4.8); doc.text(doc.splitTextToSize(branch, 20)[0], 4.5, yb + 8.2);
    doc.setTextColor(255, 255, 255); doc.setFont('DV', 'bold'); doc.setFontSize(6.2); doc.text(`ID #${staffNo}`, CW - 4, CH - 4.4, { align: 'right' });
    if (u.since) { doc.setFont('DV', 'normal'); doc.setFontSize(4.2); doc.setTextColor(...GOLD_L); doc.text(`Since ${new Date(u.since).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}`, CW - 4, CH - 8.2, { align: 'right' }); }

    // ================= BACK =================
    doc.addPage([CW, CH], 'portrait');
    doc.setFillColor(...NAVY); doc.rect(0, 0, CW, CH, 'F');
    doc.setDrawColor(40, 62, 96); doc.setLineWidth(0.3); doc.roundedRect(CW / 2 - 4.5, 2.6, 9, 1.8, 0.9, 0.9, 'S');
    // gold shape, bottom left
    doc.setFillColor(...GOLD);
    shape(doc, [['M', 0, CH - 26], ['C', 3, CH - 22, 9, CH - 19.5, 13, CH - 15.5], ['C', 17, CH - 11.5, 19, CH - 6, 21, CH], ['L', 0, CH]]);
    // big wordmark running up the card
    doc.setTextColor(255, 255, 255); doc.setFont('DV', 'bold'); doc.setFontSize(22);
    doc.text('M-TECH', 14.5, 58, { angle: 90 });
    if (crest) { doc.setFillColor(255, 255, 255); doc.roundedRect(4.9, 60, 11, 11, 1.6, 1.6, 'F'); doc.addImage(crest, 'PNG', 5.4, 60.5, 10, 10); }
    // QR + return details on the right
    drawQR(doc, qrcode, `M-TECH STAFF | ${staffNo} | ${u.name} | ${ROLE[u.role] || u.role} | ${branch}`, 29, 10, 19);
    doc.setFont('DV', 'bold'); doc.setFontSize(5.6); doc.setTextColor(...GOLD_L); doc.text(staffNo, 38.5, 33.5, { align: 'center' });
    doc.setFont('DV', 'normal'); doc.setFontSize(4.6); doc.setTextColor(214, 222, 235);
    const legal = doc.splitTextToSize(biz.legalName || biz.name || '', 24);
    doc.setFont('DV', 'bold'); doc.text(legal, 38.5, 39.5, { align: 'center' });
    let y = 39.5 + legal.length * 2.3 + 2; doc.setFont('DV', 'normal');
    for (const t of ['This card is company property.', 'Valid only while the holder works for the company.', 'If found, please return to:']) {
      const l = doc.splitTextToSize(t, 23); doc.text(l, 38.5, y, { align: 'center' }); y += l.length * 2.2 + 1.2;
    }
    const loc = S.locations.find((l) => l.id === u.locationId) || S.locations[0] || {};
    doc.setTextColor(...GOLD_L); doc.setFont('DV', 'bold'); doc.setFontSize(5);
    for (const a of [loc.address || '', loc.phone || biz.phone || ''].filter(Boolean)) { const l = doc.splitTextToSize(a, 23); doc.text(l, 38.5, y, { align: 'center' }); y += l.length * 2.4; }
    doc.setDrawColor(...GOLD_L); doc.setLineWidth(0.25); doc.line(29, 77, CW - 4, 77);
    doc.setTextColor(214, 222, 235); doc.setFont('DV', 'normal'); doc.setFontSize(4.2); doc.text('Authorised signature', 38.5, 79.8, { align: 'center' });
  }
  return doc.output('blob');
}

export async function downloadIdCards(users) {
  if (!users.length) { toast('Choose at least one person', 'bad'); return; }
  try {
    const blob = await buildIdCards(users);
    const name = users.length === 1 ? `ID card - ${users[0].name}.pdf` : `Staff ID cards (${users.length}).pdf`;
    const ok = await saveBinaryFile(name.replace(/[^\w .()-]/g, ''), blob, 'application/pdf');
    if (ok) toast(isAndroidApp() ? 'ID card PDF saved to Downloads' : 'ID card PDF downloaded — print it on card or photo paper', 'ok');
    else toast('Update the M-Tech POS phone app to save PDF files', 'bad');
  } catch (e) { toast(e.message || 'Could not make the ID card', 'bad'); }
}
