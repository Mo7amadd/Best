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
