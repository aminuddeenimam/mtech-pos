// CHAT — one room for everyone at M-Tech (all branches).
// New messages appear every few seconds while this screen is open; elsewhere a blue dot and a pop-up show them.
// Messages are plain text: always shown escaped, so nothing typed can run as code.
import { icon } from '../icons.js';
import { $, esc, toast, fmtDate, fmtTime, emptyState, confirmBox } from '../util.js';
import { S, get, post, del, isOwner, pollNotes, chatSeen, sendOrQueue, getCached } from '../store.js';
import { fillPhotos } from '../photos.js';

const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
const dayKey = (d) => new Date(d).toDateString();
const dayLabel = (d) => {
  const k = dayKey(d); const t = new Date(); const y = new Date(Date.now() - 864e5);
  return k === t.toDateString() ? 'Today' : k === y.toDateString() ? 'Yesterday' : fmtDate(d);
};
// web and phone links become tappable; everything else stays plain text
const linkify = (s) => esc(s).replace(/\bhttps?:\/\/[^\s<]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);

export async function render(root) {
  const msgs = new Map(); // id -> message
  let oldest = 0; let newest = 0; let serverNow = 0; let more = true; let alive = true; let timer = null; let sending = false;

  root.innerHTML = `<div class="card chat-card">
      <div class="card-head" style="margin-bottom:6px"><h3 style="margin:0">${icon('chat')} All branches</h3>
        <span class="small muted" style="margin-left:auto">Everyone at M-Tech can read this</span></div>
      <div class="chat-list" id="cl"><div class="skel" style="height:160px"></div></div>
      <form class="chat-form" id="cf" autocomplete="off">
        <textarea class="input" id="ct" rows="1" maxlength="1000" placeholder="Write a message…" aria-label="Message"></textarea>
        <button class="btn primary" id="cs" type="submit" aria-label="Send">${icon('send')}<span class="hide-sm">Send</span></button>
      </form>
      <div class="tiny muted" id="cc" style="text-align:right;margin-top:4px"></div>
    </div>`;
  const list = $('#cl', root); const ta = $('#ct', root); const form = $('#cf', root); const counter = $('#cc', root);

  const bubble = (m, prev) => {
    const mine = m.user_id === S.user.id;
    const grouped = prev && prev.user_id === m.user_id && dayKey(prev.created_at) === dayKey(m.created_at)
      && new Date(m.created_at) - new Date(prev.created_at) < 5 * 60e3;
    const canDel = !m.pending && !m.deleted_at && (mine || isOwner());
    return `<div class="cmsg ${mine ? 'mine' : ''} ${grouped ? 'grouped' : ''}" data-id="${m.id}">
      ${mine || grouped ? '' : `<div class="avatar sm photo-av ${m.user_role === 'owner' ? 'gold' : ''}">${esc(initials(m.user_name))}${m.user_has_photo ? `<img alt="" data-photo-user="${m.user_id}" data-photo-at="${esc(m.user_photo_at || '')}">` : ''}</div>`}
      <div class="bub">
        ${mine || grouped ? '' : `<div class="who">${esc(m.user_name)}${m.location_name ? ` <span>· ${esc(m.location_name)}</span>` : ' <span>· Owner</span>'}</div>`}
        ${m.deleted_at ? '<div class="txt removed">Message removed</div>' : `<div class="txt">${linkify(m.body)}</div>`}
        <div class="meta">${fmtTime(m.created_at)}${m.pending ? (m.offline ? ' · waiting for internet' : ' · sending…') : ''}${canDel ? ` <button class="link-btn" data-del="${m.id}" aria-label="Remove">Remove</button>` : ''}</div>
      </div></div>`;
  };

  const draw = (stick) => {
    const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 120;
    const prevH = list.scrollHeight; const prevTop = list.scrollTop;
    const all = [...msgs.values()].sort((a, b) => (a.pending ? 1e15 : a.id) - (b.pending ? 1e15 : b.id));
    if (!all.length) { list.innerHTML = emptyState('chat', 'No messages yet', 'Say hello to the other branches — ask who has an item, share news, or plan a transfer.'); return; }
    let html = more ? '<div style="text-align:center;margin:4px 0 10px"><button class="btn sm" id="older">Show older messages</button></div>' : '';
    let lastDay = null; let prev = null;
    for (const m of all) {
      const d = dayKey(m.created_at);
      if (d !== lastDay) { html += `<div class="day-sep"><span>${dayLabel(m.created_at)}</span></div>`; lastDay = d; prev = null; }
      html += bubble(m, prev); prev = m;
    }
    list.innerHTML = html;
    fillPhotos(list);
    if (stick === 'bottom' || (stick !== 'keep' && nearBottom)) list.scrollTop = list.scrollHeight;
    else if (stick === 'keep') list.scrollTop = prevTop + (list.scrollHeight - prevH);
  };

  const markRead = async () => {
    if (!newest || document.visibilityState !== 'visible') return;
    chatSeen(newest);
    try { await post('/chat/read', { lastId: newest }); } catch { /* offline */ }
    pollNotes();
  };

  const take = (rows) => { for (const m of rows) { if (m.client_id && msgs.has(m.client_id)) msgs.delete(m.client_id); msgs.set(m.id, m); if (m.id > newest) newest = m.id; if (!oldest || m.id < oldest) oldest = m.id; } };

  const load = async () => {
    try {
      const d = await getCached('/chat');
      take(d.messages); serverNow = d.now; more = d.messages.length >= 60;
      draw('bottom'); markRead();
    } catch (e) { list.innerHTML = emptyState('wifiOff', 'Needs internet', e.message); }
  };

  const tick = async () => {
    if (!alive) return;
    if (document.visibilityState === 'visible' && S.online) {
      try {
        const d = await get(`/chat?after=${newest}&since=${serverNow}`);
        let changed = d.messages.length > 0;
        take(d.messages);
        for (const id of d.removed) { const m = msgs.get(id); if (m && !m.deleted_at) { m.deleted_at = new Date().toISOString(); m.body = ''; changed = true; } }
        serverNow = d.now;
        if (changed) { draw(); markRead(); }
      } catch { /* try again next time */ }
    }
    if (alive) timer = setTimeout(tick, 4000);
  };

  list.onclick = async (e) => {
    if (e.target.closest('#older')) {
      try {
        const d = await get(`/chat?before=${oldest}`);
        take(d.messages); more = d.messages.length >= 60; draw('keep');
      } catch (err) { toast(err.message, 'bad'); }
      return;
    }
    const b = e.target.closest('[data-del]');
    if (b) {
      const id = Number(b.dataset.del); const m = msgs.get(id);
      const other = m && m.user_id !== S.user.id;
      if (!(await confirmBox('Remove message', other ? `Remove ${m.user_name}'s message for everyone?` : 'Remove your message for everyone?', { ok: 'Remove', danger: true }))) return;
      try { await del(`/chat/${id}`); m.deleted_at = new Date().toISOString(); m.body = ''; draw('keep'); } catch (err) { toast(err.message, 'bad'); }
    }
  };

  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; const n = ta.value.length; counter.textContent = n > 800 ? `${n}/1000` : ''; };
  ta.oninput = grow;
  // Enter sends on a computer; Shift+Enter (or the phone keyboard's return) adds a new line
  ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); form.requestSubmit(); } };

  form.onsubmit = async (e) => {
    e.preventDefault();
    const body = ta.value.trim(); if (!body || sending) return;
    sending = true;
    const clientId = 'ch' + Date.now() + Math.random().toString(36).slice(2, 7);
    const temp = { id: clientId, pending: true, user_id: S.user.id, user_name: S.user.name, body, created_at: new Date().toISOString() };
    msgs.set(clientId, temp); ta.value = ''; grow(); draw('bottom');
    try {
      const r = await sendOrQueue('POST', '/chat', { clientId, body }, { label: 'Chat message' });
      if (r.queued) { temp.offline = true; draw('bottom'); toast('No internet — the message is sent when it is back', 'ok'); return; }
      const { message } = r;
      msgs.delete(clientId); take([message]); draw('bottom'); chatSeen(message.id);
    } catch (err) {
      msgs.delete(clientId); draw('keep');
      if (!ta.value) { ta.value = body; grow(); } // nothing lost: the text goes back in the box
      toast(err.message, 'bad');
    } finally { sending = false; ta.focus(); }
  };

  const onVis = () => { if (document.visibilityState === 'visible') markRead(); };
  document.addEventListener('visibilitychange', onVis);

  await load();
  timer = setTimeout(tick, 4000);
  if (matchMedia('(pointer: fine)').matches) ta.focus();

  return () => { alive = false; clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); };
}
