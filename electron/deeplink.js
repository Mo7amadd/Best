'use strict';
// Links that open Best from a web page: best://install-sub?url=<subscription>&name=<name>
// (the same ones as in the Android app). Anyone can put such a link on a page, so nothing is added
// here: a link only becomes an address and a name that the user is asked about.

const { cleanText } = require('../src/core/util');

const MAX_LINK = 4096;

/** { url, name } of a link Best understands, or null. */
function parseLinkUrl(raw) {
  const text = String(raw || '').trim();
  if (!text || text.length > MAX_LINK) return null;
  const m = /^best:\/\/install-sub\/?\?(.*)$/i.exec(text);
  if (!m) return null;
  const params = new URLSearchParams(m[1]);
  try {
    const u = new URL(params.get('url') || '');
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return { url: u.toString(), name: cleanText(params.get('name') || '', 60) };
  } catch { return null; }
}

/** Windows hands the link over as one of the program's arguments. */
function linkFromArgs(argv) {
  for (const a of Array.isArray(argv) ? argv : []) {
    const link = parseLinkUrl(a);
    if (link) return link;
  }
  return null;
}

module.exports = { parseLinkUrl, linkFromArgs };
