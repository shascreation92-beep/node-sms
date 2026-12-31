'use strict';
const path = require('path');
const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, nativeTheme, screen } = require('electron');
const { Store, TONES, MAX_ACCOUNTS } = require('./store');
const { Accounts, notify } = require('./accounts');
const { enableNotifications } = require('./windows');

const ICON = path.join(__dirname, '..', 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
const SHELL = path.join(__dirname, '..', 'ui', 'index.html');
const LOOK = { light: { back: '#F1F0F6', symbol: '#3A3A48' }, dark: { back: '#0F0E17', symbol: '#CFCBE3' } };

let store;
let accounts;
let win;
let tray;
let quitting = false;

const snapshot = () => ({ ...store.state, runtime: accounts.status(), tones: TONES, maxAccounts: MAX_ACCOUNTS });
const push = () => { if (win && !win.isDestroyed()) win.webContents.send('state', snapshot()); };

function showWindow() {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function openAccount(id) {
  showWindow();
  win.webContents.send('open-account', id);
}

/** Ctrl+1 to Ctrl+9 opens an account, Ctrl+R reloads the current one. */
function handleShortcut(input) {
  if (input.type !== 'keyDown' || !input.control || input.alt || input.shift || input.meta) return false;
  if (/^[1-9]$/.test(input.key)) {
    const account = store.state.accounts[Number(input.key) - 1];
    if (account) win.webContents.send('open-account', account.id);
    return true;
  }
  if (input.key.toLowerCase() === 'r') {
    accounts.load(store.state.activeId);
    return true;
  }
  return false;
}

function notifyUnread(id, count, chat) {
  const account = store.account(id);
  if (!account || !account.notify || store.state.muted || accounts.isVisible(id)) return;
  const text = chat && chat.name
    ? { title: chat.name, body: `New message in ${account.name}` }
    : { title: account.name, body: count === 1 ? '1 unread message' : `${count} unread messages` };
  notify({ ...text, icon: ICON }, () => {
    openAccount(id);
    if (chat) accounts.openChat(id, chat.path);
  });
}

function applyTheme() {
  const look = LOOK[store.state.theme];
  nativeTheme.themeSource = store.state.theme;
  win.setBackgroundColor(look.back);
  win.setTitleBarOverlay({ color: '#00000000', symbolColor: look.symbol, height: 64 });
}

function applyStartup() {
  if (process.platform === 'win32' && app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: store.state.startWithWindows, args: ['--hidden'] });
  }
}

function savedBounds() {
  const b = store.state.bounds;
  if (!b) return { width: 1440, height: 860 };
  const area = screen.getDisplayMatching(b).workArea;
  const onScreen = b.x < area.x + area.width - 100 && b.x + b.width > area.x + 100 && b.y >= area.y - 10 && b.y < area.y + area.height - 100;
  return onScreen ? b : { width: b.width, height: b.height };
}

function createWindow() {
  const look = LOOK[store.state.theme];
  win = new BrowserWindow({
    ...savedBounds(), minWidth: 940, minHeight: 600, show: false, icon: ICON, title: 'Node SMS', backgroundColor: look.back,
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: look.symbol, height: 64 },
    webPreferences: { preload: path.join(__dirname, 'shell-preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('before-input-event', (e, input) => { if (handleShortcut(input)) e.preventDefault(); });
  win.once('ready-to-show', () => { if (!process.argv.includes('--hidden')) win.show(); });
  win.on('close', (event) => {
    if (!win.isMaximized() && !win.isMinimized()) store.state.bounds = win.getNormalBounds();
    store.save();
    if (quitting || !store.state.keepRunning) return;
    event.preventDefault();
    win.hide();
    if (!store.state.trayHintShown) {
      store.updateSettings({ trayHintShown: true });
      notify({ title: 'Still running', body: 'Node SMS is near the clock. Right-click its icon to quit.', icon: ICON });
    }
  });
  win.on('closed', () => { quitting = true; app.quit(); });
  win.loadFile(SHELL);
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON));
  tray.setToolTip('Node SMS');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Node SMS', click: showWindow },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', showWindow);
}

/** Only the app's own window may use these messages. */
function wireMessages() {
  const own = (event) => event.sender === win.webContents;
  const handle = (channel, action) => ipcMain.handle(channel, async (event, ...args) => {
    if (!own(event)) throw new Error('Not allowed');
    return action(...args);
  });
  handle('state:get', snapshot);
  handle('account:add', (input) => {
    const account = store.addAccount(input || {});
    if (account) accounts.create(account.id);
    push();
    return account ? account.id : null;
  });
  handle('account:update', (id, patch) => { store.updateAccount(id, patch || {}); push(); });
  handle('account:remove', async (id) => {
    if (!store.removeAccount(id)) return;
    try { await accounts.remove(id); } finally { push(); }
  });
  handle('account:signout', (id) => (store.account(id) ? accounts.signOut(id) : undefined));
  handle('account:reload', (id) => accounts.load(id));
  handle('settings:update', (patch) => {
    const before = { ...store.state };
    store.updateSettings(patch || {});
    if (before.theme !== store.state.theme) applyTheme();
    if (before.startWithWindows !== store.state.startWithWindows) applyStartup();
    push();
  });
  ipcMain.on('layout', (event, list) => {
    if (!own(event) || !Array.isArray(list)) return;
    accounts.layout(list
      .filter((s) => s && store.account(s.id) && [s.x, s.y, s.width, s.height].every(Number.isFinite))
      .map((s) => ({ id: s.id, x: Math.round(s.x), y: Math.round(s.y), width: Math.max(1, Math.round(s.width)), height: Math.max(1, Math.round(s.height)) })));
  });
  ipcMain.on('page:focus', (event, id) => { if (own(event)) accounts.focus(id); });
  ipcMain.on('taskbar:badge', (event, image, count) => {
    if (!own(event) || process.platform !== 'win32') return;
    win.setOverlayIcon(image ? nativeImage.createFromDataURL(image) : null, image ? `${count} unread` : '');
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  if (app.isPackaged) enableNotifications();
  app.on('second-instance', () => { if (win) showWindow(); });
  app.on('before-quit', () => { quitting = true; });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    store = new Store(app.getPath('userData'));
    nativeTheme.themeSource = store.state.theme;
    createWindow();
    accounts = new Accounts({
      store, window: win, onChange: push, onUnread: notifyUnread, onShortcut: handleShortcut,
      onDrag: (id, active) => win.webContents.send('drag', id, active),
    });
    wireMessages();
    createTray();
    for (const account of store.state.accounts) accounts.create(account.id);
  }).catch((error) => {
    console.error('Could not start:', error);
    app.exit(1);
  });
}
