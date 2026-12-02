// Source: agent-browser sessions running on this machine.
//
// A source answers three questions about agent-browser sessions:
//   listSessions()      -> ['task-…', …]
//   tabs(session)       -> [{targetId, url, title, active}]
//   cdpEndpoint(session)-> ws:// URL of the session's browser, reachable from here
// A remote source (e.g. agent-browser on another host over SSH) would run the
// same CLI commands through `ssh host agent-browser …` and forward the CDP port;
// nothing else in the host needs to change.

import { execFile } from 'node:child_process';

const BIN = process.env.AGENT_BROWSER_BIN || 'agent-browser';

function run(args, { timeoutMs = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(BIN, args, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        // stderr of these commands carries no page data; keep the first line for diagnosis
        const hint = String(stderr || '').split('\n').find((l) => l.trim() && !l.startsWith('[agent-browser]')) || err.message;
        reject(new Error(`agent-browser ${args.filter((a) => !a.startsWith('task')).join(' ')} failed: ${hint}`));
      } else {
        resolve(stdout);
      }
    });
  });
}

async function runJson(args) {
  const out = await run([...args, '--json']);
  const parsed = JSON.parse(out);
  if (!parsed.success) throw new Error(parsed.error?.message || parsed.error || 'agent-browser error');
  return parsed.data;
}

export const localSource = {
  name: 'local',

  async listSessions() {
    const data = await runJson(['session', 'list']);
    return data.sessions || [];
  },

  async tabs(session) {
    const data = await runJson(['--session', session, 'tab', 'list']);
    return (data.tabs || [])
      .filter((t) => t.type === 'page')
      .map((t) => ({ targetId: t.targetId, url: t.url, title: t.title, active: !!t.active }));
  },

  async cdpEndpoint(session) {
    const out = (await run(['--session', session, 'get', 'cdp-url'])).trim().split('\n').pop().trim();
    if (!/^wss?:\/\//.test(out)) throw new Error(`session ${session} has no CDP endpoint`);
    const host = new URL(out).hostname;
    if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host)) {
      throw new Error('refusing a non-loopback CDP endpoint for a local session');
    }
    return out;
  },
};
