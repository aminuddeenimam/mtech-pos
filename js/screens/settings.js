// SETTINGS — account, staff, branches, business & receipt, sales rules, sync centre, activity log
import { icon } from '../icons.js';
import { $, $$, esc, toast, modal, emptyState, fmtDateTime, N, initials, naira, ago } from '../util.js';
import { S, isOwner, isManager, get, post, put, refresh, failedOps, retryFailed, discardOp, syncNow, branchName } from '../store.js';
import { api } from '../api.js';
import { saveTextFile } from '../native.js';

export async function render(root) {
  const sections = [['account', 'My account', 'user'], ...(isManager() ? [['staff', 'Staff', 'users']] : []), ...(isOwner() ? [['branches', 'Branches', 'store'], ['business', 'Business & receipt', 'receipt'], ['rules', 'Sales rules', 'shield'], ['backup', 'Backup', 'download']] : []),
    ['sync', 'Sync & offline', 'wifi'], ...(isManager() ? [['log', 'Activity log', 'history']] : [])];
  let sec = 'account';
  root.innerHTML = `<div class="grid" style="grid-template-columns:240px minmax(0,1fr)" id="g">
    <div class="card tight"><nav class="nav" id="snav">${sections.map(([k, l, ic]) => `<a href="#" data-s="${k}">${icon(ic)}<span>${l}</span>${k === 'sync' && S.outbox.length ? `<i class="badge">${S.outbox.length}</i>` : ''}</a>`).join('')}</nav></div>
    <div class="card" id="sbody"></div></div>`;
  if (window.innerWidth <= 760) $('#g', root).style.gridTemplateColumns = 'minmax(0,1fr)';
  const body = $('#sbody', root);
  const show = (k) => { sec = k; $$('#snav a', root).forEach((a) => a.classList.toggle('active', a.dataset.s === k)); ({ account, staff, branches, business, rules, sync, log, backup })[k](); };
  $('#snav', root).onclick = (e) => { const a = e.target.closest('a'); if (!a) return; e.preventDefault(); show(a.dataset.s); };

  function account() {
    const u = S.user;
    body.innerHTML = `<div class="row" style="margin-bottom:18px"><div class="avatar gold" style="width:60px;height:60px;font-size:1.3rem">${esc(initials(u.name))}</div><div><h3 style="margin:0">${esc(u.name)}</h3><div class="muted small">@${esc(u.username)} · ${u.role} · ${esc(branchName(u.locationId) || 'All branches')}</div></div></div>
      <h3>Change password</h3><div class="form-grid" style="max-width:560px">
        <label class="field full"><span>Current password</span><input class="input" type="password" id="cp1" autocomplete="current-password"></label>
        <label class="field"><span>New password</span><input class="input" type="password" id="cp2" autocomplete="new-password"></label>
        <label class="field"><span>Repeat new password</span><input class="input" type="password" id="cp3" autocomplete="new-password"></label></div>
      <button class="btn primary" id="cp-ok" style="margin-top:12px">${icon('key')}Change password</button>
      ${u.username === 'muhammad' ? '<p class="small" style="color:var(--warn)">If you are still using the starting password, change it now.</p>' : ''}`;
    $('#cp-ok', body).onclick = async () => {
      const [a, b, c] = ['#cp1', '#cp2', '#cp3'].map((id) => $(id, body).value);
      if (b !== c) return toast('The new passwords do not match', 'bad');
      try { await api('/auth/change-password', { method: 'POST', body: { currentPassword: a, newPassword: b } }); toast('Password changed', 'ok'); ['#cp1', '#cp2', '#cp3'].forEach((id) => { $(id, body).value = ''; }); } catch (e) { toast(e.message, 'bad'); }
    };
  }

  async function staff() {
    body.innerHTML = '<div class="skel" style="height:200px"></div>';
    let users; try { users = (await get('/users')).users; } catch (e) { body.innerHTML = emptyState('wifiOff', 'Needs internet', e.message); return; }
    body.innerHTML = `<div class="card-head"><h3>Staff</h3>${isOwner() ? `<button class="btn primary sm" id="add" style="margin-left:auto">${icon('plus')}Add staff</button>` : ''}</div>
      <p class="small muted" style="margin-top:-6px"><b>Owner</b>: everything, all branches. <b>Manager</b>: everything at their branch, sees cost and profit, can cancel sales and do returns, stock takes, purchasing. <b>Cashier</b>: sell, take payments, add customers — no cost prices.</p>
      <div class="list">${users.map((u) => `<div class="li ${isOwner() ? 'click' : ''}" data-id="${u.id}"><div class="avatar ${u.role === 'owner' ? 'gold' : ''}">${esc(initials(u.name))}</div>
        <div class="grow"><b>${esc(u.name)}</b> ${u.active ? '' : '<span class="pill grey">switched off</span>'}<div class="tiny muted">@${esc(u.username)} · ${esc(branchName(u.locationId) || 'All branches')}${u.commissionRate ? ` · ${u.commissionRate}% commission` : ''}</div></div>
        <span class="pill ${u.role === 'owner' ? 'gold' : u.role === 'manager' ? 'info' : 'grey'}">${u.role}</span></div>`).join('')}</div>`;
    const add = $('#add', body); if (add) add.onclick = () => staffForm(null).then(staff);
    if (isOwner()) body.querySelector('.list').onclick = (e) => { const li = e.target.closest('[data-id]'); if (li) staffForm(users.find((u) => u.id === Number(li.dataset.id))).then(staff); };
  }
  function staffForm(u) {
    return new Promise((resolve) => modal({
      title: u ? `Edit ${esc(u.name)}` : 'Add staff',
      body: `<div class="form-grid"><label class="field"><span>Full name</span><input class="input" id="u-n" value="${esc(u?.name || '')}"></label>
        <label class="field"><span>Username (for signing in)</span><input class="input" id="u-u" value="${esc(u?.username || '')}" ${u ? 'disabled' : ''} autocapitalize="none"></label>
        <label class="field"><span>Role</span><select class="input" id="u-r">${['cashier', 'manager', 'owner'].map((r) => `<option ${u?.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
        <label class="field"><span>Branch</span><select class="input" id="u-l">${S.locations.map((l) => `<option value="${l.id}" ${u?.locationId === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>
        <label class="field"><span>Phone</span><input class="input" id="u-p" value="${esc(u?.phone || '')}"></label>
        <label class="field"><span>Commission on sales (%)</span><input class="input" id="u-c" type="number" min="0" max="100" step="0.1" value="${u?.commissionRate || ''}"></label>
        <label class="field full"><span>${u ? 'New password (leave empty to keep)' : 'Password (at least 6 characters)'}</span><input class="input" id="u-pw" type="password" autocomplete="new-password"></label>
        ${u ? `<label class="check full"><input type="checkbox" id="u-a" ${u.active ? 'checked' : ''}> Account is active (untick to stop them signing in)</label>` : ''}</div>`,
      foot: '<button class="btn" data-close>Cancel</button><button class="btn primary" id="u-ok">Save</button>',
      onOpen: (m, close) => {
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
      <label class="field"><span>Staff share of mark-up (%)</span><input class="input" id="r-m" type="number" min="0" max="100" value="${N(s.markupStaffSharePct)}"></label>
      <label class="field"><span>Loyalty points per ₦1,000 spent (0 = off)</span><input class="input" id="r-l" type="number" min="0" value="${N(s.loyaltyPointsPer1000 ?? 1)}"></label>
      <div></div>
      <label class="check full"><input type="checkbox" id="r-n" ${s.allowNegativeStock !== false ? 'checked' : ''}> Allow selling items that show 0 in stock (stock goes negative and is flagged)</label>
      <label class="check full"><input type="checkbox" id="r-r" ${s.cashierCanReturn ? 'checked' : ''}> Cashiers can process returns</label></div>
      <p class="small muted">Mark-up is what staff sell above the owner's price. The staff share is shown in Reports → Mark-up for each person.</p>
      <button class="btn primary" id="r-ok">Save</button>`;
    $('#r-ok', body).onclick = async () => {
      try {
        await api('/settings/sales', { method: 'PUT', body: { value: { ...s, cashierMaxDiscountPct: N($('#r-d', body).value), markupStaffSharePct: N($('#r-m', body).value), loyaltyPointsPer1000: N($('#r-l', body).value), allowNegativeStock: $('#r-n', body).checked, cashierCanReturn: $('#r-r', body).checked } } });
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
      <p class="small muted" id="bk-info"></p>`;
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

  function sync() {
    const failed = failedOps(); const waiting = S.outbox.filter((o) => !o.failed);
    const label = (o) => o.kind === 'sale' ? `Sale ${o.body.receiptNo} — ${naira(o.local?.total)}` : o.kind === 'customer' ? `New customer ${o.body.name}` : o.kind === 'debt' ? `Payment ${naira(o.body.amount)}` : `Expense ${naira(o.body.amount)}`;
    body.innerHTML = `<div class="row" style="margin-bottom:14px"><span class="status-dot ${S.online ? '' : 'off'}"></span><b>${S.online ? 'Online' : 'Offline'}</b><span class="muted small">· last synced ${S.lastSync ? ago(S.lastSync) : 'never'}</span>
        <button class="btn sm" id="sy" style="margin-left:auto">${icon('refresh')}Sync now</button></div>
      <p class="small muted">Sales, new customers, debt payments and expenses made without internet are kept safely on this device and sent automatically when the connection is back.</p>
      <h3>Waiting to send (${waiting.length})</h3>${waiting.length ? `<div class="list">${waiting.map((o) => `<div class="li"><div class="grow"><b class="small">${esc(label(o))}</b><div class="tiny muted">${fmtDateTime(o.createdAt)}</div></div><span class="pill warn">waiting</span></div>`).join('')}</div>` : '<p class="small muted">Nothing — everything is saved to the cloud.</p>'}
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
