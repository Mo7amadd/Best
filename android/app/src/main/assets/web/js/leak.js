// "Is anything going around the tunnel?" – asked only when the user presses the button. The facts
// come from net/Leaks.kt: what an address service sees through the server and of the phone itself,
// and what Android says it does with the other apps. A check without an answer is never "safe".
// `direct`: the routing sends everything direct. Not looked at: single sites the user's own routing sends direct on purpose.

const isIp = (s) => /^\d{1,3}(\.\d{1,3}){3}$/.test(s) || (s.includes(':') && /^[0-9a-f:.]{2,45}$/i.test(s));

/** The address in an answer of an IP service: Cloudflare's trace lines, or JSON (ipinfo, ip-api…); null without one. */
export function readAddress(text) {
  const body = String(text || '');
  let ip = (/^ip=(.+)$/m.exec(body) || [])[1] || '';
  let cc = (/^loc=(\w+)$/m.exec(body) || [])[1] || '';
  if (!ip) { try { const j = JSON.parse(body); ip = j.ip || j.query || j.ip_addr || ''; cc = j.country_code || j.countryCode || j.country || ''; } catch { return null; } }
  ip = String(ip).trim();
  return isIp(ip) ? { ip, cc: /^\w{2}$/.test(cc) ? cc.toUpperCase() : '' } : null;
}

/** → { verdict: 'safe' | 'part' | 'leak' | 'unknown', exit, own, count, tip, rows: [{ id, state, text }] } */
export function judge(f) {
  const [exit, exit6, own4, own6] = [f.server, f.server6, f.own, f.own6].map(readAddress);
  const mine = [own4, own6].filter(Boolean).map((a) => a.ip);
  const rows = [];
  const row = (id, state, text) => rows.push({ id, state, text });
  const vpn = f.mode !== 'proxy';
  const sys = f.system;

  if (f.direct) row('ip', 'bad', 'direct'); // Best's own requests still take the server then
  else if (!exit) row('ip', 'unknown', 'none');
  else if (mine.includes(exit.ip)) row('ip', 'bad', 'same');
  else row('ip', 'ok', own4 ? 'changed' : 'exit');

  if (!vpn) row('apps', 'warn', 'proxy');
  else if (!sys) row('apps', 'unknown', 'none');
  else if (!sys.v4) row('apps', 'bad', 'out');
  else if (f.apps === 'include') row('apps', 'warn', 'include');
  else if (f.apps === 'exclude') row('apps', 'warn', 'exclude');
  else row('apps', 'ok', 'all');

  if (vpn) {
    row('dns', !sys ? 'unknown' : sys.dns ? 'ok' : 'bad', !sys ? 'none' : sys.dns ? 'tunnel' : 'outside');
    // Without IPv6 on the tunnel Android refuses it to the apps in the VPN.
    if (!sys) row('ipv6', 'unknown', 'none');
    else if (!f.ipv6 || !sys.v6) row('ipv6', 'ok', 'closed');
    else if (exit6 && mine.includes(exit6.ip)) row('ipv6', 'bad', 'own');
    else if (exit6 || !own6) row('ipv6', 'ok', 'tunnel');
    else row('ipv6', 'unknown', 'none');
  }
  const has = (s) => rows.some((r) => r.state === s);
  return {
    verdict: has('bad') ? 'leak' : has('unknown') ? 'unknown' : has('warn') ? 'part' : 'safe',
    exit: f.direct ? own4 || own6 : exit, own: own4 || own6, count: Number(f.count) || 0, tip: vpn && f.lockdown !== true, rows,
  };
}
