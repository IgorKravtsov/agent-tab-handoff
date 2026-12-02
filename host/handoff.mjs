// Collect what a personal browser needs to continue an agent-browser tab:
// URL, the site's cookies (with all attributes) and the origin's web storage.

import { CdpClient } from './cdp.mjs';
import { cookiesForSite, registrableDomain } from './site.mjs';

export async function listSessions(source) {
  const names = await source.listSessions();
  const sessions = [];
  for (const name of names) {
    try {
      sessions.push({ name, tabs: await source.tabs(name) });
    } catch (e) {
      sessions.push({ name, tabs: [], error: e.message });
    }
  }
  return sessions;
}

const STORAGE_DUMP = `(() => {
  const dump = (s) => { const out = []; for (let i = 0; i < s.length; i++) { const k = s.key(i); out.push([k, s.getItem(k)]); } return out; };
  let local = null, session = null;
  try { local = dump(localStorage); } catch {}
  try { session = dump(sessionStorage); } catch {}
  return JSON.stringify({ origin: location.origin, href: location.href, title: document.title, local, session });
})()`;

export async function collectTab(source, sessionName, targetId) {
  const tabs = await source.tabs(sessionName);
  const tab = targetId ? tabs.find((t) => t.targetId === targetId) : tabs.find((t) => t.active) || tabs[0];
  if (!tab) throw new Error(`no such tab in session ${sessionName}`);

  const cdp = await CdpClient.connect(await source.cdpEndpoint(sessionName));
  try {
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: tab.targetId, flatten: true });
    let page;
    try {
      const { result, exceptionDetails } = await cdp.send(
        'Runtime.evaluate',
        { expression: STORAGE_DUMP, returnByValue: true },
        sessionId,
      );
      if (exceptionDetails) throw new Error('could not read web storage from the page');
      page = JSON.parse(result.value);
    } finally {
      await cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {});
    }

    const url = new URL(page.href);
    if (!/^https?:$/.test(url.protocol)) throw new Error(`only http(s) tabs can be handed off, not ${url.protocol}`);
    const site = registrableDomain(url.hostname);

    // Storage.getCookies returns every cookie of the browser context, including
    // partitioned ones (unlike Network.getCookies without urls).
    const { cookies } = await cdp.send('Storage.getCookies', {});
    return {
      session: sessionName,
      targetId: tab.targetId,
      url: page.href,
      title: page.title,
      origin: page.origin,
      site,
      cookies: cookiesForSite(cookies, site).map(normalizeCookie),
      localStorage: page.local,
      sessionStorage: page.session,
    };
  } finally {
    cdp.close();
  }
}

function normalizeCookie(c) {
  return {
    name: c.name,
    value: c.value,
    domain: c.domain,
    hostOnly: !c.domain.startsWith('.'),
    path: c.path,
    secure: !!c.secure,
    httpOnly: !!c.httpOnly,
    sameSite: c.sameSite, // 'Strict' | 'Lax' | 'None' | undefined
    session: !!c.session,
    expires: c.session ? undefined : c.expires,
    partitionKey: c.partitionKey
      ? typeof c.partitionKey === 'string'
        ? { topLevelSite: c.partitionKey }
        : { topLevelSite: c.partitionKey.topLevelSite, hasCrossSiteAncestor: !!c.partitionKey.hasCrossSiteAncestor }
      : undefined,
  };
}

// Counts only, never values: safe to print or log.
export function summarize(data) {
  return {
    session: data.session,
    url: data.url,
    site: data.site,
    cookies: data.cookies.length,
    cookieNames: data.cookies.map((c) => `${c.domain}${c.path} ${c.name}${c.partitionKey ? ' (partitioned)' : ''}`),
    localStorageKeys: data.localStorage?.length ?? null,
    sessionStorageKeys: data.sessionStorage?.length ?? null,
  };
}
