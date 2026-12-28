'use strict';
// Core and geo-data updates.
//  - Only the official GitHub repositories below are ever contacted (HTTPS).
//  - Every download is checked against the SHA-256 the project publishes; no match, no install.
//  - New cores are run once ("version") before they replace anything.
//  - Updated files live in the user's profile; the copies bundled with Best are never modified,
//    so "Restore bundled version" always works.
//  - Elevated (TUN) runs never execute a core from a folder a normal program could write to: with
//    the all-users install (Program Files) they use the bundled cores or updates stored in
//    Program Files\Best Updater\cores, which only an administrator can change. That folder is not
//    inside the install folder: an app update (the installer removes the whole install folder
//    first) used to delete mihomo and the updated cores installed while Best ran as administrator.
//    The installer leaves Best Updater alone on updates and removes it on a real uninstall.
//  - A core is replaced by moving the old file aside, never by stopping it: a running TUN keeps
//    its (old) executable and is not interrupted.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const EventEmitter = require('events');
const zlib = require('zlib');
const { app, session, net } = require('electron');
const { coreAsset, coreFiles, exeName: platformExeName, devCoresFolder } = require('./platform');
const { listAge } = require('../src/core/list-age');
const { compareVersions } = require('./appupdate');

const MAX_DOWNLOAD = 200 * 1024 * 1024;
// bsdtar on both systems (it unpacks zip and tar.gz); a full path, never one from the current folder.
const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : '/usr/bin/tar';

const COMPONENTS = {
  // The file for this system and processor (platform.js: Windows x64, macOS Apple Silicon / Intel).
  xray: { repo: 'XTLS/Xray-core', asset: (tag) => coreAsset('xray', tag).name, kind: 'core' },
  singbox: { repo: 'SagerNet/sing-box', asset: (tag) => coreAsset('singbox', tag).name, kind: 'core' },
  // Optional third core (Clash.Meta), installed on demand from Updates.
  mihomo: { repo: 'MetaCubeX/mihomo', asset: (tag) => coreAsset('mihomo', tag).name, kind: 'core', optional: true },
  geoip: { repo: 'v2fly/geoip', asset: () => 'geoip.dat', sum: 'geoip.dat.sha256sum', kind: 'geo', file: 'geoip.dat' },
  geosite: { repo: 'v2fly/domain-list-community', asset: () => 'dlc.dat', sum: 'dlc.dat.sha256sum', kind: 'geo', file: 'geosite.dat' },
  // Optional country rule files, used as ext:geosite_XX.dat / ext:geoip_XX.dat (same sources as 3x-ui).
  geoIr: { repo: 'Chocolate4U/Iran-v2ray-rules', kind: 'ext', optional: true, files: [['geosite.dat', 'geosite_IR.dat'], ['geoip.dat', 'geoip_IR.dat']] },
  geoRu: { repo: 'runetfreedom/russia-v2ray-rules-dat', kind: 'ext', optional: true, files: [['geosite.dat', 'geosite_RU.dat'], ['geoip.dat', 'geoip_RU.dat']] },
  geoCn: { repo: 'Loyalsoldier/v2ray-rules-dat', kind: 'ext', optional: true, files: [['geosite.dat', 'geosite_CN.dat']] },
};

// GitHub's API allows 60 requests an hour per address without an account, and many users share
// one address (mobile operators, the same VPN server). So versions and checksums are read from
// github.com itself, which has no such limit: the "latest release" redirect, the releases feed and
// the checksum files published next to the downloads. The API is only the fallback.
const SAFE_TAG = /^[\w.+-]{1,100}$/;
const sameRepo = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
function downloadUrl(repo, tag, name) {
  return `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
}
/** ".../owner/repo/releases/tag/v1.2.3" (where /releases/latest leads) → "v1.2.3", else ''. */
function tagFromReleaseUrl(url, repo) {
  const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/releases\/tag\/([^/?#]+)\/?$/.exec(String(url || ''));
  if (!m || !sameRepo(m[1], repo)) return '';
  let tag = '';
  try { tag = decodeURIComponent(m[2]); } catch { return ''; }
  return SAFE_TAG.test(tag) ? tag : '';
}
/** Tags in the releases feed (published releases and pre-releases; drafts are never in it). */
function tagsFromAtom(xml, repo) {
  const out = [];
  for (const m of String(xml || '').matchAll(/href="https:\/\/github\.com\/([^/"]+\/[^/"]+)\/releases\/tag\/([^"]+)"/g)) {
    if (!sameRepo(m[1], repo)) continue;
    let tag = '';
    try { tag = decodeURIComponent(m[2]); } catch { continue; }
    if (SAFE_TAG.test(tag) && !out.includes(tag)) out.push(tag);
  }
  return out;
}
/**
 * The SHA-256 of `assetName` in a published checksum file: "SHA2-256= <hex>" (Xray's .dgst),
 * "<hex>  <name>" lines (sha256sum, SHA256SUMS), or one bare hash. A list of several files must name
 * the file; '' when it is not there.
 */
function digestFromSumFile(text, assetName) {
  const s = String(text || '');
  const lines = s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const base = (n) => String(n).replace(/^\*/, '').split(/[\\/]/).pop();
  for (const l of lines) {
    const m = /^([0-9a-f]{64})\s+\*?(\S.*)$/i.exec(l);
    if (m && base(m[2]) === assetName) return m[1].toLowerCase();
  }
  const dgst = /SHA2?-256\s*=\s*([0-9a-f]{64})/i.exec(s);
  if (dgst) return dgst[1].toLowerCase();
  if (lines.length === 1) {
    const m = /^([0-9a-f]{64})(?:\s+\*?(\S.*))?$/i.exec(lines[0]);
    if (m && (!m[2] || base(m[2]) === assetName)) return m[1].toLowerCase();
  }
  return '';
}
/** An HTTP answer that means "GitHub's API limit for this address is used up". */
const rateLimited = (e) => /HTTP (403|429)/.test(String(e && e.message));

function bundledDir() {
  return app.isPackaged ? path.join(process.resourcesPath, 'cores') : path.join(__dirname, '..', 'resources', devCoresFolder());
}
function userCoresDir() { return path.join(app.getPath('userData'), 'cores'); }

let elevated = false;
/** Told once at start-up whether Best runs as administrator. */
function setElevated(v) { elevated = Boolean(v); }

/** Installed for all users under Program Files (folder writable by administrators only)? */
function protectedInstall() {
  if (!app.isPackaged) return false;
  if (fs.existsSync(path.join(path.dirname(process.execPath), 'portable'))) return false;
  const here = path.resolve(process.resourcesPath).toLowerCase();
  return [process.env.ProgramW6432, process.env.ProgramFiles, process.env['ProgramFiles(x86)']]
    .filter(Boolean).some((r) => here.startsWith(path.resolve(r).toLowerCase() + path.sep));
}
function protectedCoresDir() {
  // Program Files of this (64-bit) system, as the installer's $PROGRAMFILES64: a folder only
  // administrators can write to, outside the install folder that every app update replaces.
  const pf = process.env.ProgramW6432 || process.env.ProgramFiles || path.join(process.env.SystemDrive || 'C:', 'Program Files');
  return path.join(pf, 'Best Updater', 'cores');
}
/** Admin-only locations are used when elevated in a Program Files install. */
function adminOnly() { return elevated && protectedInstall(); }
/**
 * Working files of the cores (sing-box cache, mihomo config, app update download). When elevated in a
 * Program Files install they live there too, out of reach of programs running without admin rights.
 */
function runRoot() { return adminOnly() ? path.join(process.resourcesPath, 'run') : app.getPath('userData'); }
/** Where new core versions are written. */
function coreTargetDir() { return adminOnly() ? protectedCoresDir() : userCoresDir(); }
function stagingRoot() { return adminOnly() ? path.join(process.resourcesPath, 'update-staging') : path.join(app.getPath('userData'), 'update-staging'); }
const coreSub = (core) => (core === 'xray' ? 'xray' : core === 'mihomo' ? 'mihomo' : 'sing-box');
const exeName = (core) => platformExeName(core);
/** Updater id → core name. */
const coreOfId = (id) => (id === 'singbox' ? 'sing-box' : id);
/** Is the optional mihomo core installed? */
function mihomoInstalled() { return fs.existsSync(coreExe('mihomo')); }
/**
 * mihomo installed only in the user's folder while Best runs as administrator: it is there but not
 * used (a core in a folder any program can change never runs elevated), so it must be installed
 * again from Updates — then it goes to Best Updater\cores and works in both modes.
 */
function mihomoUserOnly() {
  return adminOnly() && !mihomoInstalled() && fs.existsSync(path.join(userCoresDir(), coreSub('mihomo'), exeName('mihomo')));
}
function userGeoDir() { return path.join(app.getPath('userData'), 'geo'); }

/** One file as it is now: path, change time and size ('' when it is not there). */
function fileKey(p) {
  try { const s = fs.statSync(p); return `${p}|${s.mtimeMs}|${s.size}`; } catch { return ''; }
}
/** Downloaded copies (fileKey) that are not newer than the bundled core: see Updater.skipOldCopies. */
const oldCopies = new Set();

function bundledExe(core) { return path.join(bundledDir(), coreSub(core), exeName(core)); }

/** Path of the core executable that will be used (a newer downloaded copy wins over the bundled one). */
function coreExe(core) {
  const name = path.join(coreSub(core), exeName(core));
  const bundled = bundledExe(core);
  const usable = (p) => { const k = fileKey(p); return Boolean(k) && !oldCopies.has(k); };
  if (adminOnly()) {
    const p = path.join(protectedCoresDir(), name);
    return usable(p) ? p : bundled;
  }
  // Normal runs: the most recently installed update, wherever it was installed.
  const found = [userCoresDir(), ...(protectedInstall() ? [protectedCoresDir()] : [])]
    .map((d) => path.join(d, name)).filter(usable);
  if (!found.length) return bundled;
  return found.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
}

/** Every place a core of ours can run from (for cleaning up after a crash). */
function allCoreExes() {
  const out = [];
  for (const d of [bundledDir(), userCoresDir(), ...(app.isPackaged ? [protectedCoresDir()] : [])]) {
    for (const core of ['xray', 'sing-box', 'mihomo']) {
      const file = exeName(core);
      out.push(path.join(d, core, file), path.join(d, `${core}.prev`, file));
    }
  }
  return out;
}

/**
 * Put new files into `destDir`, moving the current ones to `<destDir>.prev`. Windows allows moving a
 * running executable, so a core that is still running (TUN) keeps working from its new place.
 */
function swapFiles(destDir, files) {
  const prevDir = `${destDir}.prev`;
  try { fs.rmSync(prevDir, { recursive: true, force: true }); } catch {
    // An older copy there is still running: park it under another name (cleaned up at start-up).
    fs.renameSync(prevDir, `${destDir}.old-${Date.now()}`);
  }
  fs.mkdirSync(prevDir, { recursive: true });
  fs.mkdirSync(destDir, { recursive: true });
  for (const name of fs.readdirSync(destDir)) fs.renameSync(path.join(destDir, name), path.join(prevDir, name));
  for (const [name, src] of files) {
    fs.copyFileSync(src, path.join(destDir, name));
    if (process.platform !== 'win32') fs.chmodSync(path.join(destDir, name), 0o755); // a program must stay runnable
  }
}

/** Remove parked copies left by earlier updates (best effort; a running one is skipped). */
function cleanupOldCores() {
  for (const root of [userCoresDir(), ...(adminOnly() ? [protectedCoresDir()] : [])]) {
    let names = [];
    try { names = fs.readdirSync(root); } catch { continue; }
    for (const n of names) {
      if (/\.old-\d+$/.test(n)) { try { fs.rmSync(path.join(root, n), { recursive: true, force: true }); } catch { /* still running */ } }
    }
  }
}

/** Folder Xray reads geoip.dat / geosite.dat from. */
function geoDir() {
  const d = userGeoDir();
  return fs.existsSync(path.join(d, 'geoip.dat')) && fs.existsSync(path.join(d, 'geosite.dat')) ? d : path.join(bundledDir(), 'xray');
}

/** Optional country rule files present (Iran / Russia / China)? */
function extInstalled(id) {
  const c = COMPONENTS[id];
  return Boolean(c && c.kind === 'ext' && c.files.every(([, t]) => fs.existsSync(path.join(userGeoDir(), t))));
}

/** Core file (fileKey) → its version: see versionOf. */
const versionCache = new Map();

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

function run(file, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout: 120000, ...opts }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).slice(0, 300))) : resolve(String(stdout))));
  });
}

class Updater extends EventEmitter {
  constructor({ getProxyPort, beforeSwap, afterSwap, log }) {
    super();
    this.getProxyPort = getProxyPort; // () => http port of the running core, or 0
    this.beforeSwap = beforeSwap; // async (component) => wasRunning
    this.afterSwap = afterSwap; // async (component, wasRunning) => void
    this.log = log;
    this.state = { checkedAt: 0, checking: false, items: {} };
    for (const [k, c] of Object.entries(COMPONENTS)) this.state.items[k] = { current: '', latest: '', available: false, busy: false, progress: 0, error: '', custom: false, optional: Boolean(c.optional), list: c.kind !== 'core', due: false, late: false, installed: !c.optional };
    this.meta = this.readMeta();
    this.aborts = new Map(); // id → AbortController while its download runs
    // While checking (quickly): text requests wait 8 s per route instead of 20, and once the tunnel
    // failed but the direct route answered, the rest of the check goes direct at once.
    this.quickDepth = 0;
    this.skipTunnel = false;
    this.sessionRules = {};
  }

  get textTimeout() { return this.quickDepth > 0 ? 8000 : 20000; }

  /** Run `fn` as a check: short waits, and no second wait for a tunnel that does not answer. */
  async quickly(fn) {
    this.quickDepth++;
    try { return await fn(); } finally {
      this.quickDepth--;
      if (!this.quickDepth) this.skipTunnel = false;
    }
  }

  /**
   * One session per route (through the tunnel / direct), each set up once: requests running at the
   * same time (a check asks for several components together) never switch each other's proxy.
   */
  async routeSession(rules) {
    const name = rules ? 'best-updates-tunnel' : 'best-updates';
    const ses = session.fromPartition(name);
    const want = rules || 'direct';
    if (this.sessionRules[name] !== want) {
      await ses.setProxy(rules ? { proxyRules: rules } : { mode: 'direct' });
      this.sessionRules[name] = want;
    }
    return ses;
  }

  /** The routes to try, tunnel first when it is up (GitHub is often blocked), then direct. */
  routes() {
    const port = this.getProxyPort();
    return port && !this.skipTunnel ? [`http=127.0.0.1:${port};https=127.0.0.1:${port}`, null] : [null];
  }

  /** The tunnel failed but the direct route answered: remember it for the rest of a running check. */
  noteRoute(rules, ok) {
    if (ok && !rules && this.quickDepth > 0 && this.getProxyPort()) this.skipTunnel = true;
  }

  /** Stop a running download. Nothing is replaced: files are only swapped after a full, verified download. */
  cancel(id) {
    const c = this.aborts.get(id);
    if (!c) return false;
    c.abort();
    return true;
  }

  metaFile() { return path.join(app.getPath('userData'), 'updates.json'); }
  readMeta() { try { return JSON.parse(fs.readFileSync(this.metaFile(), 'utf8')); } catch { return {}; } }
  writeMeta() { fs.writeFileSync(this.metaFile(), JSON.stringify(this.meta, null, 2)); }

  set(id, patch) {
    const before = this.state.items[id] || {};
    this.state.items[id] = { ...before, ...patch };
    // A download reports progress many times a second: that alone only moves the bar (see main.js),
    // a full state update would rebuild the whole window each time and swallow clicks and scrolling.
    const keys = Object.keys(patch);
    if (keys.length === 1 && keys[0] === 'progress') {
      if (before.progress !== patch.progress) this.emit('progress', id, patch.progress);
      return;
    }
    this.emit('state', this.state);
  }

  /** `maxBytes` / `timeoutMs`: limits for one download (Best's own update is larger than a core). */
  /** `head`: only follow the redirects and return the final address (no body). */
  async fetch(url, opts = {}) {
    if (!opts.binary) return this.fetchOnce(url, opts);
    // A download that breaks half-way (the tunnel was switched to another server, connected or
    // disconnected while it ran) starts again with the routes of that moment, up to twice.
    for (let round = 0; ; round++) {
      const port = this.getProxyPort();
      const seen = { bytes: 0 };
      try {
        return await this.fetchOnce(url, { ...opts, seen });
      } catch (e) {
        const msg = String(e.message || e);
        const again = round < 2 && msg !== 'CANCELLED' && !/too large|^HTTP 4/.test(msg) && (seen.bytes > 0 || this.getProxyPort() !== port);
        if (!again) throw e;
        if (this.log) this.log(`download of ${url.split('/').pop()} interrupted (${msg.slice(0, 120)}); starting it again`);
        await new Promise((r) => setTimeout(r, 1500));
        if (opts.signal && opts.signal.aborted) throw new Error('CANCELLED');
      }
    }
  }

  async fetchOnce(url, { binary = false, head = false, onProgress, maxBytes = MAX_DOWNLOAD, timeoutMs = 600000, signal = null, seen = null } = {}) {
    const attempts = this.routes();
    let lastErr;
    for (const rules of attempts) {
      try {
        const ses = await this.routeSession(rules);
        const api = url.startsWith('https://api.github.com/');
        const res = await ses.fetch(url, {
          method: head ? 'HEAD' : 'GET',
          headers: { 'User-Agent': `Best/${app.getVersion()}`, Accept: binary ? 'application/octet-stream' : api ? 'application/vnd.github+json' : '*/*' },
          redirect: 'follow', credentials: 'omit', cache: 'no-store',
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(binary ? timeoutMs : this.textTimeout)]) : AbortSignal.timeout(binary ? timeoutMs : this.textTimeout),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        if (attempts.length > 1) this.noteRoute(rules, true);
        if (head) return res.url;
        if (!binary) return await res.text();
        const total = Number(res.headers.get('content-length')) || 0;
        if (total > maxBytes) throw new Error('file too large');
        const reader = res.body.getReader();
        const chunks = [];
        let size = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (seen) seen.bytes = size;
          if (signal && signal.aborted) { reader.cancel().catch(() => {}); throw new Error('CANCELLED'); }
          if (size > maxBytes) { reader.cancel(); throw new Error('file too large'); }
          chunks.push(Buffer.from(value));
          if (onProgress && total) onProgress(size / total);
        }
        return Buffer.concat(chunks);
      } catch (e) {
        if (signal && signal.aborted) throw new Error('CANCELLED'); // do not retry the direct route
        lastErr = e;
      }
    }
    throw lastErr;
  }

  /**
   * Where `url` redirects to, without following it ('' when it does not redirect). Electron's fetch
   * does not tell the final address, so this uses net.request; tunnel first, then direct, like fetch.
   */
  async redirectTarget(url) {
    const attempts = this.routes();
    let lastErr;
    for (const rules of attempts) {
      try {
        const ses = await this.routeSession(rules);
        const target = await new Promise((resolve, reject) => {
          const req = net.request({ url, method: 'HEAD', session: ses, redirect: 'manual', credentials: 'omit', useSessionCookies: false });
          const timer = setTimeout(() => { req.abort(); reject(new Error('timed out')); }, this.textTimeout);
          const done = (fn) => (v) => { clearTimeout(timer); fn(v); };
          req.setHeader('User-Agent', `Best/${app.getVersion()}`);
          req.on('redirect', (status, method, to) => { done(resolve)(String(to || '')); req.abort(); });
          req.on('response', (res) => { res.on('data', () => {}); res.on('error', () => {}); (res.statusCode < 400 ? done(resolve) : done(reject))(res.statusCode < 400 ? '' : new Error(`HTTP ${res.statusCode}`)); });
          req.on('error', done(reject));
          req.end();
        });
        if (attempts.length > 1) this.noteRoute(rules, true);
        return target;
      } catch (e) { lastErr = e; }
    }
    throw lastErr;
  }

  /** Tag of the latest release: github.com's own redirect (no API limit), else the API. */
  async latestTag(repo) {
    try {
      const tag = tagFromReleaseUrl(await this.redirectTarget(`https://github.com/${repo}/releases/latest`), repo);
      if (tag) return tag;
    } catch { /* the API below */ }
    return (await this.latestRelease(repo)).tag_name;
  }

  /** Tags of the recent published releases and pre-releases: the feed (no API limit), else the API. */
  async releaseTags(repo) {
    try {
      const tags = tagsFromAtom(await this.fetch(`https://github.com/${repo}/releases.atom`), repo);
      if (tags.length) return tags;
    } catch { /* the API below */ }
    return (await this.releases(repo)).filter((r) => r && !r.draft).map((r) => r.tag_name);
  }

  /** SHA-256 of `assetName` from a checksum file published in that release ('' when none). */
  async publishedDigest(repo, tag, sumName, assetName) {
    try { return digestFromSumFile(await this.fetch(downloadUrl(repo, tag, sumName)), assetName); } catch { return ''; }
  }

  /**
   * The latest release for an install: the API's answer when it gives one; when its limit is used up,
   * the tag from github.com with no asset list (then only published checksum files are trusted).
   */
  async releaseInfo(repo) {
    try { return await this.latestRelease(repo); } catch (e) {
      if (!rateLimited(e)) throw e;
      return { tag_name: await this.latestTag(repo), assets: null, repo, limited: true };
    }
  }

  /** One release by its tag (API; also pre-releases, never drafts). */
  async releaseByTag(repo, tag) {
    const json = JSON.parse(await this.fetch(`https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`));
    if (!json || typeof json.tag_name !== 'string') throw new Error('bad release data');
    return json;
  }

  /** The most recent releases and pre-releases (newest first), for the test-version channel. */
  async releases(repo) {
    const json = JSON.parse(await this.fetch(`https://api.github.com/repos/${repo}/releases?per_page=20`));
    if (!Array.isArray(json)) throw new Error('bad release data');
    return json;
  }

  async latestRelease(repo) {
    const json = JSON.parse(await this.fetch(`https://api.github.com/repos/${repo}/releases/latest`));
    if (!json || typeof json.tag_name !== 'string') throw new Error('bad release data');
    return json;
  }

  async currentVersion(id) {
    const c = COMPONENTS[id];
    if (c.kind === 'core') {
      if (id === 'mihomo' && !mihomoInstalled()) return '';
      return this.versionOf(id, coreExe(coreOfId(id)));
    }
    return (this.meta[id] && this.meta[id].tag) || '';
  }

  /** The version a core program reports ('' when it does not run). */
  async versionOf(id, exe, opts) {
    // Starting a program blocks Best for a moment on Windows: the same file is asked only once.
    const key = fileKey(exe);
    if (key && versionCache.has(key)) return versionCache.get(key);
    const out = await run(exe, [id === 'mihomo' ? '-v' : 'version'], opts).catch(() => '');
    const v = (id === 'xray' ? /Xray ([\d.]+)/ : id === 'mihomo' ? /v(\d+\.\d+\.\d+)/ : /version ([\d.]+)/).exec(out)?.[1] || '';
    if (key && v) versionCache.set(key, v);
    return v;
  }

  /**
   * At start-up: a core downloaded earlier from Updates is used only while it is newer than the
   * one that came with Best. After an app update brings the same or a newer core, the old copy is
   * left where it is but no longer used (it kept winning over the newer bundled core before).
   */
  async skipOldCopies() {
    for (const id of ['xray', 'singbox']) {
      const core = coreOfId(id);
      while (this.isCustom(id)) {
        const copy = coreExe(core);
        const [have, own] = await Promise.all([copy, bundledExe(core)].map((p) => this.versionOf(id, p, { timeout: 8000 })));
        if (!have || !own || compareVersions(have, own) > 0) break;
        oldCopies.add(fileKey(copy));
        this.log(`${core}: the downloaded ${have} is not newer than the ${own} that came with Best, which is used now`);
      }
    }
  }

  /** Check all components. Returns the list of ids with an update available. */
  async check() {
    if (this.state.checking) return [];
    this.state.checking = true;
    this.emit('state', this.state);
    // Three components at a time, and short waits (quickly): with a tunnel that does not answer (a
    // blocked server) the old one-by-one check with 20-second waits took over two minutes.
    const ids = Object.keys(COMPONENTS);
    const found = new Set();
    const one = async (id) => {
      const c = COMPONENTS[id];
      this.set(id, { checking: true }); // its row shows that it is being checked right now
      try {
        // No API request here (see latestTag): checking costs nothing of GitHub's hourly limit.
        const tag = await this.latestTag(c.repo);
        const current = await this.currentVersion(id);
        let available;
        if (c.kind === 'core') {
          if (c.optional) this.set(id, { installed: Boolean(current) });
          available = Boolean(current) && tag.replace(/^v/, '') !== current;
        } else if (c.kind === 'ext') {
          const installed = extInstalled(id);
          this.set(id, { installed });
          available = installed && current !== tag;
        } else {
          // Geo files have no version inside; compare the active file's hash with the published one.
          let digest = await this.publishedDigest(c.repo, tag, c.sum, c.asset(tag));
          if (!digest) {
            const rel = await this.latestRelease(c.repo);
            const asset = rel.assets.find((a) => a.name === c.asset(rel.tag_name));
            digest = (asset && /^sha256:([0-9a-f]{64})$/.exec(asset.digest || '')?.[1]) || '';
          }
          const localHash = await sha256File(path.join(geoDir(), c.file)).catch(() => '');
          available = Boolean(digest) && digest !== localHash;
        }
        this.set(id, { checking: false, current: current || (c.kind === 'geo' ? 'bundled' : ''), latest: tag, available, error: '', custom: c.kind === 'ext' ? false : this.isCustom(id), ...(c.kind === 'core' ? {} : listAge(current || 'bundled', tag)) });
        if (available) found.add(id);
      } catch (e) {
        this.set(id, { checking: false, error: String(e.message || e).slice(0, 200) });
      }
    };
    let next = 0;
    await this.quickly(() => Promise.all(Array.from({ length: 3 }, async () => { while (next < ids.length) await one(ids[next++]); })));
    this.state.checking = false;
    this.state.checkedAt = Date.now();
    this.emit('state', this.state);
    return ids.filter((id) => found.has(id));
  }

  isCustom(id) {
    if (id === 'mihomo') return false;
    if (id === 'xray' || id === 'singbox') return !coreExe(coreOfId(id)).startsWith(bundledDir() + path.sep);
    return Boolean(this.meta[id]);
  }

  async expectedDigest(rel, assetName, sumName) {
    if (!rel.assets) {
      // API limit used up: the fixed download address, and only a checksum file published in the
      // release (Xray: .dgst, geo files: .sha256sum). sing-box and mihomo publish none: try later.
      const asset = { name: assetName, browser_download_url: downloadUrl(rel.repo, rel.tag_name, assetName) };
      for (const sum of [...new Set([sumName, `${assetName}.dgst`, `${assetName}.sha256sum`].filter(Boolean))]) {
        const digest = await this.publishedDigest(rel.repo, rel.tag_name, sum, assetName);
        if (digest) return { asset, digest };
      }
      throw new Error('GITHUB_LIMIT');
    }
    const asset = rel.assets.find((a) => a.name === assetName);
    if (!asset) throw new Error(`release has no ${assetName}`);
    const m = /^sha256:([0-9a-f]{64})$/.exec(asset.digest || '');
    if (m) return { asset, digest: m[1] };
    // Older releases: use the checksum file published next to the asset.
    const sumAsset = rel.assets.find((a) => a.name === (sumName || `${assetName}.dgst`));
    if (!sumAsset) throw new Error('no published checksum');
    const text = await this.fetch(sumAsset.browser_download_url);
    const d = /(?:SHA2?-256\s*=\s*|^)([0-9a-f]{64})/im.exec(text);
    if (!d) throw new Error('checksum file unreadable');
    return { asset, digest: d[1].toLowerCase() };
  }

  /**
   * quiet: a rule list Best renews by itself. Nothing is shown and the connection is not touched:
   * the running core has read its lists already, the new ones count from the next connection on.
   */
  async apply(id, { quiet = false } = {}) {
    const c = COMPONENTS[id];
    if (!c || this.state.items[id].busy || this.aborts.has(id) || (quiet && c.kind === 'core')) return false;
    const show = (patch) => { if (!quiet) this.set(id, patch); };
    show({ busy: true, progress: 0, error: '' });
    const staging = path.join(stagingRoot(), `${id}-${Date.now()}`);
    let wasRunning = false;
    const ctrl = new AbortController();
    this.aborts.set(id, ctrl);
    const signal = ctrl.signal;
    try {
      const rel = await this.releaseInfo(c.repo);
      if (c.kind === 'ext') {
        const got = [];
        for (let i = 0; i < c.files.length; i++) {
          const [assetName, target] = c.files[i];
          const { asset, digest } = await this.expectedDigest(rel, assetName);
          const data = await this.fetch(asset.browser_download_url, { binary: true, signal, onProgress: (p) => show({ progress: Math.round(((i + p) / c.files.length) * 90) }) });
          const hash = crypto.createHash('sha256').update(data).digest('hex');
          if (hash !== digest) throw new Error('CHECKSUM_MISMATCH');
          got.push([target, data]);
        }
        this.log(`update ${id}: ${rel.tag_name} verified`);
        this.aborts.delete(id); // from here on files are replaced: no cancelling half-way
        const dir = userGeoDir();
        fs.mkdirSync(dir, { recursive: true });
        const active = geoDir();
        for (const f of ['geoip.dat', 'geosite.dat']) if (!fs.existsSync(path.join(dir, f))) fs.copyFileSync(path.join(active, f), path.join(dir, f));
        if (!quiet) wasRunning = await this.beforeSwap(id);
        for (const [target, data] of got) { fs.writeFileSync(path.join(dir, `${target}.new`), data); fs.renameSync(path.join(dir, `${target}.new`), path.join(dir, target)); }
        this.meta[id] = { tag: rel.tag_name, at: Date.now() };
        this.writeMeta();
        this.set(id, { progress: 100, busy: false, available: false, installed: true, current: rel.tag_name, latest: rel.tag_name });
        return true;
      }
      const { asset, digest } = await this.expectedDigest(rel, c.asset(rel.tag_name), c.sum);
      const data = await this.fetch(asset.browser_download_url, { binary: true, signal, onProgress: (p) => show({ progress: Math.round(p * 90) }) });
      this.aborts.delete(id); // from here on files are replaced: no cancelling half-way
      const hash = crypto.createHash('sha256').update(data).digest('hex');
      if (hash !== digest) throw new Error('CHECKSUM_MISMATCH');
      this.log(`update ${id}: ${asset.name} ${rel.tag_name} verified (sha256 ${hash.slice(0, 12)}…)`);
      fs.mkdirSync(staging, { recursive: true });

      if (c.kind === 'core') {
        const { format } = coreAsset(id, rel.tag_name);
        const out = path.join(staging, 'x');
        fs.mkdirSync(out);
        const want = coreFiles(id);
        if (format === 'gz') {
          // mihomo for macOS: one gzip-compressed program, no archive around it.
          fs.writeFileSync(path.join(out, want[0]), zlib.gunzipSync(data, { maxOutputLength: MAX_DOWNLOAD }));
        } else {
          const pkg = path.join(staging, format === 'tgz' ? 'pkg.tar.gz' : 'pkg.zip');
          fs.writeFileSync(pkg, data);
          await run(TAR, ['-xf', pkg, '-C', out]);
        }
        const found = {};
        const walk = (dir) => {
          for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) walk(p);
            else if (!e.isFile()) continue; // a link in a package is never followed
            else if (want.includes(e.name)) found[e.name] = p;
            else if (id === 'mihomo' && process.platform === 'win32' && /^mihomo[\w.-]*\.exe$/i.test(e.name)) found['mihomo.exe'] = p; // released as mihomo-windows-amd64-….exe
          }
        };
        walk(out);
        if (!found[want[0]]) throw new Error('executable missing in package');
        if (process.platform !== 'win32') fs.chmodSync(found[want[0]], 0o755);
        // Run the new core once before using it.
        const ver = await run(found[want[0]], [id === 'mihomo' ? '-v' : 'version']);
        if (!/Xray|sing-box|Mihomo/i.test(ver)) throw new Error('new core did not start');
        this.set(id, { progress: 95 });
        wasRunning = await this.beforeSwap(id);
        swapFiles(path.join(coreTargetDir(), coreSub(coreOfId(id))), want.filter((n) => found[n]).map((n) => [n, found[n]]));
      } else {
        // Xray needs both geo files in one folder: seed the user folder from the active copies first.
        const dir = userGeoDir();
        fs.mkdirSync(dir, { recursive: true });
        const active = geoDir();
        for (const f of ['geoip.dat', 'geosite.dat']) {
          if (!fs.existsSync(path.join(dir, f))) fs.copyFileSync(path.join(active, f), path.join(dir, f));
        }
        if (!quiet) wasRunning = await this.beforeSwap(id);
        const tmp = path.join(dir, `${c.file}.new`);
        fs.writeFileSync(tmp, data);
        fs.renameSync(tmp, path.join(dir, c.file));
        this.meta[id] = { tag: rel.tag_name, sha256: hash, at: Date.now() };
        this.writeMeta();
      }
      this.set(id, { progress: 100, busy: false, available: false, current: c.kind === 'core' ? rel.tag_name.replace(/^v/, '') : rel.tag_name, latest: rel.tag_name, custom: id !== 'mihomo', ...(c.optional ? { installed: true } : {}) });
      return true;
    } catch (e) {
      if (signal.aborted) {
        this.log(`update ${id}: cancelled`);
        show({ busy: false, progress: 0, error: '' });
        return false;
      }
      const msg = String(e.message || e).slice(0, 200);
      this.log(`update ${id} failed: ${msg}`);
      show({ busy: false, progress: 0, error: msg });
      throw new Error(msg);
    } finally {
      this.aborts.delete(id);
      fs.rmSync(staging, { recursive: true, force: true });
      await this.afterSwap(id, wasRunning).catch(() => {});
    }
  }

  /** Go back to the copy that ships with Best. */
  async reset(id) {
    const wasRunning = await this.beforeSwap(id);
    try {
      if (COMPONENTS[id] && COMPONENTS[id].kind === 'ext') {
        for (const [, target] of COMPONENTS[id].files) fs.rmSync(path.join(userGeoDir(), target), { force: true });
        delete this.meta[id];
        this.writeMeta();
        this.set(id, { installed: false, available: false, current: '' });
        return true;
      }
      if (id === 'xray' || id === 'singbox' || id === 'mihomo') {
        const destDir = path.join(coreTargetDir(), coreSub(coreOfId(id)));
        if (fs.existsSync(destDir)) {
          swapFiles(destDir, []); // the update moves aside (kept as .prev)
          try { fs.rmdirSync(destDir); } catch { /* not empty */ }
        }
      } else {
        const dir = userGeoDir();
        if (fs.existsSync(dir)) {
          const backup = `${dir}.prev`;
          fs.rmSync(backup, { recursive: true, force: true });
          fs.renameSync(dir, backup);
        }
        delete this.meta.geoip;
        delete this.meta.geosite;
        this.writeMeta();
      }
    } finally {
      await this.afterSwap(id, wasRunning);
    }
    if (id === 'mihomo') { this.set(id, { installed: false, current: '', available: false }); return true; }
    const current = await this.currentVersion(id);
    this.set(id, { current: current || 'bundled', custom: false, available: Boolean(this.state.items[id].latest) && (this.state.items[id].latest.replace(/^v/, '') !== current) });
    return true;
  }
}

module.exports = { tagFromReleaseUrl, tagsFromAtom, digestFromSumFile, downloadUrl, mihomoInstalled, mihomoUserOnly, Updater, coreExe, geoDir, extInstalled, COMPONENTS, setElevated, allCoreExes, cleanupOldCores, protectedInstall, adminOnly, runRoot };
