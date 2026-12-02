// Which cookies belong to "the site" of a tab.
//
// A site is the registrable domain (eTLD+1) of the tab's host. Node has no
// Public Suffix List, so this uses a heuristic: the last two labels, or the
// last three when the second-to-last label is a common second-level suffix
// under a two-letter country TLD (co.uk, com.pl, com.au, ...). Good enough for
// shops and logins; see README "Limitations".

const SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gov', 'edu', 'ac', 'or', 'ne', 'go', 'gob', 'nic', 'ltd', 'plc']);

export function registrableDomain(host) {
  host = host.toLowerCase().replace(/\.$/, '');
  if (/^[\d.]+$/.test(host) || host.includes(':') || !host.includes('.')) return host; // IP, IPv6, localhost
  const labels = host.split('.');
  if (labels.length <= 2) return host;
  const tld = labels.at(-1);
  const sld = labels.at(-2);
  if (tld.length === 2 && SECOND_LEVEL.has(sld)) return labels.slice(-3).join('.');
  return labels.slice(-2).join('.');
}

function domainInSite(cookieDomain, site) {
  const d = cookieDomain.toLowerCase().replace(/^\./, '');
  return d === site || d.endsWith('.' + site);
}

function partitionedUnderSite(partitionKey, site) {
  if (!partitionKey) return false;
  const top = typeof partitionKey === 'string' ? partitionKey : partitionKey.topLevelSite;
  try {
    return registrableDomain(new URL(top).hostname) === site;
  } catch {
    return false;
  }
}

// Keep cookies set by the site itself, plus third-party cookies that are
// partitioned under the site (CHIPS): those are only ever sent inside this
// site's pages, e.g. an embedded payment or login frame.
export function cookiesForSite(cookies, site) {
  return cookies.filter((c) => domainInSite(c.domain, site) || partitionedUnderSite(c.partitionKey, site));
}
