import test from 'node:test';
import assert from 'node:assert/strict';
import * as v from '../src/prayers/validation.mjs';
import { PrayerRepository } from '../src/prayers/repository.mjs';
import { localDate } from '../src/utils/time.mjs';
const context = { latitude: 0,longitude: 0,timezone: 'Asia/Beirut',calculationMethod: 0,asrMethod: 'standard' };
const schedule = () => ({ date:'2026-01-01',context,times:{fajr:'2026-01-01T03:00:00Z',dhuhr:'2026-01-01T10:00:00Z',asr:'2026-01-01T13:00:00Z',maghrib:'2026-01-01T15:00:00Z',isha:'2026-01-01T17:00:00Z'},fetchedAt:'2026-01-01T00:00:00Z',expiresAt:'2026-01-02T00:00:00Z' });
test('five prayers, explicit defaults and configurable settings validate', () => {
  assert.equal(v.PRAYERS.length,5);
  assert.deepEqual(v.settings({}),v.DEFAULT_SETTINGS);
  assert.equal(v.settings({...context,asrMethod:'hanafi'}).asrMethod,'hanafi');
  assert.equal(v.settings({latitude:1.12345678,longitude:2}).latitude,1.123457);
  for (const invalid of [{latitude:0},{latitude:91,longitude:0},{latitude:0,longitude:181},{calculationMethod:-1},{calculationMethod:1.5},{asrMethod:'unknown'},{timezone:'Invalid/Zone'},{locationName:'\nunsafe'},{userId:'123'}]) assert.throws(()=>v.settings(invalid),v.PrayerValidationError);
});
test('timestamps require offsets; calendar dates cannot roll over silently', () => {
  assert.equal(v.instant('2026-01-01T02:00:00+02:00'),'2026-01-01T00:00:00.000Z');
  assert.equal(localDate(new Date('0001-01-01T12:00:00Z'),'UTC'),'0001-01-01');
  for(const bad of ['2026-02-30','2026-13-01','0000-01-01','2026-1-01']) assert.throws(()=>v.dateOnly(bad));
  for(const bad of ['2026-02-30T12:00:00Z','2026-01-01T24:00:00Z','2026-01-01T12:00:00','2026-01-01T12:00:60Z','0001-01-01T00:00:00+02:00',new Date('0000-01-01T00:00:00Z'),new Date(NaN)]) assert.throws(()=>v.instant(bad));
});
test('Beirut midnight and spring/fall DST transitions use the named zone', () => {
  for(const [at,date]of [['2026-01-01T21:59:59Z','2026-01-01'],['2026-01-01T22:00:00Z','2026-01-02'],['2026-07-01T21:00:00Z','2026-07-02'],['2026-03-28T21:59:59Z','2026-03-28'],['2026-03-28T22:00:00Z','2026-03-29'],['2026-10-24T20:59:59Z','2026-10-24'],['2026-10-24T21:00:00Z','2026-10-24'],['2026-10-24T22:00:00Z','2026-10-25']]) assert.equal(localDate(new Date(at),'Asia/Beirut'),date);
});
test('cache validation requires complete context, ordered instants and a valid TTL', () => {
  assert.equal(v.schedule(schedule()).context.calculationMethod,0);
  for(const mutate of [s=>s.context={timezone:'Asia/Beirut'},s=>s.context={...context,timezone:undefined},s=>s.context=Object.fromEntries(Object.entries(context).filter(([k])=>k!=='asrMethod')),s=>delete s.times.isha,s=>s.times.asr=s.times.dhuhr,s=>s.expiresAt=s.fetchedAt,s=>s.date='2026-01-02',s=>s.source='../unsafe',s=>s.rawResponse=[]]) {const s=schedule();mutate(s);assert.throws(()=>v.schedule(s));}
  const overnight=schedule();overnight.times.isha='2026-01-01T22:30:00Z';assert.doesNotThrow(()=>v.schedule(overnight));
});
test('repository input rejects foreign identity fields, invalid keys and ambiguous actual times', () => {
  const r=new PrayerRepository({},'123');
  assert.throws(()=>new PrayerRepository({},"1; DROP TABLE users"));
  assert.throws(()=>r.complete({prayer:'fajr'}));
  assert.throws(()=>r.complete({prayer:'other',date:'2026-01-01'}));
  assert.throws(()=>r.complete({prayer:'fajr',date:'2026-01-01',userId:'456'}));
  assert.throws(()=>r.correct({date:'2026-01-01',prayer:'fajr',expectedRevision:1}));
  assert.throws(()=>r.undo({date:'2026-01-01',prayer:'fajr',expectedRevision:0}));
  assert.throws(()=>r.getHistory({from:'2026-02-01',to:'2026-01-01'}));
  assert.throws(()=>r.getHistory({from:'2026-01-01',to:'2026-02-01',limit:201}));
});
test('repository transactions bind user context, commit, rollback, and always release connections', async () => {
  for(const fail of [false,true]) {
    const calls=[];let released=false;
    const c={query:async(sql,values)=>{calls.push([sql,values]);if(sql.startsWith('SELECT latitude')){if(fail)throw new Error('fixture failure');return{rows:[]}}return{rows:[]}},release:()=>released=true};
    const r=new PrayerRepository({connect:async()=>c},'123');
    if(fail)await assert.rejects(r.getSettings());else assert.deepEqual(await r.getSettings(),v.DEFAULT_SETTINGS);
    assert.equal(calls[0][0],'BEGIN');assert.deepEqual(calls[1][1],['123']);assert.equal(calls.at(-1)[0],fail?'ROLLBACK':'COMMIT');assert(released);
  }
});
