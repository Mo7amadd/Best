// The server in use has stopped answering (the service noticed): find another one that works. The
// other servers of the same subscription are measured, the likeliest first, and the lost one with
// them: if it answers there, only the connection is stuck and Best stays with it. When and how
// often to look, and the move itself, are the service's (Switcher.kt).

import { call } from './bridge.js';
import { openQuestions } from './ovpn.js';
import { serverIps, sessionFor } from './session.js';

const Core = globalThis.BestCore;

const WAVE = 24; // servers measured at a time
const WAVES = 4; // … before giving up for now
const GRACE_MS = 1200; // after the first answer, for a quicker server to show up
const REACH_MS = 3000;

/** Servers Best may move to from `current` on its own, the likeliest first. `left`: ids it has just left. */
export function candidates(servers, current, delays = {}, left = []) {
  const others = servers
    .filter((s) => s.id !== current.id && (s.subId || '') === (current.subId || '') && s.protocol !== 'group')
    .filter((s) => !Core.xray.isInsecure(s) && !openQuestions(s));
  const fresh = others.filter((s) => !left.includes(s.id));
  const rank = (s) => { const d = delays[s.id]; return typeof d === 'number' ? d : d === 'fail' ? 1e7 : 1e6; }; // measured, never measured, failed
  return (fresh.length ? fresh : others).sort((a, b) => rank(a) - rank(b));
}

/** Delay through one server in ms, or -1. */
async function measure(s, env) {
  try {
    const timeout = env.settings.testTimeout;
    if (Core.android.plainTcp(s, env.subs)) {
      const r = await call('net.tcping', { host: s.address, port: Number(s.port), timeout: Math.min(REACH_MS, timeout) });
      if (r.ms < 0 && r.error !== 'name not found') return -1;
    }
    const built = Core.android.buildTestConfig(s, env.settings, await serverIps(s, env), { servers: env.servers, subs: env.subs });
    const r = await call('core.delay', { config: JSON.stringify(built.config), core: built.core, url: env.settings.testUrl, timeout });
    return r && r.ms > 0 ? r.ms : -1;
  } catch { return -1; }
}

/** Measures one lot; done shortly after the first answer, without waiting for the dead ones. */
function wave(list, test, grace) {
  const found = [];
  return new Promise((resolve) => {
    let timer = 0;
    const done = () => { clearTimeout(timer); resolve(found.slice()); };
    Promise.all(list.map(async (s) => {
      const ms = await test(s);
      if (ms < 0) return;
      found.push({ s, ms });
      if (!timer) timer = setTimeout(done, grace);
    })).then(done);
  });
}

/** 'alive' when the server in use answers too, or the servers that do, the quickest first. */
export async function search(current, others, test, grace = GRACE_MS) {
  // A second OpenVPN connection with the same account can end the first one.
  const own = current.protocol === 'openvpn' ? [] : [current];
  for (let i = 0; i < WAVES && i * WAVE < Math.max(1, others.length); i++) {
    const found = await wave([...own, ...others.slice(i * WAVE, (i + 1) * WAVE)], test, grace);
    if (found.some((x) => x.s.id === current.id)) return 'alive';
    if (found.length) return found.sort((a, b) => a.ms - b.ms).map((x) => x.s);
  }
  return [];
}

/**
 * One look, as the service asks: `task` = { run, from, left }. Tells it the result; resolves with
 * { result, from, to } where `to` is the server Best moved to. `note(from, to)`: the text of the
 * notification ('' for none). `ipv6`: "IPv6 through the VPN" for the new connection.
 */
export async function look(task, env, { delays = {}, note, ipv6 }) {
  const from = env.servers.find((s) => s.id === task.from);
  let result = 'none';
  let to = null;
  let session = null;
  if (from && env.settings.autoSwitch) { // it may have been switched off since the connection was made
    const found = await search(from, candidates(env.servers, from, delays, task.left || []), (s) => measure(s, env));
    if (found === 'alive') result = 'alive';
    else for (const s of found.slice(0, 3)) {
      try { session = await sessionFor(s, env, ipv6); } catch { continue; }
      session.note = note(from, s);
      result = 'moved';
      to = s;
      break;
    }
  }
  const taken = await call('vpn.looked', { run: task.run, result, session });
  return { result: result === 'moved' && !taken ? 'late' : result, from, to };
}
