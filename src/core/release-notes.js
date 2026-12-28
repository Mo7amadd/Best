'use strict';
// The notes of a Best release, as the Updates page shows them: only the part in the user's
// language, cut into plain blocks (never HTML), so the page builds them from text alone.

const LANGS = { en: 'English', ru: 'Русский', fa: 'فارسی', zh: '中文' };

/** "**bold** and `code`" → [{ t, b?, c? }]; links keep their text, other marks are dropped. */
function runs(text) {
  const out = [];
  const plain = String(text).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  for (const part of plain.split(/(\*\*[^*]+\*\*|`[^`]+`)/)) {
    if (!part) continue;
    if (/^\*\*.+\*\*$/.test(part)) out.push({ t: part.slice(2, -2), b: true });
    else if (/^`.+`$/.test(part)) out.push({ t: part.slice(1, -1), c: true });
    else out.push({ t: part.replace(/(^|[^\w*])\*([^*\s][^*]*)\*/g, '$1$2') });
  }
  return out;
}

/** The blocks of `lang` ([{ kind: 'h' | 'p' | 'li', runs }]), English when it is missing; [] = no notes. */
function notesFor(body, lang) {
  const parts = {};
  for (const m of String(body || '').slice(0, 200000).matchAll(/<summary>(?:<b>)?([^<]+)(?:<\/b>)?<\/summary>([\s\S]*?)<\/details>/g)) parts[m[1].trim()] = m[2];
  const text = parts[LANGS[lang]] || parts.English;
  if (!text) return [];
  const blocks = [];
  for (const raw of text.replace(/<[^>]*>/g, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const item = /^[-*] +(.*)$/.exec(line);
    const head = /^(?:#+ +(.*)|\*\*([^*]+)\*\*)$/.exec(line);
    if (item) blocks.push({ kind: 'li', runs: runs(item[1]) });
    else if (head) blocks.push({ kind: 'h', runs: [{ t: (head[1] || head[2]).replace(/[:：]$/, '') }] });
    else blocks.push({ kind: 'p', runs: runs(line) });
  }
  // "Which file?" is for the download page; here Best picks the file itself.
  return blocks.filter((b, i) => !(i === 0 && b.kind === 'p' && b.runs.some((r) => /\bdmg\b|mac-arm64/.test(r.t)))).slice(0, 200);
}

module.exports = { notesFor };
