// The page without a window: updates the subscriptions whose time has come while Best is closed,
// saves the lists and says it is done. Android gives it a few minutes at most.

import { setLang, errText } from './strings.js';
import { call, logApp } from './bridge.js';
import { cleanServers, cleanSubs, dueSubs, fetchSub, mergeSub } from './subs.js';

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

run().catch((e) => logApp('warning', `the background update stopped: ${errText(e.code)}`)).finally(() => call('subs.autoDone'));
