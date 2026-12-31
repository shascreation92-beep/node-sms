'use strict';
const path = require('path');
const { app, WebContentsView, Menu, Notification, clipboard, session, shell } = require('electron');
const { HOME, CHAT_PATH, isFacebook, isWrappedLink, externalTarget } = require('./links');

const CALL_PERMISSIONS = ['media', 'speaker-selection'];
const BASIC_PERMISSIONS = ['fullscreen', 'clipboard-sanitized-write'];
const NARROW = 700;
// The chat list can update a moment after the unread count, so it is read twice at most.
const CHAT_WAITS = [800, 1500];

// Windows drops a notification's click if the app no longer holds on to it.
const kept = [];
function notify(options, onClick) {
  const note = new Notification(options);
  if (onClick) note.on('click', onClick);
  kept.push(note);
  if (kept.length > 50) kept.shift();
  note.show();
}

const openOutside = (url) => {
  const target = externalTarget(url);
  if (target) shell.openExternal(target).catch((e) => console.error('Could not open link:', e.message));
};

/** Owns one isolated Facebook page per account. */
class Accounts {
  constructor({ store, window, onChange, onUnread, onDrag, onShortcut }) {
    Object.assign(this, { store, window, onChange, onUnread, onDrag, onShortcut });
    this.items = new Map();
    this.shown = [];
  }

  session(id) {
    return session.fromPartition(`persist:account-${id}`);
  }

  status() {
    return Object.fromEntries([...this.items].map(([id, i]) => [id, { status: i.status, unread: i.unread, signedIn: i.signedIn }]));
  }

  isVisible(id) {
    return this.shown.some((s) => s.id === id) && this.window.isVisible() && this.window.isFocused();
  }

  create(id) {
    const ses = this.session(id);
    this.prepareSession(id, ses);
    const view = new WebContentsView({
      webPreferences: {
        session: ses, preload: path.join(__dirname, 'page-preload.js'),
        sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
      },
    });
    view.setBorderRadius(15);
    view.setBounds({ x: 0, y: 0, width: 1200, height: 760 });
    view.setVisible(false);
    const item = { view, status: 'loading', unread: 0, signedIn: false, counted: false, clearTimer: null, findTimer: null, onChat: null };
    this.items.set(id, item);
    this.window.contentView.addChildView(view);
    this.wirePage(id, item, view.webContents);
    this.refreshSignIn(id);
    this.load(id);
  }

  prepareSession(id, ses) {
    if (ses.workNodeReady) return;
    ses.workNodeReady = true;
    const allowed = (permission, url) => isFacebook(url)
      && (BASIC_PERMISSIONS.includes(permission) || (this.store.state.allowCalls && CALL_PERMISSIONS.includes(permission)));
    ses.setPermissionRequestHandler((wc, permission, done, details) => done(allowed(permission, details.requestingUrl || wc.getURL())));
    ses.setPermissionCheckHandler((_wc, permission, origin) => allowed(permission, origin));
    ses.cookies.on('changed', (_e, cookie) => { if (cookie.name === 'c_user') this.refreshSignIn(id); });
    ses.on('will-download', (_e, download) => {
      download.setSaveDialogOptions({ title: 'Save file', defaultPath: path.join(app.getPath('downloads'), download.getFilename()) });
      download.once('done', (_event, result) => {
        if (result === 'cancelled') return;
        const ok = result === 'completed';
        notify({ title: ok ? 'File saved' : 'Download failed', body: download.getFilename() }, ok && (() => shell.showItemInFolder(download.getSavePath())));
      });
    });
  }

  async refreshSignIn(id) {
    const item = this.items.get(id);
    if (!item) return;
    try {
      const found = await this.session(id).cookies.get({ url: HOME, name: 'c_user' });
      const signedIn = found.length > 0;
      if (item.signedIn !== signedIn) { item.signedIn = signedIn; this.onChange(); }
    } catch (error) {
      console.error('Could not check sign-in:', error.message);
    }
  }

  /** Link, menu and shortcut rules shared by account pages and their pop-up windows. */
  wireCommon(wc) {
    const guard = (event) => {
      if (event.isMainFrame === false) return;
      if (event.url === 'about:blank' || (isFacebook(event.url) && !isWrappedLink(event.url))) return;
      event.preventDefault();
      openOutside(event.url);
    };
    wc.on('will-navigate', guard);
    wc.on('will-redirect', guard);
    wc.setWindowOpenHandler(({ url }) => {
      if (url === 'about:blank' || (isFacebook(url) && !isWrappedLink(url))) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 1100, height: 760, autoHideMenuBar: true, title: 'Node SMS',
            webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
          },
        };
      }
      openOutside(url);
      return { action: 'deny' };
    });
    wc.on('did-create-window', (child) => this.wireCommon(child.webContents));
    wc.on('context-menu', (_e, p) => this.showMenu(wc, p));
  }

  wirePage(id, item, wc) {
    this.wireCommon(wc);
    wc.on('page-title-updated', (_e, title) => this.readTitle(id, title));
    wc.on('dom-ready', () => { if (item.status === 'loading') this.setStatus(id, 'ready'); });
    wc.on('did-finish-load', () => this.applyZoom(id));
    wc.on('did-fail-load', (_e, code, text, _url, isMainFrame) => {
      if (!isMainFrame || code === -3) return;
      console.error('Page failed to load:', text);
      this.setStatus(id, 'error');
    });
    wc.on('render-process-gone', (_e, details) => { if (details.reason !== 'clean-exit') this.setStatus(id, 'error'); });
    wc.on('before-input-event', (event, input) => { if (this.onShortcut(input)) event.preventDefault(); });
    wc.ipc.on('page:unread', (_e, chat) => {
      const valid = chat && CHAT_PATH.test(chat.path);
      if (item.onChat) item.onChat(valid ? { path: chat.path, name: String(chat.name || '') } : null);
    });
    wc.ipc.on('page:drag', (_e, active) => this.onDrag(id, active === true));
  }

  showMenu(wc, p) {
    const items = p.dictionarySuggestions.map((word) => ({ label: word, click: () => wc.replaceMisspelling(word) }));
    if (items.length) items.push({ type: 'separator' });
    if (p.isEditable) items.push({ role: 'cut', enabled: p.editFlags.canCut }, { role: 'copy', enabled: p.editFlags.canCopy }, { role: 'paste', enabled: p.editFlags.canPaste });
    else if (p.selectionText) items.push({ role: 'copy' });
    if (p.mediaType === 'image') {
      items.push({ label: 'Copy image', click: () => wc.copyImageAt(p.x, p.y) }, { label: 'Save image as', click: () => wc.downloadURL(p.srcURL) });
    }
    if (p.linkURL) items.push({ label: 'Copy link', click: () => clipboard.writeText(externalTarget(p.linkURL) || p.linkURL) });
    if (items.length) Menu.buildFromTemplate(items).popup();
  }

  /** Facebook puts the unread count in the page title, for example "(3) Messenger". */
  readTitle(id, title) {
    const item = this.items.get(id);
    if (!item) return;
    const match = /^\((\d+)\+?\)/.exec(title);
    clearTimeout(item.clearTimer);
    if (match) this.setUnread(id, Number(match[1]));
    // The title also flashes text without a number, so only trust an empty count once it settles.
    else item.clearTimer = setTimeout(() => this.setUnread(id, 0), 4000);
  }

  setUnread(id, count) {
    const item = this.items.get(id);
    if (!item) return;
    const increased = item.counted && count > item.unread;
    const changed = count !== item.unread;
    item.unread = count;
    item.counted = true;
    if (changed) this.onChange();
    if (increased) this.announce(id, count);
  }

  /** Looks up which chat is unread, then reports it. Without an answer it still reports the count. */
  announce(id, count, attempt = 0) {
    const item = this.items.get(id);
    if (!item) return;
    clearTimeout(item.findTimer);
    item.onChat = null;
    item.findTimer = setTimeout(() => {
      const finish = (chat) => {
        clearTimeout(item.findTimer);
        item.onChat = null;
        if (!chat && attempt + 1 < CHAT_WAITS.length) this.announce(id, count, attempt + 1);
        else if (this.items.has(id)) this.onUnread(id, count, chat);
      };
      item.onChat = finish;
      item.findTimer = setTimeout(() => finish(null), 1000);
      item.view.webContents.send('page:find-unread');
    }, CHAT_WAITS[attempt]);
  }

  openChat(id, chatPath) {
    const item = this.items.get(id);
    if (!item || !CHAT_PATH.test(chatPath)) return;
    if (item.status === 'ready') item.view.webContents.send('page:open-chat', chatPath);
    else this.load(id, new URL(chatPath, HOME).href);
  }

  setStatus(id, status) {
    const item = this.items.get(id);
    if (!item || item.status === status) return;
    item.status = status;
    this.arrange();
    this.onChange();
  }

  load(id, url = HOME) {
    const item = this.items.get(id);
    if (!item) return;
    item.counted = false;
    this.setStatus(id, 'loading');
    // Failures are reported through did-fail-load.
    item.view.webContents.loadURL(url).catch(() => {});
  }

  layout(list) {
    this.shown = list;
    this.arrange();
  }

  arrange() {
    for (const [id, item] of this.items) {
      const place = this.shown.find((s) => s.id === id);
      const visible = !!place && item.status === 'ready';
      if (visible) {
        item.view.setBounds({ x: place.x, y: place.y, width: place.width, height: place.height });
        this.applyZoom(id);
      }
      item.view.setVisible(visible);
    }
  }

  applyZoom(id) {
    const item = this.items.get(id);
    const place = this.shown.find((s) => s.id === id);
    if (!item || !place) return;
    const zoom = place.width < NARROW ? 0.8 : 1;
    if (Math.abs(item.view.webContents.getZoomFactor() - zoom) > 0.01) item.view.webContents.setZoomFactor(zoom);
  }

  focus(id) {
    const item = this.items.get(id);
    if (item && item.status === 'ready') item.view.webContents.focus();
  }

  async clearLogin(id) {
    const ses = this.session(id);
    await ses.clearStorageData();
    await Promise.all([ses.clearCache(), ses.clearAuthCache()]);
    ses.flushStorageData();
  }

  async signOut(id) {
    await this.clearLogin(id);
    this.setUnread(id, 0);
    await this.refreshSignIn(id);
    this.load(id);
  }

  async remove(id) {
    const item = this.items.get(id);
    if (!item) return;
    clearTimeout(item.clearTimer);
    clearTimeout(item.findTimer);
    this.items.delete(id);
    this.window.contentView.removeChildView(item.view);
    item.view.webContents.close();
    await this.clearLogin(id);
  }
}

module.exports = { Accounts, notify };
