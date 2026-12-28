// A rule made from a row of the Connections page: "this site always through the tunnel / direct /
// blocked". One rule per site, put on top of the profile (the first rule that matches wins).

// "bbc.co.uk": here the last two labels are not a site yet.
const SECOND_LEVEL = /^(ac|co|com|edu|go|gob|gouv|gov|id|in|ltd|mil|ne|net|nhs|nom|or|org|plc|sch)$/;
// Hosting where every customer has a name of its own: the rest of it belongs to other people.
const SHARED = /(^|\.)(akamaized\.net|akamaihd\.net|amazonaws\.com|azureedge\.net|azurewebsites\.net|blogspot\.com|cloudfront\.net|fastly\.net|firebaseapp\.com|github\.io|gitlab\.io|herokuapp\.com|netlify\.app|pages\.dev|vercel\.app|web\.app|windows\.net|workers\.dev)$/;

/** What a rule for this destination is about: { key: 'domain' | 'ip', site }. */
export function siteOf(host) {
  const name = String(host || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (name.includes(':') || /^\d+(\.\d+){3}$/.test(name)) return { key: 'ip', site: name };
  const labels = name.split('.');
  if (labels.length < 3 || SHARED.test(name)) return { key: 'domain', site: name };
  const long = labels.at(-1).length === 2 && SECOND_LEVEL.test(labels.at(-2));
  return { key: 'domain', site: labels.slice(long ? -3 : -2).join('.') };
}

const LISTS = ['domain', 'ip', 'port', 'process', 'protocol'];
/** Is this rule about exactly this site and nothing else? */
function isFor(rule, { key, site }) {
  const values = rule[key] || [];
  return values.length === 1 && values[0].toLowerCase().replace(/^domain:/, '') === site
    && !rule.network && LISTS.every((k) => k === key || !(rule[k] || []).length);
}

/** The route chosen for this site: 'proxy' | 'direct' | 'block', or '' when it has no rule. */
export function siteRoute(rules, target) {
  const r = rules.find((x) => x.enabled && isFor(x, target));
  return r ? r.outbound : '';
}

/** The rules with this site sent to `outbound` ('' = without its rule). */
export function withSiteRule(rules, target, outbound) {
  const old = rules.find((r) => isFor(r, target));
  const rest = rules.filter((r) => !isFor(r, target));
  if (!outbound) return rest;
  const value = target.key === 'domain' ? `domain:${target.site}` : target.site;
  return [{ remark: target.site, ...old, [target.key]: [value], enabled: true, outbound }, ...rest];
}

const isAddress = (s) => {
  const [ip, len] = s.split('/');
  if (len !== undefined && !(/^\d{1,3}$/.test(len) && Number(len) <= (ip.includes(':') ? 128 : 32))) return false;
  if (!ip.includes(':')) return /^\d+(\.\d+){3}$/.test(ip) && ip.split('.').every((x) => Number(x) < 256);
  try { return new URL(`http://[${ip}]`).hostname.length > 2; } catch { return false; }
};

/** What was typed under "Site" (links, names, addresses, several at once) as values of a rule. */
export function placesOf(text) {
  const out = { domain: [], ip: [], bad: [] };
  for (const word of text.split(/[\s,;،؛]+/).filter(Boolean)) {
    if (/^(domain|full|keyword|regexp|geosite|ext):./i.test(word)) { out.domain.push(word); continue; }
    if (/^geoip:./i.test(word) || isAddress(word)) { out.ip.push(word); continue; }
    if (/^[\d.]+\/\d+$/.test(word)) { out.bad.push(word); continue; } // a range that is none, not a link
    let host = '';
    try { host = new URL(`http://${word.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^\*?\./, 'x.')}`).hostname.replace(/^\[|\]$/g, ''); } catch { /* not an address */ }
    if (/^x\.[^.]+$/.test(host) && /^\*?\./.test(word)) host = host.slice(2); // ".ir": a whole ending
    else host = host.replace(/^(www|x)\.(?=[^.]+\.)/, '').replace(/\.$/, '');
    if (isAddress(host) && /\d\.\d+\.\d+\.\d|:/.test(word)) out.ip.push(host);
    else if (/^([a-z0-9_-]+\.)*[a-z][a-z0-9-]+$/.test(host) && word.includes('.')) out.domain.push(`domain:${host}`);
    else out.bad.push(word);
  }
  return out;
}
