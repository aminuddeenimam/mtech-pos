// Bridges to the installed apps.
// Android app: injects window.MtechAndroid (print, open links, share files).
// Windows app (Electron): normal browser behaviour works; external links are sent to the default browser.
const A = () => (typeof window !== 'undefined' ? window.MtechAndroid : null);
export const isAndroidApp = () => !!A();
export const isDesktopApp = () => /MTechPOSDesktop/.test(navigator.userAgent);

export function nativePrint(title = 'M-Tech POS') {
  if (A()) { A().print(title); return true; }
  window.print();
  return false;
}

export function openExternal(url) {
  if (A()) { A().openUrl(url); return; }
  window.open(url, '_blank', 'noopener');
}

// Save or share a text file (CSV, JSON backup)
export function saveTextFile(filename, text, mime = 'text/plain') {
  if (A()) { A().shareFile(filename, mime, text); return; }
  const blob = new Blob([text], { type: mime + ';charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// Save a binary file (a real PDF). Android app: through the bridge (needs app version with saveBase64);
// Windows app / browsers / iPhone: a normal download.
export const canSaveBinary = () => !A() || typeof A().saveBase64 === 'function';
export async function saveBinaryFile(filename, blob, mime = 'application/pdf') {
  if (A()) {
    if (typeof A().saveBase64 !== 'function') return false; // old Android app: caller falls back to printing
    const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
    A().saveBase64(filename, mime, b64);
    return true;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}
