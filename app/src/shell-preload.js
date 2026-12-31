'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const listen = (channel) => (handler) => ipcRenderer.on(channel, (_e, ...args) => handler(...args));
contextBridge.exposeInMainWorld('inbox', {
  getState: () => ipcRenderer.invoke('state:get'),
  addAccount: (input) => ipcRenderer.invoke('account:add', input),
  updateAccount: (id, patch) => ipcRenderer.invoke('account:update', id, patch),
  removeAccount: (id) => ipcRenderer.invoke('account:remove', id),
  signOut: (id) => ipcRenderer.invoke('account:signout', id),
  reload: (id) => ipcRenderer.invoke('account:reload', id),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  layout: (list) => ipcRenderer.send('layout', list),
  focusPage: (id) => ipcRenderer.send('page:focus', id),
  taskbarBadge: (image, count) => ipcRenderer.send('taskbar:badge', image, count),
  onState: listen('state'),
  onDrag: listen('drag'),
  onOpenAccount: listen('open-account'),
});
