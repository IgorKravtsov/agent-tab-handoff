// Minimal Chrome DevTools Protocol client over the browser WebSocket endpoint.
// Uses Node's built-in WebSocket (Node >= 22), no dependencies.

export class CdpClient {
  #ws;
  #nextId = 1;
  #pending = new Map();

  static async connect(wsUrl, { timeoutMs = 5000 } = {}) {
    const client = new CdpClient();
    await client.#open(wsUrl, timeoutMs);
    return client;
  }

  #open(wsUrl, timeoutMs) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        reject(new Error(`CDP connect timed out: ${redactUrl(wsUrl)}`));
        try { ws.close(); } catch {}
      }, timeoutMs);
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        this.#ws = ws;
        resolve();
      });
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error(`CDP connect failed: ${redactUrl(wsUrl)}`));
      });
      ws.addEventListener('message', (ev) => this.#onMessage(ev.data));
      ws.addEventListener('close', () => {
        for (const { reject: rej } of this.#pending.values()) rej(new Error('CDP connection closed'));
        this.#pending.clear();
      });
    });
  }

  #onMessage(data) {
    let msg;
    try { msg = JSON.parse(typeof data === 'string' ? data : Buffer.from(data).toString('utf8')); } catch { return; }
    if (msg.id === undefined) return; // events are not needed
    const p = this.#pending.get(msg.id);
    if (!p) return;
    this.#pending.delete(msg.id);
    if (msg.error) p.reject(new Error(`CDP ${p.method}: ${msg.error.message}`));
    else p.resolve(msg.result);
  }

  send(method, params = {}, sessionId, { timeoutMs = 10000 } = {}) {
    const id = this.#nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`CDP ${method} timed out`));
      }, timeoutMs);
      this.#pending.set(id, {
        method,
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.#ws.send(JSON.stringify(payload));
    });
  }

  close() {
    try { this.#ws?.close(); } catch {}
  }
}

export function redactUrl(u) {
  try {
    const url = new URL(u);
    url.username = '';
    url.password = '';
    url.search = '';
    return url.toString();
  } catch {
    return '<invalid url>';
  }
}
