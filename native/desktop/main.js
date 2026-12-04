// M-Tech POS for Windows.
// Opens the live POS (always the newest version) in its own window. The POS keeps working offline
// through its service worker and device storage. Printing, Save as PDF and file exports work as in Chrome.
const { app, BrowserWindow, shell, Menu, session } = require('electron');
const path = require('path');

const APP_URL = 'https://aminuddeenimam.github.io/mtech-pos/';
const isOurs = (url) => url.startsWith(APP_URL);

if (!app.requestSingleInstanceLock()) app.quit();

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    title: 'M-Tech POS',
    backgroundColor: '#eaf0f7',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  win.webContents.setUserAgent(win.webContents.getUserAgent() + ' MTechPOSDesktop');
  win.once('ready-to-show', () => { win.maximize(); win.show(); });

  // Links to WhatsApp, phone, websites → the default browser / app
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isOurs(url)) return { action: 'allow' };
    shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!isOurs(url) && !url.startsWith('file:')) { e.preventDefault(); shell.openExternal(url); }
  });

  // First start without internet: show a friendly page with "Try again"
  win.webContents.on('did-fail-load', (e, code, desc, url, isMainFrame) => {
    if (isMainFrame && code !== -3) win.loadFile(path.join(__dirname, 'offline.html'));
  });

  win.loadURL(APP_URL);
}

// Camera for barcode scanning
app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(['media', 'clipboard-sanitized-write', 'notifications'].includes(permission)));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'M-Tech POS', submenu: [
      { label: 'Reload', accelerator: 'F5', click: () => win && win.reload() },
      { label: 'Full screen', accelerator: 'F11', click: () => win && win.setFullScreen(!win.isFullScreen()) },
      { type: 'separator' },
      { role: 'zoomIn', accelerator: 'CmdOrCtrl+=' }, { role: 'zoomOut' }, { role: 'resetZoom' },
      { type: 'separator' },
      { role: 'quit', label: 'Exit' },
    ] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
  ]));
  createWindow();
});

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
