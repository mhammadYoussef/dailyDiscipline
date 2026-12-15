// Explicit operational check: restart only this project's n8n/app services.
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { containerScript, docker } from './docker.mjs';
const snapshot = () => JSON.parse(containerScript('app', `import {createPool} from './src/database.mjs';const p=createPool();try{const messages=(await p.query('SELECT chat_id::text,message_id::text FROM telegram_messages ORDER BY chat_id,message_id')).rows;const updates=(await p.query('SELECT update_id::text FROM processed_telegram_updates ORDER BY update_id')).rows;console.log(JSON.stringify({messages,updates}));}finally{await p.end();}`));
async function ready() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch('http://localhost:5678/healthz', { signal: AbortSignal.timeout(2000) });
      if (r.ok) { snapshot(); return; }
    } catch { /* Wait for normal service startup. */ }
    await sleep(1000);
  }
  throw new Error('Service startup timed out');
}
try {
  const before = snapshot(); assert(before.messages.length > 0, 'Run a tracked /start first');
  docker(['compose', 'restart', 'n8n', 'app']); await ready();
  const after = snapshot();
  for (const kind of ['messages','updates']) {
    const existing = new Set(after[kind].map(x => JSON.stringify(x)));
    assert(before[kind].every(x => existing.has(JSON.stringify(x))));
  }
  console.log('PASS: tracked message IDs and processed update IDs survived actual n8n and app restarts. No volumes or application records removed.');
} catch { console.error('Persistence check failed. Inspect service health and database state.'); process.exitCode = 1; }
