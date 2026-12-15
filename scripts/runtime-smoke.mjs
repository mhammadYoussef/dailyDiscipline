// Live smoke test: simulated signed Telegram updates; real bot sends and deletion of
// only messages created by this test. Never clears arbitrary existing conversation.
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { containerScript } from './docker.mjs';
import { config } from '../src/config/index.mjs';
import { TelegramAPI, failureDetails } from '../src/telegram/api.mjs';
const cfg = config(); const api = new TelegramAPI(cfg.token);
function query(sql, values = []) {
  return JSON.parse(containerScript('app', `import {createPool} from './src/database.mjs';const p=createPool();try{const r=await p.query(${JSON.stringify(sql)},${JSON.stringify(values)});console.log(JSON.stringify(r.rows));}finally{await p.end();}`));
}
async function until(check) {
  for (let i = 0; i < 40; i++) { const r = check(); if (r) return r; await sleep(500); }
  throw new Error('Timed out waiting for durable workflow processing');
}
let stage = 'Telegram metadata and production webhook';
try {
  const me = await api.call('getMe'); assert(me.is_bot);
  const registered = await api.call('getMyCommands', { scope: { type: 'all_private_chats' } });
  assert(registered.some(c => c.command === 'clear'));
  const button = await api.call('getChatMenuButton'); assert.equal(button.type, 'commands');
  const webhook = await api.call('getWebhookInfo');
  assert.equal(new URL(webhook.url).origin, new URL(process.env.WEBHOOK_URL).origin);
  assert.equal(new URL(webhook.url).pathname, '/webhook/dd-telegram-router-v1/webhook');
  console.log('PASS: live Telegram identity, registered commands, chat menu and production webhook');
  stage = 'webhook signature rejection';
  const url = 'http://localhost:5678/webhook/dd-telegram-router-v1/webhook';
  const post = async (body, signed = true) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(signed ? { 'x-telegram-bot-api-secret-token': `ddTelegramRouter01_${process.env.DD_TELEGRAM_TRIGGER_NODE_ID}` } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  assert.equal((await post({ update_id: 0 }, false)).status, 403);
  console.log('PASS: live webhook rejects a missing Telegram secret');
  stage = 'tracked welcome dispatch';
  const id = cfg.ids[0]; const seed = -(Date.now());
  // First welcome is inserted without any invented Telegram message ID.
  query('INSERT INTO users(telegram_id) VALUES($1) ON CONFLICT DO NOTHING', [id]);
  query('INSERT INTO user_settings(user_id) VALUES($1) ON CONFLICT DO NOTHING', [id]);
  query('INSERT INTO processed_telegram_updates(update_id,chat_id,payload) VALUES($1,$2,$3)', [String(seed), id, { action: 'home', chatId: id, userId: id }]);
  const receipt = await until(() => query('SELECT status,response_message_id FROM processed_telegram_updates WHERE update_id=$1', [String(seed)]).find(r => r.status === 'done'));
  const firstMessage = Number(receipt.response_message_id); assert(firstMessage > 0);
  stage = 'signed update dispatch and duplicate rejection';
  const fakeId = randomInt(1900000000, 2000000000);
  assert.equal(query('SELECT update_id FROM processed_telegram_updates WHERE update_id=$1', [fakeId]).length, 0);
  const body = { update_id: fakeId, message: { message_id: firstMessage, date: Math.floor(Date.now() / 1000), from: { id: Number(id) }, chat: { id: Number(id), type: 'private' }, text: '/start' } };
  assert.equal((await post(body)).status, 200);
  const dispatched = await until(() => query('SELECT status,response_message_id,attempts FROM processed_telegram_updates WHERE update_id=$1', [fakeId]).find(r => r.status === 'done'));
  assert.equal(dispatched.attempts, 1);
  assert.equal((await post(body)).status, 200); await sleep(1500);
  assert.equal(query('SELECT attempts FROM processed_telegram_updates WHERE update_id=$1', [fakeId])[0].attempts, 1);
  console.log('PASS: simulated signed /start traverses live n8n → app → PostgreSQL → Telegram; duplicate dispatched once');
  stage = 'unauthorized update rejection';
  const denied = structuredClone(body); denied.update_id++; denied.message.from.id = 999999999; denied.message.chat.id = 999999999;
  assert.equal((await post(denied)).status, 200); await sleep(1500);
  assert.equal(query('SELECT update_id FROM processed_telegram_updates WHERE update_id=$1', [denied.update_id]).length, 0);
  console.log('PASS: signed unauthorized update rejected before storage');
  stage = 'test-message deletion and fresh menu';
  const ids = [firstMessage, Number(dispatched.response_message_id)];
  await api.call('deleteMessages', { chat_id: id, message_ids: ids });
  query("UPDATE telegram_messages SET status='deleted' WHERE chat_id=$1 AND message_id=ANY($2::bigint[])", [id, ids]);
  const finalSeed = String(seed - 1);
  query('INSERT INTO processed_telegram_updates(update_id,chat_id,payload) VALUES($1,$2,$3)', [finalSeed, id, { action: 'home', chatId: id, userId: id }]);
  await until(() => query('SELECT status FROM processed_telegram_updates WHERE update_id=$1', [finalSeed]).find(r => r.status === 'done'));
  console.log('PASS: live bulk deletion of only two test-created bot messages; fresh tracked main menu sent');
  console.log('This used simulated updates, not human Telegram interaction. Full clear command and callback acceptance still need manual Telegram verification.');
} catch (error) {
  const details = error?.code === 0 ? error : failureDetails(error);
  const reason = error?.code === 'ERR_ASSERTION' ? (typeof error.actual === 'number' && typeof error.expected === 'number' ? `assertion: received ${error.actual}, expected ${error.expected}` : 'assertion failed') : error?.code === 0 ? `Telegram ${details.kind} failure${details.networkCode ? ` (${details.networkCode})` : ''}` : typeof error?.code === 'number' ? `Telegram API status ${error.code}` : `${details.kind} failure${details.networkCode ? ` (${details.networkCode})` : ''}`;
  console.error(`Runtime smoke failed at: ${stage} (${reason}). Secrets and raw API details suppressed. Check health and sanitized logs.`); process.exitCode = 1;
}
