// Phone notifications (web push): chat messages, transfers, requests and other branch alerts,
// even when the app is closed. Works in Chrome/Edge/Firefox on Android and computers, and on iPhone once
// the POS is added to the Home Screen. The Android app's built-in viewer cannot receive them.
import { api } from './api.js';
import { isAndroidApp } from './native.js';

const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;

// 'ok' | 'android-app' | 'ios-home' | 'unsupported'
export function pushSupport() {
  if (isAndroidApp()) return 'android-app';
  if (isIOS() && !standalone()) return 'ios-home';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  return 'ok';
}
export const permission = () => ('Notification' in window ? Notification.permission : 'denied');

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
  if (s !== 'ok') throw new Error(s === 'android-app' ? 'The M-Tech Android app cannot show these notifications. Open the POS in Chrome and add it to the home screen.'
    : s === 'ios-home' ? 'On iPhone: tap Share, then "Add to Home Screen", open M-Tech POS from there and turn notifications on.'
      : 'This browser cannot show notifications.');
  const p = await Notification.requestPermission();
  if (p !== 'granted') throw new Error(p === 'denied' ? 'Notifications are blocked. Allow them in the phone/browser settings for this site, then try again.' : 'Notifications were not allowed.');
  await subscribe();
  try { localStorage.removeItem('mtech_push_later'); } catch { /* ignore */ }
}

export async function disablePush() {
  if (pushSupport() !== 'ok') return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) { await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
}

// After sign-in: if this phone already said yes, make sure the server sends to the person now signed in
export async function syncPush() {
  try { if (pushSupport() === 'ok' && permission() === 'granted') await subscribe(); } catch { /* offline or blocked: try next time */ }
}

// Before sign-out: stop this phone getting the leaving person's alerts
export async function pushSignOut() {
  try {
    if (pushSupport() !== 'ok') return;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && await reg.pushManager.getSubscription();
    if (sub) await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint }, timeout: 6000 });
  } catch { /* offline */ }
}

export async function isOn() {
  if (pushSupport() !== 'ok' || permission() !== 'granted') return false;
  const reg = await navigator.serviceWorker.getRegistration();
  return !!(reg && await reg.pushManager.getSubscription());
}

// Ask once in a while (not more than once a week) — only a tap can say yes
export function shouldAsk() {
  if (pushSupport() !== 'ok' || permission() !== 'default') return false;
  try { const t = Number(localStorage.getItem('mtech_push_later')) || 0; return Date.now() - t > 7 * 864e5; } catch { return false; }
}
export function askLater() { try { localStorage.setItem('mtech_push_later', String(Date.now())); } catch { /* ignore */ } }
