// OFFLINE SIGN-IN
// After a normal (online) sign-in, this device keeps a check of the password — never the password itself —
// made with PBKDF2 (SHA-256, 200,000 rounds) and a random salt, plus that sign-in's server token locked with a key
// derived from the same password (AES-GCM). With no internet, the same person can open the app with the same
// password and work from the copy on the device; saved work is sent when the internet returns.
// Limits: only on a device where that person signed in online before; at most 7 days since that online sign-in;
// 5 wrong offline tries locks offline sign-in for that person until they sign in online again.
const KEY = 'mtech_vault_v1';
const MAX_AGE_DAYS = 7;
const MAX_FAILS = 5;
const ROUNDS = 200000;
const enc = new TextEncoder(); const dec = new TextDecoder();
const b64 = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

function all() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } }
function saveAll(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* storage full or blocked */ } }
const norm = (u) => String(u || '').trim().toLowerCase();

async function derive(password, salt) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, base, 512));
  const verifier = b64(await crypto.subtle.digest('SHA-256', bits.slice(0, 32)));
  const key = await crypto.subtle.importKey('raw', bits.slice(32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { verifier, key };
}
const sameStr = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

export const offlineReady = () => !!(window.crypto && crypto.subtle);

// after a successful online sign-in
export async function remember(username, password, user, token) {
  if (!offlineReady()) return;
  try {
    const salt = crypto.getRandomValues(new Uint8Array(16)); const iv = crypto.getRandomValues(new Uint8Array(12));
    const { verifier, key } = await derive(password, salt);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(token || ''));
    const v = all();
    v[norm(username)] = { user, salt: b64(salt), iv: b64(iv), ct: b64(ct), verifier, savedAt: Date.now(), fails: 0 };
    saveAll(v);
  } catch { /* offline sign-in just won't be available */ }
}

export function canUnlock(username) { return !!all()[norm(username)]; }

// with no internet: check the password against the device's check; returns { user, token } or throws a clear message
export async function unlock(username, password) {
  const v = all(); const r = v[norm(username)];
  if (!r) throw new Error('No internet. This person has not signed in on this device before — connect to the internet to sign in the first time.');
  if (Date.now() - r.savedAt > MAX_AGE_DAYS * 864e5) throw new Error(`No internet. It has been more than ${MAX_AGE_DAYS} days since this person last signed in online — connect to the internet to sign in.`);
  if (r.fails >= MAX_FAILS) throw new Error('Too many wrong passwords. Connect to the internet to sign in.');
  const { verifier, key } = await derive(password, unb64(r.salt));
  if (!sameStr(verifier, r.verifier)) {
    r.fails = (r.fails || 0) + 1; saveAll(v);
    throw new Error(r.fails >= MAX_FAILS ? 'Too many wrong passwords. Connect to the internet to sign in.' : `Wrong username or password (${MAX_FAILS - r.fails} tries left offline).`);
  }
  r.fails = 0; saveAll(v);
  let token = '';
  try { token = dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(r.iv) }, key, unb64(r.ct))); } catch { /* old token unreadable: sign in again when online */ }
  return { user: r.user, token };
}

export function forget(username) { const v = all(); delete v[norm(username)]; saveAll(v); }
