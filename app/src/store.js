'use strict';
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const TONES = ['violet', 'mint', 'peach', 'blue', 'rose'];
const MAX_ACCOUNTS = 10;
const FLAGS = ['muted', 'keepRunning', 'startWithWindows', 'allowCalls', 'trayHintShown'];

const text = (value, fallback, max) => {
  const clean = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
  return clean || fallback;
};

function makeAccount(input, index) {
  return {
    id: randomUUID(),
    name: text(input.name, `Account ${index + 1}`, 30),
    label: text(input.label, '', 20),
    tone: TONES.includes(input.tone) ? input.tone : TONES[index % TONES.length],
    notify: true,
  };
}

function defaults() {
  const accounts = [0, 1, 2].map((i) => makeAccount({}, i));
  return {
    accounts, activeId: accounts[0].id, mode: 'one', theme: 'light', bounds: null,
    muted: false, keepRunning: true, startWithWindows: false, allowCalls: true, trayHintShown: false,
  };
}

/** Rebuilds a safe state from whatever is on disk. */
function normalise(raw) {
  const state = defaults();
  const seen = new Set();
  const accounts = (Array.isArray(raw.accounts) ? raw.accounts : [])
    .filter((a) => a && /^[0-9a-f-]{36}$/.test(a.id) && !seen.has(a.id) && seen.add(a.id))
    .slice(0, MAX_ACCOUNTS)
    .map((a, i) => ({ ...makeAccount(a, i), id: a.id, notify: a.notify !== false }));
  if (accounts.length) state.accounts = accounts;
  state.activeId = state.accounts.some((a) => a.id === raw.activeId) ? raw.activeId : state.accounts[0].id;
  if (raw.mode === 'all') state.mode = 'all';
  if (raw.theme === 'dark') state.theme = 'dark';
  for (const key of FLAGS) if (typeof raw[key] === 'boolean') state[key] = raw[key];
  const b = raw.bounds;
  if (b && ['x', 'y', 'width', 'height'].every((k) => Number.isInteger(b[k]))) state.bounds = b;
  return state;
}

class Store {
  constructor(dir) {
    this.file = path.join(dir, 'settings.json');
    this.state = this.load();
    // Each login belongs to an account id, so new ids are kept from the very first start.
    this.save();
  }

  load() {
    let content;
    try {
      content = fs.readFileSync(this.file, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('Could not read settings:', error.message);
      return defaults();
    }
    try {
      return normalise(JSON.parse(content));
    } catch (error) {
      console.error('Settings file is damaged, starting fresh:', error.message);
      try { fs.copyFileSync(this.file, `${this.file}.damaged`); } catch { /* the backup is optional */ }
      return defaults();
    }
  }

  save() {
    const temp = `${this.file}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(temp, JSON.stringify(this.state, null, 2));
      fs.renameSync(temp, this.file);
    } catch (error) {
      console.error('Could not save settings:', error.message);
    }
  }

  account(id) {
    return this.state.accounts.find((a) => a.id === id);
  }

  addAccount(input) {
    if (this.state.accounts.length >= MAX_ACCOUNTS) return null;
    const account = makeAccount(input, this.state.accounts.length);
    this.state.accounts.push(account);
    this.state.activeId = account.id;
    this.save();
    return account;
  }

  updateAccount(id, patch) {
    const account = this.account(id);
    if (!account) return;
    if ('name' in patch) account.name = text(patch.name, account.name, 30);
    if ('label' in patch) account.label = text(patch.label, '', 20);
    if (TONES.includes(patch.tone)) account.tone = patch.tone;
    if (typeof patch.notify === 'boolean') account.notify = patch.notify;
    this.save();
  }

  removeAccount(id) {
    const index = this.state.accounts.findIndex((a) => a.id === id);
    if (index < 0 || this.state.accounts.length === 1) return false;
    this.state.accounts.splice(index, 1);
    if (this.state.activeId === id) this.state.activeId = this.state.accounts[Math.max(0, index - 1)].id;
    this.save();
    return true;
  }

  updateSettings(patch) {
    if (this.account(patch.activeId)) this.state.activeId = patch.activeId;
    if (['one', 'all'].includes(patch.mode)) this.state.mode = patch.mode;
    if (['light', 'dark'].includes(patch.theme)) this.state.theme = patch.theme;
    for (const key of FLAGS) if (typeof patch[key] === 'boolean') this.state[key] = patch[key];
    this.save();
  }
}

module.exports = { Store, TONES, MAX_ACCOUNTS };
