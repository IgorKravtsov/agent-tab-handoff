const $ = (id) => document.getElementById(id);
let sessions = [];

function send(msg) {
  return chrome.runtime.sendMessage(msg).then((r) => {
    if (!r?.ok) throw new Error(r?.error || 'no response');
    return r.result;
  });
}

function setStatus(text, isError = false) {
  $('status').textContent = text;
  $('status').className = isError ? 'err' : '';
}

function renderTabs() {
  const s = sessions.find((x) => x.name === $('session').value);
  const box = $('tabs');
  box.replaceChildren();
  if (!s || !s.tabs.length) {
    const d = document.createElement('div');
    d.className = 'empty';
    d.textContent = s?.error || 'No tabs in this session';
    box.append(d);
    $('take').disabled = true;
    return;
  }
  for (const t of s.tabs) {
    const row = document.createElement('label');
    row.className = 'tab';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'tab';
    radio.value = t.targetId;
    radio.checked = t.active;
    const text = document.createElement('div');
    const title = document.createElement('div');
    title.className = 't';
    title.textContent = (t.active ? '● ' : '') + (t.title || '(untitled)');
    const url = document.createElement('div');
    url.className = 'u';
    url.textContent = t.url;
    text.append(title, url);
    row.append(radio, text);
    box.append(row);
  }
  if (!box.querySelector('input:checked')) box.querySelector('input').checked = true;
  $('take').disabled = false;
}

async function load() {
  try {
    sessions = await send({ type: 'listSessions' });
  } catch (e) {
    $('session').replaceChildren(new Option('—'));
    $('tabs').replaceChildren();
    setStatus(`Native host error: ${e.message}\nRun install.sh and reload the extension.`, true);
    return;
  }
  const sel = $('session');
  sel.replaceChildren(...sessions.map((s) => new Option(`${s.name} (${s.tabs.length} tab${s.tabs.length === 1 ? '' : 's'})`, s.name)));
  if (!sessions.length) {
    sel.replaceChildren(new Option('No active agent-browser sessions'));
    $('tabs').replaceChildren();
    return;
  }
  const { lastSession } = await chrome.storage.local.get('lastSession');
  if (sessions.some((s) => s.name === lastSession)) sel.value = lastSession;
  renderTabs();
}

$('session').addEventListener('change', renderTabs);

$('take').addEventListener('click', async () => {
  const targetId = document.querySelector('input[name=tab]:checked')?.value;
  const session = $('session').value;
  $('take').disabled = true;
  setStatus('Copying cookies and storage…');
  chrome.storage.local.set({ lastSession: session });
  const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const r = await send({
      type: 'takeTab',
      session,
      targetId,
      replace: $('replace').checked,
      windowId: current?.windowId,
      fromTabId: current?.id,
    });
    let text = `Opened ${r.url}\nCookies: ${r.cookiesSet}/${r.cookiesTotal}, localStorage: ${r.localStorage}, sessionStorage: ${r.sessionStorage}`;
    if (r.cookiesFailed.length) text += `\nNot set: ${r.cookiesFailed.join(', ')}`;
    setStatus(text);
  } catch (e) {
    setStatus(e.message, true);
  } finally {
    $('take').disabled = false;
  }
});

load();
