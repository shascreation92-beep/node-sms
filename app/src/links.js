'use strict';
const HOME = 'https://www.facebook.com/messages/';
const CHAT_PATH = /^\/messages\/(?:e2ee\/)?t\/[\w.-]+\/?$/;
const TRUSTED = ['facebook.com', 'messenger.com', 'meta.com', 'fbsbx.com'];

function parse(url) {
  try { return new URL(url); } catch { return null; }
}

/** True for Facebook's own pages, which stay inside the app. */
function isFacebook(url) {
  const u = parse(url);
  return !!u && u.protocol === 'https:' && TRUSTED.some((d) => u.hostname === d || u.hostname.endsWith(`.${d}`));
}

/** The web address to open in the normal browser, or null if it is not a web link. */
function externalTarget(url) {
  let u = parse(url);
  if (u && isFacebook(url) && /^lm?\./.test(u.hostname)) u = parse(u.searchParams.get('u'));
  return u && ['https:', 'http:'].includes(u.protocol) ? u.href : null;
}

/** Facebook wraps outside links as l.facebook.com/l.php?u=... */
const isWrappedLink = (url) => isFacebook(url) && /^lm?\./.test(parse(url).hostname);

module.exports = { HOME, CHAT_PATH, isFacebook, isWrappedLink, externalTarget };
