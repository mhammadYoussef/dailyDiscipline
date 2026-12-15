import { localDate } from '../utils/time.mjs';
import { AladhanClient, ALADHAN_SOURCE, validateAladhanResponse, safeProviderError } from './aladhan.mjs';
import { PrayerConfigurationChangedError } from './repository.mjs';
import * as v from './validation.mjs';
const unavailable = (reason,error=null) => ({state:'unavailable',stale:false,schedule:null,reason,error});
const contextOf = settings => v.context(Object.fromEntries(['latitude','longitude','timezone','calculationMethod','asrMethod'].map(k=>[k,settings[k]])));
export class PrayerScheduleService {
  constructor(repository,{provider=new AladhanClient(),now=()=>new Date(),cacheTtlMs=21600000,maxStaleMs=86400000}={}) {
    v.userId(repository.userId);
    if(!Number.isInteger(cacheTtlMs)||cacheTtlMs<1||cacheTtlMs>604800000||!Number.isInteger(maxStaleMs)||maxStaleMs<0||maxStaleMs>2592000000)throw new v.PrayerValidationError('Invalid schedule cache policy');
    Object.assign(this,{repository,provider,now,cacheTtlMs,maxStaleMs});this.flights=new Map();
  }
  async get({date=null,allowStale=true}={}) {
    if(typeof allowStale!=='boolean')return unavailable('invalid_request');
    if(date!==null){try{v.dateOnly(date);}catch{return unavailable('invalid_request');}}
    let config;
    try { config=await this.repository.getScheduleConfiguration(); }catch{return unavailable('database');}
    let context;
    try { context=contextOf(config.settings);v.revision(config.revision);if(context.calculationMethod===99)return unavailable('configuration',{kind:'configuration',code:'custom_method_unsupported'}); }catch{return unavailable('configuration');}
    const day=date??localDate(this.now(),context.timezone);
    const key=JSON.stringify([this.repository.userId,day,context,config.revision]);
    if(!this.flights.has(key))this.flights.set(key,this.load(day,context,config.revision).finally(()=>this.flights.delete(key)));
    const result=await this.flights.get(key);
    if(date===null&&localDate(this.now(),context.timezone)!==day)return unavailable('date_changed');
    if(result.state==='expired'&&!allowStale)return unavailable('expired_cache',result.error);
    return structuredClone(result);
  }
  async unchanged(context,revision) {
    const current=await this.repository.getScheduleConfiguration();
    return current.revision===revision&&JSON.stringify(contextOf(current.settings))===JSON.stringify(context);
  }
  validated(row,date,context,revision) {
    if(!row||row.source!==ALADHAN_SOURCE||row.date!==date||row.userId!==this.repository.userId||row.settingsRevision!==revision)return null;
    try {
      const parsed=validateAladhanResponse(row.rawResponse,{date,context});
      for(const key of Object.keys(context))if(row[key]!==context[key])return null;
      for(const key of v.SCHEDULE_FIELDS)if(row[key]!==parsed.times[key])return null;
      const fetchedAt=v.instant(row.fetchedAt),expiresAt=v.instant(row.expiresAt);
      if(fetchedAt>this.now().toISOString()||expiresAt<=fetchedAt)return null;
      return {date,context,times:parsed.times,source:ALADHAN_SOURCE,fetchedAt,expiresAt,settingsRevision:revision};
    }catch{return null;}
  }
  async read(date,context,revision) {
    return this.validated(await this.repository.getSchedule({date,context,source:ALADHAN_SOURCE,settingsRevision:revision,at:this.now(),includeExpired:true}),date,context,revision);
  }
  async load(date,context,revision) {
    try {
      const cached=await this.read(date,context,revision);
      if(cached&&+new Date(cached.expiresAt)>+this.now()) {
        if(!await this.unchanged(context,revision))return unavailable('configuration_changed');
        return {state:'cached',stale:false,schedule:cached,error:null};
      }
      let response;
      try { response=validateAladhanResponse((await this.provider.getSchedule({date,context})).rawResponse,{date,context}); }
      catch(error) {
        if(!await this.unchanged(context,revision))return unavailable('configuration_changed');
        const fallback=await this.read(date,context,revision);
        if(fallback&&(+new Date(fallback.expiresAt)>+this.now()||(this.maxStaleMs>0&&+this.now()-+new Date(fallback.expiresAt)<=this.maxStaleMs))) {
          const stale=+new Date(fallback.expiresAt)<=+this.now();
          return {state:stale?'expired':'cached',stale,schedule:fallback,error:safeProviderError(error)};
        }
        return unavailable('provider',safeProviderError(error));
      }
      // Response was validated again at the persistence boundary, even for an injected provider.
      const fetchedAt=this.now().toISOString();
      const saved=await this.repository.saveSchedule({...response,settingsRevision:revision,fetchedAt,expiresAt:new Date(+new Date(fetchedAt)+this.cacheTtlMs).toISOString()});
      if(!await this.unchanged(context,revision))return unavailable('configuration_changed');
      const schedule=this.validated(saved.schedule,date,context,revision);
      if(!schedule)return unavailable('cache_validation');
      const stale=+new Date(schedule.expiresAt)<=+this.now();
      if(stale&&(this.maxStaleMs===0||+this.now()-+new Date(schedule.expiresAt)>this.maxStaleMs))return unavailable('expired_cache');
      return {state:stale?'expired':saved.written?'fresh':'cached',stale,schedule,error:null};
    }catch(error){return unavailable(error instanceof PrayerConfigurationChangedError?'configuration_changed':'database');}
  }
}
