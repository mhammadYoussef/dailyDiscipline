import test from 'node:test';
import assert from 'node:assert/strict';
import {AladhanClient,PrayerProviderError,validateAladhanResponse,ALADHAN_SOURCE} from '../src/prayers/aladhan.mjs';
import {PrayerScheduleService} from '../src/prayers/schedule-service.mjs';
import {PrayerConfigurationChangedError} from '../src/prayers/repository.mjs';
import {PRAYERS} from '../src/prayers/validation.mjs';
import {providerBody,fixtureContext,fixtureDate,jsonResponse,providerFetcher} from './fixtures/aladhan.mjs';
class MemoryRepository {
  userId='123';revision=1;settings={...fixtureContext,locationName:null};rows=new Map();writes=0;
  async getScheduleConfiguration(){if(this.configFail)throw new Error('SECRET');return {settings:{...this.settings},revision:this.revision};}
  change(patch){Object.assign(this.settings,patch);this.revision++;}
  key(x){return JSON.stringify([x.date,x.context,x.source,x.settingsRevision]);}
  async getSchedule(x){if(this.readFail)throw new Error('SECRET');return structuredClone(this.rows.get(this.key(x))??null);}
  async saveSchedule(x){if(this.writeFail)throw new Error('SECRET');if(x.settingsRevision!==this.revision)throw new PrayerConfigurationChangedError();this.writes++;const row={date:x.date,userId:this.userId,...x.context,...x.times,source:x.source,settingsRevision:x.settingsRevision,fetchedAt:x.fetchedAt,expiresAt:x.expiresAt,rawResponse:structuredClone(x.rawResponse)};this.rows.set(this.key(x),row);return{written:true,schedule:structuredClone(row)};}
}
function setup(options={}) {
  let now=new Date('2026-01-01T00:00:00Z');const clock=()=>new Date(now);
  const repository=new MemoryRepository(),transport=providerFetcher();
  const provider=new AladhanClient({fetcher:transport.fetcher,now:clock,maxAttempts:1});
  const service=new PrayerScheduleService(repository,{provider,now:clock,cacheTtlMs:1000,...options});
  return {repository,provider,service,transport,advance:ms=>{now=new Date(+now+ms);}};
}
test('AlAdhan request uses explicit configuration, ISO format, date, and catalog validation',async()=>{
  for(const [method,asr]of [[0,'standard'],[2,'hanafi']]){
    const transport=providerFetcher();let last;
    const client=new AladhanClient({fetcher:async(url,opt)=>{last=new URL(url);assert.equal(opt.method,'GET');assert.equal(opt.redirect,'error');assert(opt.signal instanceof AbortSignal);return transport.fetcher(url);}});
    const r=await client.getSchedule({date:fixtureDate,context:{...fixtureContext,calculationMethod:method,asrMethod:asr}});
    assert.equal(last.pathname,'/v1/timings/01-01-2026');assert.equal(last.searchParams.get('method'),String(method));assert.equal(last.searchParams.get('school'),asr==='hanafi'?'1':'0');assert.equal(last.searchParams.get('iso8601'),'true');assert.equal(r.times.sunrise,'2026-01-01T04:30:00.000Z');
  }
  const transport=providerFetcher(),client=new AladhanClient({fetcher:transport.fetcher});
  for(const method of [6,99])await assert.rejects(client.getSchedule({date:fixtureDate,context:{...fixtureContext,calculationMethod:method}}),e=>e.kind==='configuration');
  assert.equal(transport.calls.filter(p=>p.includes('/timings/')).length,0);
  assert(!PRAYERS.includes('sunrise'));
});
test('provider response validation rejects missing fields and incorrect dates, context, offsets, tuning or ordering',()=>{
  const mutations=[
    b=>b.code=400,b=>delete b.data,b=>delete b.data.timings.Sunrise,b=>b.data.timings.Fajr='05:00',b=>b.data.timings.Isha='-----',
    b=>b.data.date.gregorian.date='02-01-2026',b=>b.data.date.gregorian.year='2025',b=>b.data.meta.timezone='Invalid/Zone',b=>b.data.meta.timezone='UTC',
    b=>b.data.meta.method.id=2,b=>b.data.meta.school='HANAFI',b=>b.data.meta.latitude=51,b=>b.data.meta.offset.Fajr=1,
    b=>b.data.timings.Sunrise=b.data.timings.Fajr,b=>b.data.timings.Fajr='2026-01-01T05:00:00+03:00',b=>b.data.timings.Dhuhr='2026-01-02T12:00:00+02:00'
  ];
  for(const mutate of mutations){const body=providerBody();mutate(body);assert.throws(()=>validateAladhanResponse(body,{date:fixtureDate,context:fixtureContext}),PrayerProviderError);}
});
test('returned method parameters must match the official method catalog at fetch time',async()=>{
  const mock=providerFetcher();const client=new AladhanClient({fetcher:async url=>{const r=await mock.fetcher(url);if(new URL(url).pathname.includes('/timings/')){const b=await r.json();b.data.meta.method.params.Fajr=20;return jsonResponse(b);}return r;}});
  await assert.rejects(client.getSchedule({date:fixtureDate,context:fixtureContext}),e=>e.code==='method_parameters_mismatch');
});
test('timezone conversion honors Beirut winter/summer DST and explicit overnight Isha',()=>{
  for(const date of ['2026-01-01','2026-03-28','2026-03-29','2026-07-01','2026-10-24','2026-10-25']){
    const r=validateAladhanResponse(providerBody({date}),{date,context:fixtureContext});
    const expected=['2026-01-01','2026-03-28','2026-10-25'].includes(date)?'T03:00:00.000Z':'T02:00:00.000Z';assert.equal(r.times.fajr,`${date}${expected}`);
  }
  const body=providerBody();body.data.timings.Isha='2026-01-02T00:30:00+02:00';assert.equal(validateAladhanResponse(body,{date:fixtureDate,context:fixtureContext}).times.isha,'2026-01-01T22:30:00.000Z');
});
test('provider bounds retries for DNS, connection, timeout, TLS and HTTP failures',async()=>{
  for(const [networkCode,kind,attempts]of [['ENOTFOUND','dns',2],['ECONNRESET','connection',2],['UND_ERR_CONNECT_TIMEOUT','timeout',2],['ERR_TLS_CERT_ALTNAME_INVALID','tls',1]]){
    let calls=0;const client=new AladhanClient({fetcher:async()=>{calls++;throw new TypeError('SECRET',{cause:Object.assign(new Error('SECRET'),{code:networkCode})});},wait:async()=>{}});
    await assert.rejects(client.request('methods'),e=>e.kind===kind&&e.networkCode===networkCode&&!JSON.stringify(e).includes('SECRET')&&!e.message.includes('SECRET'));
    assert.equal(calls,attempts);
  }
  let calls=0;const client=new AladhanClient({fetcher:async()=>{calls++;return jsonResponse({},503);},wait:async()=>{}});await assert.rejects(client.request('methods'),e=>e.httpStatus===503);assert.equal(calls,2);
  calls=0;const bad=new AladhanClient({fetcher:async()=>{calls++;return jsonResponse({},400);}});await assert.rejects(bad.request('methods'),e=>e.httpStatus===400);assert.equal(calls,1);
  calls=0;const unknown=new AladhanClient({fetcher:async()=>{calls++;throw new TypeError('fixture unknown transport failure')}});await assert.rejects(unknown.request('methods'),e=>e.kind==='transport');assert.equal(calls,1);
});
test('timeouts are enforced via the signal; rate-limit waits honor bounded Retry-After',async()=>{
  let keepAlive;
  const client=new AladhanClient({timeoutMs:10,maxAttempts:1,fetcher:async(_url,{signal})=>new Promise((_resolve,reject)=>{keepAlive=setTimeout(()=>{},1000);signal.addEventListener('abort',()=>{clearTimeout(keepAlive);reject(signal.reason);},{once:true});})});
  await assert.rejects(client.request('methods'),e=>e.kind==='timeout');
  for(const [retry,attempts]of [['1',2],['60',1]]){
    let calls=0;const waits=[];const limited=new AladhanClient({fetcher:async()=>{calls++;return jsonResponse({},429,{'retry-after':retry});},wait:async ms=>waits.push(ms)});
    await assert.rejects(limited.request('methods'),e=>e.kind==='rate_limit'&&e.retryAfterMs===Number(retry)*1000);assert.equal(calls,attempts);assert.deepEqual(waits,retry==='1'?[1000]:[]);
  }
});
test('invalid JSON, oversized bodies and invalid method catalogs cannot be accepted',async()=>{
  for(const fetcher of [async()=>new Response('invalid-json'),async()=>new Response('x'.repeat(1100))]){
    const client=new AladhanClient({fetcher,maxResponseBytes:1024});await assert.rejects(client.request('methods'),e=>e.kind==='response');
  }
  const client=new AladhanClient({fetcher:async()=>jsonResponse({code:200,status:'OK',data:{a:{id:3},b:{id:3}}})});await assert.rejects(client.methods(),e=>e.code==='methods_invalid');
});
test('server-requested cooldown prevents repeated calls from bypassing a long Retry-After',async()=>{
  let now=new Date('2026-01-01T00:00:00Z'),calls=0;const client=new AladhanClient({now:()=>now,fetcher:async()=>{calls++;return jsonResponse({},429,{'retry-after':'60'});}});
  await assert.rejects(client.request('methods'),e=>e.kind==='rate_limit');
  await assert.rejects(client.request('methods'),e=>e.code==='cooldown'&&e.retryAfterMs===60000);assert.equal(calls,1);
  now=new Date(+now+60001);await assert.rejects(client.request('methods'));assert.equal(calls,2);
});
test('cache-first retrieval persists and reuses valid schedules without API calls',async()=>{
  const f=setup();assert.equal((await f.service.get({date:fixtureDate})).state,'fresh');
  assert.equal((await f.service.get({date:fixtureDate})).state,'cached');assert.equal(f.repository.writes,1);assert.equal(f.transport.calls.length,2);
  const result=await f.service.get({date:fixtureDate});result.schedule.times.fajr='corrupted-client-copy';assert.notEqual((await f.service.get({date:fixtureDate})).schedule.times.fajr,'corrupted-client-copy');
});
test('expired cache refreshes and offline fallback is explicit, exact and bounded',async()=>{
  const f=setup();await f.service.get({date:fixtureDate});f.advance(1000);
  assert.equal((await f.service.get({date:fixtureDate})).state,'fresh');assert.equal(f.repository.writes,2);
  f.advance(1001);f.provider.getSchedule=async()=>{throw new PrayerProviderError('connection','network_error',{networkCode:'ECONNRESET'});};
  const stale=await f.service.get({date:fixtureDate});assert.equal(stale.state,'expired');assert.equal(stale.stale,true);assert.equal(stale.error.networkCode,'ECONNRESET');
  assert.equal((await f.service.get({date:fixtureDate,allowStale:false})).schedule,null);
  assert.equal((await f.service.get({date:'2026-01-02'})).state,'unavailable');
  f.advance(86400001);assert.equal((await f.service.get({date:fixtureDate})).state,'unavailable');
});
test('invalid provider output falls back only to a previously validated cache entry',async()=>{
  const f=setup();await f.service.get({date:fixtureDate});f.advance(1001);
  const bad=providerBody();delete bad.data.timings.Sunrise;f.provider.getSchedule=async()=>({rawResponse:bad});
  assert.equal((await f.service.get({date:fixtureDate})).state,'expired');
  const row=[...f.repository.rows.values()][0];row.rawResponse.data.date.gregorian.date='31-12-2025';
  assert.equal((await f.service.get({date:fixtureDate})).state,'unavailable');
});
test('configuration changes, including switching back, invalidate cache without deleting rows',async()=>{
  const f=setup();await f.service.get({date:fixtureDate});f.repository.change({calculationMethod:2});assert.equal((await f.service.get({date:fixtureDate})).state,'fresh');
  f.repository.change({calculationMethod:3});assert.equal((await f.service.get({date:fixtureDate})).state,'fresh');assert.equal(f.repository.writes,3);
  f.repository.change({timezone:'UTC',asrMethod:'hanafi'});assert.equal((await f.service.get({date:fixtureDate})).schedule.context.timezone,'UTC');
});
test('concurrent same-key requests deduplicate while different days and users stay separate',async()=>{
  const f=setup();const results=await Promise.all(Array.from({length:20},()=>f.service.get({date:fixtureDate})));assert(results.every(x=>x.state==='fresh'));assert.equal(f.repository.writes,1);
  assert.equal(f.transport.calls.filter(p=>p.includes('/timings/')).length,1);
  assert.equal((await f.service.get({date:'2026-01-02'})).schedule.date,'2026-01-02');
  const other=new MemoryRepository();other.userId='456';const second=new PrayerScheduleService(other,{provider:f.provider,now:()=>new Date('2026-01-01T00:00:00Z')});assert.equal((await second.get({date:fixtureDate})).state,'fresh');assert.equal(other.writes,1);
});
test('in-flight results are rejected if configuration changes before persistence',async()=>{
  const f=setup();const original=f.provider.getSchedule.bind(f.provider);f.provider.getSchedule=async args=>{const result=await original(args);f.repository.change({asrMethod:'hanafi'});return result;};
  assert.equal((await f.service.get({date:fixtureDate})).reason,'configuration_changed');assert.equal(f.repository.writes,0);
});
test('database failures return sanitized unavailable results rather than uncached success',async()=>{
  for(const flag of ['configFail','readFail','writeFail']){
    const f=setup();f.repository[flag]=true;const result=await f.service.get({date:fixtureDate});assert.equal(result.state,'unavailable');assert.equal(result.reason,'database');assert(!JSON.stringify(result).includes('SECRET'));
  }
});
test('incomplete settings and unsupported custom methods do not cause provider requests',async()=>{
  for(const patch of [{latitude:null,longitude:null},{calculationMethod:null},{calculationMethod:99}]){const f=setup();f.repository.change(patch);assert.equal((await f.service.get()).reason,'configuration');assert.equal(f.transport.calls.length,0);}
});
test('today uses Beirut date boundaries; future and historical dates remain exact',async()=>{
  const f=setup();f.advance(22*3600000);assert.equal((await f.service.get()).schedule.date,'2026-01-02');
  for(const date of ['2025-12-31','2026-07-01'])assert.equal((await f.service.get({date})).schedule.date,date);
  assert.equal((await f.service.get({date:'2026-02-30'})).reason,'invalid_request');
});
test('a default-today request crossing local midnight never returns yesterday as today',async()=>{
  const f=setup();f.advance(22*3600000-1);const original=f.provider.getSchedule.bind(f.provider);
  f.provider.getSchedule=async args=>{const response=await original(args);f.advance(2);return response;};
  const first=await f.service.get();assert.equal(first.reason,'date_changed');assert.equal(first.schedule,null);
  assert.equal((await f.service.get()).schedule.date,'2026-01-02');
});
test('a poisoned cache row from another user or missing Sunrise is never returned',async()=>{
  for(const poison of [row=>row.userId='999',row=>row.sunrise=null,row=>row.timezone='UTC']){
    const f=setup();await f.service.get({date:fixtureDate});poison([...f.repository.rows.values()][0]);f.provider.getSchedule=async()=>{throw new Error('SECRET')};const result=await f.service.get({date:fixtureDate});assert.equal(result.state,'unavailable');assert.equal(result.schedule,null);
  }
});
