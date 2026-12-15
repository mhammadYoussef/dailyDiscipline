import { setTimeout as sleep } from 'node:timers/promises';
import { failureDetails } from '../telegram/api.mjs';
import { localDate } from '../utils/time.mjs';
import * as v from './validation.mjs';
export const ALADHAN_SOURCE = 'aladhan-v1';
const API = 'https://api.aladhan.com/v1';
const names = { fajr:'Fajr',sunrise:'Sunrise',dhuhr:'Dhuhr',asr:'Asr',maghrib:'Maghrib',isha:'Isha' };
export class PrayerProviderError extends Error {
  constructor(kind, code, details = {}) {
    super(`Prayer provider ${kind} failure (${code})`); this.name = 'PrayerProviderError';
    Object.assign(this,{kind,code,...details});
  }
}
const reject = code => { throw new PrayerProviderError('response',code); };
const canonical = value => value && typeof value==='object' && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])) : value;
export const safeProviderError = error => error instanceof PrayerProviderError
  ? { kind:error.kind,code:error.code,...(error.httpStatus ? {httpStatus:error.httpStatus} : {}),...(error.networkCode ? {networkCode:error.networkCode} : {}),...(error.retryAfterMs !== undefined ? {retryAfterMs:error.retryAfterMs} : {}) }
  : {kind:'provider',code:'unexpected_failure'};
function wallTime(at, zone) {
  const parts = new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date(at));
  const get = type => parts.find(p=>p.type===type).value;
  return `${get('year').padStart(4,'0')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}`;
}
export function validateAladhanResponse(body, { date, context, methodParameters }) {
  v.dateOnly(date); const x = v.context(context);
  if (body?.code !== 200 || body.status !== 'OK' || !body.data || Array.isArray(body.data)) reject('invalid_envelope');
  const { timings,meta,date:calendar } = body.data;
  const [year,month,day] = date.split('-');
  const g = calendar?.gregorian;
  if (!g || g.date !== `${day}-${month}-${year}` || String(g.year) !== year || Number(g.month?.number) !== Number(month) || Number(g.day) !== Number(day) || g.format !== 'DD-MM-YYYY') reject('date_mismatch');
  if (!meta || typeof meta.timezone !== 'string') reject('timezone_missing');
  let zone; try { zone = v.timezone(meta.timezone); } catch { reject('timezone_invalid'); }
  if (zone !== x.timezone) reject('timezone_mismatch');
  for (const key of ['latitude','longitude']) if (typeof meta[key] !== 'number' || !Number.isFinite(meta[key]) || Number(meta[key].toFixed(6)) !== x[key]) reject('location_mismatch');
  if (meta.method?.id !== x.calculationMethod || meta.school !== (x.asrMethod==='hanafi'?'HANAFI':'STANDARD')) reject('calculation_mismatch');
  if (!meta.method.params || typeof meta.method.params !== 'object' || Array.isArray(meta.method.params)) reject('method_parameters_missing');
  if (methodParameters && JSON.stringify(canonical(meta.method.params)) !== JSON.stringify(canonical(methodParameters))) reject('method_parameters_mismatch');
  if (!timings || typeof timings !== 'object' || Array.isArray(timings)) reject('timings_missing');
  const times = {};
  for (const field of v.SCHEDULE_FIELDS) {
    const raw = timings[names[field]];
    if (typeof raw !== 'string') reject('timing_missing');
    let at; try { at = v.instant(raw); } catch { reject('timing_invalid'); }
    if (wallTime(at,zone) !== raw.slice(0,19)) reject('timezone_offset_mismatch');
    if (field !== 'isha' && localDate(new Date(at),zone) !== date) reject('timing_date_mismatch');
    if (meta.offset?.[names[field]] !== 0) reject('unsupported_tuning');
    times[field] = at;
  }
  if (v.SCHEDULE_FIELDS.some((p,i)=>i && times[p] <= times[v.SCHEDULE_FIELDS[i-1]])) reject('timing_order');
  try { v.schedule({date,context:x,times,fetchedAt:'2000-01-01T00:00:00Z',expiresAt:'2000-01-02T00:00:00Z'}); } catch { reject('timing_date_mismatch'); }
  return {date,context:x,source:ALADHAN_SOURCE,times,rawResponse:body};
}
export class AladhanClient {
  constructor({ fetcher = fetch, wait = sleep, now = () => new Date(), timeoutMs = 8000, maxAttempts = 2, retryDelayMs = 250, maxRetryWaitMs = 2000, methodsTtlMs = 86400000, maxResponseBytes = 262144 } = {}) {
    for (const [value,min,max] of [[timeoutMs,1,15000],[maxAttempts,1,3],[retryDelayMs,0,2000],[maxRetryWaitMs,0,5000],[methodsTtlMs,1,604800000],[maxResponseBytes,1024,1048576]]) if (!Number.isInteger(value)||value<min||value>max) throw new v.PrayerValidationError('Invalid provider client policy');
    Object.assign(this,{fetcher,wait,now,timeoutMs,maxAttempts,retryDelayMs,maxRetryWaitMs,methodsTtlMs,maxResponseBytes});
    this.catalog = null; this.catalogFlight = null; this.cooldown = null;
  }
  async json(response) {
    if (Number(response.headers.get('content-length')) > this.maxResponseBytes) { await response.body?.cancel(); reject('response_too_large'); }
    const chunks = []; let length = 0;
    if (!response.body) reject('body_missing');
    const reader = response.body.getReader();
    try {
      while (true) { const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>this.maxResponseBytes){await reader.cancel();reject('response_too_large');}chunks.push(value); }
    } finally { reader.releaseLock(); }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { reject('invalid_json'); }
  }
  async request(path, query = {}) {
    if(this.cooldown&&this.cooldown.until>+this.now())throw new PrayerProviderError(this.cooldown.status===429?'rate_limit':'http','cooldown',{httpStatus:this.cooldown.status,retryAfterMs:Math.ceil(this.cooldown.until-+this.now())});
    const url = new URL(`${API}/${path}`);url.search = new URLSearchParams(query).toString();
    for (let attempt=0;attempt<this.maxAttempts;attempt++) {
      try {
        const response = await this.fetcher(url,{method:'GET',headers:{accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(this.timeoutMs)});
        if (!response.ok) {
          const header = response.headers.get('retry-after');
          let retryAfterMs;
          if (header !== null) { const seconds=Number(header);const ms=Number.isFinite(seconds)?seconds*1000:Date.parse(header)-+this.now(); if(Number.isFinite(ms)&&ms>=0)retryAfterMs=Math.ceil(ms); }
          if([429,503].includes(response.status)&&retryAfterMs>0)this.cooldown={status:response.status,until:+this.now()+retryAfterMs};
          await response.body?.cancel();
          throw new PrayerProviderError(response.status===429?'rate_limit':'http','http_error',{httpStatus:response.status,retryable:[429,500,502,503,504].includes(response.status),...(retryAfterMs===undefined?{}:{retryAfterMs})});
        }
        return await this.json(response);
      } catch (error) {
        const diagnostic = failureDetails(error);
        const e = error instanceof PrayerProviderError ? error : new PrayerProviderError(diagnostic.kind,'network_error',{...diagnostic,retryable:['dns','connection','timeout'].includes(diagnostic.kind)});
        const delay = e.retryAfterMs ?? this.retryDelayMs;
        if (!e.retryable || attempt+1===this.maxAttempts || delay>this.maxRetryWaitMs) throw e;
        await this.wait(delay);
      }
    }
  }
  async methods() {
    if (this.catalog && this.catalog.expiresAt>+this.now()) return this.catalog.methods;
    if (this.catalogFlight) return this.catalogFlight;
    this.catalogFlight = (async()=>{
      const body=await this.request('methods');
      if(body?.code!==200||body.status!=='OK'||!body.data||typeof body.data!=='object'||Array.isArray(body.data)) reject('methods_invalid');
      const methods=new Map();
      for(const value of Object.values(body.data)) {
        if(!value||!Number.isInteger(value.id)||value.id<0||value.id>32767||methods.has(value.id)) reject('methods_invalid');
        if(value.id!==99&&(!value.params||typeof value.params!=='object'||Array.isArray(value.params)||!Object.keys(value.params).length))reject('methods_invalid');
        methods.set(value.id,value);
      }
      if(!methods.size) reject('methods_invalid');
      this.catalog={methods,expiresAt:+this.now()+this.methodsTtlMs};return methods;
    })().finally(()=>{this.catalogFlight=null;});
    return this.catalogFlight;
  }
  async getSchedule({ date, context }) {
    v.dateOnly(date);const x=v.context(context);
    if(x.calculationMethod===99)throw new PrayerProviderError('configuration','custom_method_unsupported');
    const definition=(await this.methods()).get(x.calculationMethod);
    if(!definition)throw new PrayerProviderError('configuration','method_unsupported');
    const [year,month,day]=date.split('-');
    const body=await this.request(`timings/${day}-${month}-${year}`,{latitude:String(x.latitude),longitude:String(x.longitude),method:String(x.calculationMethod),school:x.asrMethod==='hanafi'?'1':'0',timezonestring:x.timezone,iso8601:'true'});
    return validateAladhanResponse(body,{date,context:x,methodParameters:definition.params});
  }
}
