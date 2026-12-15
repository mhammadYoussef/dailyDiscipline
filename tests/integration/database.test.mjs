import test from 'node:test';
import assert from 'node:assert/strict';
import { containerScript } from '../../scripts/docker.mjs';
test('real PostgreSQL: role isolation, FK/unique/check constraints, transactional tracking and deduplication, clear preserves settings', () => {
  const result = containerScript('app', `
import assert from 'node:assert/strict';
import {createPool,Store} from './src/database.mjs';
const pool=createPool(); const c=await pool.connect();
const store=new Store(c); const id='999999999999';
try {
 await c.query('BEGIN');
 assert.equal((await c.query('SELECT current_user')).rows[0].current_user,'dd_app');
 assert.equal((await c.query("SELECT has_table_privilege(current_user,'public.credentials_entity','SELECT') AS allowed")).rows[0].allowed,false);
 await c.query('INSERT INTO users(telegram_id) VALUES($1)',[id]);
 await c.query('INSERT INTO user_settings(user_id,language) VALUES($1,$2)',[id,'ar']);
 await store.track(id,1,'incoming',new Date()); await store.track(id,1,'incoming',new Date());
 await store.track(id,2,'outgoing',new Date(Date.now()-49*3600000));
 assert.equal((await c.query('SELECT count(*)::int AS n FROM telegram_messages WHERE chat_id=$1',[id])).rows[0].n,2);
 assert.deepEqual(await store.deletable(id),[1]);
 await store.mark(id,[1],'deleted');
 assert.equal(await store.language(id),'ar');
 assert.equal((await c.query('SELECT count(*)::int AS n FROM users WHERE telegram_id=$1',[id])).rows[0].n,1);
 for (const sql of ["INSERT INTO telegram_messages(chat_id,message_id,direction,sent_at) VALUES(999999999998,1,'incoming',now())", "INSERT INTO telegram_messages(chat_id,message_id,direction,sent_at) VALUES(999999999999,3,'bad',now())"]) {
   await c.query('SAVEPOINT integrity_check');
   await assert.rejects(c.query(sql)); await c.query('ROLLBACK TO SAVEPOINT integrity_check');
 }
 await c.query('INSERT INTO processed_telegram_updates(update_id,chat_id,payload) VALUES(-999999999999,$1,$2)',[id,{}]);
 assert.equal((await c.query('INSERT INTO processed_telegram_updates(update_id,chat_id,payload) VALUES(-999999999999,$1,$2) ON CONFLICT DO NOTHING RETURNING update_id',[id,{}])).rowCount,0);
 await c.query('ROLLBACK'); console.log('database integration assertions passed; fixtures rolled back');
} finally {c.release();await pool.end();}
`);
  assert.match(result, /assertions passed/);
});
test('running private HTTP API rejects missing credentials and malformed input', () => {
  const result = containerScript('app', `
import assert from 'node:assert/strict';
const url='http://127.0.0.1:3000/updates';
assert.equal((await fetch(url,{method:'POST',body:'{}'})).status,401);
assert.equal((await fetch(url,{method:'POST',headers:{'x-dd-key':process.env.DD_INTERNAL_API_KEY},body:'not-json'})).status,400);
const r=await fetch(url,{method:'POST',headers:{'x-dd-key':process.env.DD_INTERNAL_API_KEY},body:'{}'});
assert.equal(r.status,200);assert.equal((await r.json()).accepted,false);
console.log('private HTTP authorization assertions passed');
`);
  assert.match(result, /assertions passed/);
});
