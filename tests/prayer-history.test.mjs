import test from 'node:test';
import assert from 'node:assert/strict';
import { shiftDate,weekDates,pastOrToday,FuturePrayerDateError } from '../src/prayers/calendar.mjs';
import { historicalSchedule } from '../src/prayers/history.mjs';
import { PrayerScheduleService } from '../src/prayers/schedule-service.mjs';
import { validateAladhanResponse } from '../src/prayers/aladhan.mjs';
import { PRAYERS } from '../src/prayers/validation.mjs';
import { interfaceHarness } from './fixtures/prayer-interface.mjs';
import { providerBody,fixtureContext } from './fixtures/aladhan.mjs';
const date='2026-01-07',now=()=>new Date(`${date}T12:00:00Z`);
function row(day='2026-01-06',context=fixtureContext,id='archive-a'){
 const parsed=validateAladhanResponse(providerBody({date:day,context}),{date:day,context});
 return {id,userId:'47',date:day,...context,...parsed.times,source:parsed.source,rawResponse:parsed.rawResponse,settingsRevision:1,fetchedAt:'2026-01-01T00:00:00.000Z',expiresAt:'2026-01-01T06:00:00.000Z'};
}
function fixture({records=[],schedules=[]}={}){
 let state=null,settings={...fixtureContext,locationName:'Current fixture location'},revision=1;
 const mutations=[],calls=[];
 const repo={userId:'47',mutations,getInterface:async()=>({state:structuredClone(state),confirmedRevision:1}),setInterface:async s=>{state=structuredClone(s);},getScheduleConfiguration:async()=>({settings:{...settings},revision}),
  getHistory:async({from,to,includeUndone=false,limit=100})=>records.filter(r=>r.date>=from&&r.date<=to&&(includeUndone||!r.undoneAt)).slice(0,limit),
  getDaily:async day=>({date:day,prayers:PRAYERS.map(prayer=>{const record=records.find(r=>r.date===day&&r.prayer===prayer&&!r.undoneAt)??null;return {prayer,record,state:record?'completed':'unrecorded'};})}),
  getStoredSchedules:async({date,limit})=>schedules.filter(r=>r.date===date).slice(0,limit),mutateInterface:async args=>{mutations.push({...args,state:structuredClone(state)});state=null;},
  changeSettings(patch){settings={...settings,...patch};revision++;}
 };
 const service=new PrayerScheduleService(repo,{now});
 service.get=async({date})=>{calls.push(date);const parsed=validateAladhanResponse(providerBody({date,context:settings}),{date,context:fixtureContext});return {state:'cached',schedule:{date,context:fixtureContext,times:parsed.times},stale:false};};
 const f=interfaceHarness({repo,now,serviceFactory:()=>service});
 return Object.assign(f,{repo,calls,service,records,schedules});
}
async function openHistory(f){await f.dispatch('dd:menu:prayer',{callback:true});await f.press('history');}
const record=(date,prayer='fajr',timezone='Asia/Beirut')=>({date,prayer,timezone,completedAt:null,reportedAt:'2026-01-06T10:00:00Z',revision:1,undoneAt:null});

test('calendar dates cross months, leap days, year boundaries and Beirut DST without 24-hour arithmetic',()=>{
 for(const [from,offset,to]of[['2026-01-01',-1,'2025-12-31'],['2024-02-28',1,'2024-02-29'],['2026-03-28',1,'2026-03-29'],['2026-10-25',-1,'2026-10-24']])assert.equal(shiftDate(from,offset),to);
 assert.deepEqual(weekDates('2026-01-01'),['2025-12-29','2025-12-30','2025-12-31','2026-01-01','2026-01-02','2026-01-03','2026-01-04']);
 assert.throws(()=>shiftDate('0001-01-01',-1));assert.throws(()=>shiftDate('2026-02-30',1));
 assert.equal(pastOrToday('2026-03-29','Asia/Beirut',new Date('2026-03-28T22:00:00Z')),'2026-03-29');
 assert.throws(()=>pastOrToday('2026-01-08','Asia/Beirut',now()),FuturePrayerDateError);
});
test('history button, previous/next day and Return to Today preserve exact selected dates',async()=>{
 const f=fixture();await openHistory(f);assert.equal((await f.repo.getInterface()).state.date,'2026-01-06');await f.press('prev');assert.equal((await f.repo.getInterface()).state.date,'2026-01-05');await f.press('next');assert.equal((await f.repo.getInterface()).state.date,'2026-01-06');await f.press('today');assert.equal((await f.repo.getInterface()).state.mode,'today');assert.match(f.last.text,/Today's Prayers/);
});
test('direct date selection rejects malformed and future dates and supports Back',async()=>{
 const f=fixture();await openHistory(f);await f.press('date');await f.dispatch('2026-02-30');assert.match(f.last.text,/Invalid input/);assert.equal((await f.repo.getInterface()).state.kind,'datePicker');await f.dispatch('2026-01-08');assert.match(f.last.text,/Future prayer/);assert.equal(f.repo.mutations.length,0);await f.dispatch('2025-12-31');assert.match(f.last.text,/2025-12-31/);await f.press('date');await f.press('resume');assert.equal((await f.repo.getInterface()).state.date,'2025-12-31');
});
test('weekly calendar uses Monday boundaries, real daily counts, future labels and bounded navigation',async()=>{
 const f=fixture({records:[record('2026-01-05'),record('2026-01-06','isha')]});await openHistory(f);await f.press('calendar');assert.match(f.last.text,/2026-01-05 → 2026-01-11/);assert.match(f.last.text,/2026-01-05 — 1\/5/);assert.match(f.last.text,/2026-01-08 — Future/);assert(!f.last.reply_markup.inline_keyboard.flat().some(b=>b.callback_data.endsWith(':day:2026-01-08')));
 await f.press('weekprev');assert.match(f.last.text,/2025-12-29 → 2026-01-04/);await f.press('weeknext');await f.press('day','2026-01-05');assert.equal((await f.repo.getInterface()).state.date,'2026-01-05');assert.match(f.last.text,/1\/5 · 20%/);
});
test('forged future navigation callbacks cannot create records or select tomorrow',async()=>{
 const f=fixture();await openHistory(f);await f.press('next');const state=(await f.repo.getInterface()).state;assert(!f.last.reply_markup.inline_keyboard.flat().some(b=>b.callback_data.endsWith(':next')));await f.dispatch(`dd:p:${state.token}:day:2026-01-08`,{callback:true});assert.equal(f.repo.mutations.length,0);assert.equal((await f.repo.getInterface()).state.date,'2026-01-07');assert.match(f.last.text,/Future prayer/);
});
test('history recording binds the old date and its saved timezone; correction returns to the same day',async()=>{
 const f=fixture({records:[record('2026-01-06','fajr','UTC')]});await openHistory(f);await f.press('pick','dhuhr');await f.press('complete');assert.equal(f.repo.mutations[0].state.date,'2026-01-06');assert.equal(f.repo.mutations[0].state.recordTimezone,'UTC');assert.equal((await f.repo.getInterface()).state.date,'2026-01-06');
 await f.press('pick','fajr');await f.press('correct');await f.dispatch('2026-01-06T05:00:00Z');assert.equal(f.repo.mutations[1].completedAt,'2026-01-06T05:00:00.000Z');assert.equal((await f.repo.getInterface()).state.date,'2026-01-06');
});
test('mixed timezone snapshots are visible individually and never converted into current profile dates',async()=>{
 const f=fixture({records:[record('2026-01-06','fajr','UTC'),record('2026-01-06','isha','Asia/Beirut')]});await openHistory(f);assert.match(f.last.text,/different saved timezones/);assert.match(f.last.text,/\[UTC\]/);assert.match(f.last.text,/\[Asia\/Beirut\]/);await f.press('pick','fajr');assert.match(f.last.text,/2026-01-06 · UTC/);
});
test('saved historical schedule stays under its own old calculation context and does not call provider',async()=>{
 const old={...fixtureContext,calculationMethod:2,asrMethod:'hanafi',timezone:'UTC'},f=fixture({schedules:[row('2026-01-06',old)]});await openHistory(f);assert.equal(f.calls.length,1);assert.match(f.last.text,/Saved provider schedule snapshot/);assert.match(f.last.text,/Archive cache expiry/);assert.match(f.last.text,/Calculation method: 2/);assert.match(f.last.text,/Hanafi/);assert.match(f.last.text,/Timezone: UTC/);assert(!f.last.text.includes('Current fixture location'));
});
test('multiple historical contexts require explicit snapshot selection',async()=>{
 const f=fixture({schedules:[row(),row('2026-01-06',{...fixtureContext,calculationMethod:2},'archive-b')]});await openHistory(f);assert.match(f.last.text,/Multiple saved configurations/);await f.press('archives');await f.press('snapshot','1');assert.match(f.last.text,/Calculation method: 2/);assert.equal((await f.repo.getInterface()).state.snapshotId,'archive-b');
});
test('recalculation is explicit and labeled current settings, never a reconstructed historical profile',async()=>{
 const f=fixture();await openHistory(f);assert.match(f.last.text,/No validated historical schedule/);assert.equal(f.calls.length,1);await f.press('recalculate');assert.equal(f.calls.length,2);assert.equal(f.calls[1],'2026-01-06');assert.match(f.last.text,/CURRENT prayer settings/);assert.match(f.last.text,/do not reconstruct/);
});
test('poisoned historical schedules cannot cross user/date/configuration boundaries',async()=>{
 const good=row(),f=fixture();for(const bad of [{...good,userId:'48'},{...good,date:'2026-01-05'},{...good,fajr:'2026-01-06T00:00:00Z'},{...good,settingsRevision:null}]){
  const repo={...f.repo,getStoredSchedules:async()=>[bad]};const result=await historicalSchedule(repo,f.service,{date:'2026-01-06'});assert.equal(result.schedule,null);
 }
});
test('provider unavailability permits historical record controls and never substitutes another day',async()=>{
 const f=fixture();f.service.get=async()=>({state:'unavailable',schedule:null});await openHistory(f);await f.press('recalculate');assert.match(f.last.text,/times are unavailable/);assert.match(f.last.text,/2026-01-06/);await f.press('pick','asr');await f.press('complete');assert.equal(f.repo.mutations[0].state.date,'2026-01-06');
});
test('history tokens reject stale clicks, clear preserves records, and Arabic navigation remains available',async()=>{
 const records=[record('2026-01-06')],f=fixture({records});await openHistory(f);await f.press('pick','fajr');const old=f.last.reply_markup.inline_keyboard[0][0].callback_data;await f.press('resume');await f.dispatch(old,{callback:true});assert.equal(f.repo.mutations.length,0);assert.match(f.last.text,/outdated/);await f.dispatch('/clear');assert.equal(records.length,1);assert.equal((await f.repo.getInterface()).state,null);await f.store.language('47','ar');await openHistory(f);assert.match(f.last.text,/سجل الصلاة/);await f.press('calendar');assert.match(f.last.text,/تقويم الأسبوع/);
});
