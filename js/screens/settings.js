// SETTINGS — account, staff, branches, business & receipt, sales rules, sync centre, activity log
import { icon } from '../icons.js';
import { pushSupport, isOn, permission, enablePush, disablePush, openPhoneSettings } from '../push.js';
import { $, $$, esc, toast, modal, confirmBox, emptyState, fmtDateTime, N, initials, naira, ago } from '../util.js';
import { S, isOwner, isManager, get, post, put, refresh, failedOps, retryFailed, discardOp, syncNow, branchName, resetDevice } from '../store.js';
import { api } from '../api.js';
import { saveTextFile, openExternal } from '../native.js';
import { setMyPhoto, fillPhotos, forget } from '../photos.js';
import { downloadIdCards } from '../idcard.js';
const ROLE_LABEL = { cashier: 'Cashier — sells', viewer: 'Viewer — price check only', manager: 'Manager — runs a branch', owner: 'Owner — everything' };

export async function render(root) {
  const sections = [['account', 'My account', 'user'], ...(isManager() ? [['staff', 'Staff', 'users']] : []), ...(isOwner() ? [['branches', 'Branches', 'store'], ['business', 'Business & receipt', 'receipt'], ['rules', 'Sales rules', 'shield'], ['backup', 'Backup', 'download'], ['reset', 'Reset', 'alert']] : []),
    ['sync', 'Sync & offline', 'wifi'], ...(isManager() ? [['log', 'Activity log', 'history']] : [])];
  let sec = 'account';
  root.innerHTML = `<div class="grid" style="grid-template-columns:240px minmax(0,1fr)" id="g">
    <div class="card tight"><nav class="nav" id="snav">${sections.map(([k, l, ic]) => `<a href="#" data-s="${k}">${icon(ic)}<span>${l}</span>${k === 'sync' && S.outbox.length ? `<i class="badge">${S.outbox.length}</i>` : ''}</a>`).join('')}</nav></div>
    <div class="card" id="sbody"></div></div>`;
  if (window.innerWidth <= 760) $('#g', root).style.gridTemplateColumns = 'minmax(0,1fr)';
  const body = $('#sbody', root);
  const show = (k) => { sec = k; $$('#snav a', root).forEach((a) => a.classList.toggle('active', a.dataset.s === k)); ({ account, staff, branches, business, rules, sync, log, backup, reset })[k](); };
  $('#snav', root).onclick = (e) => { const a = e.target.closest('a'); if (!a) return; e.preventDefault(); show(a.dataset.s); };

  function account() {
    const u = S.user;
    body.innerHTML = `<div class="row wrap" style="margin-bottom:18px;gap:16px"><div class="avatar gold photo-av" style="width:84px;height:84px;font-size:1.6rem">${esc(initials(u.name))}${u.hasPhoto ? `<img alt="" data-photo-user="${u.id}" data-photo-at="${esc(u.photoAt || '')}">` : ''}</div>
        <div class="grow"><h3 style="margin:0">${esc(u.name)}</h3><div class="muted small">@${esc(u.username)} · ${u.role} · ${esc(branchName(u.locationId) || 'All branches')}${u.staffNo ? ` · ${esc(u.staffNo)}` : ''}</div>
          <div class="row wrap" style="gap:8px;margin-top:10px">
            <label class="btn sm primary">${icon('camera')}Take photo<input type="file" accept="image/*" capture="user" id="ph-cam" hidden></label>
            <label class="btn sm">${icon('image')}Choose picture<input type="file" accept="image/*" id="ph-file" hidden></label>
            ${u.hasPhoto ? `<button class="btn sm ghost" id="ph-del">${icon('trash')}Remove</button>` : ''}
            <button class="btn sm gold" id="my-id">${icon('id')}My ID card</button>
          </div><p class="tiny muted" style="margin:6px 0 0">Your picture shows in chat, in the staff list and on your ID card. Only you can change it.</p></div></div>
      <h3>Change password</h3><div class="form-grid" style="max-width:560px">
        <label class="field full"><span>Current password</span><input class="input" type="password" id="cp1" autocomplete="current-password"></label>
        <label class="field"><span>New password</span><input class="input" type="password" id="cp2" autocomplete="new-password"></label>
        <label class="field"><span>Repeat new password</span><input class="input" type="password" id="cp3" autocomplete="new-password"></label></div>
      <button class="btn primary" id="cp-ok" style="margin-top:12px">${icon('key')}Change password</button>
      <p class="small muted">At least 8 characters, with letters and numbers. Changing it signs you out on every other phone and computer.</p>
      <h3 style="margin-top:22px">${icon('bell').replace('<svg', '<svg style="width:18px;height:18px;vertical-align:-3px"')} Phone notifications</h3>
      <div id="push-box"><p class="small muted">Checking…</p></div>
      <h3 style="margin-top:22px">${icon('shield').replace('<svg', '<svg style="width:18px;height:18px;vertical-align:-3px"')} Security</h3>
      <p class="small muted" style="margin-top:-6px">Lost a phone, or signed in on someone else's computer? Sign out everywhere — every device will need your password again.</p>
      <button class="btn danger" id="lo-all">${icon('logout')}Sign out on all devices</button>`;
    fillPhotos(body);
    pushBox($('#push-box', body));
    const savePhoto = async (file) => {
      try { await setMyPhoto(file); forget(u.id); S.user.hasPhoto = !!file; S.user.photoAt = new Date().toISOString(); toast(file ? 'Picture saved' : 'Picture removed', 'ok'); account(); window.dispatchEvent(new Event('mtech:me')); }
      catch (e) { toast(e.message, 'bad'); }
    };
    $('#ph-cam', body).onchange = (e) => e.target.files[0] && savePhoto(e.target.files[0]);
    $('#ph-file', body).onchange = (e) => e.target.files[0] && savePhoto(e.target.files[0]);
    const pd = $('#ph-del', body); if (pd) pd.onclick = async () => { if (await confirmBox('Remove your picture?', 'Your initials will show instead.', { ok: 'Remove' })) savePhoto(null); };
    $('#my-id', body).onclick = async (e) => {
      const b = e.currentTarget; b.disabled = true;
      try { const me = (await get('/auth/me')).user; await downloadIdCards([me]); } catch (err) { toast(err.message, 'bad'); } finally { b.disabled = false; }
    };
    $('#lo-all', body).onclick = async () => {
      if (!(await confirmBox('Sign out everywhere', 'Every phone and computer signed in with your account (including this one) will be signed out.', { ok: 'Sign out everywhere', danger: true }))) return;
      try { await api('/auth/logout-all', { method: 'POST' }); } catch { /* signed out anyway */ }
      window.dispatchEvent(new Event('mtech:logout'));
    };
    $('#cp-ok', body).onclick = async () => {
      const [a, b, c] = ['#cp1', '#cp2', '#cp3'].map((id) => $(id, body).value);
      if (b !== c) return toast('The new passwords do not match', 'bad');
      try { await api('/auth/change-password', { method: 'POST', body: { currentPassword: a, newPassword: b } }); toast('Password changed', 'ok'); ['#cp1', '#cp2', '#cp3'].forEach((id) => { $(id, body).value = ''; }); } catch (e) { toast(e.message, 'bad'); }
    };
  }

  async function staff() {
    body.innerHTML = '<div class="skel" style="height:200px"></div>';
    let users; try { users = (await get('/users')).users; } catch (e) { body.innerHTML = emptyState('wifiOff', 'Needs internet', e.message); return; }
    body.innerHTML = `<div class="card-head"><h3>Staff${isOwner() ? '' : ` at ${esc(branchName(S.user.locationId))}`}</h3><button class="btn sm" id="idc" style="margin-left:auto">${icon('id')}ID cards</button><button class="btn primary sm" id="add">${icon('plus')}${isOwner() ? 'Add staff' : 'Add cashier'}</button></div>
      <p class="small muted" style="margin-top:-6px"><b>Owner</b>: everything, all branches. <b>Manager</b>: everything at their branch, sees cost and profit, can cancel sales and do returns, stock takes, purchasing. <b>Cashier</b>: sell, take payments, add customers — no cost prices.</p>
      ${isOwner() ? '' : '<p class="small" style="color:var(--info)">As a branch manager you can add and change cashiers for your branch. Managers and owners are added by the owner.</p>'}
      <div class="list">${users.map((u) => `<div class="li ${isOwner() || (['cashier', 'viewer'].includes(u.role) && u.locationId === S.user.locationId) ? 'click' : ''}" data-id="${u.id}"><div class="avatar photo-av ${u.role === 'owner' ? 'gold' : ''}">${esc(initials(u.name))}${u.hasPhoto ? `<img alt="" data-photo-user="${u.id}" data-photo-at="${esc(u.photoAt || '')}">` : ''}</div>
        <div class="grow"><b>${esc(u.name)}</b> ${u.active ? '' : '<span class="pill grey">switched off</span>'}<div class="tiny muted">@${esc(u.username)} · ${esc(branchName(u.locationId) || 'All branches')}${u.commissionRate ? ` · ${u.commissionRate}% commission` : ''}</div></div>
        <span class="pill ${u.role === 'owner' ? 'gold' : u.role === 'manager' ? 'info' : u.role === 'viewer' ? 'ok' : 'grey'}">${u.role === 'viewer' ? 'viewer · price check' : u.role}</span></div>`).join('')}</div>`;
    fillPhotos(body);
    $('#idc', body).onclick = () => {
      const list = users.filter((x) => x.active);
      modal({
        title: 'Staff ID cards',
        body: `<p class="small muted" style="margin-top:0">Choose who to make ID cards for. Each card has the person's own profile picture, name, role, branch, staff number and a QR code — front and back, bank-card size. Print on card or photo paper and cut out.</p>
          <label class="check" style="margin-bottom:8px"><input type="checkbox" id="idc-all" checked> <b>Everyone</b></label>
          <div class="list" id="idc-list" style="max-height:46vh;overflow:auto">${list.map((x) => `<label class="li click" style="gap:10px"><input type="checkbox" value="${x.id}" checked><div class="avatar photo-av sm">${esc(initials(x.name))}${x.hasPhoto ? `<img alt="" data-photo-user="${x.id}" data-photo-at="${esc(x.photoAt || '')}">` : ''}</div><div class="grow"><b class="small">${esc(x.name)}</b><div class="tiny muted">${esc(x.staffNo || '')} · ${esc(x.role)}${x.hasPhoto ? '' : ' · <span style="color:var(--warn)">no picture yet</span>'}</div></div></label>`).join('')}</div>`,
        foot: '<button class="btn" data-close>Cancel</button><button class="btn gold" id="idc-ok">Make ID cards (PDF)</button>',
        onOpen: (m, close) => {
          fillPhotos(m);
          const boxes = () => [...m.querySelectorAll('#idc-list input')];
          m.querySelector('#idc-all').onchange = (e) => boxes().forEach((b) => { b.checked = e.target.checked; });
          m.querySelector('#idc-ok').onclick = async (e) => {
            const pick = boxes().filter((b) => b.checked).map((b) => list.find((x) => x.id === Number(b.value)));
            e.currentTarget.disabled = true; e.currentTarget.textContent = 'Making cards…';
            await downloadIdCards(pick); close();
          };
        },
      });
    };
    const add = $('#add', body); if (add) add.onclick = () => staffForm(null).then(staff);
    body.querySelector('.list').onclick = (e) => {
      const li = e.target.closest('[data-id]'); if (!li) return;
      const u = users.find((x) => x.id === Number(li.dataset.id));
      if (!isOwner() && !(['cashier', 'viewer'].includes(u.role) && u.locationId === S.user.locationId)) return toast('Only the owner can change managers and owners', 'bad');
      staffForm(u).then(staff);
    };
  }
  function staffForm(u) {
    return new Promise((resolve) => modal({
      title: u ? `Edit ${esc(u.name)}` : 'Add staff',
      body: `<div class="form-grid"><label class="field"><span>Full name</span><input class="input" id="u-n" value="${esc(u?.name || '')}"></label>
        <label class="field"><span>Username (for signing in)</span><input class="input" id="u-u" value="${esc(u?.username || '')}" ${u ? 'disabled' : ''} autocapitalize="none"></label>
        <label class="field"><span>Role</span><select class="input" id="u-r">${(isOwner() ? ['cashier', 'viewer', 'manager', 'owner'] : ['cashier', 'viewer']).map((r) => `<option value="${r}" ${u?.role === r ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')}</select></label>
        <label class="field"><span>Branch</span><select class="input" id="u-l" ${isOwner() ? '' : 'disabled'}>${S.locations.filter((l) => isOwner() || l.id === S.user.locationId).map((l) => `<option value="${l.id}" ${(u ? u.locationId : S.branchId) === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>
        <label class="field"><span>Phone</span><input class="input" id="u-p" value="${esc(u?.phone || '')}"></label>
        <label class="field"><span>Commission on sales (%)</span><input class="input" id="u-c" type="number" min="0" max="100" step="0.1" value="${u?.commissionRate || ''}"></label>
        <label class="field full"><span>${u ? 'New password (leave empty to keep)' : 'Password (at least 8 characters, letters and numbers — they choose their own at first sign-in)'}</span><input class="input" id="u-pw" type="password" autocomplete="new-password"></label>
        ${u ? `<label class="check full"><input type="checkbox" id="u-a" ${u.active ? 'checked' : ''}> Account is active (untick to stop them signing in)</label>` : ''}</div>`,
      foot: `${u && isOwner() && u.id !== S.user.id ? `<button class="btn" id="u-lo" style="margin-right:auto">${icon('logout')}Sign out everywhere</button>` : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="u-ok">Save</button>`,
      onOpen: (m, close) => {
        const lo = m.querySelector('#u-lo');
        if (lo) lo.onclick = async () => { try { await api(`/users/${u.id}/logout-all`, { method: 'POST' }); toast(`${u.name} is signed out on every device`, 'ok'); } catch (e) { toast(e.message, 'bad'); } };
        m.querySelector('#u-ok').onclick = async () => {
          const b = { name: m.querySelector('#u-n').value.trim(), role: m.querySelector('#u-r').value, locationId: Number(m.querySelector('#u-l').value), phone: m.querySelector('#u-p').value, commissionRate: N(m.querySelector('#u-c').value) };
          const pw = m.querySelector('#u-pw').value;
          try {
            if (u) await api(`/users/${u.id}`, { method: 'PUT', body: { ...b, active: m.querySelector('#u-a').checked, password: pw || undefined } });
            else await api('/users', { method: 'POST', body: { ...b, username: m.querySelector('#u-u').value.trim(), password: pw } });
            toast('Saved', 'ok'); close(); resolve();
          } catch (e) { toast(e.message, 'bad'); }
        };
      },
      onClose: () => resolve(),
    }));
  }

  function branches() {
    body.innerHTML = `<div class="card-head"><h3>Branches</h3><button class="btn primary sm" id="add" style="margin-left:auto">${icon('plus')}Add branch</button></div>
      <p class="small muted" style="margin-top:-6px">Each branch's address and phone are printed only on that branch's receipts and invoices.</p>
      <div class="list">${S.locations.map((l) => `<div class="li click" data-id="${l.id}"><div class="avatar">${icon('store').replace('<svg', '<svg style="width:20px;height:20px"')}</div>
        <div class="grow"><b>${esc(l.name)}</b> ${l.active === false ? '<span class="pill grey">closed</span>' : ''}<div class="tiny muted">${esc([l.code, l.address, l.phone].filter(Boolean).join(' · ') || 'No address yet')}</div></div>${icon('chevron')}</div>`).join('')}</div>`;
    const form = (l) => modal({
      title: l ? 'Edit branch' : 'New branch',
      body: `<div class="form-grid"><label class="field"><span>Name</span><input class="input" id="b-n" value="${esc(l?.name || '')}"></label><label class="field"><span>Short code</span><input class="input" id="b-c" value="${esc(l?.code || '')}"></label>
        <label class="field full"><span>Address (printed on this branch's receipts)</span><input class="input" id="b-a" value="${esc(l?.address || '')}"></label><label class="field"><span>Phone</span><input class="input" id="b-p" value="${esc(l?.phone || '')}"></label>
        ${l ? `<label class="check"><input type="checkbox" id="b-x" ${l.active !== false ? 'checked' : ''}> Branch is open</label>` : ''}</div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="b-ok">Save</button>',
      onOpen: (m, close) => {
        m.querySelector('#b-ok').onclick = async () => {
          const b = { name: m.querySelector('#b-n').value, code: m.querySelector('#b-c').value, address: m.querySelector('#b-a').value, phone: m.querySelector('#b-p').value };
          try { if (l) await api(`/locations/${l.id}`, { method: 'PUT', body: { ...b, active: m.querySelector('#b-x').checked } }); else await api('/locations', { method: 'POST', body: b }); await refresh(); toast('Saved', 'ok'); close(); branches(); } catch (e) { toast(e.message, 'bad'); }
        };
      },
    });
    $('#add', body).onclick = () => form(null);
    body.querySelector('.list').onclick = (e) => { const li = e.target.closest('[data-id]'); if (li) form(S.locations.find((l) => l.id === Number(li.dataset.id))); };
  }

  function business() {
    const b = S.settings.business || {}; const r = S.settings.receipt || {};
    body.innerHTML = `<h3 style="margin-top:0">Business details</h3><p class="small muted" style="margin-top:-6px">Shown on invoices and statements. Shop addresses are set per branch.</p>
      <div class="form-grid"><label class="field"><span>Trading name</span><input class="input" id="bz-n" value="${esc(b.name || '')}"></label>
        <label class="field"><span>Legal name (small print)</span><input class="input" id="bz-l" value="${esc(b.legalName || '')}"></label>
        <label class="field"><span>Main phone</span><input class="input" id="bz-p" value="${esc(b.phone || '')}"></label>
        <label class="field"><span>TikTok / social</span><input class="input" id="bz-t" value="${esc(b.tiktok || '')}"></label>
        <label class="field full"><span>Receipt & invoice footer</span><input class="input" id="rc-f" value="${esc(r.footer || '')}"></label></div>
      <button class="btn primary" id="bz-ok" style="margin-top:14px">Save</button>`;
    $('#bz-ok', body).onclick = async () => {
      try {
        await api('/settings/business', { method: 'PUT', body: { value: { ...b, name: $('#bz-n', body).value, legalName: $('#bz-l', body).value, phone: $('#bz-p', body).value, tiktok: $('#bz-t', body).value, address: '' } } });
        await api('/settings/receipt', { method: 'PUT', body: { value: { ...r, footer: $('#rc-f', body).value } } });
        await refresh(); toast('Saved', 'ok');
      } catch (e) { toast(e.message, 'bad'); }
    };
  }

  function rules() {
    const s = S.settings.sales || {};
    body.innerHTML = `<h3 style="margin-top:0">Sales rules</h3><div class="form-grid" style="max-width:640px">
      <label class="field"><span>Most a cashier can discount (%)</span><input class="input" id="r-d" type="number" min="0" max="100" value="${N(s.cashierMaxDiscountPct ?? 10)}"></label>
      <label class="field"><span>CEO share of each branch's mark-up (%)</span><input class="input" id="r-m" type="number" min="0" max="100" value="${N(s.markupCeoSharePct)}"></label>
      <label class="field"><span>Loyalty points per ₦1,000 spent (0 = off)</span><input class="input" id="r-l" type="number" min="0" value="${N(s.loyaltyPointsPer1000 ?? 1)}"></label>
      <div></div>
      <label class="check full"><input type="checkbox" id="r-n" ${s.allowNegativeStock !== false ? 'checked' : ''}> Allow selling items that show 0 in stock (stock goes negative and is flagged)</label>
      <label class="check full"><input type="checkbox" id="r-r" ${s.cashierCanReturn ? 'checked' : ''}> Cashiers can process returns and swap faulty items</label>
      <label class="field"><span>Return limit in days (0 = no limit; managers can always override)</span><input class="input" id="r-days" type="number" min="0" value="${N(s.returnDays ?? 0)}"></label></div>
      <p class="small muted">Mark-up is what a branch sells above the owner's price. It belongs to the branch; only the CEO share above comes to you, shown in Reports → Mark-up.</p>
      <button class="btn primary" id="r-ok">Save</button>`;
    $('#r-ok', body).onclick = async () => {
      try {
        await api('/settings/sales', { method: 'PUT', body: { value: { ...s, cashierMaxDiscountPct: N($('#r-d', body).value), markupCeoSharePct: N($('#r-m', body).value), loyaltyPointsPer1000: N($('#r-l', body).value), allowNegativeStock: $('#r-n', body).checked, cashierCanReturn: $('#r-r', body).checked, returnDays: N($('#r-days', body).value) } } });
        await refresh(); toast('Saved', 'ok');
      } catch (e) { toast(e.message, 'bad'); }
    };
  }

  function backup() {
    const last = localStorage.getItem('mtech_last_backup');
    body.innerHTML = `<h3 style="margin-top:0">Backup</h3>
      <p class="small muted" style="margin-top:-6px">Download one file with everything: branches, staff (without passwords), products, stock in every branch, customers and their debts, all sales, payments, returns, purchase orders, transfers, stock takes, till days and expenses.
      Keep it on your phone, computer or Google Drive. Do it at least once a week.</p>
      <div class="due-box ${last ? 'ok' : 'credit'}" style="margin:12px 0">${last ? `Last backup: ${fmtDateTime(last)}` : 'No backup downloaded on this device yet'}</div>
      <button class="btn primary lg" id="bk">${icon('download')}Download full backup</button>
      <p class="small muted" id="bk-info"></p>
      <h3 style="margin-top:22px">${icon('shield').replace('<svg', '<svg style="width:18px;height:18px;vertical-align:-3px"')} Automatic backups on the server</h3>
      <p class="small muted" style="margin-top:-6px">Saved by themselves: <b>every day</b>, and <b>before every reset</b>. The last 30 daily backups are kept. Tap one to download it.</p>
      <div class="row" style="margin-bottom:10px"><button class="btn sm" id="bk-now">${icon('shield')}Back up on the server now</button></div>
      <div id="bk-list" class="list"><div class="skel" style="height:60px"></div></div>`;
    const KIND = { daily: ['Daily', 'info'], reset: ['Before reset', 'warn'], manual: ['By hand', 'ok'] };
    const drawList = async () => {
      try {
        const { backups } = await api('/backups');
        $('#bk-list', body).innerHTML = backups.length ? backups.map((b) => `<div class="li click" data-bk="${b.id}"><span class="pill ${KIND[b.kind][1]}">${KIND[b.kind][0]}</span>
          <div class="grow"><b class="small">${fmtDateTime(b.created_at)}</b><div class="tiny muted">${esc(b.note || '')} · ${(b.counts && b.counts.products) || 0} products, ${(b.counts && b.counts.sales_v2) || 0} sales, ${(b.counts && b.counts.customers) || 0} customers · ${Math.max(1, Math.round(b.bytes / 1024))} KB</div></div>
          ${icon('download')}</div>`).join('') : '<p class="small muted">The first automatic backup is saved within the hour.</p>';
        $('#bk-list', body).querySelectorAll('.li > svg').forEach((s) => { s.style.width = '18px'; s.style.height = '18px'; });
      } catch (e) { $('#bk-list', body).innerHTML = `<p class="small muted">${esc(e.message)}</p>`; }
    };
    $('#bk-list', body).onclick = async (e) => {
      const li = e.target.closest('[data-bk]'); if (!li) return;
      try {
        toast('Preparing the backup…');
        const data = await api(`/backups/${li.dataset.bk}`, { timeout: 120000 });
        const d = new Date(data.createdAt);
        saveTextFile(`mtech-pos-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.json`, JSON.stringify(data), 'application/json');
        toast('Backup downloaded', 'ok');
      } catch (er) { toast(er.message, 'bad'); }
    };
    $('#bk-now', body).onclick = async () => { try { await api('/backups', { method: 'POST', body: { note: 'Saved by hand' } }); toast('Backup saved on the server', 'ok'); drawList(); } catch (er) { toast(er.message, 'bad'); } };
    drawList();
    $('#bk', body).onclick = async () => {
      const btn = $('#bk', body); btn.disabled = true; btn.textContent = 'Preparing…';
      try {
        const data = await api('/backup', { timeout: 120000 });
        const d = new Date();
        saveTextFile(`mtech-pos-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`, JSON.stringify(data), 'application/json');
        localStorage.setItem('mtech_last_backup', d.toISOString());
        $('#bk-info', body).textContent = `Saved: ${data.counts.products} products, ${data.counts.customers} customers, ${data.counts.sales_v2} sales, ${data.counts.payments} payments.`;
        toast('Backup downloaded', 'ok');
      } catch (e) { toast(e.message, 'bad'); }
      finally { btn.disabled = false; btn.innerHTML = `${icon('download')}Download full backup`; }
    };
  }

  function reset() {
    const PARTS = [
      ['stock', 'Quantities only → 0 (keep items)', 'Keeps every item, model and price; only the quantity becomes zero (e.g. before loading a new closing stock).'],
      ['sales', 'Sales, payments, till days & expenses', 'Deletes every sale and payment. Customer balances go back to ₦0.'],
      ['customers', 'Customers', 'Deletes all customers (and their sales).'],
      ['products', 'Products', 'Deletes all products with their stock and history (and sales, orders, transfers, stock takes).'],
      ['purchasing', 'Suppliers & purchase orders', ''],
      ['transfers', 'Branch transfers', ''],
      ['stocktakes', 'Stock takes', ''],
    ];
    let backedUp = false;
    body.innerHTML = `<h3 style="margin-top:0;color:var(--bad)">${icon('alert').replace('<svg', '<svg style="width:20px;height:20px;vertical-align:-4px"')} Reset</h3>
      <p class="small muted" style="margin-top:-6px">Start fresh. This cannot be undone. Staff accounts, branches and settings are always kept.</p>
      <div class="col">${PARTS.map(([k, l, d]) => `<label class="check" style="align-items:flex-start"><input type="checkbox" data-p="${k}" style="margin-top:3px"><span><b>${l}</b>${d ? `<div class="tiny muted" style="font-weight:500">${d}</div>` : ''}</span></label>`).join('')}
        <label class="check"><input type="checkbox" id="rs-all"><b style="color:var(--bad)">Everything above (start completely fresh)</b></label></div>
      <label class="field" id="rs-branch-f" style="margin-top:12px;max-width:360px"><span>Stock reset for</span><select class="input" id="rs-branch"><option value="">All branches</option>${S.locations.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></label>
      <div class="card tight flat" style="background:var(--input);margin-top:16px">
        <b>${icon('shield').replace('<svg', '<svg style="width:16px;height:16px;vertical-align:-3px"')} Automatic backup</b><p class="small muted" style="margin:4px 0 10px">Before anything is deleted, a full backup is saved on the server automatically. You can download it any time from <b>Settings → Backup</b>. You can also keep a copy on this device now (optional).</p>
        <button class="btn" id="rs-bk">${icon('download')}Also download a copy</button> <span class="small" id="rs-bk-ok"></span></div>
      <div class="card tight flat" style="background:var(--bad-soft);margin-top:12px">
        <b>Confirm</b><div class="form-grid" style="margin-top:8px">
        <label class="field"><span>Type RESET</span><input class="input" id="rs-word" autocomplete="off" placeholder="RESET"></label>
        <label class="field"><span>Your password</span><input class="input" id="rs-pw" type="password" autocomplete="current-password"></label></div>
        <button class="btn danger lg" id="rs-go" style="margin-top:12px">${icon('trash')}Reset now</button>
        <div id="rs-msg" class="small" style="margin-top:10px;font-weight:700"></div></div>`;
    const checks = () => [...body.querySelectorAll('[data-p]')].filter((c) => c.checked).map((c) => c.dataset.p);
    const update = () => {
      const p = checks(); const all = $('#rs-all', body).checked;
      $('#rs-branch-f', body).classList.toggle('hide', !(p.length === 1 && p[0] === 'stock') || all);
      $('#rs-go', body).classList.toggle('dim', !!missing());
    };
    // What still needs doing before the reset can run (shown instead of a silently greyed-out button)
    const missing = () => {
      if (!checks().length && !$('#rs-all', body).checked) return 'Tick what you want to reset (e.g. "Quantities only").';
      if ($('#rs-word', body).value.trim().toUpperCase() !== 'RESET') return 'Type the word RESET in the box.';
      if (!$('#rs-pw', body).value) return 'Enter your password.';
      return '';
    };
    const say = (text, ok) => { const m = $('#rs-msg', body); m.textContent = text; m.style.color = ok ? 'var(--ok)' : 'var(--bad)'; };
    body.oninput = update; body.onchange = (e) => { if (e.target.id === 'rs-all') body.querySelectorAll('[data-p]').forEach((c) => { c.checked = e.target.checked; }); update(); };
    $('#rs-bk', body).onclick = async () => {
      try {
        const data = await api('/backup', { timeout: 120000 });
        saveTextFile(`mtech-pos-backup-before-reset-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data), 'application/json');
        localStorage.setItem('mtech_last_backup', new Date().toISOString());
        backedUp = true; $('#rs-bk-ok', body).innerHTML = '<span class="pill ok">Backup downloaded</span>'; say('', true); update();
      } catch (e) { say('Backup failed: ' + e.message + ' — check the internet and try again.'); toast(e.message, 'bad'); }
    };
    $('#rs-go', body).onclick = async () => {
      const need = missing(); if (need) { say(need); return; }
      say('');
      const all = $('#rs-all', body).checked; const parts = all ? 'everything' : checks();
      const what = all ? 'EVERYTHING (products, stock, customers, sales, orders…)' : PARTS.filter(([k]) => parts.includes(k)).map(([, l]) => l).join(', ');
      if (!(await confirmBox('Last chance', `Reset ${esc(what)}? This cannot be undone.`, { ok: 'Yes, reset', danger: true }))) return;
      const btn = $('#rs-go', body); btn.disabled = true; btn.textContent = 'Resetting…';
      try {
        const r = await api('/admin/reset', { method: 'POST', body: { parts, confirm: 'RESET', password: $('#rs-pw', body).value, locationId: Number($('#rs-branch', body).value) || undefined }, timeout: 120000 });
        await resetDevice();
        toast(`${r.done && r.done.stockZeroed !== undefined ? `Reset done — ${r.done.stockZeroed} quantities set to 0` : 'Reset done'}. A backup was saved first (Settings → Backup).`, 'ok'); reset();
      } catch (e) { say('Not reset: ' + e.message); toast(e.message, 'bad'); btn.disabled = false; btn.innerHTML = `${icon('trash')}Reset now`; }
    };
  }

  function sync() {
    const failed = failedOps(); const waiting = S.outbox.filter((o) => !o.failed);
    const label = (o) => o.kind === 'sale' ? `Sale ${o.body.receiptNo} — ${naira(o.local?.total)}` : o.kind === 'customer' ? `New customer ${o.body.name}` : o.kind === 'debt' ? `Payment ${naira(o.body.amount)}` : o.kind === 'call' ? (o.label || 'Change') : `Expense ${naira(o.body.amount)}`;
    const by = (o) => (o.userName && o.userId !== S.user.id ? ` · by ${o.userName}` : '') + (o.waitingFor ? ` — waiting for ${o.waitingFor} to sign in with internet` : '');
    body.innerHTML = `<div class="row" style="margin-bottom:14px"><span class="status-dot ${S.online ? '' : 'off'}"></span><b>${S.online ? 'Online' : 'Offline'}</b><span class="muted small">· last synced ${S.lastSync ? ago(S.lastSync) : 'never'}</span>
        <button class="btn sm" id="sy" style="margin-left:auto">${icon('refresh')}Sync now</button></div>
      <p class="small muted">With no internet you can still sign in (if you signed in on this device before), sell, take payments, record expenses, returns, stock changes, faulty items, transfers, till opening and closing, and chat. Everything is kept safely on this device and sent automatically, in the name of the person who did it, when the internet is back. Reports, the AI and settings need internet.</p>
      <h3>Waiting to send (${waiting.length})</h3>${waiting.length ? `<div class="list">${waiting.map((o) => `<div class="li"><div class="grow"><b class="small">${esc(label(o))}</b><div class="tiny muted">${fmtDateTime(o.createdAt)}${esc(by(o))}</div></div><span class="pill warn">waiting</span></div>`).join('')}</div>` : '<p class="small muted">Nothing — everything is saved to the cloud.</p>'}
      ${failed.length ? `<h3 style="color:var(--bad)">Need attention (${failed.length})</h3><div class="list">${failed.map((o, i) => `<div class="li"><div class="grow"><b class="small">${esc(label(o))}</b><div class="tiny" style="color:var(--bad)">${esc(o.error)}</div></div>
        <button class="btn sm" data-retry="${i}">Retry</button><button class="btn sm danger" data-drop="${i}">Discard</button></div>`).join('')}</div>` : ''}`;
    $('#sy', body).onclick = async () => { await syncNow(); sync(); };
    body.onclick = async (e) => {
      const r = e.target.closest('[data-retry]'); const d = e.target.closest('[data-drop]');
      if (r) { await retryFailed(failed[Number(r.dataset.retry)]); setTimeout(sync, 1500); }
      if (d && confirm('Discard this? It will never reach the server.')) { await discardOp(failed[Number(d.dataset.drop)]); sync(); }
    };
  }

  async function log() {
    body.innerHTML = '<div class="skel" style="height:200px"></div>';
    try {
      const { entries } = await get('/audit');
      const what = (e) => ({ login: 'Signed in', void: 'Cancelled a sale', return: 'Processed a return', debt_payment: 'Recorded a debt payment', balance_adjustment: 'Adjusted a balance', sale_warning: 'Sale flagged', open_till: 'Opened the till', close_till: 'Closed the till', apply: 'Applied a stock take', import: 'Imported products', change_password: 'Changed password', ai_ask: 'Asked AI', reset_password: 'Reset a password' }[e.action] || `${e.action} ${e.entity || ''}`);
      body.innerHTML = `<h3 style="margin-top:0">Activity log</h3><div class="table-wrap" style="max-height:65dvh"><table class="t"><thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead><tbody>
        ${entries.map((e) => `<tr><td class="small">${fmtDateTime(e.timestamp)}</td><td>${esc(e.user_name || '')}</td><td>${esc(what(e))}${e.detail ? `<div class="tiny muted">${esc(JSON.stringify(e.detail).slice(0, 140))}</div>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
    } catch (e) { body.innerHTML = emptyState('wifiOff', 'Needs internet', e.message); }
  }

  show(sec);
  const onPw = () => show('account');
  window.addEventListener('mtech:change-password', onPw);
  return () => window.removeEventListener('mtech:change-password', onPw);
}

// Phone notifications on/off for this phone (Settings → My account)
async function pushBox(el) {
  if (!el) return;
  const s = pushSupport();
  const what = '<p class="small muted" style="margin-top:-6px">Chat messages, stock sent to your branch, item requests and stock-take charges pop up on this phone — even when the app is closed.</p>';
  if (s === 'android-old') { el.innerHTML = what + `<p class="small"><b>Update the M-Tech app to get notifications.</b> Download the newest app, install it over this one (your data stays), then come back here.</p><button class="btn sm gold" id="pb-apk">${icon('download')}Download the newest app</button>`;
    el.querySelector('#pb-apk').onclick = () => openExternal('https://github.com/aminuddeenimam/mtech-pos/releases/latest/download/MTech-POS.apk'); return; }
  if (s === 'android-setup') { el.innerHTML = what + '<p class="small muted">Not switched on for the app yet. The owner connects it once (Firebase), then this button appears.</p>'; return; }
  if (s === 'ios-home') { el.innerHTML = what + '<p class="small"><b>On iPhone:</b> tap <b>Share</b> → <b>Add to Home Screen</b>, open M-Tech POS from the new icon, then turn notifications on here.</p>'; return; }
  if (s !== 'ok' && s !== 'android-native') { el.innerHTML = what + '<p class="small muted">This browser cannot show notifications. Use Chrome.</p>'; return; }
  const on = await isOn();
  const blocked = permission() === 'denied';
  if (blocked && s === 'android-native') {
    el.innerHTML = what + `<p class="small" style="color:var(--bad)">Notifications are blocked for M-Tech POS on this phone.</p><button class="btn sm gold" id="pb-set">${icon('settings')}Open phone settings</button>`;
    el.querySelector('#pb-set').onclick = () => { openPhoneSettings(); setTimeout(() => pushBox(el), 4000); }; return;
  }
  el.innerHTML = what + (blocked
    ? '<p class="small" style="color:var(--bad)">Notifications are blocked for this site. Open the browser\'s site settings (the lock or ⋮ menu → Site settings → Notifications → Allow), then come back here.</p>'
    : `<div class="row wrap" style="gap:8px"><span class="pill ${on ? 'ok' : ''}">${on ? 'On for this phone' : 'Off for this phone'}</span>
        ${on ? `<button class="btn sm" id="pb-test">${icon('send')}Send me a test</button><button class="btn sm ghost" id="pb-off">Turn off</button>` : `<button class="btn sm gold" id="pb-on">${icon('bell')}Turn on notifications</button>`}</div>`);
  const b = (id) => el.querySelector(id);
  if (b('#pb-on')) b('#pb-on').onclick = async () => { try { await enablePush(); toast('Notifications are on for this phone', 'ok'); } catch (e) { toast(e.message, 'bad'); } pushBox(el); };
  if (b('#pb-off')) b('#pb-off').onclick = async () => { await disablePush(); toast('Notifications turned off for this phone', 'ok'); pushBox(el); };
  if (b('#pb-test')) b('#pb-test').onclick = async () => { try { await api('/push/test', { method: 'POST' }); toast('Sent — lock the phone or switch app to see it', 'ok'); } catch (e) { toast(e.message, 'bad'); } };
}
