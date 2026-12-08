// Talks to the M-Tech POS server
// localStorage 'mtech_api' lets a test copy point at a test server
export const API_BASE = (typeof localStorage !== 'undefined' && localStorage.getItem('mtech_api')) || 'https://mtech-pos-server.onrender.com/api';

// The sign-in is never saved: it lives only while the app / browser window is open.
// Closing the app, closing the website or signing out means username + password again.
const TOKEN_KEY = 'mtech_token_v2';
try { ['mtech_token_v2', 'mtech_token', 'mtech_user'].forEach((k) => localStorage.removeItem(k)); } catch { /* storage blocked */ } // forget logins saved by older versions
const store = () => { try { return window.sessionStorage; } catch { return null; } };
let memToken = null;
export const getToken = () => { const s = store(); return (s && s.getItem(TOKEN_KEY)) || memToken; };
export const setToken = (t) => { memToken = t || null; const s = store(); if (s) { if (t) s.setItem(TOKEN_KEY, t); else s.removeItem(TOKEN_KEY); } };

export class ApiError extends Error {
  constructor(message, status, offline = false) { super(message); this.status = status; this.offline = offline; }
}

export async function api(path, { method = 'GET', body, timeout = 45000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout); // Render's free server can take ~50s to wake up
  let res;
  try {
    res = await fetch(API_BASE + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(getToken() ? { Authorization: 'Bearer ' + getToken() } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch (e) {
    throw new ApiError(navigator.onLine ? 'Could not reach the server. Check your internet and try again.' : 'You are offline.', 0, true);
  } finally {
    clearTimeout(timer);
  }
  let data = {};
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    if (res.status === 401 && getToken() && !path.startsWith('/auth/login') && !path.startsWith('/auth/logout')) window.dispatchEvent(new Event('mtech:logout'));
    if (res.status === 403 && data.code === 'MUST_CHANGE_PASSWORD' && getToken()) window.dispatchEvent(new Event('mtech:logout')); // sign in again → choose a password
    const err = new ApiError(data.error || `Request failed (${res.status})`, res.status); err.code = data.code; throw err;
  }
  return data;
}

// Add ?locationId= for the branch being viewed
export function withLoc(path, locationId) {
  if (!locationId) return path;
  return path + (path.includes('?') ? '&' : '?') + 'locationId=' + locationId;
}
