'use strict';
// Every check before a release, in one command, with one summary at the end:
//   unit and fuzz tests · configs of sample servers checked by the real Xray and sing-box ·
//   interface tests (the development app, throw-away data, the system proxy untouched)
// Usage:
//   npm run check                  all local checks
//   npm run check -- --quick       without the interface tests (~1 minute instead of ~10)
//   npm run check -- --mac         also the macOS tests on GitHub's Macs (Apple Silicon and Intel),
//                                  started first so they run while the local checks do; they test
//                                  main as pushed, so the code here must be on main and pushed
// A failed step does not stop the others (one run shows everything); the exit code is 1 if any failed.

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPO = 'Mo7amadd/Best';
const args = new Set(process.argv.slice(2));
const quick = args.has('--quick');
const mac = args.has('--mac');

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const coresHere = fs.existsSync(path.join(ROOT, 'resources', 'cores', 'xray', process.platform === 'win32' ? 'xray.exe' : 'xray'));

const steps = [
  { name: 'unit and fuzz tests', cmd: npmCmd, args: ['test'] },
  coresHere
    ? { name: 'sample configs with the real cores', cmd: process.execPath, args: ['scripts/validate-configs.js'] }
    : { name: 'sample configs with the real cores', skip: 'the cores are not in resources\\cores' },
  quick ? { name: 'interface tests', skip: '--quick' } : { name: 'interface tests', cmd: npmCmd, args: ['run', 'test:ui'], before: otherBest },
];

/**
 * Another Best (installed or portable) can take the window focus: the interface tests still pass
 * with it open (44/44 on 2026-12-16), but a focus check may fail now and then. Only a note, since
 * the tunnel this computer uses may run through it. Returns the note, or ''.
 */
function otherBest() {
  const open = process.platform === 'win32'
    ? /"Best\.exe"/i.test(spawnSync('tasklist', ['/FI', 'IMAGENAME eq Best.exe', '/NH', '/FO', 'CSV'], { encoding: 'utf8' }).stdout || '')
    : spawnSync('pgrep', ['-x', 'Best']).status === 0;
  return open ? 'another Best is open (installed or portable): a failed window-focus check may come from it, not from the code' : '';
}

/** Runs a step with its output shown as it comes; resolves to { ok, seconds, tail }. */
function runStep(step) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const tail = [];
    // npm is a .cmd script on Windows and needs a shell; node itself must not get one (a space in its path)
    const child = spawn(step.cmd, step.args, { cwd: ROOT, shell: process.platform === 'win32' && step.cmd === npmCmd, env: process.env });
    const keep = (buf) => {
      process.stdout.write(buf);
      for (const line of String(buf).split(/\r?\n/)) if (line.trim()) { tail.push(line); if (tail.length > 6) tail.shift(); }
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('close', (code) => resolve({ ok: code === 0, seconds: Math.round((Date.now() - t0) / 1000), tail }));
  });
}

const gh = (...a) => spawnSync('gh', a, { cwd: ROOT, encoding: 'utf8' });
const git = (...a) => spawnSync('git', a, { cwd: ROOT, encoding: 'utf8' }).stdout.trim();

/**
 * Starts mac.yml on main as it is on GitHub (the Macs can only test pushed code). Work here happens
 * on a local branch, so this checks first that the code here (the Android app aside) is what main
 * on GitHub has: else the Macs would test something else. Returns the run id or an error text.
 */
function startMac() {
  spawnSync('git', ['fetch', '-q', 'origin', 'main'], { cwd: ROOT });
  const sha = git('rev-parse', 'origin/main');
  if (!/^[0-9a-f]{40}$/.test(sha)) return { error: 'main is not on GitHub' };
  const diff = spawnSync('git', ['diff', '--quiet', 'origin/main', '--', '.', ':!android'], { cwd: ROOT });
  if (diff.status !== 0) return { error: 'the code here differs from main on GitHub (put it on main and push first, or the Macs test something else)' };
  const since = new Date(Date.now() - 5000).toISOString();
  const r = gh('workflow', 'run', 'mac.yml', '--repo', REPO, '--ref', 'main', '-f', 'intel=true', '-f', 'apple_silicon=true');
  if (r.status !== 0) return { error: `could not start the macOS tests: ${(r.stderr || '').trim()}` };
  for (let i = 0; i < 20; i++) {
    spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 3000)']);
    const list = gh('run', 'list', '--repo', REPO, '--workflow', 'mac.yml', '--branch', 'main', '--event', 'workflow_dispatch', '--limit', '5', '--json', 'databaseId,createdAt,headSha');
    try {
      const run = JSON.parse(list.stdout).find((x) => x.createdAt >= since && x.headSha === sha);
      if (run) return { id: run.databaseId };
    } catch { /* not listed yet */ }
  }
  return { error: 'the macOS run was started but not found' };
}

function waitMac(id) {
  const t0 = Date.now();
  for (;;) {
    const r = gh('run', 'view', String(id), '--repo', REPO, '--json', 'status,conclusion,jobs');
    try {
      const v = JSON.parse(r.stdout);
      if (v.status === 'completed') {
        const jobs = (v.jobs || []).map((j) => `${j.name}: ${j.conclusion}`).join(', ');
        return { ok: v.conclusion === 'success', seconds: Math.round((Date.now() - t0) / 1000), tail: [jobs, `https://github.com/${REPO}/actions/runs/${id}`] };
      }
    } catch { /* network: ask again */ }
    spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 30000)']);
  }
}

(async () => {
  const results = [];
  let macRun = null;
  if (mac) {
    macRun = startMac();
    console.log(macRun.error ? `\n!! macOS tests: ${macRun.error}\n` : `\n== macOS tests started on GitHub (run ${macRun.id}); they finish while the local checks run\n`);
  }
  for (const step of steps) {
    if (step.skip) { results.push({ name: step.name, skipped: step.skip }); continue; }
    const note = step.before && step.before();
    if (note) console.log(`\n!! ${step.name}: ${note}`);
    console.log(`\n== ${step.name}\n`);
    const r = await runStep(step);
    if (note && !r.ok) r.tail.push(note);
    results.push({ name: step.name, ...r });
  }
  if (mac) {
    if (macRun.error) results.push({ name: 'macOS tests (GitHub)', ok: false, seconds: 0, tail: [macRun.error] });
    else { console.log('\n== waiting for the macOS tests on GitHub\n'); results.push({ name: 'macOS tests (GitHub)', ...waitMac(macRun.id) }); }
  }

  console.log('\n================ summary ================');
  for (const r of results) {
    if (r.skipped) { console.log(`  -  ${r.name}: skipped (${r.skipped})`); continue; }
    console.log(`  ${r.ok ? '✔' : '✖'}  ${r.name} (${r.seconds} s)`);
    if (!r.ok) for (const line of r.tail) console.log(`       ${line}`);
  }
  const failed = results.filter((r) => !r.skipped && !r.ok).length;
  console.log(failed ? `\n${failed} check(s) failed: no release from this commit.` : '\nAll checks passed.');
  process.exit(failed ? 1 : 0);
})();
