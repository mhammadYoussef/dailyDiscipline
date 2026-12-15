import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { config } from './config/index.mjs';
import { createPool, Store } from './database.mjs';
import { TelegramAPI, TelegramError } from './telegram/api.mjs';
import { Handler } from './telegram/handler.mjs';
import { PrayerInterface } from './telegram/prayers.mjs';
const cfg = config();
const pool = createPool();
const store = new Store(pool);
// Refuse incompatible deployments before claiming updates. Never auto-migrate on startup.
const required = ['003_prayer_foundation','004_prayer_schedule_api','005_prayer_interface'];
const installed = await pool.query('SELECT version FROM schema_migrations WHERE version=ANY($1::text[])',[required]);
if (installed.rowCount!==required.length) { await pool.end(); throw new Error('Prayer interface migrations require approved deployment'); }
const handler = new Handler(store, new TelegramAPI(cfg.token), cfg, new PrayerInterface(pool));
const log = (code, details = {}) => console.log(JSON.stringify({ time: new Date().toISOString(), code, ...details }));
const worker = await pool.connect();
worker.on('error', () => { log('worker_connection_lost'); process.exit(1); });
const lock = await worker.query('SELECT pg_try_advisory_lock(817346001) AS locked');
if (!lock.rows[0].locked) throw new Error('Another worker is running');
// A crash between Telegram accepting a response and DB persistence cannot be retried safely.
await worker.query("UPDATE processed_telegram_updates SET status='uncertain',error_code='interrupted',finished_at=now() WHERE status='processing'");
let working = false;
async function drain() {
  if (working) return;
  working = true;
  try {
    const { rows } = await worker.query("UPDATE processed_telegram_updates SET status='processing',attempts=attempts+1 WHERE update_id=(SELECT update_id FROM processed_telegram_updates WHERE status='pending' ORDER BY update_id LIMIT 1) RETURNING update_id,payload");
    if (!rows.length) return;
    const row = rows[0];
    try {
      const response = await handler.process(row.payload);
      await worker.query("UPDATE processed_telegram_updates SET status='done',payload='{}',response_message_id=$2,finished_at=now() WHERE update_id=$1", [row.update_id, response.message_id]);
    } catch (error) {
      await worker.query("UPDATE processed_telegram_updates SET status='failed',error_code='handler_failed',finished_at=now() WHERE update_id=$1", [row.update_id]);
      log('handler_failed', error instanceof TelegramError ? { failure: error.kind, apiCode: error.code, ...(error.networkCode ? { networkCode: error.networkCode } : {}) } : { failure: 'internal' });
    }
  } catch { log('worker_failed'); }
  finally { working = false; }
}
const timer = setInterval(drain, 250);
const authorized = req => {
  const given = Buffer.from(req.headers['x-dd-key'] ?? ''); const expected = Buffer.from(cfg.key);
  return given.length === expected.length && timingSafeEqual(given, expected);
};
const server = http.createServer(async (req, res) => {
  const reply = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  try {
    if (req.url === '/health' && req.method === 'GET') {
      await pool.query('SELECT 1 FROM schema_migrations LIMIT 1');
      const { rows } = await pool.query("SELECT status,count(*)::int AS count FROM processed_telegram_updates WHERE status IN ('pending','failed','uncertain') GROUP BY status");
      return reply(200, { ok: true, updates: rows });
    }
    if (!authorized(req)) return reply(401, { ok: false });
    if (req.method !== 'POST' || !['/updates', '/errors'].includes(req.url)) return reply(404, { ok: false });
    let size = 0; const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 262144) { reply(413, { ok: false }); req.destroy(); return; }
      chunks.push(chunk);
    }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString()); } catch { return reply(400, { ok: false }); }
    if (req.url === '/errors') { log('n8n_execution_failed'); return reply(200, { ok: true }); }
    return reply(200, await handler.receive(body));
  } catch { log('request_failed'); reply(503, { ok: false }); }
});
server.requestTimeout = 15000;
server.listen(3000, '0.0.0.0', () => log('ready'));
async function shutdown() {
  clearInterval(timer); server.close();
  while (working) await new Promise(resolve => setTimeout(resolve, 100));
  worker.release(); await pool.end(); process.exit(0);
}
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
