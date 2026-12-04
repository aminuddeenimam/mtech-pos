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
