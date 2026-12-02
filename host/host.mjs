#!/usr/bin/env node
// Native messaging host for the Agent Tab Handoff extension.
// Requests: {id, type: 'listSessions'} | {id, type: 'collectTab', session, targetId?}
// Nothing is written to disk and cookie/storage values are never logged.

import { readMessages, sendReply } from './native-messaging.mjs';
import { collectTab, listSessions } from './handoff.mjs';
import { localSource } from './sources/local.mjs';

const SESSION_NAME = /^[\p{L}\p{N}_-]+$/u;

async function handle(msg) {
  switch (msg.type) {
    case 'listSessions':
      return listSessions(localSource);
    case 'collectTab':
      if (typeof msg.session !== 'string' || !SESSION_NAME.test(msg.session)) throw new Error('invalid session name');
      if (msg.targetId !== undefined && !/^[A-F0-9]{32}$/i.test(msg.targetId)) throw new Error('invalid targetId');
      return collectTab(localSource, msg.session, msg.targetId);
    case 'ping':
      return { pong: true, node: process.version };
    default:
      throw new Error(`unknown request type: ${msg.type}`);
  }
}

readMessages(process.stdin, async (msg) => {
  try {
    sendReply(process.stdout, msg.id, { ok: true, result: await handle(msg) });
  } catch (e) {
    sendReply(process.stdout, msg.id, { ok: false, error: String(e?.message || e) });
  }
});
process.stdin.on('end', () => process.exit(0));
