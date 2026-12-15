// App shell: sign-in, sidebar, top bar, routing between screens
import { icon } from './icons.js';
import { $, $$, esc, toast, initials, greeting, modal, confirmBox, fmtDateTime } from './util.js';
import { S, on, boot, login, afterLogin, logout, isOwner, isManager, isViewer, branch, setBranch, syncNow, pendingCount, failedOps, refreshMe, checkAI, pollNotes, readNotes, rememberOffline } from './store.js';
import { openAI } from './screens/ai.js';
import { api, getToken, setToken } from './api.js';
import { shouldAsk, askLater, enablePush, syncPush } from './push.js';

const SCREENS = {
  dashboard: { title: 'Dashboard', icon: 'grid', load: () => import('./screens/dashboard.js') },
  sell: { title: 'Sell', icon: 'cart', load: () => import('./screens/sell.js') },
  sales: { title: 'Sales & Invoices', icon: 'receipt', load: () => import('./screens/sales.js') },
  customers: { title: 'Customers & Debts', icon: 'users', load: () => import('./screens/customers.js') },
  products: { title: 'Stock', icon: 'box', load: () => import('./screens/products.js') },
  purchasing: { title: 'Purchasing', icon: 'truck', manager: true, load: () => import('./screens/purchasing.js') },
  transfers: { title: 'Transfers', icon: 'swap', load: () => import('./screens/transfers.js') },
  requests: { title: 'Item Requests', icon: 'send', load: () => import('./screens/requests.js') },
  stocktake: { title: 'Stock Take', icon: 'clipboard', load: () => import('./screens/stocktake.js') },
  faulty: { title: 'Faulty Items', icon: 'shield', load: () => import('./screens/faulty.js') },
  till: { title: 'Till & Expenses', icon: 'wallet', load: () => import('./screens/till.js') },
  reports: { title: 'Reports', icon: 'chart', load: () => import('./screens/reports.js') },
  zakat: { title: 'Zakat', icon: 'moon', owner: true, load: () => import('./screens/zakat.js') },
  settings: { title: 'Settings', icon: 'settings', load: () => import('./screens/settings.js') },
  lookup: { title: 'Price check', icon: 'search', viewer: true, load: () => import('./screens/lookup.js') },
  chat: { title: 'Chat', icon: 'chat', everyone: true, load: () => import('./screens/chat.js') },
};
// Viewers (shop members) only get Price check; everyone else gets every screen their role allows
const allowed = (k) => !!SCREENS[k] && (SCREENS[k].everyone || (isViewer() ? k === 'lookup' : !SCREENS[k].viewer && !(SCREENS[k].manager && !isManager()) && !(SCREENS[k].owner && !isOwner())));
const home = () => (isViewer() ? 'lookup' : 'dashboard');
const NAV = [
  ['dashboard', 'sell', 'sales', 'customers', 'chat'],
  ['products', 'purchasing', 'transfers', 'requests', 'stocktake', 'faulty'],
  ['till', 'reports', 'zakat', 'settings'],
];
const NAV_LABELS = ['Front desk', 'Stock', 'Money'];
const BOTTOM = ['dashboard', 'sell', 'sales', 'customers', 'more'];

let current = null;
let cleanup = null;

// ---------- Theme ----------
export function setTheme(t) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem('mtech_theme', t);
  $$('.theme-toggle').forEach((el) => {
    el.children[0].classList.toggle('on', t === 'light');
    el.children[1].classList.toggle('on', t === 'dark');
  });
  document.querySelector('meta[name=theme-color]').content = t === 'dark' ? '#08111f' : '#0b1f3a';
}
const themeToggle = () => {
  const t = document.documentElement.dataset.theme;
  return `<button class="theme-toggle" id="theme-toggle" title="Light / dark"><span class="${t !== 'dark' ? 'on' : ''}">${icon('sun')}</span><span class="${t === 'dark' ? 'on' : ''}">${icon('moon')}</span></button>`;
};

// ---------- Sign in ----------
function renderLogin() {
  document.body.classList.remove('selling');
  $('#app').innerHTML = `
  <div class="login">
    <div class="card">
      <div class="crest"><img src="icons/crest.png" alt="M-Tech"></div>
      <h1>M-Tech POS</h1>
      <p class="sub">M-Tech General Merchandise</p>
      <form id="login-form" class="col" autocomplete="off">
        <label class="field"><span>Username</span><input class="input" id="lu" name="mtech-u-${Date.now()}" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" required></label>
        <label class="field"><span>Password</span><input class="input" id="lp" name="mtech-p-${Date.now()}" type="password" autocomplete="off" required></label>
        <div id="login-err" class="small" style="color:var(--bad);min-height:18px"></div>
        <button class="btn primary lg block" id="login-btn" type="submit">Sign in</button>
        <div class="row between small muted" style="margin-top:6px">
          <span class="row" style="gap:6px"><span class="status-dot ${navigator.onLine ? '' : 'off'}"></span>${navigator.onLine ? 'Online' : 'Offline — connect once to sign in'}</span>
          ${themeToggle()}
        </div>
      </form>
    </div>
  </div>`;
  $('#theme-toggle').onclick = (e) => { e.preventDefault(); setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'); };
  $('#login-form').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#login-btn'); const err = $('#login-err');
    btn.disabled = true; btn.textContent = 'Signing in…'; err.textContent = '';
    const slow = setTimeout(() => { btn.textContent = 'Waking up the server… (up to a minute)'; }, 5000);
    try {
      const pw = $('#lp').value;
      const u = await login($('#lu').value.trim(), pw);
      $('#lp').value = ''; $('#lu').value = ''; // nothing left behind for the browser to offer to save
      const enter = () => { renderShell(); go(location.hash.slice(2) || home()); toast(`${greeting()}, ${S.user.name.split(' ')[0]}!`, 'ok'); setTimeout(offerPush, 4000); };
      if (u.mustChange) {
        const uname = $('#lu').value.trim() || S.user.username;
        forceNewPassword(pw, async (newPw) => { await rememberOffline(S.user.username || uname, newPw, S.user, getToken()); await afterLogin(S.user); S.user.mustChangePassword = false; enter(); });
        return;
      }
      enter();
    } catch (ex) {
      err.textContent = ex.message;
      $('.login .card').animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' }, { transform: 'translateX(0)' }], { duration: 300 });
    } finally { clearTimeout(slow); btn.disabled = false; btn.textContent = 'Sign in'; }
  };
}

// Anyone still on the starting password must choose a new one
function forceNewPassword(current, onDone) {
  modal({
    title: 'Choose your own password', dismissable: false,
    body: `<p class="small muted" style="margin-top:0">This password was set by someone else. For your safety, choose your own now: <b>at least 8 characters, with letters and numbers</b>. Don't share it with anyone.</p>
      <div class="col"><label class="field"><span>New password</span><input class="input" type="password" id="fp1" autocomplete="new-password"></label>
      <label class="field"><span>Repeat new password</span><input class="input" type="password" id="fp2" autocomplete="new-password"></label></div>`,
    foot: '<button class="btn" id="fp-cancel" style="margin-right:auto">Sign in with another account</button><button class="btn primary" id="fp-ok">Save new password</button>',
    onOpen: (m, close) => {
      m.querySelector('.x').classList.add('hide');
      // leave without choosing: back to the sign-in screen (this account will be asked again next time)
      m.querySelector('#fp-cancel').onclick = async () => { close(); await logout(true); renderLogin(); };
      m.querySelector('#fp-ok').onclick = async () => {
        const a = m.querySelector('#fp1').value; const b = m.querySelector('#fp2').value;
        if (a.length < 8 || !/[a-zA-Z]/.test(a) || !/[0-9]/.test(a)) return toast('At least 8 characters, with letters and numbers', 'bad');
        if (a !== b) return toast('The two passwords do not match', 'bad');
        if (a === current) return toast('Choose a different password', 'bad');
        try { await api('/auth/change-password', { method: 'POST', body: { currentPassword: current, newPassword: a } }); toast('Password changed', 'ok'); close(); if (onDone) await onDone(a); }
        catch (e) { toast(e.message, 'bad'); }
      };
    },
  });
}

// ---------- Shell ----------
function navLink(key) {
  const s = SCREENS[key];
  if (!allowed(key)) return '';
  return `<a href="#/${key}" data-nav="${key}">${icon(s.icon)}<span>${s.title}</span>${key === 'settings' ? '<i class="badge hide" id="sync-badge"></i>' : ''}${['requests', 'transfers'].includes(key) ? `<i class="ndot n hide" data-dot="${key}"></i>` : key === 'chat' ? '<i class="ndot n blue hide" data-dot="chat"></i>' : ''}</a>`;
}

function renderShell() {
  const u = S.user;
  $('#app').innerHTML = `
  <div class="shell">
    <aside class="sidebar">
      <div class="brand"><img src="icons/crest.png" alt=""><div><b>M-Tech POS</b><span>General Merchandise</span></div></div>
      <nav class="nav">
        ${isViewer() ? navLink('lookup') + navLink('chat') : NAV.map((g, i) => `<div class="nav-label">${NAV_LABELS[i]}</div>${g.map(navLink).join('')}`).join('<div class="nav-sep"></div>')}
      </nav>
      <div class="sidebar-foot">
        <div class="card tight flat full" style="background:var(--gold-soft);border:0">
          <div class="row" style="gap:8px"><span class="status-dot" id="net-dot"></span><b class="small" id="net-text">Online</b></div>
          <div class="tiny muted" id="sync-text" style="margin-top:4px"></div>
        </div>
      </div>
    </aside>
    <main class="main">
      <header class="topbar">
        <div class="grow">
          <div class="greet">${greeting()}, ${esc(u.name.split(' ')[0])} 👋</div>
          <h1 id="page-title">Dashboard</h1>
        </div>
        <div class="tools">
          ${isOwner() ? `<select class="input hide-sm" id="branch-sel" style="width:auto;padding:10px 12px;border-radius:14px">${S.locations.filter((l) => l.active !== false).map((l) => `<option value="${l.id}" ${l.id === S.branchId ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select>` : `<span class="pill gold hide-sm">${icon('store')}${esc((branch() || {}).name || '')}</span>`}
          <a class="icon-btn bell" id="chat-btn" href="#/chat" title="Chat — all branches">${icon('chat')}<i class="ndot n blue hide" data-dot="chat" style="top:-4px;right:-4px"></i></a>
          ${isViewer() ? '' : `<button class="icon-btn bell" id="bell" title="Notifications">${icon('bell')}<i class="ndot hide" id="bell-dot"></i></button>`}
          <button class="icon-btn" id="sync-btn" title="Sync now">${icon('refresh')}</button>
          <span class="hide-sm">${themeToggle()}</span>
          <div class="user-chip" id="user-chip" title="Account">
            <div class="avatar gold">${esc(initials(u.name))}</div>
            <div class="hide-sm"><b>${esc(u.name)}</b><span>${u.role[0].toUpperCase() + u.role.slice(1)}</span></div>
          </div>
        </div>
      </header>
      <section class="content" id="content"></section>
    </main>
  </div>
  <nav class="bottom-nav ${isViewer() ? 'hide' : ''}">
    ${BOTTOM.map((k) => k === 'more'
      ? `<a href="#" id="more-btn" style="position:relative">${icon('menu')}<span>More</span><i class="ndot hide" data-dot="more" style="position:absolute;top:6px;right:22%"></i></a>`
      : `<a href="#/${k}" data-nav="${k}">${icon(SCREENS[k].icon)}<span>${SCREENS[k].title.split(' ')[0]}</span></a>`).join('')}
  </nav>
  <button class="ai-fab ${S.aiEnabled ? '' : 'hide'}" id="ai-fab" title="Ask M-Tech AI">${icon('sparkles')}</button>`;

  $('#theme-toggle').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  $('#sync-btn').onclick = async () => {
    $('#sync-btn').firstElementChild.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }], { duration: 700 });
    await syncNow(); toast(S.online ? 'Up to date' : 'Offline — will sync when the internet is back', S.online ? 'ok' : 'bad');
  };
  const bs = $('#branch-sel');
  if (bs) bs.onchange = async () => { await setBranch(bs.value); toast(`Now viewing ${(branch() || {}).name}`); go(current); };
  $('#user-chip').onclick = accountMenu;
  const bell = $('#bell'); if (bell) bell.onclick = notesPanel;
  drawDots(); pollNotes();
  $('#more-btn').onclick = (e) => { e.preventDefault(); moreMenu(); };
  $('#ai-fab').onclick = () => openAI();
  updateStatus();
}

function accountMenu() {
  const u = S.user;
  modal({
    title: 'Your account',
    body: `<div class="row" style="margin-bottom:14px"><div class="avatar gold" style="width:54px;height:54px;font-size:1.2rem">${esc(initials(u.name))}</div>
      <div><b style="font-size:1.1rem">${esc(u.name)}</b><div class="muted small">${u.role} · ${esc((branch() || {}).name || 'All branches')}</div></div></div>
      ${isOwner() ? `<label class="field" style="margin-bottom:12px"><span>Branch you are working in</span><select class="input" id="am-branch">${S.locations.filter((l) => l.active !== false).map((l) => `<option value="${l.id}" ${l.id === S.branchId ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>` : ''}
      <div class="row between" style="margin-bottom:12px"><b class="small">Appearance</b>${themeToggle()}</div>`,
    foot: `<button class="btn" id="am-pass">${icon('key')}Change password</button><button class="btn danger" id="am-out">${icon('logout')}Sign out</button>`,
    onOpen: (m, close) => {
      m.querySelector('#theme-toggle').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
      const sel = m.querySelector('#am-branch');
      if (sel) sel.onchange = async () => { await setBranch(sel.value); close(); renderShell(); go(current); };
      m.querySelector('#am-pass').onclick = () => { close(); location.hash = '#/settings'; setTimeout(() => window.dispatchEvent(new Event('mtech:change-password')), 300); };
      m.querySelector('#am-out').onclick = async () => {
        const n = S.outbox.filter((o) => !o.failed).length;
        if (n && !(await confirmBox('Work not sent yet', `${n} item(s) have not reached the server yet. They stay safely on this device and are sent automatically the next time you sign in with internet.`, { ok: 'Sign out' }))) return;
        await logout(true);
        close(); renderLogin();
      };
    },
  });
}

function moreMenu() {
  const keys = Object.keys(SCREENS).filter((k) => !BOTTOM.includes(k) && allowed(k));
  modal({
    title: 'More',
    body: `<div class="grid g2 keep2 stagger">${keys.map((k) => `<a class="card tight row" href="#/${k}" data-close style="text-decoration:none;color:inherit">
      <span class="avatar">${icon(SCREENS[k].icon)}</span><b class="small grow">${SCREENS[k].title}</b>${dotCount(k) ? `<i class="ndot n">${dotCount(k)}</i>` : ''}</a>`).join('')}</div>
      <div class="row between" style="margin-top:16px"><b class="small">Appearance</b>${themeToggle()}</div>`,
    onOpen: (m, close) => {
      m.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => close()));
      m.querySelector('#theme-toggle').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
      m.querySelectorAll('.avatar svg').forEach((s) => { s.style.width = '20px'; s.style.height = '20px'; });
    },
  });
}

function updateStatus() {
  const dot = $('#net-dot'); if (!dot) return;
  const n = pendingCount(); const f = failedOps().length;
  dot.classList.toggle('off', !S.online);
  $('#net-text').textContent = S.syncing ? 'Syncing…' : S.online ? 'Online' : 'Offline';
  $('#sync-text').textContent = n ? `${n} waiting to send${f ? ` · ${f} need attention` : ''}` : S.lastSync ? 'All saved to the cloud' : '';
  const badge = $('#sync-badge');
  if (badge) { badge.textContent = f || n; badge.classList.toggle('hide', !n); badge.style.background = f ? 'var(--bad)' : 'var(--warn)'; }
  $('#sync-btn').classList.toggle('spin', S.syncing);
  const fab = $('#ai-fab'); if (fab) fab.classList.toggle('hide', !S.aiEnabled);
}

// ---------- Phone notifications ----------
// A small card offering notifications (the phone itself asks "Allow?" only after a tap). Not more than once a week.
function offerPush() {
  if (!S.user || !shouldAsk() || document.getElementById('push-ask')) return;
  const bar = document.createElement('div');
  bar.id = 'push-ask'; bar.className = 'toast push-ask';
  bar.innerHTML = `${icon('bell')}<div class="grow"><b>Get phone notifications?</b><div class="tiny">Chat messages, transfers and requests — even when the app is closed.</div></div>
    <button class="btn gold sm" id="pa-yes">Turn on</button><button class="btn ghost sm" id="pa-no">Not now</button>`;
  bar.querySelector('svg').style.cssText = 'width:20px;height:20px;flex:none';
  document.body.appendChild(bar);
  bar.querySelector('#pa-no').onclick = () => { askLater(); bar.remove(); };
  bar.querySelector('#pa-yes').onclick = async () => {
    try { await enablePush(); toast('Notifications are on for this phone', 'ok'); } catch (e) { askLater(); toast(e.message, 'bad'); }
    bar.remove();
  };
}
// Messages from the service worker: a tapped notification opens its screen; a push while open refreshes the dots
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.type === 'mtech-open' && S.user && typeof m.hash === 'string' && m.hash.startsWith('#/')) location.hash = m.hash;
    if (m.type === 'mtech-push' && S.user) { try { pollNotes(); } catch { /* ignore */ } }
  });
}

window.addEventListener('mtech:push', () => { if (S.user) { try { pollNotes(); } catch { /* ignore */ } } }); // Android app: alert arrived while open

// ---------- Screen opening animation ----------
// The new screen grows out of the tab or tile that was tapped, like a bubble opening from that spot.
let tapFrom = null;
document.addEventListener('click', (e) => {
  const a = e.target.closest && e.target.closest('a[href^="#/"]');
  if (!a) return;
  const r = a.getBoundingClientRect();
  const icon = a.querySelector('svg'); const ir = icon ? icon.getBoundingClientRect() : null;
  const box = ir && ir.width ? ir : r; // start from the icon itself when there is one
  tapFrom = { x: box.left + box.width / 2, y: box.top + box.height / 2, at: Date.now(), el: a };
}, true);

function openFrom(content) {
  const from = tapFrom; tapFrom = null;
  if (!from || Date.now() - from.at > 1500) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (!content.animate) return;
  const c = content.getBoundingClientRect();
  const x = from.x - c.left; const y = from.y - c.top;
  const far = Math.hypot(Math.max(x, c.width - x), Math.max(y, c.height - y)) + 40;
  const easing = 'cubic-bezier(.32,.72,.24,1)';
  content.animate([
    { clipPath: `circle(22px at ${x}px ${y}px)`, transform: 'scale(.86)', transformOrigin: `${x}px ${y}px`, opacity: 0.7 },
    { clipPath: `circle(${far}px at ${x}px ${y}px)`, transform: 'scale(1)', transformOrigin: `${x}px ${y}px`, opacity: 1 },
  ], { duration: 560, easing });
  if (from.el && from.el.animate) from.el.animate([{ transform: 'scale(1)' }, { transform: 'scale(.86)' }, { transform: 'scale(1)' }], { duration: 260, easing });
}

// ---------- Routing ----------
export async function go(route) {
  let [key, qs] = String(route || '').split('?');
  S.routeParams = new URLSearchParams(qs || '');
  if (!allowed(key)) { key = home(); qs = ''; }
  const want = '#/' + key + (qs ? '?' + qs : '');
  if (location.hash !== want) { history.replaceState(null, '', want); }
  current = key; drawDots();
  $$('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === key));
  $('#page-title').textContent = SCREENS[key].title;
  document.body.classList.toggle('selling', key === 'sell');
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  const content = $('#content');
  openFrom(content);
  content.innerHTML = '<div class="grid g4 keep2"><div class="skel" style="height:110px"></div><div class="skel" style="height:110px"></div><div class="skel" style="height:110px"></div><div class="skel" style="height:110px"></div></div>';
  try {
    const mod = await SCREENS[key].load();
    if (current !== key) return;
    content.innerHTML = '';
    content.scrollTop = 0;
    const page = document.createElement('div'); page.className = 'page'; content.appendChild(page);
    if (key === 'sell') { content.style.overflow = 'hidden'; page.style.height = '100%'; } else content.style.overflow = '';
    cleanup = (await mod.render(page)) || null;
  } catch (e) {
    console.error(e);
    content.innerHTML = `<div class="card">${icon('alert')} Could not open this page: ${esc(e.message)}</div>`;
  }
}

// AUTOMATIC UPDATES: a new version installs by itself at a quiet moment —
// never during a sale, while a window is open or while someone is typing. The sign-in survives the reload.
const quiet = () => !document.querySelector('.overlay') && !window.__mtechCartBusy && !(document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName));
let updTimer = null;
window.addEventListener('mtech:update', () => {
  if (updTimer) return;
  const tryNow = () => {
    if (!quiet() && S.user) return false;
    toast('Updating M-Tech POS to the newest version…', 'ok');
    setTimeout(() => location.reload(), 1200);
    return true;
  };
  if (tryNow()) return;
  updTimer = setInterval(() => { if (tryNow()) clearInterval(updTimer); }, 15000);
  if (document.getElementById('upd-bar')) return;
  const bar = document.createElement('div');
  bar.id = 'upd-bar'; bar.className = 'toast'; bar.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:24px;z-index:96;gap:12px';
  bar.innerHTML = `${icon('sparkles')}<span>New version ready — it installs by itself when you finish</span><button class="btn gold sm" id="upd-go">Update now</button>`;
  bar.querySelector('svg').style.cssText = 'width:18px;height:18px';
  document.body.appendChild(bar);
  bar.querySelector('#upd-go').onclick = () => location.reload();
});

window.addEventListener('hashchange', () => { if (S.user) go(location.hash.slice(2) || home()); });
let loggingOut = false;
window.addEventListener('mtech:logout', () => {
  if (loggingOut || !S.user) return; loggingOut = true;
  // keep the person in the app: ask for the password again (nothing on screen or waiting to be sent is lost)
  modal({
    title: 'Sign in again', dismissable: false,
    body: `<p class="small muted" style="margin-top:0">Your sign-in has ended${S.offlineSession ? ' (you were working offline)' : ''}. Enter your password to carry on${S.outbox.length ? ` — ${S.outbox.length} saved item(s) will then be sent` : ''}.</p>
      <label class="field"><span>Password for ${esc(S.user.name)}</span><input class="input" type="password" id="ra-p" autocomplete="off"></label>
      <div id="ra-err" class="small" style="color:var(--bad);min-height:18px"></div>`,
    foot: '<button class="btn" id="ra-out" style="margin-right:auto">Sign out</button><button class="btn primary" id="ra-ok">Continue</button>',
    onOpen: (m, close) => {
      const go2 = async () => {
        const b = m.querySelector('#ra-ok'); b.disabled = true; m.querySelector('#ra-err').textContent = '';
        try {
          const r = await api('/auth/login', { method: 'POST', body: { username: S.user.username, password: m.querySelector('#ra-p').value } });
          setToken(r.token); S.offlineSession = false;
          await rememberOffline(S.user.username, m.querySelector('#ra-p').value, r.user, r.token);
          for (const op of S.outbox) if (op.userId === r.user.id) op.auth = r.token;
          close(); loggingOut = false; toast('Signed in again', 'ok'); syncNow();
        } catch (e) { m.querySelector('#ra-err').textContent = e.offline ? 'Still no internet — try again when it is back.' : e.message; b.disabled = false; }
      };
      m.querySelector('#ra-ok').onclick = go2;
      m.querySelector('#ra-p').onkeydown = (e) => { if (e.key === 'Enter') go2(); };
      m.querySelector('#ra-out').onclick = async () => { close(); await logout(true); loggingOut = false; renderLogin(); };
      setTimeout(() => m.querySelector('#ra-p').focus(), 50);
    },
  });
});
on((what) => { if (['sync', 'online', 'data', 'ai'].includes(what)) updateStatus(); if (what === 'notes') drawDots(); if (what === 'auth' && !S.user) renderLogin(); });

// ---------- Notifications: red dot = waiting for this branch, blue dot = unread message ----------
const dotCount = (k) => { const c = (S.notes || {}).counts || {}; return k === 'requests' ? c.requests || 0 : k === 'transfers' ? c.transfers || 0 : k === 'chat' ? (current === 'chat' ? 0 : c.chat || 0) : 0; };
function drawDots() {
  const c = (S.notes || {}).counts || {};
  $$('[data-dot]').forEach((d) => {
    const k = d.dataset.dot; const n = k === 'more' ? (c.requests || 0) + (c.transfers || 0) : dotCount(k);
    d.classList.toggle('hide', !n); if (d.classList.contains('n')) d.textContent = n;
  });
  const bd = $('#bell-dot');
  if (bd) {
    const red = (c.action || 0) > 0; const blue = (c.unread || 0) > 0;
    bd.classList.toggle('hide', !red && !blue); bd.classList.toggle('blue', !red && blue);
    $('#bell').title = red ? `${c.action} waiting for this branch` : blue ? `${c.unread} new message${c.unread === 1 ? '' : 's'}` : 'Notifications';
  }
}
const NOTE_ICON = { request_new: 'send', request_declined: 'ban', request_cancelled: 'x', transfer_in: 'truck', transfer_received: 'check', transfer_cancelled: 'x' };
function noteItem(n) {
  const red = n.level === 'action' && !n.done_at;
  return `<a class="li click note ${n.read ? '' : 'unread'}" data-id="${n.id}" href="${esc(n.link || '#')}" style="text-decoration:none;color:inherit;align-items:flex-start">
    <span class="avatar" style="flex:none;${red ? 'background:var(--bad);color:#fff' : n.read ? '' : 'background:#2f6fed;color:#fff'}">${icon(NOTE_ICON[n.kind] || 'bell')}</span>
    <div class="grow"><b class="small">${esc(n.title)}</b><div class="tiny">${esc(n.body || '')}</div>
      <div class="tiny muted">${fmtDateTime(n.created_at)}${n.actor_name ? ' · ' + esc(n.actor_name) : ''}${isOwner() ? ' · ' + esc(n.location_name) : ''}</div></div>
    ${red ? '<i class="ndot" style="margin-top:6px"></i>' : n.read ? '' : '<i class="ndot blue" style="margin-top:6px"></i>'}</a>`;
}
function notesPanel() {
  const d = S.notes || { notifications: [], counts: {} }; const c = d.counts || {};
  modal({
    title: 'Notifications',
    body: `${c.action ? `<div class="row wrap" style="gap:8px;margin-bottom:12px">
        ${c.requests ? `<a class="pill bad" href="#/requests" data-close style="text-decoration:none">${c.requests} request${c.requests === 1 ? '' : 's'} to answer</a>` : ''}
        ${c.transfers ? `<a class="pill bad" href="#/transfers" data-close style="text-decoration:none">${c.transfers} transfer${c.transfers === 1 ? '' : 's'} to receive</a>` : ''}</div>` : ''}
      <div class="list">${d.notifications.map(noteItem).join('') || `<p class="small muted">Nothing yet. Requests and transfers between branches show up here.</p>`}</div>`,
    foot: `${c.unread ? '<button class="btn" id="n-all">Mark all as read</button>' : ''}<button class="btn" data-close>Close</button>`,
    onOpen: (m, close) => {
      m.querySelectorAll('.avatar svg').forEach((s) => { s.style.width = '18px'; s.style.height = '18px'; });
      m.querySelectorAll('a.note').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); readNotes([Number(a.dataset.id)]); close(); setTimeout(() => { location.hash = a.getAttribute('href'); }, 60); }));
      m.querySelectorAll('a.pill').forEach((a) => a.addEventListener('click', () => close()));
      const all = m.querySelector('#n-all'); if (all) all.onclick = async () => { await readNotes('all'); close(); toast('All read', 'ok'); };
    },
  });
}
// pop-up when something new arrives
window.addEventListener('mtech:chat-new', (e) => {
  const m = e.detail; if (!m || !S.user || current === 'chat') return;
  document.querySelectorAll('.note-pop').forEach((x) => x.remove());
  const pop = document.createElement('div');
  pop.className = 'note-pop'; pop.innerHTML = `<div class="row" style="gap:12px;align-items:flex-start">${icon('chat')}
    <div class="grow"><b>${esc(m.user_name)}${m.location_name ? ` · ${esc(m.location_name)}` : ''}</b><div class="small" style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:4.5em;overflow:hidden">${esc(m.body)}</div>${m.more ? `<div class="tiny muted">+${m.more} more</div>` : ''}</div>
    <button class="icon-btn x" aria-label="Close">${icon('x')}</button></div>
    <div class="row" style="justify-content:flex-end;gap:8px;margin-top:10px"><button class="btn sm" data-later>Later</button><button class="btn sm primary" data-open>Open chat</button></div>`;
  document.body.appendChild(pop);
  const shut = () => { pop.classList.add('out'); setTimeout(() => pop.remove(), 250); };
  pop.querySelector('.x').onclick = shut; pop.querySelector('[data-later]').onclick = shut;
  pop.querySelector('[data-open]').onclick = () => { shut(); location.hash = '#/chat'; };
  setTimeout(shut, 12000);
});

window.addEventListener('mtech:notes-new', (e) => {
  const list = e.detail || []; if (!list.length || !S.user) return;
  const n = list[0];
  document.querySelectorAll('.note-pop').forEach((x) => x.remove());
  const pop = document.createElement('div');
  pop.className = 'note-pop'; pop.innerHTML = `<div class="row" style="gap:12px;align-items:flex-start">${icon(NOTE_ICON[n.kind] || 'bell')}
    <div class="grow"><b>${esc(n.title)}</b><div class="small">${esc(n.body || '')}</div>${list.length > 1 ? `<div class="tiny muted">+${list.length - 1} more</div>` : ''}</div>
    <button class="icon-btn x" aria-label="Close">${icon('x')}</button></div>
    <div class="row" style="justify-content:flex-end;gap:8px;margin-top:10px"><button class="btn sm" data-later>Later</button><button class="btn sm primary" data-open>Open</button></div>`;
  if (n.level === 'action') pop.classList.add('red');
  document.body.appendChild(pop);
  try { navigator.vibrate && navigator.vibrate([120, 60, 120]); } catch { /* ignore */ }
  const shut = () => { pop.classList.add('out'); setTimeout(() => pop.remove(), 250); };
  pop.querySelector('.x').onclick = shut; pop.querySelector('[data-later]').onclick = shut;
  pop.querySelector('[data-open]').onclick = () => { shut(); readNotes([n.id]); if (n.link) location.hash = n.link; };
  setTimeout(shut, 15000);
});

// Keyboard shortcuts: F2 = Sell, F3 = search, Ctrl+K = AI
document.addEventListener('keydown', (e) => {
  if (!S.user) return;
  if (e.key === 'F2') { e.preventDefault(); location.hash = '#/sell'; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && S.aiEnabled) { e.preventDefault(); openAI(); }
});

(async function start() {
  const signedIn = await boot();
  if (!signedIn) return renderLogin();
  renderShell();
  go(location.hash.slice(2) || home());
  syncNow().then(() => { refreshMe(); checkAI(); syncPush(); });
  setTimeout(offerPush, 6000);
})();
