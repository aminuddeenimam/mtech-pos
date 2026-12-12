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
    const branch = u.role === 'owner' ? 'All branches' : branchName(u.locationId) || '—';
    const staffNo = u.staffNo || `MT-${String(u.id).padStart(4, '0')}`;
    // ---------- front ----------
    if (!first) doc.addPage([CW, CH], 'portrait'); first = false;
    doc.setFillColor(255, 255, 255); doc.rect(0, 0, CW, CH, 'F');
    doc.setFillColor(...NAVY); doc.rect(0, 0, CW, 19, 'F');
    doc.setFillColor(...GOLD); doc.rect(0, 19, CW, 1.1, 'F');
    if (crest) doc.addImage(crest, 'PNG', 3, 3, 12, 12);
    doc.setTextColor(255, 255, 255); doc.setFont('DV', 'bold'); doc.setFontSize(7.6);
    doc.text(doc.splitTextToSize(biz.name || 'M-Tech', 34).slice(0, 2), 17, 7.6);
    doc.setTextColor(...GOLD_L); doc.setFontSize(5.6); doc.text('STAFF IDENTITY CARD', 17, 15.4);
    // photo
    const ps = 27; const px = (CW - ps) / 2; const py = 23.5;
    doc.setFillColor(...GOLD); doc.roundedRect(px - 0.9, py - 0.9, ps + 1.8, ps + 1.8, 2.2, 2.2, 'F');
    if (photo) doc.addImage(photo, 'JPEG', px, py, ps, ps);
    else {
      doc.setFillColor(232, 236, 243); doc.rect(px, py, ps, ps, 'F');
      doc.setTextColor(...NAVY); doc.setFont('DV', 'bold'); doc.setFontSize(20); doc.text(initials(u.name), CW / 2, py + ps / 2 + 3.5, { align: 'center' });
    }
    // name, role, branch
    doc.setTextColor(...INK); doc.setFont('DV', 'bold');
    let fs = 10.5; doc.setFontSize(fs);
    while (doc.getTextWidth(u.name) > CW - 6 && fs > 6.5) { fs -= 0.5; doc.setFontSize(fs); }
    doc.text(u.name, CW / 2, 58, { align: 'center' });
    doc.setFillColor(...NAVY); const role = (ROLE[u.role] || u.role).toUpperCase();
    doc.setFontSize(6); const rw = doc.getTextWidth(role) + 6;
    doc.roundedRect((CW - rw) / 2, 60.2, rw, 4.6, 2.3, 2.3, 'F');
    doc.setTextColor(255, 255, 255); doc.text(role, CW / 2, 63.4, { align: 'center' });
    doc.setTextColor(...MUTED); doc.setFont('DV', 'normal'); doc.setFontSize(6.2);
    doc.text(doc.splitTextToSize(branch, CW - 6)[0], CW / 2, 68.6, { align: 'center' });
    // staff no + QR
    doc.setDrawColor(227, 232, 240); doc.setLineWidth(0.2); doc.line(3, 71, CW - 3, 71);
    doc.setTextColor(...MUTED); doc.setFontSize(5); doc.text('STAFF No.', 4, 75);
    doc.setTextColor(...NAVY); doc.setFont('DV', 'bold'); doc.setFontSize(8.4); doc.text(staffNo, 4, 79);
    doc.setTextColor(...MUTED); doc.setFont('DV', 'normal'); doc.setFontSize(5);
    if (u.since) doc.text(`Since ${new Date(u.since).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}`, 4, 82.4);
    drawQR(doc, qrcode, `M-TECH STAFF | ${staffNo} | ${u.name} | ${ROLE[u.role] || u.role} | ${branch}`, CW - 14.5, 72.4, 11);
    doc.setFillColor(...GOLD); doc.rect(0, CH - 1.4, CW, 1.4, 'F');
    // ---------- back ----------
    doc.addPage([CW, CH], 'portrait');
    doc.setFillColor(...NAVY); doc.rect(0, 0, CW, CH, 'F');
    doc.setFillColor(...GOLD); doc.rect(0, 0, CW, 1.4, 'F'); doc.rect(0, CH - 1.4, CW, 1.4, 'F');
    if (crest) doc.addImage(crest, 'PNG', CW / 2 - 8, 8, 16, 16);
    doc.setTextColor(255, 255, 255); doc.setFont('DV', 'bold'); doc.setFontSize(7.4);
    doc.text(doc.splitTextToSize(biz.legalName || biz.name || '', CW - 8), CW / 2, 30, { align: 'center' });
    doc.setFont('DV', 'normal'); doc.setFontSize(5.8); doc.setTextColor(220, 226, 236);
    const back = [
      'This card is the property of the company and must be shown on request.',
      'It is valid only while the holder works for the company.',
      'If found, please return it to:',
    ];
    let y = 41;
    for (const t of back) { const l = doc.splitTextToSize(t, CW - 10); doc.text(l, CW / 2, y, { align: 'center' }); y += l.length * 2.7 + 1.6; }
    const loc = S.locations.find((l) => l.id === u.locationId) || S.locations[0] || {};
    doc.setTextColor(...GOLD_L); doc.setFont('DV', 'bold'); doc.setFontSize(6);
    const addr = [loc.address || '', loc.phone || biz.phone || ''].filter(Boolean);
    for (const a of addr) { const l = doc.splitTextToSize(a, CW - 10); doc.text(l, CW / 2, y, { align: 'center' }); y += l.length * 2.8; }
    doc.setDrawColor(...GOLD_L); doc.setLineWidth(0.25); doc.line(10, 76, CW - 10, 76);
    doc.setTextColor(220, 226, 236); doc.setFont('DV', 'normal'); doc.setFontSize(5); doc.text('Authorised signature', CW / 2, 79, { align: 'center' });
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
