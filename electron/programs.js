'use strict';
// The programs of this computer (open now, or in the Start menu), to be ticked for a routing rule. A program often connects through a helper
// of its own (Steam: steamwebhelper.exe), so each one comes with the file names of all its parts.
// Asked only when the list is opened; nothing is watched or kept. `known`: one the user started or
// installed; the others only run in the background and are found by searching.

const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { IS_MAC, parsePs } = require('./platform');

const PS = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const SCRIPT = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; '
  + 'Get-Process | Where-Object { $_.Path -or $_.MainWindowTitle } | ForEach-Object { [pscustomobject]@{ path = $_.Path; file = $_.ProcessName + ".exe"; window = $_.MainWindowTitle -ne ""; company = $_.Company; about = $_.Description } } | ConvertTo-Json -Compress';

const run = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { windowsHide: true, timeout: 20000, maxBuffer: 8 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(String(out))));
});

const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const sortList = (list) => list.sort((a, b) => b.window - a.window || a.name.localeCompare(b.name));

/** One entry per program file: a rule knows the name only, whatever folder it runs from. */
function merged(list) {
  const out = new Map();
  for (const p of list) {
    const key = p.files[0].toLowerCase();
    const had = out.get(key);
    if (!had) out.set(key, p);
    else { had.window = had.window || p.window; had.files.push(...p.files.filter((f) => !had.files.includes(f))); }
  }
  return sortList([...out.values()]);
}

/**
 * Get-Process rows → [{ name, files, path, window }]. Left out: Windows' own programs and `skip`
 * (Best and its cores). A program of the same company in the same folder, or below it, is a part.
 */
function windowsPrograms(rows, { windir = 'C:\\Windows', skip = [] } = {}) {
  const w = path.win32;
  const under = (dir, p) => `${p.toLowerCase()}\\`.startsWith(`${dir.toLowerCase().replace(/\\$/, '')}\\`);
  const seen = new Map();
  for (const r of rows) {
    const p = r.path || '';
    const file = p ? w.basename(p) : r.file;
    if (!file || (p && under(windir, p)) || skip.some((s) => (p ? same(s, p) : same(w.basename(s), file)))) continue;
    const key = (p || file).toLowerCase();
    if (seen.has(key)) seen.get(key).window ||= Boolean(r.window);
    else seen.set(key, { path: p, file, dir: p ? w.dirname(p) : '', window: Boolean(r.window), company: (r.company || '').trim(), about: (r.about || '').trim() });
  }
  const groups = [];
  // The folder nearest the root first; in one folder the program with a window leads.
  for (const x of [...seen.values()].sort((a, b) => a.dir.length - b.dir.length || b.window - a.window)) {
    const g = x.dir && x.company && groups.find((o) => o.dir && o.company === x.company && under(o.dir, x.dir));
    if (g) { g.window = g.window || x.window; if (!g.files.some((f) => same(f, x.file))) g.files.push(x.file); }
    else groups.push({ name: (x.about || x.file).replace(/\.exe$/i, ''), files: [x.file], path: x.path, window: x.window, dir: x.dir, company: x.company });
  }
  return merged(groups.map(({ name, files, path: p, window }) => ({ name, files, path: p, window })));
}

/** Full program paths (ps) → the apps they belong to; what is not inside an app is left out. */
function macPrograms(paths, { skip = [] } = {}) {
  const apps = new Map();
  for (const p of paths) {
    const m = /^(\/(?!System\/Library\/|usr\/|Library\/).*?\/([^/]+)\.app)\//.exec(p);
    if (!m || skip.some((s) => p === s || p.startsWith(`${m[1]}/`) && s.startsWith(`${m[1]}/`))) continue;
    const a = apps.get(m[1]) || { name: m[2], files: [], path: m[1], window: true };
    const file = p.split('/').pop();
    if (!a.files.includes(file)) a.files.push(file);
    apps.set(m[1], a);
  }
  return merged([...apps.values()]);
}

/**
 * Start menu shortcuts [{ name, target, args }] added to the open programs. The name of a shortcut is
 * the one the user knows. Left out: Windows' own tools, uninstallers, and what is not a program.
 */
function withInstalled(open, links, { windir = 'C:\\Windows', skip = [] } = {}) {
  const w = path.win32;
  const out = open.map((p) => ({ ...p, known: p.window }));
  for (const { name, target, args = '' } of links) {
    if (!/\.exe$/i.test(target) || target.toLowerCase().startsWith(`${windir.toLowerCase()}\\`) || skip.some((s) => same(s, target))) continue;
    if (/^unins|uninstall|^setup\.exe$/i.test(w.basename(target)) || /uninstall|^remove /i.test(name)) continue;
    // Some programs are started by their updater: Update.exe --processStart Discord.exe
    const started = /--processStart[ =]"?([^"\s\\/]+\.exe)/i.exec(args);
    const file = started ? started[1] : w.basename(target);
    const had = out.find((p) => p.files.some((f) => same(f, file)));
    if (!had) out.push({ name, files: [file], path: target, window: false, known: true });
    else Object.assign(had, { known: true }, !had.named && same(had.files[0], file) ? { name, named: true } : {});
  }
  return sortList(out.map(({ named, ...p }) => p));
}

function filesUnder(dir, depth, wanted, out = [], left = { n: 4000 }) {
  let list = [];
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of list) {
    if (left.n-- <= 0) break;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth) filesUnder(p, depth - 1, wanted, out, left); } else if (wanted.test(e.name)) out.push(p);
  }
  return out;
}

/** `read(file)` → { target, args } of a shortcut (Electron's shell.readShortcutLink). */
function startMenu(read) {
  const roots = [process.env.ProgramData, process.env.APPDATA].filter(Boolean).map((d) => path.join(d, 'Microsoft', 'Windows', 'Start Menu', 'Programs'));
  return roots.flatMap((d) => filesUnder(d, 4, /\.lnk$/i)).flatMap((file) => {
    try { const { target, args } = read(file); return [{ name: path.basename(file, path.extname(file)), target, args }]; } catch { return []; }
  });
}

/**
 * A program that is not open shows no helpers: the ones beside it, named after it, are added
 * (steam.exe: bin\\cef\\…\\steamwebhelper.exe).
 */
function partsOf(file) {
  const stem = path.basename(file).replace(/\.exe$/i, '');
  const dir = path.dirname(file);
  // Not in a folder many programs share.
  if (stem.length < 4 || path.dirname(dir) === dir || /^(program files.*|programs|desktop|downloads|local|roaming|temp)$/i.test(path.basename(dir))) return [path.basename(file)];
  const found = filesUnder(dir, 4, new RegExp(`^${stem.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}[^\\\\]*\\.exe$`, 'i')).map((f) => path.basename(f));
  return [...new Map([path.basename(file), ...found].map((f) => [f.toLowerCase(), f])).values()].slice(0, 20);
}

const macInstalled = () => ['/Applications', path.join(process.env.HOME || '/', 'Applications')].flatMap((d) => { try { return fs.readdirSync(d).filter((f) => f.endsWith('.app')).map((f) => path.join(d, f)); } catch { return []; } });

async function listPrograms(skip, readShortcut) {
  if (IS_MAC) {
    const open = macPrograms(parsePs(await run('/bin/ps', ['-axo', 'pid=,comm='])).map((x) => x.path), { skip });
    const more = macInstalled().filter((app) => !open.some((p) => p.path === app) && !skip.some((s) => s.startsWith(`${app}/`))).map((app) => programAt(app)).filter((p) => p.files.length);
    return sortList([...open, ...more].map((p) => ({ ...p, known: true })));
  }
  const rows = JSON.parse((await run(PS, ['-NoProfile', '-NonInteractive', '-Command', SCRIPT])).replace(/^\ufeff/, '') || '[]');
  const windir = process.env.SystemRoot;
  return withInstalled(windowsPrograms([].concat(rows), { windir, skip }), startMenu(readShortcut), { windir, skip });
}

/** A program chosen as a file (not open now): on macOS with the helpers inside the app. */
function programAt(file) {
  if (!IS_MAC) return { name: path.basename(file).replace(/\.exe$/i, ''), files: [path.basename(file)], path: file, window: false };
  const files = [];
  const look = (app, depth) => {
    const list = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
    files.push(...list(path.join(app, 'Contents', 'MacOS')));
    if (depth) for (const dir of [path.join(app, 'Contents', 'Frameworks'), ...list(path.join(app, 'Contents', 'Frameworks')).filter((f) => f.endsWith('.framework')).map((f) => path.join(app, 'Contents', 'Frameworks', f, 'Helpers'))]) {
      for (const f of list(dir)) if (f.endsWith('.app')) look(path.join(dir, f), depth - 1);
    }
  };
  look(file, 2);
  return { name: path.basename(file, '.app'), files: [...new Set(files)].slice(0, 40), path: file, window: false };
}

module.exports = { listPrograms, programAt, partsOf, windowsPrograms, macPrograms, withInstalled };
