'use strict';
const $ = (id) => document.getElementById(id);
const list = document.querySelector('.list');
const highlight = document.querySelector('.highlight');
const segHighlight = document.querySelector('.seg-highlight');
const calm = matchMedia('(prefers-reduced-motion: reduce)');

let state;
let view = 'chats';
let page = 0;
let moving = false;
let shownKey = '';
const items = new Map();
const panels = new Map();

/** Small element helper. Names always go in as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  const { icon, aria, ...rest } = props;
  Object.assign(node, rest);
  if (icon) node.innerHTML = ICONS[icon];
  if (aria) node.setAttribute('aria-label', aria);
  node.append(...children);
  return node;
}
const setText = (node, value) => { if (node.textContent !== value) node.textContent = value; };
const initials = (name) => {
  const words = name.split(' ');
  const last = words.at(-1);
  if (words.length > 1 && /^\d{1,2}$/.test(last)) return [...words[0]][0].toUpperCase() + last;
  const pair = words.length > 1 ? [...words[0]][0] + [...last][0] : [...name].slice(0, 2).join('');
  return pair.toUpperCase();
};
const account = (id) => state.accounts.find((a) => a.id === id);
const runtime = (id) => state.runtime[id] || { status: 'loading', unread: 0, signedIn: false };
const wait = (ms) => new Promise((done) => setTimeout(done, calm.matches ? 0 : ms));
const replay = (node, name) => { node.classList.remove(name); void node.offsetWidth; node.classList.add(name); };
const paintTile = (tile, a) => { tile.className = `tile ${a.tone}`; setText(tile, initials(a.name)); };

const perPage = () => (innerWidth >= 1240 ? 3 : 2);
const pageCount = () => Math.ceil(state.accounts.length / perPage());
function visibleAccounts() {
  if (state.mode === 'one') return [account(state.activeId)];
  page = Math.max(0, Math.min(page, pageCount() - 1));
  return state.accounts.slice(page * perPage(), (page + 1) * perPage());
}

function sendLayout() {
  const hidden = moving || view !== 'chats' || document.querySelector('dialog[open]');
  inbox.layout(hidden ? [] : visibleAccounts().map(({ id }) => {
    const r = panels.get(id).slot.getBoundingClientRect();
    return { id, x: r.x, y: r.y, width: r.width, height: r.height };
  }));
}

function makeItem(id) {
  const parts = { tile: el('span'), name: el('span'), label: el('span', { className: 'label' }), badge: el('span', { className: 'badge' }) };
  const node = el('button', { className: 'item', onclick: () => openAccount(id) }, parts.tile, el('span', { className: 'words fade' }, parts.name, parts.label), parts.badge);
  return { node, ...parts, unread: 0 };
}

function renderSidebar() {
  for (const [id, item] of items) if (!account(id)) { item.node.remove(); items.delete(id); }
  for (const a of state.accounts) {
    if (!items.has(a.id)) items.set(a.id, makeItem(a.id));
    const item = items.get(a.id);
    if (!item.node.isConnected) list.append(item.node);
    const { unread } = runtime(a.id);
    paintTile(item.tile, a);
    setText(item.name, a.name);
    setText(item.label, a.label);
    item.label.hidden = !a.label;
    setText(item.badge, unread > 99 ? '99+' : String(unread));
    item.badge.hidden = unread === 0;
    if (unread > item.unread) replay(item.node, 'pop');
    item.unread = unread;
    item.node.title = a.name;
    const on = view === 'chats' && state.mode === 'one' && a.id === state.activeId;
    item.node.classList.toggle('on', on);
    if (on) item.node.setAttribute('aria-current', 'page'); else item.node.removeAttribute('aria-current');
    if (on) { highlight.style.transform = `translateY(${item.node.offsetTop}px)`; item.node.scrollIntoView({ block: 'nearest' }); }
  }
  highlight.style.opacity = view === 'chats' && state.mode === 'one' ? 1 : 0;
  document.body.classList.toggle('mini', view === 'chats' && state.mode === 'all');
  const full = state.accounts.length >= state.maxAccounts;
  $('add').disabled = full;
  $('add').title = full ? `You can add up to ${state.maxAccounts} accounts` : 'Add account';
  $('settings').classList.toggle('on', view === 'settings');
}

function bones() {
  const bone = (className, width) => { const b = el('div', { className: `bone ${className}` }); if (width) b.style.width = width; return b; };
  const row = (n) => el('div', { className: 'bones-row' }, bone('round'), bone('', `${45 + (n % 3) * 12}%`), bone('', `${85 - (n % 2) * 20}%`));
  const mine = bone('bubble', '28%');
  mine.style.alignSelf = 'flex-end';
  const wrap = el('div', { className: 'bones' }, el('div', { className: 'bones-list' }, bone('bubble'), ...[0, 1, 2, 3, 4, 5].map(row)));
  if (state.mode === 'one') wrap.append(el('div', { className: 'bones-chat' }, bone('bubble', '36%'), mine, bone('bubble', '30%'), bone('bubble')));
  return wrap;
}

function makePanel(id) {
  const parts = { tile: el('span'), name: el('b'), state: el('span'), slot: el('div', { className: 'slot' }) };
  const reload = el('button', { className: 'icon', icon: 'reload', aria: 'Reload', title: 'Reload', onclick: () => inbox.reload(id) });
  const node = el('article', { className: 'panel glass' }, el('div', { className: 'panel-head' }, parts.tile, parts.name, parts.state, reload), parts.slot);
  return { node, ...parts, shown: '', drop: false };
}

function renderPanel(id) {
  const panel = panels.get(id);
  const a = account(id);
  const { status, signedIn } = runtime(id);
  paintTile(panel.tile, a);
  setText(panel.name, panel.drop ? `Drop to send from ${a.name}` : a.name);
  const [words, look] = status === 'loading' ? ['Loading', ''] : status === 'error' ? ['Offline', 'bad'] : signedIn ? ['Signed in', 'good'] : ['Sign in below', ''];
  setText(panel.state, words);
  panel.state.className = `state ${look}`;
  panel.node.classList.toggle('drop', panel.drop);
  const wanted = `${status}-${state.mode}`;
  if (panel.shown === wanted) return;
  panel.shown = wanted;
  if (status === 'loading') panel.slot.replaceChildren(bones());
  else if (status === 'error') {
    panel.slot.replaceChildren(el('div', { className: 'problem' }, el('b', { textContent: 'Facebook did not load' }), el('p', { className: 'muted', textContent: 'Check your internet connection, then try again.' }), el('button', { className: 'button', textContent: 'Try again', onclick: () => inbox.reload(id) })));
  } else panel.slot.replaceChildren();
}

function renderPanels() {
  const wanted = visibleAccounts();
  for (const [id, panel] of panels) if (!wanted.some((a) => a.id === id)) { panel.node.remove(); panels.delete(id); }
  wanted.forEach((a, i) => {
    if (!panels.has(a.id)) panels.set(a.id, makePanel(a.id));
    const { node } = panels.get(a.id);
    node.style.setProperty('--n', i);
    if ($('panels').children[i] !== node) $('panels').insertBefore(node, $('panels').children[i] || null);
    renderPanel(a.id);
  });
}

function renderHeader() {
  const title = view === 'settings' ? 'Settings' : state.mode === 'all' ? 'All accounts' : account(state.activeId).name;
  if ($('title').textContent !== title) { setText($('title'), title); replay($('title'), 'swap'); }
  for (const mode of ['one', 'all']) {
    const on = view === 'chats' && state.mode === mode;
    $(mode).classList.toggle('on', on);
    $(mode).setAttribute('aria-pressed', on);
    if (on) { segHighlight.style.width = `${$(mode).offsetWidth}px`; segHighlight.style.transform = `translateX(${$(mode).offsetLeft}px)`; }
  }
  segHighlight.style.opacity = view === 'chats' ? 1 : 0;
  const paged = view === 'chats' && state.mode === 'all' && pageCount() > 1;
  $('pager').hidden = !paged;
  if (paged) {
    const first = page * perPage() + 1;
    const last = Math.min(first + perPage() - 1, state.accounts.length);
    setText($('range'), `${first === last ? first : `${first}–${last}`} of ${state.accounts.length}`);
    $('prev').disabled = page === 0;
    $('next').disabled = page >= pageCount() - 1;
  }
  const dark = state.theme === 'dark';
  $('theme').innerHTML = ICONS[dark ? 'sun' : 'moon'];
  $('theme').title = dark ? 'Light mode' : 'Dark mode';
  $('theme').setAttribute('aria-label', $('theme').title);
  $('mute').innerHTML = ICONS[state.muted ? 'bellOff' : 'bell'];
  $('mute').title = state.muted ? 'Turn notifications on' : 'Turn notifications off';
  $('mute').setAttribute('aria-label', $('mute').title);
}

function swatches(name, chosen, onPick) {
  return state.tones.map((tone) => {
    const input = el('input', { type: 'radio', name, value: tone, checked: tone === chosen, className: tone, aria: tone, title: tone });
    if (onPick) input.onchange = () => onPick(tone);
    return input;
  });
}

function settingSwitch(key, title, help) {
  const input = el('input', { type: 'checkbox', checked: state[key], onchange: () => inbox.updateSettings({ [key]: input.checked }) });
  return el('label', { className: 'row setting switch' }, el('span', {}, el('b', { textContent: title }), el('p', { className: 'muted', textContent: help })), input);
}

function accountRow(a) {
  const tile = el('span');
  paintTile(tile, a);
  const edit = (key, aria, className, maxLength, placeholder = '') => {
    const input = el('input', { value: a[key], className, maxLength, placeholder, aria: `${aria} for ${a.name}` });
    input.onchange = async () => { await inbox.updateAccount(a.id, { [key]: input.value }); renderSettings(); };
    return input;
  };
  const notify = el('input', { type: 'checkbox', checked: a.notify, onchange: () => inbox.updateAccount(a.id, { notify: notify.checked }) });
  const signOut = el('button', { className: 'button danger', textContent: 'Clear login' });
  signOut.onclick = async () => {
    if (await confirmAction(`Clear the login for ${a.name}?`, 'You will need to sign in to this account again. Your chats on Facebook are not affected.', 'Clear login')) inbox.signOut(a.id);
  };
  const remove = el('button', { className: 'button danger', textContent: 'Remove', disabled: state.accounts.length === 1 });
  remove.onclick = async () => {
    if (!await confirmAction(`Remove ${a.name}?`, 'This removes it from the app and clears its login on this computer. The Facebook account itself is not affected.', 'Remove')) return;
    await inbox.removeAccount(a.id);
    renderSettings();
  };
  return el('div', { className: 'row' }, tile, edit('name', 'Name', 'name', 30), edit('label', 'Label', 'tag', 20, 'Label'),
    el('div', { className: 'swatches' }, ...swatches(`tone-${a.id}`, a.tone, async (tone) => { await inbox.updateAccount(a.id, { tone }); paintTile(tile, account(a.id)); })),
    el('label', { className: 'switch' }, notify, 'Notifications'), el('div', { className: 'end' }, signOut, remove));
}

function renderSettings() {
  if (view !== 'settings') return;
  const add = el('button', { className: 'button', disabled: state.accounts.length >= state.maxAccounts, onclick: openAdd });
  add.innerHTML = ICONS.add;
  add.append('Add account');
  $('settings-page').replaceChildren(
    el('div', { className: 'card glass' }, el('h2', { textContent: 'Accounts' }), el('p', { className: 'muted', textContent: `Each account keeps its own login on this computer. You can add up to ${state.maxAccounts}.` }), ...state.accounts.map(accountRow), el('div', { className: 'row' }, add)),
    el('div', { className: 'card glass' }, el('h2', { textContent: 'App' }),
      settingSwitch('allowCalls', 'Allow microphone and camera', 'Needed for voice messages and calls.'),
      settingSwitch('keepRunning', 'Keep running when closed', 'Stays near the clock so new messages still show.'),
      settingSwitch('startWithWindows', 'Start with Windows', 'Opens near the clock when you turn on the computer.')),
  );
}

function updateTaskbar() {
  const total = state.accounts.reduce((sum, a) => sum + runtime(a.id).unread, 0);
  if (updateTaskbar.last === total) return;
  updateTaskbar.last = total;
  if (!total) { inbox.taskbarBadge('', 0); return; }
  const canvas = el('canvas', { width: 32, height: 32 });
  const c = canvas.getContext('2d');
  c.fillStyle = '#6D4FE0';
  c.beginPath(); c.arc(16, 16, 16, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#fff';
  c.font = `700 ${total > 9 ? 17 : 21}px Manrope`;
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(total > 99 ? '99' : String(total), 16, 17);
  inbox.taskbarBadge(canvas.toDataURL(), total);
}

function render() {
  document.documentElement.dataset.theme = state.theme;
  $('panels').hidden = view !== 'chats';
  $('settings-page').hidden = view !== 'settings';
  renderSidebar();
  renderPanels();
  renderHeader();
  updateTaskbar();
  // Facebook's pages are placed only when what is on screen changes, and never in the middle of a movement.
  const key = `${view}|${state.mode}|${visibleAccounts().map((a) => a.id)}`;
  if (key !== shownKey) { shownKey = key; sendLayout(); }
}

/** Moves the frame first, then puts the live pages back once it has settled. */
let moveCount = 0;
async function move(change, rise) {
  const mine = ++moveCount;
  moving = true;
  sendLayout();
  await change();
  if (rise) for (const { node } of panels.values()) replay(node, 'rise');
  await wait(rise ? 330 : 180);
  if (mine !== moveCount) return;
  for (const { node } of panels.values()) node.classList.remove('rise');
  moving = false;
  sendLayout();
}

async function openAccount(id) {
  if (!account(id)) return;
  const change = async () => { view = 'chats'; state.mode = 'one'; state.activeId = id; render(); await inbox.updateSettings({ activeId: id, mode: 'one' }); };
  if (view === 'chats' && state.mode === 'one') await change();
  else await move(change, false);
  inbox.focusPage(id);
}

function showAll() {
  if (view === 'chats' && state.mode === 'all') return;
  page = Math.floor(state.accounts.findIndex((a) => a.id === state.activeId) / perPage());
  move(async () => { view = 'chats'; state.mode = 'all'; render(); await inbox.updateSettings({ mode: 'all' }); }, true);
}

function turnPage(step) {
  move(async () => { page += step; render(); }, true);
}

async function toggleTheme() {
  const theme = state.theme === 'dark' ? 'light' : 'dark';
  const apply = async () => { state.theme = theme; render(); await inbox.updateSettings({ theme }); };
  if (calm.matches) { apply(); return; }
  const r = $('theme').getBoundingClientRect();
  const at = `${r.x + r.width / 2}px ${r.y + r.height / 2}px`;
  await document.startViewTransition(apply).ready;
  document.documentElement.animate({ clipPath: [`circle(0 at ${at})`, `circle(${Math.hypot(innerWidth, innerHeight)}px at ${at})`] }, { duration: 400, easing: 'ease-in-out', pseudoElement: '::view-transition-new(root)' });
}

/** Opens a dialog. Facebook's pages sit above the app's own window, so they step aside first. */
function ask(dialog) {
  return new Promise((done) => {
    dialog.returnValue = '';
    dialog.showModal();
    sendLayout();
    dialog.addEventListener('close', () => { sendLayout(); done(dialog.returnValue === 'ok'); }, { once: true });
  });
}

function confirmAction(title, words, action) {
  setText($('confirm-title'), title);
  setText($('confirm-text'), words);
  setText($('confirm-ok'), action);
  return ask($('confirm-dialog'));
}

async function openAdd() {
  if (state.accounts.length >= state.maxAccounts || $('add-dialog').open) return;
  const next = state.accounts.length;
  $('add-name').value = `Account ${next + 1}`;
  $('add-label').value = '';
  $('add-tones').replaceChildren(...swatches('add-tone', state.tones[next % state.tones.length]));
  const answer = ask($('add-dialog'));
  $('add-name').select();
  if (!await answer) return;
  const id = await inbox.addAccount({ name: $('add-name').value, label: $('add-label').value, tone: document.querySelector('[name=add-tone]:checked').value });
  if (id) openAccount(id);
}

function wireButtons() {
  const fill = (id, icon, words) => { $(id).innerHTML = ICONS[icon]; $(id).append(el('span', { className: 'text fade', textContent: words })); };
  fill('add', 'add', 'Add account');
  fill('settings', 'settings', 'Settings');
  fill('one', 'one', 'One account');
  fill('all', 'all', 'Side by side');
  $('one').title = 'One account';
  $('all').title = 'Side by side';
  $('settings').title = 'Settings';
  $('prev').innerHTML = ICONS.prev;
  $('next').innerHTML = ICONS.next;
  $('add').onclick = openAdd;
  $('settings').onclick = () => { view = 'settings'; render(); renderSettings(); $('settings-page').scrollTop = 0; };
  $('one').onclick = () => { if (view !== 'chats' || state.mode !== 'one') openAccount(state.activeId); };
  $('all').onclick = showAll;
  $('prev').onclick = () => turnPage(-1);
  $('next').onclick = () => turnPage(1);
  $('theme').onclick = toggleTheme;
  $('mute').onclick = () => inbox.updateSettings({ muted: !state.muted });
  $('add-cancel').onclick = () => $('add-dialog').close('');
}

async function start() {
  state = await inbox.getState();
  wireButtons();
  await document.fonts.ready;
  render();
  inbox.onState((next) => { state = next; render(); });
  inbox.onOpenAccount((id) => { if (!document.querySelector('dialog[open]')) openAccount(id); });
  inbox.onDrag((id, active) => { const panel = panels.get(id); if (panel) { panel.drop = active; renderPanel(id); } });
  new ResizeObserver(() => { if (!moving) { render(); sendLayout(); } }).observe($('panels'));
}
start();
