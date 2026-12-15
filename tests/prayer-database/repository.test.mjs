import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { createPool } from '../../src/database.mjs';
import { PrayerRepository, PrayerConflictError, PrayerStateError } from '../../src/prayers/repository.mjs';
import { localDate } from '../../src/utils/time.mjs';
if(process.env.DD_ISOLATED_PRAYER_TEST!=='1'||process.env.DD_DB_HOST!=='prayer-test-db'||!/^dd_prayer_test_[a-f0-9]{12}$/.test(process.env.POSTGRES_DB??'')) throw new Error('Refusing to run migrations outside disposable prayer test database');
const admin=new pg.Pool({host:process.env.DD_DB_HOST,user:'dd_test_admin',database:process.env.POSTGRES_DB,password:'isolated-test-fixture'});
const pool=createPool();
const repo=id=>new PrayerRepository(pool,String(id));
const context={latitude:0,longitude:0,timezone:'Asia/Beirut',calculationMethod:0,asrMethod:'standard'};
const schedule=(date='2026-01-01')=>({date,context,times:{fajr:`${date}T03:00:00Z`,dhuhr:`${date}T10:00:00Z`,asr:`${date}T13:00:00Z`,maghrib:`${date}T15:00:00Z`,isha:`${date}T17:00:00Z`},fetchedAt:'2025-12-31T20:00:00Z',expiresAt:'2026-01-02T00:00:00Z',rawResponse:{fixture:true}});
async function scoped(id,fn){const c=await pool.connect();try{await c.query('BEGIN');await c.query("SELECT set_config('daily_discipline.user_id',$1,true)",[String(id)]);const r=await fn(c);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
before(async()=>{
 await admin.query("CREATE ROLE dd_app LOGIN PASSWORD 'isolated-test-fixture' NOSUPERUSER NOBYPASSRLS");
 await admin.query('CREATE SCHEMA daily_discipline AUTHORIZATION dd_app');
 const c=await pool.connect();
 try{
  await c.query('BEGIN');for(const file of ['001_foundation.sql','002_response_receipts.sql'])await c.query(readFileSync(`database/migrations/${file}`,'utf8'));await c.query('COMMIT');
  await c.query('BEGIN');await c.query(readFileSync('database/migrations/003_prayer_foundation.sql','utf8'));
  await assert.rejects(c.query('SELECT 1/0'));await c.query('ROLLBACK');
  assert.equal((await c.query("SELECT to_regclass('daily_discipline.prayer_logs') AS table_name")).rows[0].table_name,null);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n,2);
  for(let pass=0;pass<2;pass++){await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(817346002)');for(const file of ['001_foundation.sql','002_response_receipts.sql','003_prayer_foundation.sql'])await c.query(readFileSync(`database/migrations/${file}`,'utf8'));await c.query('COMMIT');}
 }
 finally{c.release();}
 await admin.query('INSERT INTO daily_discipline.users(telegram_id) SELECT generate_series(1,30)');
 await admin.query("INSERT INTO daily_discipline.user_settings(user_id,language) VALUES(30,'ar'); INSERT INTO daily_discipline.telegram_messages(chat_id,message_id,direction,sent_at) VALUES(30,1,'outgoing',now()); INSERT INTO daily_discipline.processed_telegram_updates(update_id,chat_id,payload,status) VALUES(30,30,'{}','done')");
});
after(async()=>{await pool.end();await admin.end();});
test('migrations are idempotent, owned by the non-superuser, and force RLS',async()=>{
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n,3);
 const role=(await pool.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];assert.equal(role.rolsuper,false);assert.equal(role.rolbypassrls,false);
 const tables=(await pool.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid IN ('daily_discipline.prayer_settings'::regclass,'daily_discipline.prayer_schedules'::regclass,'daily_discipline.prayer_logs'::regclass,'daily_discipline.prayer_log_events'::regclass)")).rows;
 assert.equal(tables.length,4);assert(tables.every(t=>t.relrowsecurity&&t.relforcerowsecurity));
});
test('settings defaults and partial concurrent configuration retain both updates',async()=>{
 const r=repo(1);assert.equal((await r.getSettings()).timezone,'Asia/Beirut');assert.equal((await r.getSettings()).calculationMethod,null);
 await Promise.all([r.configure({latitude:0,longitude:0,locationName:'Fixture'}),r.configure({calculationMethod:2,asrMethod:'hanafi'})]);
 const s=await r.getSettings();assert.equal(s.latitude,0);assert.equal(s.calculationMethod,2);assert.equal(s.asrMethod,'hanafi');
 await r.configure({timezone:'UTC'});assert.equal((await r.getSettings()).locationName,'Fixture');
});
test('five completions persist actual time separately from server reporting time',async()=>{
 const r=repo(2);
 for(const prayer of ['fajr','dhuhr','asr','maghrib','isha']){const x=await r.complete({prayer,date:'2026-01-01',completedAt:'2026-01-01T10:00:00Z'});assert(x.changed);assert.equal(x.record.completedAt,'2026-01-01T10:00:00.000Z');assert(x.record.reportedAt>x.record.completedAt);assert.equal(x.record.timezone,'Asia/Beirut');}
 const day=await r.getDaily('2026-01-01');assert.equal(day.prayers.filter(p=>p.state==='completed').length,5);
});
test('an unknown actual time stays null; absent records remain unrecorded',async()=>{
 const r=repo(3);const x=await r.complete({date:'2026-01-01',prayer:'fajr'});assert.equal(x.record.completedAt,null);
 const day=await r.getDaily('2026-01-01');assert.equal(day.prayers[0].state,'completed');assert(day.prayers.slice(1).every(p=>p.state==='unrecorded'&&p.record===null));
 assert((await r.getDaily('2020-01-01')).prayers.every(p=>p.state==='unrecorded'));
});
test('concurrent duplicate completions create one row and one audit event',async()=>{
 const r=repo(4);const results=await Promise.all(Array.from({length:8},()=>r.complete({date:'2026-01-01',prayer:'fajr',completedAt:'2026-01-01T03:00:00Z'})));
 assert.equal(results.filter(x=>x.changed).length,1);assert.equal(new Set(results.map(x=>x.record.id)).size,1);
 assert.equal((await r.getEvents({date:'2026-01-01',prayer:'fajr'})).length,1);
 const duplicate=await r.complete({date:'2026-01-01',prayer:'fajr',completedAt:'2026-01-01T04:00:00Z'});assert.equal(duplicate.record.completedAt,'2026-01-01T03:00:00.000Z');
});
test('correction, undo, duplicate undo, restoration and append-only event history',async()=>{
 const r=repo(5);const first=(await r.complete({date:'2026-01-01',prayer:'fajr'})).record;
 const corrected=(await r.correct({date:first.date,prayer:first.prayer,completedAt:'2026-01-01T04:00:00Z',expectedRevision:1})).record;
 assert.equal(corrected.revision,2);assert.equal(corrected.reportedAt,first.reportedAt);
 assert.equal((await r.correct({date:first.date,prayer:first.prayer,completedAt:corrected.completedAt,expectedRevision:1})).changed,false);
 const undone=await r.undo({date:first.date,prayer:first.prayer,expectedRevision:2});assert.equal(undone.record.revision,3);
 assert.equal((await r.undo({date:first.date,prayer:first.prayer,expectedRevision:2})).changed,false);
 assert.equal((await r.getDaily(first.date)).prayers[0].state,'unrecorded');
 await assert.rejects(r.correct({date:first.date,prayer:first.prayer,completedAt:null,expectedRevision:3}),PrayerStateError);
 assert.equal((await r.complete({date:first.date,prayer:first.prayer,completedAt:corrected.completedAt})).record.revision,4);
 assert.deepEqual((await r.getEvents({date:first.date,prayer:first.prayer})).map(e=>e.action),['restore','undo','correct','complete']);
 await assert.rejects(scoped(5,c=>c.query('UPDATE prayer_log_events SET completed_at=NULL')),e=>e.code==='23514');
});
test('stale corrections/undo are rejected and competing corrections serialize',async()=>{
 const r=repo(6);await r.complete({date:'2026-01-01',prayer:'asr'});
 const changes=await Promise.allSettled(['13:00:00','14:00:00'].map(t=>r.correct({date:'2026-01-01',prayer:'asr',completedAt:`2026-01-01T${t}Z`,expectedRevision:1})));
 assert.equal(changes.filter(x=>x.status==='fulfilled').length,1);assert(changes.find(x=>x.status==='rejected').reason instanceof PrayerConflictError);
 await assert.rejects(r.undo({date:'2026-01-01',prayer:'asr',expectedRevision:1}),PrayerConflictError);
});
test('historical ranges, inclusive boundaries, pagination and undone visibility',async()=>{
 const r=repo(7);await r.complete({date:'2025-12-31',prayer:'fajr'});await r.complete({date:'2026-01-01',prayer:'fajr'});await r.complete({date:'2026-01-01',prayer:'isha'});
 await r.undo({date:'2026-01-01',prayer:'fajr',expectedRevision:1});
 const q={from:'2025-12-31',to:'2026-01-01'};assert.equal((await r.getHistory(q)).length,2);assert.equal((await r.getHistory({...q,includeUndone:true})).length,3);
 assert.equal((await r.getHistory({...q,limit:1,offset:1}))[0].date,'2025-12-31');
});
test('Beirut completion dates follow actual time, explicit prayer dates allow late reporting',async()=>{
 const r=repo(8);
 assert.equal((await r.complete({prayer:'isha',completedAt:'2026-01-01T22:30:00Z'})).record.date,'2026-01-02');
 assert.equal((await r.complete({prayer:'isha',date:'2026-01-01',completedAt:'2026-01-01T22:30:00Z'})).record.date,'2026-01-01');
 assert.equal((await r.getDaily(null,{at:'2026-01-01T22:30:00Z'})).date,'2026-01-02');
 await r.configure({timezone:'UTC'});assert.equal((await r.getDaily('2026-01-01')).prayers[4].record.timezone,'Asia/Beirut');
});
test('Node and PostgreSQL agree on Beirut dates across DST boundaries',async()=>{
 for(const at of ['2026-03-28T21:59:59Z','2026-03-28T22:00:00Z','2026-10-24T20:59:59Z','2026-10-24T21:00:00Z','2026-10-24T22:00:00Z']){
 const pgDate=(await pool.query("SELECT ($1::timestamptz AT TIME ZONE 'Asia/Beirut')::date::text AS day",[at])).rows[0].day;assert.equal(pgDate,localDate(new Date(at),'Asia/Beirut'));
 }
});
test('schedule cache round-trips, expires, allows explicit stale reads and separates context',async()=>{
 const r=repo(9);const s=schedule();const saved=await r.saveSchedule(s);assert(saved.written);assert.equal(saved.schedule.fajr,'2026-01-01T03:00:00.000Z');
 const lookup={date:s.date,context:s.context,at:'2026-01-01T12:00:00Z'};assert.equal((await r.getSchedule(lookup)).expired,false);
 assert.equal(await r.getSchedule({...lookup,at:s.expiresAt}),null);assert.equal((await r.getSchedule({...lookup,at:s.expiresAt,includeExpired:true})).expired,true);
 assert.equal(await r.getSchedule({...lookup,context:{...context,asrMethod:'hanafi'}}),null);
 assert.equal(await r.getSchedule({...lookup,context:{...context,calculationMethod:2}}),null);
 assert.equal(await r.getSchedule({...lookup,context:{...context,latitude:1}}),null);
 assert.equal(await repo(10).getSchedule(lookup),null);
});
test('newer cache entries cannot be overwritten by an older fetch',async()=>{
 const r=repo(11);const s=schedule();await r.saveSchedule(s);
 const older={...s,fetchedAt:'2025-12-30T00:00:00Z',times:{...s.times,isha:'2026-01-01T18:00:00Z'}};
 const result=await r.saveSchedule(older);assert.equal(result.written,false);assert.equal(result.schedule.isha,'2026-01-01T17:00:00.000Z');
 const newer={...older,fetchedAt:'2026-01-01T00:00:00Z'};assert.equal((await r.saveSchedule(newer)).schedule.isha,'2026-01-01T18:00:00.000Z');
});
test('row-level isolation covers settings, logs, schedules and events and resets on pool reuse',async()=>{
 const a=repo(12),b=repo(13);await a.configure({...context,locationName:'private fixture'});await a.complete({date:'2026-01-01',prayer:'fajr'});await a.saveSchedule(schedule());
 assert.equal((await b.getSettings()).locationName,null);assert.equal((await b.getHistory({from:'2026-01-01',to:'2026-01-01'})).length,0);assert.equal((await b.getEvents({date:'2026-01-01',prayer:'fajr'})).length,0);
 await scoped(13,async c=>{for(const table of ['prayer_settings','prayer_logs','prayer_schedules','prayer_log_events'])assert.equal((await c.query(`SELECT * FROM daily_discipline.${table} WHERE user_id=12`)).rowCount,0)});
 await assert.rejects(scoped(13,c=>c.query("INSERT INTO prayer_logs(user_id,prayer_date,prayer,timezone) VALUES(12,'2026-01-02','fajr','Asia/Beirut')")),e=>e.code==='42501');
 for(const table of ['prayer_settings','prayer_logs','prayer_schedules','prayer_log_events'])assert.equal((await pool.query(`SELECT * FROM daily_discipline.${table}`)).rowCount,0);
});
test('database constraints reject invalid settings, prayer identities and future completion times atomically',async()=>{
 for(const sql of ["INSERT INTO prayer_settings(user_id,timezone) VALUES(14,'Invalid/Zone')","INSERT INTO prayer_settings(user_id,latitude) VALUES(14,0)","INSERT INTO prayer_logs(user_id,prayer_date,prayer,timezone) VALUES(14,'2026-01-01','invalid','UTC')","INSERT INTO prayer_logs(user_id,prayer_date,prayer,timezone) VALUES(14,'infinity','fajr','UTC')"])
  await assert.rejects(scoped(14,c=>c.query(sql)),e=>e.code==='23514');
 await assert.rejects(repo(14).complete({date:'2026-01-01',prayer:'fajr',completedAt:'9999-01-01T00:00:00Z'}),e=>e.code==='23514');
 assert.equal((await repo(14).getHistory({from:'2026-01-01',to:'2026-01-01',includeUndone:true})).length,0);
 assert.equal((await repo(14).getEvents({date:'2026-01-01',prayer:'fajr'})).length,0);
 await repo(14).complete({date:'2026-01-01',prayer:'fajr'});
 await assert.rejects(repo(14).correct({date:'2026-01-01',prayer:'fajr',completedAt:'9999-01-01T00:00:00Z',expectedRevision:1}),e=>e.code==='23514');
 assert.equal((await repo(14).getDaily('2026-01-01')).prayers[0].record.revision,1);
 assert.equal((await repo(14).getEvents({date:'2026-01-01',prayer:'fajr'})).length,1);
});
test('reapplying the migration preserves settings, cache, logs and audit records',async()=>{
 const counts=async()=>{const values=[];for(const table of ['users','user_settings','telegram_messages','processed_telegram_updates','prayer_settings','prayer_schedules','prayer_logs','prayer_log_events'])values.push((await admin.query(`SELECT count(*)::int AS n FROM daily_discipline.${table}`)).rows[0].n);return values;};
 const before=await counts();
 const c=await pool.connect();try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(817346002)');await c.query(readFileSync('database/migrations/003_prayer_foundation.sql','utf8'));await c.query('COMMIT');}finally{c.release();}
 assert.deepEqual(await counts(),before);
});
