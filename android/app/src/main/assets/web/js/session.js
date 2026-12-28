// Making a connection from a config and the user's settings, for Best's page and for the page
// without a window alike. `env`: { settings, routing, servers, subs, ui, info, geoExt }.

import { t } from './strings.js';
import { call } from './bridge.js';

const Core = globalThis.BestCore;

/** The phone's region ("ir", "ru"…), used for "my country" when none is chosen. */
export function phoneRegion(info) {
  const m = /[-_]([A-Za-z]{2})\b/.exec(String((info && info.locale) || ''));
  return m ? m[1].toLowerCase() : '';
}

/** What the page keeps in "ui", repaired; `ui` holds the defaults. */
export function fillUi(ui, saved, subs) {
  if (!saved || typeof saved !== 'object') return ui;
  ui.selected = typeof saved.selected === 'string' ? saved.selected : '';
  ui.tab = typeof saved.tab === 'string' ? saved.tab : 'all';
  ui.glass = saved.glass !== false;
  // Picked by the user (an older "off" counts as picked); otherwise it follows the phone.
  ui.glassSet = saved.glassSet === true || saved.glass === false;
  ui.sortFast = saved.sortFast === true;
  ui.appMode = ['all', 'include', 'exclude'].includes(saved.appMode) ? saved.appMode : 'all';
  ui.apps = Array.isArray(saved.apps) ? saved.apps.filter((p) => typeof p === 'string' && /^[A-Za-z][\w.]{1,254}$/.test(p)).slice(0, 500) : [];
  ui.metric = ['speed', 'udp', 'all'].includes(saved.metric) ? saved.metric : 'delay';
  ui.updBeta = saved.updBeta === true;
  ui.updAuto = saved.updAuto !== false;
  ui.updWifi = saved.updWifi !== false;
  ui.updLast = Number(saved.updLast) || 0;
  ui.logConnections = saved.logConnections === true;
  ui.mode = saved.mode === 'proxy' ? 'proxy' : 'vpn';
  for (const k of ['bootConnect', 'allowTasker', 'fakeDns', 'preferIpv6', 'autoTest', 'autoDelete']) ui[k] = saved[k] === true;
  ui.vpnMtu = Number.isInteger(saved.vpnMtu) && saved.vpnMtu >= 1280 && saved.vpnMtu <= 9000 ? saved.vpnMtu : 1500;
  ui.listView = saved.listView === 'grid' ? 'grid' : 'list';
  ui.hiddenSubs = Array.isArray(saved.hiddenSubs) ? saved.hiddenSubs.filter((id) => typeof id === 'string' && subs.some((x) => x.id === id)).slice(0, 100) : [];
  return ui;
}

/** For configs sing-box opens: their server names, looked up by Android (see Measure.resolve). */
export async function serverIps(server, env) {
  const ctx = { servers: env.servers, subs: env.subs };
  if (!Core.android.needsSingBox(server, env.settings, ctx)) return {};
  const names = Core.android.serverNames(server, env.settings, ctx);
  if (!names.length) return {};
  try { return (await call('net.resolve', { names })) || {}; } catch { return {}; }
}

/** Best may leave this server by itself: not a group (it has its own way), nor when the routing sends everything direct. */
function maySwitch(server, env) {
  if (!env.settings.autoSwitch || server.protocol === 'group') return false;
  if (server.protocol === 'custom') return true;
  return Core.routing.effectiveRouting(env.routing).mode !== 'direct';
}

/** What "vpn.start" takes for this config; throws an error with a code when it cannot be built. */
export async function sessionFor(server, env, ipv6) {
  const { ui, info } = env;
  const settings = ipv6 === Boolean(env.settings.tunIpv6) ? env.settings : { ...env.settings, tunIpv6: false };
  const loopbackPort = Core.xray.needsLoopback(server) ? 20000 + Math.floor(Math.random() * 30000) : 0;
  const built = Core.android.buildSession(server, settings, env.routing, {
    loopbackPort, country: phoneRegion(info), ips: await serverIps(server, env), ctx: { servers: env.servers, subs: env.subs }, sdk: Number(info.sdk) || 0,
    mode: ui.mode, mtu: ui.vpnMtu, fakeDns: ui.fakeDns, preferIpv6: ui.preferIpv6, ext: env.geoExt,
  });
  return {
    id: server.id,
    config: JSON.stringify(built.xray),
    singbox: built.singbox ? JSON.stringify(built.singbox) : null,
    name: server.remark || server.address || '',
    appMode: ui.apps.length ? ui.appMode : 'all',
    apps: ui.apps,
    ipv6,
    logAccess: Boolean(ui.logConnections),
    mode: ui.mode,
    mtu: ui.vpnMtu,
    autoSwitch: maySwitch(server, env),
    testUrl: env.settings.testUrl,
    text: { connected: t('connected'), connecting: t('connecting'), disconnect: t('disconnect') },
  };
}
