// The page without a window, for work while Best is closed: updates the subscriptions whose time has
// come, saves the lists and says it is done (Android gives it a few minutes at most); or finds a
// server that works in place of one that stopped answering.

import { setLang, errText, t } from './strings.js';
import { call, logApp } from './bridge.js';
import { cleanServers, cleanSubs, dueSubs, fetchSub, mergeSub } from './subs.js';
import { fillUi } from './session.js';
import { look } from './switch.js';

const Core = globalThis.BestCore;

/** A saved list; the app's own page repairs unreadable ones, so here they end the update instead. */
async function read(name) {
  const text = await call('store.read', { name });
  return text ? JSON.parse(text) : null;
}

async function run() {
  const settings = Core.settings.sanitizeSettings((await read('settings')) || {});
  setLang(settings.language);
  const subs = cleanSubs(await read('subs'));
  const due = dueSubs(subs, settings);
  if (!due.length) return;
  let servers = cleanServers(await read('servers'));
  const ui = (await read('ui')) || {};
  const connected = await call('vpn.connected').catch(() => false);
  logApp('info', `updating ${due.length} subscription(s) in the background`);
  let changed = false;
  for (const sub of due) {
    try {
      const fresh = await fetchSub(sub, settings, connected);
      if (fresh) {
        const m = mergeSub(sub, fresh, servers, ui.selected);
        servers = m.servers;
        ui.selected = m.selected;
      }
      changed = true;
    } catch (e) { logApp('warning', `${sub.name || 'subscription'}: ${errText(e.code)}`); /* tried again next time */ }
  }
  if (changed) await call('subs.save', { servers: JSON.stringify(servers), ui: JSON.stringify(ui), subs: JSON.stringify(subs) });
}

async function findServer(task) {
  const [settings, routing, servers, subs, ui, info, geo] = await Promise.all([
    ...['settings', 'routing', 'servers', 'subs', 'ui'].map((n) => read(n)), call('app.info'), call('geo.info').catch(() => null),
  ]);
  const ext = (geo && geo.ext) || {};
  const env = {
    settings: Core.settings.sanitizeSettings(settings || {}), routing: Core.settings.sanitizeRouting(routing || {}),
    servers: cleanServers(servers), subs: cleanSubs(subs), info, geoExt: { ir: Number(ext.ir) || 0, ru: Number(ext.ru) || 0 },
  };
  env.ui = fillUi({ apps: [], appMode: 'all', mode: 'vpn', vpnMtu: 1500 }, ui, env.subs);
  setLang(env.settings.language);
  const nameOf = (s) => s.remark || s.address || '';
  await look(task, env, {
    note: (a, b) => t('switchMoved', { d: nameOf(a), to: nameOf(b) }),
    // Whether the new server has IPv6 is only asked by the open page; refused inside the VPN until then.
    ipv6: false,
  });
}

const task = await call('task').catch(() => null);
if (task) findServer(task).catch((e) => { logApp('warning', `looking for a server stopped: ${errText(e.code)}`); call('vpn.looked', { run: task.run, result: 'none' }); });
else run().catch((e) => logApp('warning', `the background update stopped: ${errText(e.code)}`)).finally(() => call('subs.autoDone'));
