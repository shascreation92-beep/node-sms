'use strict';
const fs = require('fs');
const path = require('path');
const { app, shell } = require('electron');

const APP_ID = 'live.worknode.nodesms';
const ACTIVATOR = '{7E0C2A5B-3D41-4C7E-9B0A-5F2D8C6E1A94}';

/** Windows shows an app's notifications only if its Start Menu shortcut carries the app's id. */
function enableNotifications(name = app.getName()) {
  if (process.platform !== 'win32') return;
  app.setAppUserModelId(APP_ID);
  app.setToastActivatorCLSID(ACTIVATOR);
  const link = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${name}.lnk`);
  const wanted = { target: process.execPath, appUserModelId: APP_ID, toastActivatorClsid: ACTIVATOR };
  const exists = fs.existsSync(link);
  try {
    const now = exists ? shell.readShortcutLink(link) : {};
    if (Object.keys(wanted).every((key) => String(now[key]).toLowerCase() === wanted[key].toLowerCase())) return;
  } catch (error) {
    console.error('Could not read the Start Menu shortcut:', error.message);
  }
  if (!shell.writeShortcutLink(link, exists ? 'update' : 'create', wanted)) console.error('Could not prepare the Start Menu shortcut for notifications.');
}

module.exports = { enableNotifications };
