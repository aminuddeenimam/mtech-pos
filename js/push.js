// Phone notifications (web push): chat messages, transfers, requests and other branch alerts,
// even when the app is closed. Works in Chrome/Edge/Firefox on Android and computers, and on iPhone once
// the POS is added to the Home Screen. The Android app's built-in viewer cannot receive them.
import { api, getToken } from './api.js';
import { isAndroidApp } from './native.js';

const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;

// ---------- Inside the M-Tech Android app: notifications come through Google Firebase ----------
const A = () => window.MtechAndroid;
const hasNative = () => isAndroidApp() && typeof A().pushStatus === 'function';
function nativeStatus() { try { return JSON.parse(A().pushStatus()) || {}; } catch { return {}; } }
const NATIVE_KEY = 'mtech_fcm_sent'; // the token last given to the server from this phone
function waitNative(ms = 25000) { // the phone answers "Allow notifications?" then fires mtech:android-push
  return new Promise((res) => {
    let done = false;
    const fin = () => { if (done) return; done = true; window.removeEventListener('mtech:android-push', fin); res(nativeStatus()); };
    window.addEventListener('mtech:android-push', fin);
    setTimeout(fin, ms);
  });
}
async function nativeRegister(st) {
  if (!st.token) return false;
  await api('/push/subscribe', { method: 'POST', body: { fcmToken: st.token } });
  try { localStorage.setItem(NATIVE_KEY, st.token); } catch { /* ignore */ }
  return true;
}
export const openPhoneSettings = () => { try { A().openNotificationSettings(); } catch { /* old app */ } };

// 'ok' | 'android-native' | 'android-old' | 'android-setup' | 'ios-home' | 'unsupported'
export function pushSupport() {
  if (isAndroidApp()) return !hasNative() ? 'android-old' : nativeStatus().available ? 'android-native' : 'android-setup';
  if (isIOS() && !standalone()) return 'ios-home';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  return 'ok';
}
export const permission = () => (hasNative() ? (nativeStatus().permission || 'default') : 'Notification' in window ? Notification.permission : 'denied');

function keyBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
const sameKey = (sub, key) => {
  try { const k = sub.options && sub.options.applicationServerKey; if (!k) return true;
    const a = new Uint8Array(k); const b = keyBytes(key); return a.length === b.length && a.every((x, i) => x === b[i]); } catch { return true; }
};

async function subscribe() {
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await api('/push/key');
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub, publicKey)) { await sub.unsubscribe().catch(() => {}); sub = null; } // server key changed
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  await api('/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } }); // this phone now belongs to whoever is signed in
  return sub;
}

// Must be called from a tap (the phone asks "Allow notifications?")
export async function enablePush() {
  const s = pushSupport();
  if (s === 'android-native') {
    if (permission() === 'denied') { openPhoneSettings(); throw new Error('Notifications are blocked for M-Tech POS. Turn them on in the settings that just opened, then come back.'); }
    const wait = waitNative(); A().requestPush(); let st = await wait;
    if (st.permission !== 'granted') throw new Error('Notifications were not allowed.');
    if (!st.token) st = await waitNative(10000); // Google can take a moment to give the address
    if (!(await nativeRegister(st))) throw new Error('Could not reach Google to set up notifications. Check the internet and try again.');
    try { localStorage.removeItem('mtech_push_later'); } catch { /* ignore */ }
    return;
  }
  if (s !== 'ok') throw new Error(s === 'android-old' ? 'Update the M-Tech app first: download the newest APK, install it over this one, then turn notifications on.'
    : s === 'android-setup' ? 'Phone notifications in the app are not set up yet. Ask the owner.'
    : s === 'ios-home' ? 'On iPhone: tap Share, then "Add to Home Screen", open M-Tech POS from there and turn notifications on.'
      : 'This browser cannot show notifications.');
  const p = await Notification.requestPermission();
  if (p !== 'granted') throw new Error(p === 'denied' ? 'Notifications are blocked. Allow them in the phone/browser settings for this site, then try again.' : 'Notifications were not allowed.');
  await subscribe();
  try { localStorage.removeItem('mtech_push_later'); } catch { /* ignore */ }
}

export async function disablePush() {
  if (pushSupport() === 'android-native') {
    const t = nativeStatus().token;
    if (t) await api('/push/unsubscribe', { method: 'POST', body: { endpoint: 'fcm:' + t } }).catch(() => {});
    try { localStorage.setItem(NATIVE_KEY, 'off'); } catch { /* ignore */ }
    return;
  }
  if (pushSupport() !== 'ok') return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) { await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
}

// After sign-in: if this phone already said yes, make sure the server sends to the person now signed in
export async function syncPush() {
  try {
    if (pushSupport() === 'android-native') {
      const st = nativeStatus(); let was = null; try { was = localStorage.getItem(NATIVE_KEY); } catch { /* ignore */ }
      if (st.permission === 'granted' && st.token && was !== 'off') await nativeRegister(st);
      return;
    }
    if (pushSupport() === 'ok' && permission() === 'granted') await subscribe();
  } catch { /* offline or blocked: try next time */ }
}

// Before sign-out: stop this phone getting the leaving person's alerts
export async function pushSignOut() {
  try {
    if (pushSupport() === 'android-native') { const t = nativeStatus().token; if (t) await api('/push/unsubscribe', { method: 'POST', body: { endpoint: 'fcm:' + t }, timeout: 6000 }); return; }
    if (pushSupport() !== 'ok') return;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    if (sub) await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint }, timeout: 6000 });
  } catch { /* offline */ }
}

export async function isOn() {
  if (pushSupport() === 'android-native') {
    const st = nativeStatus(); let was = null; try { was = localStorage.getItem(NATIVE_KEY); } catch { /* ignore */ }
    return st.permission === 'granted' && !!st.token && was === st.token;
  }
  if (pushSupport() !== 'ok' || permission() !== 'granted') return false;
  const reg = await navigator.serviceWorker.getRegistration();
  return !!(reg && await reg.pushManager.getSubscription());
}

// Ask once in a while (not more than once a week) — only a tap can say yes
export function shouldAsk() {
  const sp = pushSupport();
  if (sp === 'android-native') { const st = nativeStatus(); let was = null; try { was = localStorage.getItem(NATIVE_KEY); } catch { /* ignore */ }
    if (!(st.permission === 'default' || (st.permission === 'granted' && !was))) return false; }
  else if (sp !== 'ok' || permission() !== 'default') return false;
  try { const t = Number(localStorage.getItem('mtech_push_later')) || 0; return Date.now() - t > 7 * 864e5; } catch { return false; }
}
export function askLater() { try { localStorage.setItem('mtech_push_later', String(Date.now())); } catch { /* ignore */ } }

// The Android app got a new Google address (or the person just allowed notifications): keep the server up to date
window.addEventListener('mtech:android-push', () => { if (getToken()) syncPush(); });
