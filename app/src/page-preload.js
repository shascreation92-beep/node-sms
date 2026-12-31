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
