import test from 'node:test';
import assert from 'node:assert/strict';
import { Handler } from '../src/telegram/handler.mjs';
import { normalize } from '../src/security/updates.mjs';
import { screen, features, commands } from '../src/telegram/menus/index.mjs';
import { clearConversation } from '../src/telegram/clear-conversation/index.mjs';
import { TelegramAPI, TelegramError, failureDetails } from '../src/telegram/api.mjs';
import { setupTelegram } from '../scripts/setup-telegram.mjs';
import { validateWorkflows } from '../scripts/validate-workflows.mjs';
import { localDate } from '../src/utils/time.mjs';
import { config } from '../src/config/index.mjs';
import { bindWorkflows } from '../scripts/workflow-bindings.mjs';
const cfg = { ids: ['123'], botUsername: 'DisciplineBot' };
const now = new Date('2026-12-15T12:00:00Z');
function update(text = '/start', extra = {}) {
  return { update_id: 1, message: { message_id: 10, date: Math.floor(now / 1000), from: { id: 123 }, chat: { id: 123, type: 'private' }, text }, ...extra };
}
function callback(data) {
  return { update_id: 2, callback_query: { id: 'cb1', data, from: { id: 123 }, message: { message_id: 5, date: Math.floor(now / 1000), chat: { id: 123, type: 'private' } } } };
}
class MemoryStore {
  updates = new Map(); messages = new Map(); languages = new Map(); progress = { prayer: [1, 2], habit: [3, 4] };
  async ingest(u) {
    const inserted = !this.updates.has(u.updateId);
    if (inserted) this.updates.set(u.updateId, structuredClone(u));
    await this.track(u.chatId, u.messageId, u.direction, u.date); return inserted;
  }
  async track(chat, id, direction, date) { if (!this.messages.has(`${chat}:${id}`)) this.messages.set(`${chat}:${id}`, { chat, id, direction, date: new Date(date), status: 'tracked' }); }
  async language(id, value) { if (value) this.languages.set(id, value); return this.languages.get(id) ?? 'en'; }
  async deletable(chat, date = new Date()) {
    const rows = [...this.messages.values()].filter(m => m.chat === chat && m.status === 'tracked');
    for (const row of rows) if (date - row.date >= 48 * 3600000) row.status = 'expired';
    return rows.filter(r => r.status === 'tracked').map(r => r.id);
  }
  async mark(chat, ids, status) { for (const id of ids) this.messages.get(`${chat}:${id}`).status = status; }
}
function fixture(fail = () => {}) {
  const store = new MemoryStore(); const calls = []; let id = 100;
  const api = { async call(method, body) { calls.push({ method, body }); await fail(method, body); return method === 'sendMessage' ? { message_id: id++, date: Math.floor(Date.now() / 1000) } : true; } };
  return { store, api, calls, handler: new Handler(store, api, cfg) };
}
test('implemented commands route, including clear before feature processing', () => {
  for (const [input, action] of [['/start','home'],['/menu','home'],['/help','help'],['/cancel','home'],['clear','clear'],[' Clear ','clear'],['/clear','clear'],['/clear@DisciplineBot','clear']]) assert.equal(normalize(update(input), cfg.ids, cfg.botUsername).action, action);
  assert.equal(normalize(update('/clear@AnotherBot'), cfg.ids, cfg.botUsername).action, 'unknown');
  assert(commands.some(c => c.command === 'clear'));
});
test('private-chat and sender allowlist enforced for messages and callbacks', () => {
  for (const u of [update(), callback('dd:menu:home')]) {
    const m = u.callback_query?.message ?? u.message;
    m.chat.type = 'group'; assert.equal(normalize(u, cfg.ids), null);
    m.chat.type = 'private'; m.chat.id = 999; assert.equal(normalize(u, cfg.ids), null);
  }
  assert.equal(normalize(update(), ['999']), null);
  const u = callback('dd:menu:home'); u.callback_query.from.id = 999; assert.equal(normalize(u, cfg.ids), null);
  assert.equal(normalize({ update_id: 3, callback_query: { from: { id: 123 }, inline_message_id: 'x' } }, cfg.ids), null);
});
test('malformed callbacks and updates cannot select arbitrary handlers', () => {
  assert.equal(normalize(callback('dd:menu:clear'), cfg.ids).action, 'unknown');
  assert.equal(normalize(callback('x'.repeat(65)), cfg.ids).action, 'unknown');
  assert.equal(normalize(callback("';DROP TABLE users;--"), cfg.ids).action, 'unknown');
  assert.equal(normalize({ ...update(), update_id: '1' }, cfg.ids), null);
});
test('all main menu buttons resolve; back and home navigation work in both languages', () => {
  for (const language of ['en', 'ar']) {
    const main = screen('home', language); const buttons = main.reply_markup.inline_keyboard.flat();
    assert.equal(buttons.length, 8);
    for (const b of buttons) {
      const u = normalize(callback(b.callback_data), cfg.ids);
      assert(features.includes(u.action)); assert(screen(u.action, language).text.length > 10);
      assert(screen(u.action, language).reply_markup.inline_keyboard.flat().some(x => x.callback_data === 'dd:menu:home'));
    }
    assert(screen('create', language).reply_markup.inline_keyboard.flat().some(b => b.callback_data === 'dd:menu:habits'));
  }
});
test('language selection persists and callback is acknowledged', async () => {
  const f = fixture(); await f.handler.receive(callback('dd:lang:ar'));
  await f.handler.process(f.store.updates.get('2'));
  assert.equal(f.calls[0].method, 'answerCallbackQuery');
  assert.equal(await f.store.language('123'), 'ar');
  assert.match(f.calls.at(-1).body.text, /الإعدادات/);
});
test('unauthorized updates produce no tracking, acknowledgment or response', async () => {
  const f = fixture(); const u = callback('dd:menu:home'); u.callback_query.from.id = 999;
  assert.equal((await f.handler.receive(u)).accepted, false); assert.equal(f.calls.length, 0); assert.equal(f.store.messages.size, 0);
});
test('deduplication persists unique updates and callback message IDs', async () => {
  const f = fixture(); assert.equal((await f.handler.receive(update())).duplicate, false);
  assert.equal((await f.handler.receive(update())).duplicate, true); assert.equal(f.store.updates.size, 1);
  await f.handler.process(f.store.updates.get('1'));
  assert.equal(f.store.messages.size, 2); assert.equal(f.calls.filter(c => c.method === 'sendMessage').length, 1);
  const restarted = new Handler(f.store, f.api, cfg);
  assert.equal((await restarted.receive(update())).duplicate, true);
  await restarted.receive(callback('dd:menu:home'));
  assert.equal(f.store.messages.get('123:5').direction, 'outgoing');
});
for (const command of ['clear', '/clear']) test(`${command} deletes tracked incoming/outgoing messages and itself, sends only a fresh menu, preserves progress`, async () => {
  const f = fixture(); const date = new Date(); const seconds = Math.floor(date / 1000);
  await f.store.track('123', 1, 'incoming', date); await f.store.track('123', 2, 'outgoing', date);
  await f.store.track('999', 8, 'outgoing', date);
  const before = structuredClone(f.store.progress);
  const u = update(command); u.message.date = seconds;
  await f.handler.receive(u); await f.handler.process(f.store.updates.get('1'));
  const deletion = f.calls.find(c => c.method === 'deleteMessages');
  assert.deepEqual(deletion.body.message_ids, [1, 2, 10]); assert.equal(deletion.body.chat_id, '123');
  assert.equal(f.calls.filter(c => c.method === 'sendMessage').length, 1);
  assert.equal(f.calls.at(-1).body.reply_markup.inline_keyboard.flat().length, 8);
  assert.deepEqual(f.store.progress, before); assert.equal(f.store.messages.get('999:8').status, 'tracked');
  assert.equal(f.store.messages.get('123:100').status, 'tracked');
});
test('bulk deletion uses maximum 100 IDs and skips expired messages', async () => {
  const f = fixture();
  for (let i = 1; i <= 205; i++) await f.store.track('123', i, 'outgoing', now);
  await f.store.track('123', 999, 'outgoing', new Date(now - 48 * 3600000));
  await clearConversation(f.store, f.api, '123', now);
  assert.deepEqual(f.calls.map(c => c.body.message_ids.length), [100,100,5]);
  assert.equal(f.store.messages.get('123:999').status, 'expired');
  await clearConversation(f.store, f.api, '123', now); assert.equal(f.calls.length, 3);
});
test('partial permanent deletion failure is isolated, other IDs are deleted', async () => {
  const f = fixture((method, b) => { if (method === 'deleteMessages' && b.message_ids.includes(2)) throw new TelegramError(400); });
  for (const id of [1,2,3]) await f.store.track('123', id, 'outgoing', now);
  await clearConversation(f.store, f.api, '123', now);
  assert.equal(f.store.messages.get('123:1').status, 'deleted'); assert.equal(f.store.messages.get('123:2').status, 'inaccessible'); assert.equal(f.store.messages.get('123:3').status, 'deleted');
});
test('transient deletion failure does not crash, preserves IDs and fresh menu is sent', async () => {
  const f = fixture(method => { if (method === 'deleteMessages') throw new TelegramError(429); });
  const u = update('/clear'); u.message.date = Math.floor(Date.now() / 1000);
  await f.handler.receive(u); await f.handler.process(f.store.updates.get('1'));
  assert.equal(f.store.messages.get('123:10').status, 'tracked'); assert.equal(f.calls.at(-1).method, 'sendMessage');
});
test('already-deleted IDs are treated as successful per bulk API contract', async () => {
  const f = fixture(); await f.store.track('123', 1, 'outgoing', now); await clearConversation(f.store, f.api, '123', now);
  assert.equal(f.store.messages.get('123:1').status, 'deleted');
});
test('Telegram API bounds rate-limit retry; propagates sanitized network and HTTP failures', async () => {
  let attempts = 0; const waits = [];
  const api = new TelegramAPI('SECRET', { fetcher: async () => (++attempts < 3 ? { ok: false, status: 429, json: async () => ({ error_code: 429, parameters: { retry_after: 1 } }) } : { ok: true, json: async () => ({ ok: true, result: true }) }), wait: async ms => waits.push(ms) });
  assert.equal(await api.call('deleteMessages'), true); assert.equal(attempts, 3); assert.deepEqual(waits, [1000,1000]);
  const broken = new TelegramAPI('SECRET', { fetcher: async () => { throw new Error('https://tokenSECRET'); } });
  await assert.rejects(broken.call('sendMessage'), e => e.code === 0 && !e.message.includes('SECRET'));
  const denied = new TelegramAPI('SECRET', { fetcher: async () => ({ ok: false, status: 403, json: async () => ({ error_code: 403, description: 'denied' }) }) });
  await assert.rejects(denied.call('sendMessage'), e => e.code === 403);
});
test('Telegram API supplies timeout signal and never automatically retries ambiguous sends', async () => {
  let attempts = 0;
  const api = new TelegramAPI('x', { fetcher: async (_url, options) => { attempts++; assert(options.signal instanceof AbortSignal); throw new Error('timeout'); } });
  await assert.rejects(api.call('sendMessage')); assert.equal(attempts, 1);
});
test('transport failures retain only safe DNS/TLS/timeout/connection diagnostics', async () => {
  for (const [code, kind] of [['ENOTFOUND','dns'], ['ECONNRESET','connection'], ['UND_ERR_CONNECT_TIMEOUT','timeout'], ['ERR_TLS_CERT_ALTNAME_INVALID','tls']]) {
    let attempts = 0;
    const api = new TelegramAPI('SECRET', { fetcher: async () => { attempts++; throw new TypeError('https://tokenSECRET', { cause: Object.assign(new Error('SECRET'), { code }) }); } });
    await assert.rejects(api.call('sendMessage'), error => {
      assert.equal(error.code, 0); assert.equal(error.kind, kind); assert.equal(error.networkCode, code);
      assert.equal(error.cause, undefined); assert(!JSON.stringify(error).includes('SECRET')); assert(!error.message.includes('SECRET'));
      return true;
    });
    assert.equal(attempts, 1);
  }
  assert.deepEqual(failureDetails({ name: 'TimeoutError' }), { kind: 'timeout' });
  assert.deepEqual(failureDetails({ code: 'SECRET', cause: { message: 'SECRET' } }), { kind: 'transport' });
  assert.deepEqual(failureDetails({ errors: [{ code: 'EAI_AGAIN' }] }), { kind: 'dns', networkCode: 'EAI_AGAIN' });
  assert.deepEqual(failureDetails(new SyntaxError('SECRET')), { kind: 'response' });
});
test('setup is repeatable, verifies identity first and never changes webhook', async () => {
  const calls = []; const api = { call: async (m, b) => { calls.push([m,b]); return m === 'getMe' ? { is_bot: true } : true; } };
  await setupTelegram(api); const first = structuredClone(calls); calls.length = 0; await setupTelegram(api); assert.deepEqual(calls, first);
  assert.equal(calls[0][0], 'getMe'); assert(!calls.some(([m]) => /Webhook/.test(m)));
  assert(calls.find(([m]) => m === 'setMyCommands')[1].commands.every(c => commands.some(x => x.command === c.command)));
});
test('Beirut local dates handle UTC midnight boundaries and DST offsets', () => {
  assert.equal(localDate(new Date('2026-01-01T22:30:00Z')), '2026-01-02');
  assert.equal(localDate(new Date('2026-07-01T21:30:00Z')), '2026-07-02');
  assert.equal(localDate(new Date('2026-01-01T21:30:00Z')), '2026-01-01');
});
test('config fails closed without allowlist or sufficiently strong key', () => {
  assert.throws(() => config({})); assert.throws(() => config({ TELEGRAM_ALLOWED_USER_IDS: '123', TELEGRAM_BOT_TOKEN: 'x', DD_INTERNAL_API_KEY: 'weak' }));
});
test('six workflow definitions validate and generated authorization executes', () => {
  const workflows = validateWorkflows(); const router = workflows.find(w => w.id === 'ddTelegramRouter01');
  const code = router.nodes.find(n => n.type.endsWith('.code')).parameters.jsCode;
  const run = new Function('$input', code);
  const denied = update(); denied.message.chat.type = 'group';
  assert.deepEqual(run({ first: () => ({ json: denied }) }), []);
  const id = Number(code.match(/return normalize\(update,\["(\d+)"/)?.[1]);
  if (id) { const u = update(); u.message.from.id = id; u.message.chat.id = id; assert.equal(run({ first: () => ({ json: u }) }).length, 1); }
});
test('workflow templates stay private by default; deployment binds local settings in memory', () => {
  const templates = validateWorkflows(); const original = JSON.stringify(templates);
  const router = templates.find(w => w.id === 'ddTelegramRouter01');
  assert.equal(router.nodes[0].credentials.telegramApi.id, 'BIND_EXISTING_TELEGRAM_CREDENTIAL');
  const runTemplate = new Function('$input', router.nodes[1].parameters.jsCode);
  assert.deepEqual(runTemplate({ first: () => ({ json: update() }) }), []);
  const bound = bindWorkflows(templates, { TELEGRAM_ALLOWED_USER_IDS: '123', N8N_TELEGRAM_CREDENTIAL_ID: 'test-credential', TELEGRAM_BOT_USERNAME: 'DisciplineBot', DD_TELEGRAM_TRIGGER_NODE_ID: 'a'.repeat(64) });
  assert.equal(JSON.stringify(templates), original);
  const deployed = bound.find(w => w.id === 'ddTelegramRouter01');
  assert.equal(deployed.nodes[0].credentials.telegramApi.id, 'test-credential');
  assert.equal(deployed.nodes[0].id, 'a'.repeat(64));
  assert.equal(new Function('$input', deployed.nodes[1].parameters.jsCode)({ first: () => ({ json: update() }) }).length, 1);
  assert.throws(() => bindWorkflows(templates, {}));
});
