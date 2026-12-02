#!/usr/bin/env node
// Debug CLI: shows what the extension would receive, with counts and names only (no values).
//   node host/cli.mjs sessions
//   node host/cli.mjs inspect <session> [targetId]

import { collectTab, listSessions, summarize } from './handoff.mjs';
import { localSource } from './sources/local.mjs';

const [cmd, session, targetId] = process.argv.slice(2);
if (cmd === 'sessions') {
  console.log(JSON.stringify(await listSessions(localSource), null, 2));
} else if (cmd === 'inspect' && session) {
  console.log(JSON.stringify(summarize(await collectTab(localSource, session, targetId)), null, 2));
} else {
  console.error('usage: cli.mjs sessions | inspect <session> [targetId]');
  process.exit(2);
}
