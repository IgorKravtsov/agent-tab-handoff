// Agent Tab Handoff: service worker.
// Talks to the native host, then recreates the agent tab's state in this browser.
// Cookie and storage values only live in memory here; nothing is logged.

const HOST = 'com.shatori.agent_tab_handoff';

// --- native host -----------------------------------------------------------

function callHost(request, { timeoutMs = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const port = chrome.runtime.connectNative(HOST);
    const chunks = [];
    let received = 0;
    const done = (fn, v) => { clearTimeout(timer); try { port.disconnect(); } catch {} fn(v); };
    const timer = setTimeout(() => done(reject, new Error('native host timed out')), timeoutMs);
    port.onMessage.addListener((msg) => {
      if (msg.id !== id) return;
      chunks[msg.index] = msg.chunk;
      if (++received < msg.total) return;
      let reply;
      try { reply = JSON.parse(chunks.join('')); } catch { return done(reject, new Error('bad reply from native host')); }
      if (reply.ok) done(resolve, reply.result);
      else done(reject, new Error(reply.error));
    });
    port.onDisconnect.addListener(() => {
      const err = chrome.runtime.lastError?.message || 'native host disconnected';
      done(reject, new Error(err));
    });
    port.postMessage({ id, ...request });
  });
}

// --- cookies ---------------------------------------------------------------

const SAME_SITE = { Strict: 'strict', Lax: 'lax', None: 'no_restriction' };

function cookieDetails(c, storeId) {
  const host = c.domain.replace(/^\./, '');
  const d = {
    url: `${c.secure ? 'https' : 'http'}://${host}${c.path || '/'}`,
    name: c.name,
    value: c.value,
    path: c.path,
    secure: c.secure,
    httpOnly: c.httpOnly,
    sameSite: SAME_SITE[c.sameSite] || 'unspecified',
    storeId,
  };
  if (!c.hostOnly) d.domain = c.domain; // host-only cookies (incl. __Host-) must not get a domain
  if (!c.session && c.expires) d.expirationDate = c.expires;
  if (c.partitionKey) d.partitionKey = { ...c.partitionKey };
  return d;
}

async function setCookies(cookies, storeId) {
  const now = Date.now() / 1000;
  let set = 0;
  const failed = [];
  for (const c of cookies) {
    if (!c.session && c.expires && c.expires < now) continue;
    const details = cookieDetails(c, storeId);
    let ok = false;
    try {
      ok = !!(await chrome.cookies.set(details));
    } catch {
      // Older Chromium builds reject partitionKey.hasCrossSiteAncestor: retry without it.
      if (details.partitionKey && 'hasCrossSiteAncestor' in details.partitionKey) {
        delete details.partitionKey.hasCrossSiteAncestor;
        try { ok = !!(await chrome.cookies.set(details)); } catch {}
      }
    }
    if (ok) set++;
    else failed.push(`${c.domain} ${c.name}`); // names only
  }
  return { set, failed };
}

async function clearSiteCookies(site, storeId) {
  const all = await chrome.cookies.getAll({ domain: site, storeId });
  const partitioned = await chrome.cookies.getAll({ domain: site, storeId, partitionKey: {} }).catch(() => []);
  for (const c of [...all, ...partitioned]) {
    const url = `${c.secure ? 'https' : 'http'}://${c.domain.replace(/^\./, '')}${c.path}`;
    await chrome.cookies.remove({ url, name: c.name, storeId, ...(c.partitionKey ? { partitionKey: c.partitionKey } : {}) }).catch(() => {});
  }
}

// --- tabs and web storage --------------------------------------------------

function waitForTab(tabId, predicate, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error('tab did not finish loading')); }, timeoutMs);
    const listener = (id, info, tab) => { if (id === tabId && predicate(info, tab)) { cleanup(); resolve(tab); } };
    const cleanup = () => { clearTimeout(timer); chrome.tabs.onUpdated.removeListener(listener); };
    chrome.tabs.onUpdated.addListener(listener);
  });
}

// Runs inside the page (isolated world shares the origin's storage).
function writeStorage(local, session, replace) {
  const fill = (store, entries) => {
    if (!entries) return 0;
    if (replace) store.clear();
    for (const [k, v] of entries) store.setItem(k, v);
    return entries.length;
  };
  return { origin: location.origin, local: fill(localStorage, local), session: fill(sessionStorage, session) };
}

// Web storage must be in place before the page's own scripts read it. Stage it
// from a lightweight same-origin document (/robots.txt, normally plain text with
// no scripts), then navigate the same tab to the real URL; sessionStorage is
// per-tab and survives a same-origin navigation.
async function openWithStorage(data, replace, windowId) {
  const hasStorage = (data.localStorage?.length || 0) + (data.sessionStorage?.length || 0) > 0 || replace;
  if (!hasStorage) {
    const tab = await chrome.tabs.create({ url: data.url, active: true, windowId });
    return { tabId: tab.id, staged: 'none' };
  }

  const stagingUrl = `${data.origin}/robots.txt`;
  const tab = await chrome.tabs.create({ url: stagingUrl, active: false, windowId });
  let staged = 'robots.txt';
  try {
    const loaded = await waitForTab(tab.id, (info) => info.status === 'complete');
    if (new URL(loaded.url).origin !== data.origin) throw new Error('staging page left the origin');
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: writeStorage,
      args: [data.localStorage, data.sessionStorage, replace],
    });
    if (res?.result?.origin !== data.origin) throw new Error('storage written to the wrong origin');
    await chrome.tabs.update(tab.id, { url: data.url, active: true });
  } catch {
    // Fallback: open the real page, write storage as early as possible, reload once.
    staged = 'reload';
    await chrome.tabs.update(tab.id, { url: data.url });
    await waitForTab(tab.id, (info, t) => info.status === 'complete' && t.url && new URL(t.url).origin === data.origin);
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: writeStorage,
      args: [data.localStorage, data.sessionStorage, replace],
    });
    await chrome.tabs.reload(tab.id);
    await chrome.tabs.update(tab.id, { active: true });
  }
  return { tabId: tab.id, staged };
}

async function takeTab({ session, targetId, replace, windowId, fromTabId }) {
  const data = await callHost({ type: 'collectTab', session, targetId });
  const stores = await chrome.cookies.getAllCookieStores();
  const storeId = (stores.find((s) => s.tabIds.includes(fromTabId)) || stores[0])?.id;
  if (replace) await clearSiteCookies(data.site, storeId);
  const cookies = await setCookies(data.cookies, storeId);
  const opened = await openWithStorage(data, replace, windowId);
  return {
    url: data.url,
    site: data.site,
    cookiesSet: cookies.set,
    cookiesTotal: data.cookies.length,
    cookiesFailed: cookies.failed,
    localStorage: data.localStorage?.length ?? 0,
    sessionStorage: data.sessionStorage?.length ?? 0,
    staged: opened.staged,
  };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const job =
    msg.type === 'listSessions' ? callHost({ type: 'listSessions' }) :
    msg.type === 'takeTab' ? takeTab(msg) :
    Promise.reject(new Error('unknown message'));
  job.then(
    (result) => {
      if (msg.type === 'takeTab') chrome.storage.session.set({ lastResult: { ok: true, result, at: Date.now() } });
      sendResponse({ ok: true, result });
    },
    (e) => {
      if (msg.type === 'takeTab') chrome.storage.session.set({ lastResult: { ok: false, error: e.message, at: Date.now() } });
      sendResponse({ ok: false, error: e.message });
    },
  );
  return true;
});
