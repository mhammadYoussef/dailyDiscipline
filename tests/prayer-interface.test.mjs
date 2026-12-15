import test from 'node:test';
import assert from 'node:assert/strict';
import { interfaceHarness } from './fixtures/prayer-interface.mjs';
import { normalize } from '../src/security/updates.mjs';
import { TelegramError } from '../src/telegram/api.mjs';
import { PRAYERS,DEFAULT_SETTINGS } from '../src/prayers/validation.mjs';
import { prayerLabels } from '../src/localization/prayers.mjs';
import { migrationSQL, main as deploymentMain } from '../scripts/prayer-deployment.mjs';
function repository(){
  let settings={...DEFAULT_SETTINGS},revision=0,state=null,confirmedRevision=null;
  const logs=new Map(),mutations=[];
  return {userId:'41',logs,mutations,getScheduleConfiguration:async()=>({settings:{...settings},revision}),getInterface:async()=>({state:structuredClone(state),confirmedRevision}),setInterface:async value=>{state=structuredClone(value);},
    saveInterfaceSettings:async(token,value)=>{assert.equal(token,state.token);assert(state.asrChosen);settings={...value};confirmedRevision=++revision;state=null;},
    getDaily:async date=>({date,prayers:PRAYERS.map(prayer=>({prayer,state:logs.has(prayer)&&!logs.get(prayer).undoneAt?'completed':'unrecorded',record:logs.get(prayer)??null}))}),
    getHistory:async()=>[...logs.values()],mutateInterface:async args=>{mutations.push({...args,state:structuredClone(state)});state=null;}
  };
}
const scheduleFactory=()=>({get:async()=>({state:'unavailable',schedule:null})});
const fixture=()=>{const repo=repository();return Object.assign(interfaceHarness({repo,serviceFactory:scheduleFactory}),{repo});};
test('prayer callbacks require exact grammar, authorized private users and bounded payloads',()=>{
 const update={update_id:1,callback_query:{id:'a',data:'dd:p:abcdef123456:pick:fajr',from:{id:41},message:{message_id:5,date:1,chat:{id:41,type:'private'}}}};
 assert.equal(normalize(update,['41']).action,'prayer_callback');
 for(const data of ['dd:p:abcdef123456:pick:sunrise','dd:p:abcdef123456:method:-1','dd:p:x:undo','dd:p:abcdef123456:drop'])assert.equal(normalize({...update,callback_query:{...update.callback_query,data}},['41']).action,'unknown');
 assert.equal(normalize(update,['42']),null);assert.equal(normalize({...update,callback_query:{...update.callback_query,from:{id:42}}},['41']),null);
});
test('incomplete settings start a persistent draft and require explicit method and Asr before save',async()=>{
 const f=fixture();await f.configure();const cfg=await f.repo.getScheduleConfiguration();assert.equal(cfg.settings.locationName,'Test place');assert.equal(cfg.settings.asrMethod,'standard');assert.equal(cfg.settings.calculationMethod,3);assert.equal((await f.repo.getInterface()).confirmedRevision,1);assert.match(f.last.text,/0\/5 · 0%/);
});
test('invalid wizard values preserve the step and cannot persist configuration',async()=>{
 const f=fixture();await f.dispatch('dd:menu:prayer',{callback:true});await f.dispatch('');assert.match(f.last.text,/Invalid input/);assert.equal((await f.repo.getInterface()).state.step,0);
 await f.dispatch('Test');await f.dispatch('91, 2');assert.equal((await f.repo.getInterface()).state.step,1);await f.dispatch('50, 1');await f.dispatch('Invalid/Zone');assert.equal((await f.repo.getInterface()).state.step,2);assert.equal((await f.repo.getScheduleConfiguration()).revision,0);
});
test('wizard back, edit, cancellation and main-menu navigation do not save drafts',async()=>{
 const f=fixture();await f.dispatch('dd:menu:prayer',{callback:true});await f.dispatch('Test');await f.press('back');assert.equal((await f.repo.getInterface()).state.step,0);await f.press('cancel');assert.equal((await f.repo.getInterface()).state,null);assert.match(f.last.text,/Welcome/);
 await f.dispatch('dd:menu:prayer',{callback:true});await f.dispatch('/cancel');assert.equal((await f.repo.getInterface()).state,null);assert.equal((await f.repo.getScheduleConfiguration()).revision,0);
});
test('English and Arabic prayer UI provide localized prompts, five prayers and status text',async()=>{
 for(const language of ['en','ar']){const f=fixture();await f.store.language('41',language);await f.configure();assert.match(f.last.text,language==='ar'?/صلوات اليوم/:/Today's Prayers/);for(const name of prayerLabels[language].names)assert(f.last.text.includes(name));assert.equal(f.last.reply_markup.inline_keyboard.flat().filter(b=>b.callback_data.includes(':pick:')).length,5);}
});
test('rendered progress counts only five active completions, with explicit unavailable schedule',async()=>{
 const f=fixture();await f.configure();f.repo.logs.set('fajr',{prayer:'fajr',revision:1,undoneAt:null});f.repo.logs.set('isha',{prayer:'isha',revision:2,undoneAt:'2026-01-01T10:00Z'});await f.press('today');assert.match(f.last.text,/1\/5 · 20%/);assert.match(f.last.text,/times are unavailable/);assert(!f.last.text.includes('NaN'));
});
test('record callback preserves unknown actual completion time and acknowledges before work',async()=>{
 const f=fixture();await f.configure();await f.press('pick','fajr');const start=f.calls.length;await f.press('complete');assert.equal(f.calls[start].method,'answerCallbackQuery');assert.equal(f.repo.mutations[0].operation,'complete');assert.equal(f.repo.mutations[0].completedAt,undefined);assert.equal(f.repo.mutations[0].state.date,'2026-01-01');
});
test('correction requires an explicit offset or unknown; no button-time inference',async()=>{
 const f=fixture();await f.configure();f.repo.logs.set('fajr',{prayer:'fajr',revision:1,completedAt:null,reportedAt:'2026-01-01T11:00:00Z',undoneAt:null});await f.press('pick','fajr');await f.press('correct');await f.dispatch('05:00');assert.match(f.last.text,/Invalid input/);assert.equal(f.repo.mutations.length,0);await f.dispatch('2026-01-01T05:00:00+02:00');assert.equal(f.repo.mutations[0].completedAt,'2026-01-01T03:00:00.000Z');assert.equal(f.repo.mutations[0].state.recordRevision,1);
});
test('old tokens, cleared sessions and expired sessions cannot mutate prayer records',async()=>{
 const f=fixture();await f.configure();await f.press('pick','fajr');const old=f.last.reply_markup.inline_keyboard[0][0].callback_data;await f.dispatch('/clear');await f.dispatch(old,{callback:true});assert.equal(f.repo.mutations.length,0);assert.match(f.last.text,/outdated/);
 await f.press('pick','fajr');const s=(await f.repo.getInterface()).state;const data=f.last.reply_markup.inline_keyboard[0][0].callback_data;await f.repo.setInterface({...s,expiresAt:'2025-01-01T00:00:00Z'});await f.dispatch(data,{callback:true});assert.equal(f.repo.mutations.length,0);
});
test('edits replace existing menus; permanent edit rejection falls back to one tracked send',async()=>{
 const f=fixture();await f.configure();assert(f.calls.some(c=>c.method==='editMessageText'));const before=f.store.messages.length;
 f.api.failure=async method=>{if(method==='editMessageText')throw new TelegramError(400,'message to edit not found');};await f.press('today');assert.equal(f.calls.at(-1).method,'sendMessage');assert(f.store.messages.length>before);assert(f.store.messages.some(m=>m[2]==='outgoing'));
});
test('not-modified edits succeed; ambiguous network edit failures never send duplicates',async()=>{
 const f=fixture();await f.configure();f.api.failure=async method=>{if(method==='editMessageText')throw new TelegramError(400,'message is not modified');};await f.press('today');
 f.api.failure=async method=>{if(method==='editMessageText')throw new TelegramError(0,'',0,{kind:'timeout'});};const before=f.calls.filter(c=>c.method==='sendMessage').length;await assert.rejects(f.press('today'),e=>e.kind==='timeout');assert.equal(f.calls.filter(c=>c.method==='sendMessage').length,before);
});
test('method catalog failure offers retry without silently selecting a method',async()=>{
 const f=fixture();f.ui.provider.methods=async()=>{throw new Error('fixture unavailable')};await f.dispatch('dd:menu:prayer',{callback:true});await f.dispatch('Test');await f.dispatch('50, 1');await f.dispatch('Asia/Beirut');assert.match(f.last.text,/catalog is unavailable/);assert.equal((await f.repo.getScheduleConfiguration()).settings.calculationMethod,null);assert(f.last.reply_markup.inline_keyboard.flat().some(b=>b.callback_data.endsWith(':retry')));
});
test('deployment preparation uses one transaction, the existing lock and role, and no destructive SQL',async()=>{
 const sql=migrationSQL();assert(sql.startsWith('BEGIN;'));assert(sql.endsWith('COMMIT;'));assert(sql.includes('pg_advisory_xact_lock(817346002)'));assert(sql.includes('SET LOCAL ROLE dd_app'));for(const version of ['003_prayer_foundation','004_prayer_schedule_api','005_prayer_interface'])assert(sql.includes(version));assert(!/DROP\s+(?:TABLE|SCHEMA)|TRUNCATE|DELETE FROM/i.test(sql));await assert.rejects(deploymentMain(['--unknown']),/Use --check/);
});
test('review Edit revisits the draft and only Save persists it',async()=>{
 const f=fixture();await f.dispatch('dd:menu:prayer',{callback:true});await f.dispatch('Original');await f.dispatch('50, 1');await f.dispatch('Asia/Beirut');await f.press('method','3');await f.press('asr','hanafi');await f.press('edit');assert.equal((await f.repo.getInterface()).state.step,0);assert.equal((await f.repo.getScheduleConfiguration()).revision,0);
 await f.dispatch('Replacement');await f.dispatch('40, 2');await f.dispatch('UTC');await f.press('method','2');await f.press('asr','standard');await f.press('save');assert.equal((await f.repo.getScheduleConfiguration()).settings.locationName,'Replacement');
});
test('calculation methods paginate without selecting a default, and services remain retained',async()=>{
 const f=fixture();f.ui.provider.methods=async()=>new Map(Array.from({length:14},(_,id)=>[id,{id,name:`Fixture method ${id}`} ]));await f.dispatch('dd:menu:prayer',{callback:true});await f.dispatch('Test');await f.dispatch('50, 1');await f.dispatch('Asia/Beirut');await f.press('page','1');assert(f.last.reply_markup.inline_keyboard.flat().some(b=>b.text==='6: Fixture method 6'));assert.equal((await f.repo.getInterface()).state.draft.calculationMethod,null);await f.press('page','0');await f.press('method','0');await f.press('asr','standard');await f.press('save');assert.equal((await f.repo.getScheduleConfiguration()).settings.calculationMethod,0);assert.equal(f.ui.service(f.repo),f.ui.service({userId:'41'}));
});
test('database failures return a sanitized retry menu and never claim a successful prayer',async()=>{
 const f=fixture();f.repo.getInterface=async()=>{throw new Error('private SQL detail')};await f.dispatch('dd:menu:prayer',{callback:true});assert.match(f.last.text,/could not be completed/);assert(!f.last.text.includes('private SQL'));assert.equal(f.repo.mutations.length,0);
});
