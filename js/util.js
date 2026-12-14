// Small helpers: DOM, money, dates, toasts, modals, animations
import { icon } from './icons.js';
import { saveTextFile } from './native.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const N = (v) => Number(v || 0);
const nf = new Intl.NumberFormat('en-NG', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('en-NG', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const naira = (v) => (N(v) < 0 ? '-₦' : '₦') + nf2.format(Math.abs(Math.round(N(v) * 100) / 100));
export const int = (v) => nf.format(Math.round(N(v)));
export function compact(v) {
  const n = Math.abs(N(v)); const s = N(v) < 0 ? '-' : '';
  if (n >= 1e9) return `${s}₦${(n / 1e9).toFixed(1)}b`;
  if (n >= 1e6) return `${s}₦${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)}m`;
  if (n >= 1e4) return `${s}₦${(n / 1e3).toFixed(n >= 1e5 ? 0 : 1)}k`;
  return naira(v);
}

export const uid = (p = '') => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function fmtDate(d, opts = {}) {
  if (!d) return '';
  const x = new Date(d);
  return x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: opts.year === false ? undefined : 'numeric' });
}
export function fmtTime(d) { return d ? new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''; }
export function fmtDateTime(d) { return d ? `${fmtDate(d)}, ${fmtTime(d)}` : ''; }
export function ago(d) {
  if (!d) return 'never';
  const s = (Date.now() - new Date(d)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const days = Math.floor(s / 86400);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}
export function dayStart(offsetDays = 0) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + offsetDays); return d; }
export function monthStart(offset = 0) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(1); d.setMonth(d.getMonth() + offset); return d; }
export const isoDate = (d) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
export function greeting() { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; }
export const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

const PALETTE = ['i-navy', 'i-gold', 'i-green', 'i-violet', 'i-pink', 'i-orange', 'i-blue', 'i-red'];
export function colorFor(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; }

export function debounce(fn, ms = 200) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

// ---------- Toasts ----------
export function toast(msg, type = '') {
  let box = $('.toasts');
  if (!box) { box = document.createElement('div'); box.className = 'toasts'; document.body.appendChild(box); }
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `${icon(type === 'bad' ? 'alert' : 'check')}<span>${esc(msg)}</span>`;
  el.querySelector('svg').style.cssText = 'width:18px;height:18px;flex-shrink:0';
  box.appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 260); }, type === 'bad' ? 4200 : 2600);
}

// ---------- Modals ----------
// Open windows, newest last. The phone's back button closes only the top one.
const MODALS = [];
let ignorePops = 0; // "back" steps we made ourselves when a window closed normally
window.addEventListener('popstate', () => {
  if (ignorePops > 0) { ignorePops--; return; }
  const top = MODALS[MODALS.length - 1];
  if (!top || (history.state && history.state.mtechModal === top.histId)) return;
  if (top.dismissable) top.close();
  else try { history.pushState({ mtechModal: top.histId }, ''); } catch { /* ignore */ }
});
// modal({ title, body (html), foot (html), wide, onOpen(root, close) }) → returns close()
export function modal({ title, body = '', foot = '', size = '', onOpen, onClose, dismissable = true }) {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="modal ${size}" role="dialog" aria-modal="true">
    <div class="modal-head"><h2>${title || ''}</h2><button class="icon-btn x" data-close aria-label="Close">${icon('x')}</button></div>
    <div class="modal-body">${body}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ''}</div>`;
  document.body.appendChild(ov);
  // Phone back button closes this window instead of leaving the page
  const histId = 'm' + Math.random().toString(36).slice(2);
  try { history.pushState({ mtechModal: histId }, ''); } catch { /* ignore */ }
  const entry = { histId, dismissable, close: (v) => close(v) };
  MODALS.push(entry);
  let closed = false;
  const close = (val) => {
    if (closed) return; closed = true;
    ov.classList.add('closing');
    setTimeout(() => ov.remove(), 200);
    const i = MODALS.indexOf(entry); if (i >= 0) MODALS.splice(i, 1);
    if (history.state && history.state.mtechModal === histId) { ignorePops++; history.back(); }
    document.removeEventListener('keydown', onKey);
    // after the current click handler, so an explicit result (resolve) always wins over 'closed'
    setTimeout(() => onClose && onClose(val), 0);
  };
  const onKey = (e) => { if (e.key === 'Escape' && dismissable && MODALS[MODALS.length - 1] === entry) { e.stopImmediatePropagation(); close(); } };
  document.addEventListener('keydown', onKey);
  ov.addEventListener('mousedown', (e) => { if (e.target === ov && dismissable) close(); });
  ov.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => close()));
  const first = ov.querySelector('input:not([type=hidden]), select, textarea');
  if (first && window.innerWidth > 760) setTimeout(() => first.focus(), 60);
  onOpen && onOpen(ov.querySelector('.modal'), close);
  return close;
}

export function confirmBox(title, text, { ok = 'Yes, continue', danger = false } = {}) {
  return new Promise((resolve) => {
    modal({
      title, body: `<p style="margin:0;color:var(--ink-2);line-height:1.5">${text}</p>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" id="cf-ok">${ok}</button>`,
      onOpen: (m, close) => { m.querySelector('#cf-ok').onclick = () => { resolve(true); close(true); }; },
      onClose: (v) => v !== true && resolve(false),
    });
  });
}

export function promptBox(title, label, { value = '', type = 'text', ok = 'Save', placeholder = '' } = {}) {
  return new Promise((resolve) => {
    modal({
      title, body: `<label class="field"><span>${label}</span><input class="input" id="pb-in" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}"></label>`,
      foot: `<button class="btn" data-close>Cancel</button><button class="btn primary" id="pb-ok">${ok}</button>`,
      onOpen: (m, close) => {
        const go = () => { const v = m.querySelector('#pb-in').value; resolve(v); close(true); };
        m.querySelector('#pb-ok').onclick = go;
        m.querySelector('#pb-in').onkeydown = (e) => e.key === 'Enter' && go();
      },
      onClose: (v) => v !== true && resolve(null),
    });
  });
}

// ---------- Animations ----------
export function countUp(el, to, { format = (v) => int(v), duration = 900 } = {}) {
  if (!el) return;
  const from = 0; const start = performance.now();
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) { el.textContent = format(to); return; }
  const step = (t) => {
    const p = Math.min(1, (t - start) / duration);
    const e = 1 - Math.pow(1 - p, 3);
    el.textContent = format(from + (to - from) * e);
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
export function animateCounts(root) {
  root.querySelectorAll('[data-count]').forEach((el) => {
    const v = Number(el.dataset.count); const f = el.dataset.fmt;
    countUp(el, v, { format: f === 'money' ? naira : f === 'compact' ? compact : f === 'pct' ? (x) => `${x.toFixed(1)}%` : (x) => int(x) });
  });
}

export function confetti() {
  const box = document.createElement('div'); box.className = 'confetti';
  const colors = ['#c9a23f', '#e5c66e', '#163a6b', '#2a5394', '#3ecf8e', '#ffffff'];
  for (let i = 0; i < 60; i++) {
    const c = document.createElement('i');
    c.style.left = Math.random() * 100 + '%';
    c.style.background = colors[i % colors.length];
    c.style.animationDelay = Math.random() * 0.4 + 's';
    c.style.animationDuration = 1.2 + Math.random() * 0.9 + 's';
    box.appendChild(c);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 2600);
}

export function emptyState(ic, title, text = '', action = '') {
  return `<div class="empty">${icon(ic)}<b>${title}</b>${text ? `<span class="small">${text}</span>` : ''}${action}</div>`;
}

// Download a CSV the user can open in Excel
export function downloadCSV(filename, rows) {
  const csv = rows.map((r) => r.map((v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\n');
  saveTextFile(filename, '\ufeff' + csv, 'text/csv');
}

// Parse CSV text (handles quotes)
export function parseCSV(text) {
  const rows = []; let row = []; let cur = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((v) => String(v).trim() !== ''));
}

export function waLink(phone, text) {
  let p = String(phone || '').replace(/\D/g, '');
  if (p.startsWith('0')) p = '234' + p.slice(1);
  return `https://wa.me/${p}?text=${encodeURIComponent(text)}`;
}

// Shrink a photo before saving it (proof of payment, receipts): max 1100px, JPEG
export function compressImage(file, maxDim = 1100, quality = 0.62) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, maxDim / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that picture')); };
    img.src = url;
  });
}

// "Offline — showing what was last loaded at 10:42" note for screens using getCached()
export function offlineNote(r) {
  if (!r || !r._cachedAt) return '';
  const t = new Date(r._cachedAt);
  const when = t.toDateString() === new Date().toDateString() ? t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : t.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return `<div class="offline-note">No internet — showing what was last loaded at ${when}. Changes you make are saved and sent when the internet is back.</div>`;
}
