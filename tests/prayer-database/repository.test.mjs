import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { createPool } from '../../src/database.mjs';
import { PrayerRepository, PrayerConflictError, PrayerStateError } from '../../src/prayers/repository.mjs';
import { localDate } from '../../src/utils/time.mjs';
import {AladhanClient,PrayerProviderError} from '../../src/prayers/aladhan.mjs';
import {PrayerScheduleService} from '../../src/prayers/schedule-service.mjs';
import {providerFetcher,fixtureContext,fixtureDate} from '../fixtures/aladhan.mjs';
import { PrayerInterfaceRepository } from '../../src/prayers/interface-repository.mjs';
import { interfaceHarness } from '../fixtures/prayer-interface.mjs';
import { Store } from '../../src/database.mjs';
import { PRAYERS } from '../../src/prayers/validation.mjs';
import { TelegramError } from '../../src/telegram/api.mjs';
import { spawn } from 'node:child_process';
import {shiftDate} from '../../src/prayers/calendar.mjs';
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
  for(let pass=0;pass<2;pass++){
   await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(817346002)');
   for(const file of ['001_foundation.sql','002_response_receipts.sql','003_prayer_foundation.sql','004_prayer_schedule_api.sql','005_prayer_interface.sql']){
    if(file==='004_prayer_schedule_api.sql'&&pass===0){
     await c.query('INSERT INTO users(telegram_id) VALUES(29)');await c.query("SELECT set_config('daily_discipline.user_id','29',true)");
     await c.query("INSERT INTO prayer_settings(user_id,latitude,longitude,timezone,calculation_method) VALUES(29,1,1,'UTC',3)");
     await c.query("INSERT INTO prayer_schedules(user_id,local_date,latitude,longitude,timezone,calculation_method,asr_method,source,fajr_at,dhuhr_at,asr_at,maghrib_at,isha_at,fetched_at,expires_at) VALUES(29,'2026-01-01',1,1,'UTC',3,'standard','manual','2026-01-01T03:00Z','2026-01-01T10:00Z','2026-01-01T13:00Z','2026-01-01T15:00Z','2026-01-01T17:00Z','2025-12-31T20:00Z','2026-01-02T00:00Z')");
     await c.query('SAVEPOINT api_migration_rollback');await c.query(readFileSync(`database/migrations/${file}`,'utf8'));await assert.rejects(c.query('SELECT 1/0'));await c.query('ROLLBACK TO SAVEPOINT api_migration_rollback');
     assert.equal((await c.query("SELECT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='daily_discipline.prayer_schedules'::regclass AND attname='sunrise_at' AND NOT attisdropped) AS present")).rows[0].present,false);
    }
    if(file==='005_prayer_interface.sql'&&pass===0){
     await c.query('SAVEPOINT interface_migration_rollback');await c.query(readFileSync(`database/migrations/${file}`,'utf8'));await assert.rejects(c.query('SELECT 1/0'));await c.query('ROLLBACK TO SAVEPOINT interface_migration_rollback');
     assert.equal((await c.query("SELECT to_regclass('daily_discipline.prayer_interface_states') AS name")).rows[0].name,null);
    }
    await c.query(readFileSync(`database/migrations/${file}`,'utf8'));
   }
   await c.query('COMMIT');
  }
 }
 finally{c.release();}
 await admin.query('INSERT INTO daily_discipline.users(telegram_id) SELECT generate_series(1,80) ON CONFLICT DO NOTHING');
 await admin.query("INSERT INTO daily_discipline.user_settings(user_id,language) VALUES(30,'ar'); INSERT INTO daily_discipline.telegram_messages(chat_id,message_id,direction,sent_at) VALUES(30,1,'outgoing',now()); INSERT INTO daily_discipline.processed_telegram_updates(update_id,chat_id,payload,status) VALUES(30,30,'{}','done')");
});
after(async()=>{await pool.end();await admin.end();});
test('migrations are idempotent, owned by the non-superuser, and force RLS',async()=>{
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM schema_migrations')).rows[0].n,5);
 const role=(await pool.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];assert.equal(role.rolsuper,false);assert.equal(role.rolbypassrls,false);
 const tables=(await pool.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid IN ('daily_discipline.prayer_settings'::regclass,'daily_discipline.prayer_schedules'::regclass,'daily_discipline.prayer_logs'::regclass,'daily_discipline.prayer_log_events'::regclass)")).rows;
 assert.equal(tables.length,4);assert(tables.every(t=>t.relrowsecurity&&t.relforcerowsecurity));
});
test('current application source starts against migrated isolated schema and enforces HTTP authorization',async()=>{
 const key='isolated-http-fixture-key-for-tests';
 const child=spawn(process.execPath,['src/server.mjs'],{env:{...process.env,TELEGRAM_ALLOWED_USER_IDS:'59',TELEGRAM_BOT_TOKEN:'fixture-unused',DD_INTERNAL_API_KEY:key},stdio:['ignore','pipe','pipe']});
 let output='';child.stdout.on('data',data=>{output+=data});child.stderr.resume();
 const exited=new Promise(resolve=>child.once('exit',resolve));
 try{
  await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>{clearInterval(poll);reject(new Error('Isolated source startup failed'));},8000);const poll=setInterval(()=>{if(output.includes('"code":"ready"')){clearTimeout(timeout);clearInterval(poll);resolve();}},20);});
  const base='http://127.0.0.1:3000';assert.equal((await fetch(`${base}/health`)).status,200);assert.equal((await fetch(`${base}/updates`,{method:'POST',body:'{}'})).status,401);assert.equal((await fetch(`${base}/updates`,{method:'POST',headers:{'x-dd-key':key},body:'not-json'})).status,400);
  const response=await fetch(`${base}/updates`,{method:'POST',headers:{'x-dd-key':key},body:'{}'});assert.deepEqual(await response.json(),{accepted:false});
 }finally{child.kill('SIGTERM');await exited;}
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
test('migration 004 preserves legacy five-time schedules without fabricating Sunrise',async()=>{
 const r=repo(29);const legacy=await r.getSchedule({date:'2026-01-01',context:{latitude:1,longitude:1,timezone:'UTC',calculationMethod:3,asrMethod:'standard'},at:'2026-01-01T12:00:00Z'});
 assert.equal(legacy.sunrise,null);assert.equal(legacy.settingsRevision,null);assert.equal(legacy.fajr,'2026-01-01T03:00:00.000Z');assert.equal((await r.getScheduleConfiguration()).revision,1);
});
test('settings revisions invalidate calculation changes, including switching back, but preserve label-only cache validity',async()=>{
 const r=repo(15);await r.configure(fixtureContext);const first=await r.getScheduleConfiguration();assert.equal(first.revision,1);
 await r.configure({locationName:'Fixture renamed'});assert.equal((await r.getScheduleConfiguration()).revision,1);
 await r.configure({asrMethod:'hanafi'});assert.equal((await r.getScheduleConfiguration()).revision,2);
 await r.configure({asrMethod:'standard'});assert.equal((await r.getScheduleConfiguration()).revision,3);
});
test('API service persists Sunrise and reuses PostgreSQL cache across service/repository instances with user isolation',async()=>{
 const r=repo(16);await r.configure(fixtureContext);const mock=providerFetcher(),client=new AladhanClient({fetcher:mock.fetcher});const now=()=>new Date('2026-01-01T00:00:00Z');
 const service=new PrayerScheduleService(r,{provider:client,now});const results=await Promise.all(Array.from({length:10},()=>service.get({date:fixtureDate})));
 assert(results.every(x=>['fresh','cached'].includes(x.state)));assert(results.some(x=>x.state==='fresh'));assert.equal(mock.calls.filter(x=>x.includes('/timings/')).length,1);assert.equal(results[0].schedule.times.sunrise,'2026-01-01T04:30:00.000Z');
 const restarted=new PrayerScheduleService(repo(16),{provider:{getSchedule:async()=>{throw new Error('offline fixture')}},now});assert.equal((await restarted.get({date:fixtureDate})).state,'cached');
 assert((await r.getDaily(fixtureDate)).prayers.every(x=>x.state==='unrecorded'));assert.throws(()=>r.complete({date:fixtureDate,prayer:'sunrise'}));
 const b=repo(17);await b.configure(fixtureContext);const second=new PrayerScheduleService(b,{provider:client,now});assert.equal((await second.get({date:fixtureDate})).state,'fresh');assert.equal(mock.calls.filter(x=>x.includes('/timings/')).length,2);
});
test('persistent stale fallback is exact and settings changes invalidate it without deleting cached rows',async()=>{
 const r=repo(18);await r.configure(fixtureContext);let instant=new Date('2026-01-01T00:00:00Z');const now=()=>new Date(instant);
 const mock=providerFetcher(),client=new AladhanClient({fetcher:mock.fetcher});const service=new PrayerScheduleService(r,{provider:client,now,cacheTtlMs:1000});
 await service.get({date:fixtureDate});instant=new Date(+instant+2000);client.getSchedule=async()=>{throw new PrayerProviderError('dns','network_error',{networkCode:'EAI_AGAIN'})};
 assert.equal((await service.get({date:fixtureDate})).state,'expired');assert.equal((await service.get({date:fixtureDate,allowStale:false})).state,'unavailable');assert.equal((await service.get({date:'2026-01-02'})).state,'unavailable');
 await r.configure({calculationMethod:2});assert.equal((await service.get({date:fixtureDate})).state,'unavailable');await r.configure({calculationMethod:3});assert.equal((await service.get({date:fixtureDate})).state,'unavailable');
 assert.equal((await scoped(18,c=>c.query('SELECT count(*)::int AS n FROM prayer_schedules'))).rows[0].n,1);
});
test('repository prevents late old-configuration API responses from being persisted',async()=>{
 const r=repo(19);await r.configure(fixtureContext);const mock=providerFetcher(),client=new AladhanClient({fetcher:mock.fetcher});const original=client.getSchedule.bind(client);
 client.getSchedule=async args=>{const response=await original(args);await r.configure({asrMethod:'hanafi'});return response;};
 const service=new PrayerScheduleService(r,{provider:client,now:()=>new Date('2026-01-01T00:00:00Z')});assert.equal((await service.get({date:fixtureDate})).reason,'configuration_changed');
 assert.equal((await scoped(19,c=>c.query('SELECT count(*)::int AS n FROM prayer_schedules'))).rows[0].n,0);
});
test('Sunrise constraints and response revalidation prevent serving corrupted persisted schedules',async()=>{
 const r=repo(20);await r.configure(fixtureContext);const mock=providerFetcher(),client=new AladhanClient({fetcher:mock.fetcher}),now=()=>new Date('2026-01-01T00:00:00Z');const service=new PrayerScheduleService(r,{provider:client,now});await service.get({date:fixtureDate});
 await assert.rejects(scoped(20,c=>c.query('UPDATE prayer_schedules SET sunrise_at=fajr_at')),e=>e.code==='23514');
 await scoped(20,c=>c.query("UPDATE prayer_schedules SET raw_response=jsonb_set(raw_response,'{data,meta,school}','\"HANAFI\"')"));
 client.getSchedule=async()=>{throw new Error('offline fixture')};const result=await service.get({date:fixtureDate});assert.equal(result.state,'unavailable');assert.equal(result.schedule,null);
});
test('reapplying API migration preserves settings revisions, cache and completion history',async()=>{
 const snapshot=async()=>({settings:(await admin.query('SELECT user_id::text,settings_revision FROM daily_discipline.prayer_settings ORDER BY user_id')).rows,schedules:(await admin.query('SELECT id,settings_revision,sunrise_at FROM daily_discipline.prayer_schedules ORDER BY id')).rows,events:(await admin.query('SELECT count(*)::int AS n FROM daily_discipline.prayer_log_events')).rows[0].n});
 const before=await snapshot();const c=await pool.connect();try{await c.query('BEGIN');await c.query(readFileSync('database/migrations/004_prayer_schedule_api.sql','utf8'));await c.query('COMMIT');}finally{c.release();}
 assert.deepEqual(await snapshot(),before);
});

const uiRepo=id=>new PrayerInterfaceRepository(pool,String(id));
const uiFixture=(id,options={})=>interfaceHarness({repo:uiRepo(id),store:new Store(pool),...options});
test('Telegram configuration persists drafts across instances and requires explicit Asr confirmation',async()=>{
 const f=uiFixture(31);await f.dispatch('dd:menu:prayer',{callback:true});await f.dispatch('Test location');
 const restart=uiFixture(31);assert.equal((await uiRepo(31).getInterface()).state.step,1);
 await restart.dispatch('50, 1');await restart.dispatch('Asia/Beirut');await restart.press('method','3');
 assert.equal((await uiRepo(31).getSettings()).latitude,null);assert.equal((await uiRepo(31).getInterface()).confirmedRevision,null);
 await restart.press('asr','hanafi');await restart.press('save');
 assert.equal((await uiRepo(31).getSettings()).asrMethod,'hanafi');assert.equal((await uiRepo(31).getInterface()).confirmedRevision,1);assert.match(restart.last.text,/05:00/);assert.match(restart.last.text,/Sunrise \(information only\)/);
});
test('Telegram records all five prayers once, stores unknown actual times and renders 100 percent',async()=>{
 const f=uiFixture(32);await f.configure();
 for(const name of PRAYERS){await f.press('pick',name);const data=f.last.reply_markup.inline_keyboard[0][0].callback_data;await f.press('complete');await f.dispatch(data,{callback:true});}
 assert.match(f.last.text,/5\/5 · 100%/);const rows=await uiRepo(32).getHistory({from:fixtureDate,to:fixtureDate});assert.equal(rows.length,5);assert(rows.every(r=>r.completedAt===null&&r.reportedAt&&r.revision===1));
 for(const prayer of PRAYERS)assert.equal((await uiRepo(32).getEvents({date:fixtureDate,prayer})).length,1);
 const reboot=uiFixture(32);await reboot.dispatch('dd:menu:prayer',{callback:true});assert.match(reboot.last.text,/5\/5 · 100%/);
});
test('Telegram correction, unknown reset, undo and restoration preserve reporting time and revision history',async()=>{
 const f=uiFixture(33);await f.configure();await f.press('pick','fajr');await f.press('complete');const r=uiRepo(33),initial=(await r.getDaily(fixtureDate)).prayers[0].record;
 await f.press('pick','fajr');await f.press('correct');await f.dispatch('2026-01-01T05:10:00+02:00');let record=(await r.getDaily(fixtureDate)).prayers[0].record;assert.equal(record.completedAt,'2026-01-01T03:10:00.000Z');assert.equal(record.reportedAt,initial.reportedAt);assert.equal(record.revision,2);
 await f.press('pick','fajr');await f.press('correct');await f.dispatch('unknown');assert.equal((await r.getDaily(fixtureDate)).prayers[0].record.completedAt,null);
 await f.press('pick','fajr');const staleUndo=f.last.reply_markup.inline_keyboard[0][0].callback_data;await f.press('undo');assert.match(f.last.text,/0\/5 · 0%/);
 await f.press('pick','fajr');await f.press('restore');await f.dispatch(staleUndo,{callback:true});assert.equal((await r.getDaily(fixtureDate)).prayers[0].state,'completed');assert.deepEqual((await r.getEvents({date:fixtureDate,prayer:'fajr'})).map(e=>e.action),['restore','undo','correct','correct','complete']);
});
test('two concurrent interface mutations claim the token once and preserve one audit event',async()=>{
 const f=uiFixture(34);await f.configure();await f.press('pick','fajr');const s=(await uiRepo(34).getInterface()).state;
 const results=await Promise.allSettled([1,2].map(()=>uiRepo(34).mutateInterface({token:s.token,operation:'complete',at:new Date('2026-01-01T12:00:00Z')})));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected'&&r.reason instanceof PrayerConflictError).length,1);assert.equal((await uiRepo(34).getEvents({date:fixtureDate,prayer:'fajr'})).length,1);
});
test('stale record revisions and changed prayer settings cannot be overwritten by old Telegram buttons',async()=>{
 const f=uiFixture(35);await f.configure();await f.press('pick','fajr');await f.press('complete');await f.press('pick','fajr');const old=f.last.reply_markup.inline_keyboard[0][0].callback_data;
 await repo(35).correct({date:fixtureDate,prayer:'fajr',completedAt:'2026-01-01T04:00:00Z',expectedRevision:1});await f.dispatch(old,{callback:true});assert.equal((await repo(35).getDaily(fixtureDate)).prayers[0].record.revision,2);
 await f.press('pick','fajr');const oldSettings=f.last.reply_markup.inline_keyboard[0][0].callback_data;await repo(35).configure({timezone:'UTC'});await f.dispatch(oldSettings,{callback:true});assert.equal((await repo(35).getDaily(fixtureDate)).prayers[0].state,'completed');assert.equal((await uiRepo(35).getInterface()).state.kind,'wizard');
});
test('Beirut midnight and DST boundaries reject yesterday buttons and do not move the selected prayer date',async()=>{
 for(const [id,before,after] of [[36,'2026-01-01T21:59:59Z','2026-01-01T22:00:00Z'],[37,'2026-03-28T21:59:59Z','2026-03-28T22:00:00Z']]){
  let instant=new Date(before);const f=uiFixture(id,{now:()=>new Date(instant)});await f.configure();await f.press('pick','fajr');const old=f.last.reply_markup.inline_keyboard[0][0].callback_data,day=localDate(instant,'Asia/Beirut');instant=new Date(after);await f.dispatch(old,{callback:true});assert.equal((await repo(id).getDaily(day)).prayers[0].state,'unrecorded');assert(f.last.text.includes(localDate(instant,'Asia/Beirut')));
 }
});
test('prayer records remain available offline; exact stale cache is labeled and missing-day times stay unavailable',async()=>{
 let instant=new Date('2026-01-01T12:00:00Z');const mock=providerFetcher(),client=new AladhanClient({fetcher:mock.fetcher});
 const f=uiFixture(38,{provider:client,now:()=>new Date(instant),serviceFactory:r=>new PrayerScheduleService(r,{provider:client,now:()=>new Date(instant),cacheTtlMs:1})});await f.configure();instant=new Date(+instant+10);client.getSchedule=async()=>{throw new PrayerProviderError('tls','network_error')};await f.press('today');assert.match(f.last.text,/Stale cached schedule/);
 await f.press('pick','fajr');await f.press('complete');assert.match(f.last.text,/1\/5 · 20%/);
 instant=new Date('2026-01-02T12:00:00Z');await f.dispatch('dd:menu:prayer',{callback:true});assert.match(f.last.text,/times are unavailable/);await f.press('pick','dhuhr');await f.press('complete');assert.equal((await repo(38).getDaily('2026-01-02')).prayers[1].state,'completed');
});
test('clear and /clear preserve real prayer settings, schedules, records and append-only audit events',async()=>{
 const f=uiFixture(39,{now:()=>new Date()});await f.configure();await f.press('pick','fajr');await f.press('complete');const r=uiRepo(39),cfg=await r.getSettings(),date=localDate(new Date(),cfg.timezone),before=await r.getHistory({from:date,to:date}),events=await r.getEvents({date,prayer:'fajr'});
 for(const command of ['clear','/clear']){
  await f.dispatch(command);assert.match(f.last.text,/Welcome/);assert.deepEqual(await r.getSettings(),cfg);assert.deepEqual(await r.getHistory({from:date,to:date}),before);assert.deepEqual(await r.getEvents({date,prayer:'fajr'}),events);assert.equal((await r.getInterface()).state,null);assert.equal((await scoped(39,c=>c.query('SELECT count(*)::int AS n FROM prayer_schedules'))).rows[0].n,1);
 }
 assert(f.calls.some(c=>c.method==='deleteMessages'));assert((await pool.query("SELECT count(*)::int AS n FROM telegram_messages WHERE chat_id=39 AND direction='outgoing' AND status='tracked'")).rows[0].n>=1);
});
test('interface state has forced RLS, rejects cross-user access and migration reapplication preserves drafts',async()=>{
 const r=uiRepo(40);await r.setInterface({token:'abcdef123456',kind:'wizard',step:0,expiresAt:'2026-01-01T13:00:00Z'});const before=await r.getInterface();
 assert.equal((await uiRepo(41).getInterface()).state,null);assert.equal((await pool.query('SELECT * FROM prayer_interface_states')).rowCount,0);
 await assert.rejects(scoped(41,c=>c.query("INSERT INTO prayer_interface_states(user_id,state) VALUES(40,'{}')")),e=>e.code==='42501');
 const c=await pool.connect();try{await c.query('BEGIN');await c.query(readFileSync('database/migrations/005_prayer_interface.sql','utf8'));await c.query('COMMIT');}finally{c.release();}assert.deepEqual(await r.getInterface(),before);
 const flags=(await pool.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='daily_discipline.prayer_interface_states'::regclass")).rows[0];assert(flags.relrowsecurity&&flags.relforcerowsecurity);
});
test('stale configuration drafts cannot overwrite a newer configuration',async()=>{
 const f=uiFixture(42);await f.dispatch('dd:menu:prayer',{callback:true});await f.dispatch('Test');await f.dispatch('50, 1');await f.dispatch('Asia/Beirut');await f.press('method','3');await f.press('asr','hanafi');
 await repo(42).configure({...fixtureContext,locationName:'Newer configuration'});await f.press('save');assert.equal((await repo(42).getSettings()).locationName,'Newer configuration');assert.equal((await uiRepo(42).getInterface()).confirmedRevision,null);
});
test('future actual times fail atomically and the user can correct them without losing completion',async()=>{
 const f=uiFixture(43);await f.configure();await f.press('pick','fajr');await f.press('complete');await f.press('pick','fajr');await f.press('correct');await f.dispatch('9999-01-01T05:00:00+02:00');assert.match(f.last.text,/Invalid input/);assert.equal((await repo(43).getDaily(fixtureDate)).prayers[0].record.revision,1);
 await f.dispatch('2026-01-01T05:00:00+02:00');assert.equal((await repo(43).getDaily(fixtureDate)).prayers[0].record.completedAt,'2026-01-01T03:00:00.000Z');
});
test('Arabic preference persists and rejected edit fallback is tracked in PostgreSQL',async()=>{
 const f=uiFixture(44);await f.store.language('44','ar'); // create the language row through normal ingestion first
 await f.dispatch('/start');await f.store.language('44','ar');await f.configure();assert.match(f.last.text,/صلوات اليوم/);
 f.api.failure=async method=>{if(method==='editMessageText')throw new TelegramError(400,'message to edit not found')};await f.press('today');
 assert.equal(f.calls.at(-1).method,'sendMessage');assert((await pool.query("SELECT count(*)::int AS n FROM telegram_messages WHERE chat_id=44 AND direction='outgoing'")).rows[0].n>=2);
 const reboot=uiFixture(44);await reboot.dispatch('dd:menu:prayer',{callback:true});assert.match(reboot.last.text,/صلوات اليوم/);
});
test('unauthorized prayer callbacks never enter the database, mutate records or receive acknowledgment',async()=>{
 const f=uiFixture(45);await f.configure();await f.press('pick','fajr');const data=f.last.reply_markup.inline_keyboard[0][0].callback_data,n=f.calls.length;
 await f.dispatch(null,{raw:{update_id:9999999,callback_query:{id:'unauthorized',data,from:{id:46},message:{message_id:123,date:1,chat:{id:45,type:'private'}}}}});
 assert.equal(f.calls.length,n);assert.equal((await repo(45).getDaily(fixtureDate)).prayers[0].state,'unrecorded');assert.equal((await pool.query('SELECT count(*)::int AS n FROM processed_telegram_updates WHERE update_id=9999999')).rows[0].n,0);
});

const historyNow=()=>new Date('2026-01-07T12:00:00Z');
const historyFixture=(id,options={})=>uiFixture(id,{now:historyNow,...options});
async function openPast(f,date='2026-01-06'){
 await f.dispatch('dd:menu:prayer',{callback:true});await f.press('history');
 if((await f.ui.repository(f.handler.config.ids[0]).getInterface()).state.date!==date){await f.press('date');await f.dispatch(date);}
}
test('history UI navigates stored calendar dates and returns to Today without changing records',async()=>{
 const f=historyFixture(47);await f.configure();await openPast(f);await f.press('prev');assert.equal((await uiRepo(47).getInterface()).state.date,'2026-01-05');await f.press('next');await f.press('date');await f.dispatch('2025-12-31');assert.match(f.last.text,/2025-12-31/);await f.press('today');assert.equal((await uiRepo(47).getInterface()).state.date,'2026-01-07');assert.equal((await repo(47).getHistory({from:'2025-01-01',to:'2026-12-31'})).length,0);
});
test('historical five-prayer logging is persistent, duplicate-safe and preserves unknown actual time',async()=>{
 const f=historyFixture(48);await f.configure();await openPast(f);
 for(const prayer of PRAYERS){await f.press('pick',prayer);const duplicate=f.last.reply_markup.inline_keyboard[0][0].callback_data;await f.press('complete');await f.dispatch(duplicate,{callback:true});assert.equal((await uiRepo(48).getInterface()).state.date,'2026-01-06');}
 assert.match(f.last.text,/5\/5 · 100%/);const records=await repo(48).getHistory({from:'2026-01-06',to:'2026-01-06'});assert.equal(records.length,5);assert(records.every(r=>r.completedAt===null&&r.date==='2026-01-06'&&r.timezone==='Asia/Beirut'&&r.revision===1));for(const prayer of PRAYERS)assert.equal((await repo(48).getEvents({date:'2026-01-06',prayer})).length,1);
 const reconstructed=historyFixture(48);await openPast(reconstructed);assert.match(reconstructed.last.text,/5\/5 · 100%/);
});
test('historical correction, undo and restoration retain the original date/report time and append audit events',async()=>{
 const f=historyFixture(49);await f.configure();await openPast(f);await f.press('pick','fajr');await f.press('complete');const original=(await repo(49).getDaily('2026-01-06')).prayers[0].record;
 await f.press('pick','fajr');await f.press('correct');await f.dispatch('2026-01-06T05:15:00+02:00');let record=(await repo(49).getDaily('2026-01-06')).prayers[0].record;assert.equal(record.completedAt,'2026-01-06T03:15:00.000Z');assert.equal(record.reportedAt,original.reportedAt);assert.equal(record.date,original.date);
 await f.press('pick','fajr');const stale=f.last.reply_markup.inline_keyboard[0][0].callback_data;await f.press('undo');assert.match(f.last.text,/0\/5 · 0%/);await f.press('pick','fajr');await f.press('restore');await f.dispatch(stale,{callback:true});record=(await repo(49).getDaily('2026-01-06')).prayers[0].record;assert.equal(record.timezone,'Asia/Beirut');assert.equal(record.revision,4);assert.equal(record.completedAt,'2026-01-06T03:15:00.000Z');assert.deepEqual((await repo(49).getEvents({date:'2026-01-06',prayer:'fajr'})).map(e=>e.action),['restore','undo','correct','complete']);
});
test('changed current timezone cannot reinterpret saved historical dates or new backfills on that recorded day',async()=>{
 const f=historyFixture(50);await f.configure();await repo(50).complete({date:'2026-01-06',prayer:'fajr'});const before=(await repo(50).getDaily('2026-01-06')).prayers[0].record;
 await repo(50).configure({timezone:'UTC',calculationMethod:2});await openPast(f);assert.match(f.last.text,/2026-01-06 · Asia\/Beirut/);await f.press('pick','dhuhr');await f.press('complete');const day=await repo(50).getDaily('2026-01-06');assert.equal(day.prayers[1].record.timezone,'Asia/Beirut');assert.deepEqual(day.prayers[0].record,before);assert.equal((await repo(50).getSettings()).timezone,'UTC');
});
test('old-context saved schedules remain available offline after cache expiration and profile changes',async()=>{
 let instant=new Date('2026-01-07T12:00:00Z');const mock=providerFetcher(),provider=new AladhanClient({fetcher:mock.fetcher});const f=historyFixture(51,{provider,now:()=>new Date(instant)});await f.configure();const service=f.ui.service(uiRepo(51));await service.get({date:'2026-01-06'});
 const original=(await uiRepo(51).getStoredSchedules({date:'2026-01-06'}))[0];await repo(51).configure({timezone:'UTC',calculationMethod:2,asrMethod:'hanafi'});instant=new Date('2026-01-20T12:00:00Z');provider.getSchedule=async()=>{throw new PrayerProviderError('dns','network_error')};const count=mock.calls.length;
 await openPast(f);assert.match(f.last.text,/Saved provider schedule snapshot/);assert.match(f.last.text,/Archive cache expiry/);assert.match(f.last.text,/Calculation method: 3/);assert.match(f.last.text,/Timezone: Asia\/Beirut/);assert.equal(mock.calls.length,count);assert.deepEqual((await uiRepo(51).getStoredSchedules({date:'2026-01-06'}))[0],original);
});
test('explicit current-setting calculation is labeled, cached and cannot alter original completion snapshots',async()=>{
 const f=historyFixture(52);await f.configure();await f.ui.service(uiRepo(52)).get({date:'2026-01-06'});await repo(52).complete({date:'2026-01-06',prayer:'fajr'});const before=(await repo(52).getDaily('2026-01-06')).prayers[0].record;
 await f.press('settings');await f.dispatch('Changed fixture location');await f.dispatch('50, 1');await f.dispatch('UTC');await f.press('method','2');await f.press('asr','hanafi');await f.press('save');await openPast(f);assert.match(f.last.text,/Calculation method: 3/);await f.press('recalculate');assert.match(f.last.text,/CURRENT prayer settings/);assert.match(f.last.text,/Calculation method: 2/);assert.match(f.last.text,/Timezone: UTC/);assert.deepEqual((await repo(52).getDaily('2026-01-06')).prayers[0].record,before);assert.equal((await uiRepo(52).getStoredSchedules({date:'2026-01-06'})).length,2);
 await f.press('reload');assert.match(f.last.text,/CURRENT prayer settings/);await f.press('today');await openPast(f);assert.match(f.last.text,/Multiple saved configurations/);await f.press('archives');await f.press('snapshot','1');assert.match(f.last.text,/Saved provider schedule snapshot/);
});
test('future historical dates are rejected in the UI and atomically at the repository boundary',async()=>{
 const f=historyFixture(53);await f.configure();await openPast(f);await f.press('date');await f.dispatch('2026-01-08');assert.match(f.last.text,/Future prayer/);await f.dispatch('2026-01-06');await f.press('pick','isha');const state=(await uiRepo(53).getInterface()).state;
 await uiRepo(53).setInterface({...state,date:'2026-01-08'});await assert.rejects(uiRepo(53).mutateInterface({token:state.token,operation:'complete',at:historyNow()}),PrayerConflictError);assert.equal((await repo(53).getHistory({from:'2026-01-08',to:'2026-01-08'})).length,0);
});
test('concurrent historical completions consume a token once and stale revisions cannot undo newer corrections',async()=>{
 const f=historyFixture(54);await f.configure();await openPast(f);await f.press('pick','asr');const state=(await uiRepo(54).getInterface()).state;
 const results=await Promise.allSettled([1,2].map(()=>uiRepo(54).mutateInterface({token:state.token,operation:'complete',at:historyNow()})));assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal((await repo(54).getEvents({date:'2026-01-06',prayer:'asr'})).length,1);
 await openPast(f);await f.press('pick','asr');const stale=f.last.reply_markup.inline_keyboard[0][0].callback_data;await repo(54).correct({date:'2026-01-06',prayer:'asr',completedAt:'2026-01-06T13:00:00Z',expectedRevision:1});await f.dispatch(stale,{callback:true});assert.equal((await repo(54).getDaily('2026-01-06')).prayers[2].record.revision,2);assert.equal((await uiRepo(54).getInterface()).state.date,'2026-01-06');
});
test('weekly history crosses calendar years and excludes future days from selectable controls',async()=>{
 const f=historyFixture(55,{now:()=>new Date('2026-01-01T12:00:00Z')});await f.configure();await repo(55).complete({date:'2025-12-29',prayer:'fajr'});await repo(55).complete({date:'2025-12-31',prayer:'isha'});await openPast(f,'2025-12-31');await f.press('calendar');assert.match(f.last.text,/2025-12-29 → 2026-01-04/);assert.match(f.last.text,/2025-12-29 — 1\/5/);assert(!f.last.reply_markup.inline_keyboard.flat().some(b=>b.callback_data.endsWith(':day:2026-01-02')));await f.press('weekprev');await f.press('weeknext');await f.press('day','2025-12-31');assert.match(f.last.text,/1\/5 · 20%/);
});
test('historical buttons retain their date across Beirut midnight and spring DST',async()=>{
 let instant=new Date('2026-03-28T21:59:59Z');const f=historyFixture(56,{now:()=>new Date(instant)});await f.configure();await openPast(f,'2026-03-27');await f.press('pick','maghrib');instant=new Date('2026-03-28T22:00:01Z');await f.press('complete');const records=await repo(56).getHistory({from:'2026-03-27',to:'2026-03-29'});assert.equal(records.length,1);assert.equal(records[0].date,'2026-03-27');assert.equal(records[0].timezone,'Asia/Beirut');assert.equal((await uiRepo(56).getInterface()).state.date,'2026-03-27');
});
test('history schedules, records and callbacks remain isolated between users',async()=>{
 const f=historyFixture(57),other=historyFixture(58);await f.configure();await f.ui.service(uiRepo(57)).get({date:'2026-01-06'});await openPast(f);await f.press('pick','fajr');await f.press('complete');await f.press('pick','fajr');const foreign=f.last.reply_markup.inline_keyboard[0][0].callback_data;
 await other.configure();await openPast(other);assert.match(other.last.text,/0\/5 · 0%/);assert.equal((await uiRepo(58).getStoredSchedules({date:'2026-01-06'})).length,0);await other.dispatch(foreign,{callback:true});assert.equal((await repo(58).getHistory({from:'2026-01-06',to:'2026-01-06'})).length,0);assert.equal((await repo(57).getDaily('2026-01-06')).prayers[0].state,'completed');
});
test('language switching and both clear commands preserve stored historical data',async()=>{
 const f=historyFixture(59,{now:()=>new Date()});await f.configure();const yesterday=shiftDate(localDate(new Date(),'Asia/Beirut'),-1);await openPast(f,yesterday);await f.press('pick','isha');await f.press('complete');const before=await repo(59).getHistory({from:yesterday,to:yesterday}),settings=await repo(59).getSettings();await f.dispatch('dd:lang:ar',{callback:true});await openPast(f,yesterday);assert.match(f.last.text,/سجل الصلاة/);assert.match(f.last.text,/العشاء/);
 for(const command of ['clear','/clear']){await f.dispatch(command);assert.deepEqual(await repo(59).getHistory({from:yesterday,to:yesterday}),before);assert.deepEqual(await repo(59).getSettings(),settings);assert.equal((await uiRepo(59).getInterface()).state,null);}assert.equal(await f.store.language('59'),'ar');
});
test('historical detail state survives controller reconstruction and keeps the selected date',async()=>{
 const f=historyFixture(60);await f.configure();await openPast(f,'2026-01-05');await f.press('pick','dhuhr');const callback=f.last.reply_markup.inline_keyboard[0][0].callback_data;const restarted=historyFixture(60);await restarted.dispatch(callback,{callback:true});assert.equal((await repo(60).getDaily('2026-01-05')).prayers[1].state,'completed');assert.equal((await uiRepo(60).getInterface()).state.date,'2026-01-05');
});
test('mixed saved timezone records keep individual identities through historical correction',async()=>{
 const f=historyFixture(61);await f.configure();await repo(61).complete({date:'2026-01-06',prayer:'fajr'});await repo(61).configure({timezone:'UTC'});await repo(61).complete({date:'2026-01-06',prayer:'isha'});await openPast(f);assert.match(f.last.text,/different saved timezones/);assert.match(f.last.text,/\[UTC\]/);assert.match(f.last.text,/\[Asia\/Beirut\]/);await f.press('pick','fajr');await f.press('correct');await f.dispatch('2026-01-06T05:00:00+02:00');assert.equal((await repo(61).getDaily('2026-01-06')).prayers[0].record.timezone,'Asia/Beirut');
});
test('historical logging works before religious/location configuration without selecting any calculation preference',async()=>{
 const f=historyFixture(62);await f.dispatch('dd:menu:prayer',{callback:true});await f.press('history');assert.match(f.last.text,/No validated historical schedule/);await f.press('pick','maghrib');await f.press('complete');assert.equal((await repo(62).getDaily('2026-01-06')).prayers[3].state,'completed');assert.equal((await scoped(62,c=>c.query('SELECT count(*)::int AS n FROM prayer_settings'))).rows[0].n,0);assert.equal((await scoped(62,c=>c.query('SELECT count(*)::int AS n FROM prayer_schedules'))).rows[0].n,0);await f.press('recalculate');assert.equal((await uiRepo(62).getInterface()).state.kind,'wizard');
});
test('historical provider failure does not block logging and settings changes invalidate in-flight controls',async()=>{
 const mock=providerFetcher(),provider=new AladhanClient({fetcher:mock.fetcher}),f=historyFixture(63,{provider});await f.configure();provider.getSchedule=async()=>{throw new PrayerProviderError('tls','network_error')};await openPast(f,'2026-01-05');await f.press('recalculate');assert.match(f.last.text,/times are unavailable/);await f.press('pick','fajr');await f.press('complete');await f.press('pick','isha');const state=(await uiRepo(63).getInterface()).state;await repo(63).configure({timezone:'UTC'});await assert.rejects(uiRepo(63).mutateInterface({token:state.token,operation:'complete',at:historyNow()}),PrayerConflictError);assert.equal((await repo(63).getDaily('2026-01-05')).prayers[4].state,'unrecorded');
});
