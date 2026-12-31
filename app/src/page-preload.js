'use strict';
// Runs beside each Facebook page. It only reports when a file is being dragged over it.
const { ipcRenderer } = require('electron');
let active = false;
const set = (next) => {
  if (active === next) return;
  active = next;
  ipcRenderer.send('page:drag', next);
};
const hasFiles = (e) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
window.addEventListener('dragenter', (e) => { if (hasFiles(e)) set(true); }, true);
window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) set(false); }, true);
window.addEventListener('drop', () => set(false), true);
window.addEventListener('dragend', () => set(false), true);

// Finds the chat behind a new message, and opens it when its notification is clicked.
const CHAT = /^\/messages\/(?:e2ee\/)?t\/[\w.-]+\/?$/;
const pathOf = (link) => new URL(link.href, location.href).pathname;
const chatLinks = () => [...document.querySelectorAll('a[href*="/messages/"]')].filter((link) => CHAT.test(pathOf(link)));
const words = (link) => [...link.querySelectorAll('*')].filter((n) => !n.childElementCount && n.textContent.trim());
const isUnread = (link) => /unread/i.test(link.getAttribute('aria-label') || '')
  || words(link).some((n, i) => /^unread/i.test(n.textContent.trim()) || (i > 0 && Number(getComputedStyle(n).fontWeight) >= 600));

ipcRenderer.on('page:find-unread', () => {
  const link = chatLinks().find(isUnread);
  const name = link && words(link).map((n) => n.textContent.trim()).find((t) => t.length > 1 && !/^unread/i.test(t));
  ipcRenderer.send('page:unread', link ? { path: pathOf(link), name: (name || '').slice(0, 60) } : null);
});
ipcRenderer.on('page:open-chat', (_e, path) => {
  if (!CHAT.test(path)) return;
  const link = chatLinks().find((l) => pathOf(l).replace(/\/$/, '') === path.replace(/\/$/, ''));
  if (link) link.click();
  else location.assign(path);
});
