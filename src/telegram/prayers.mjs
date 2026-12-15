import { randomBytes } from 'node:crypto';
import { PrayerInterfaceRepository } from '../prayers/interface-repository.mjs';
import { PrayerScheduleService } from '../prayers/schedule-service.mjs';
import { AladhanClient } from '../prayers/aladhan.mjs';
import { PrayerConflictError } from '../prayers/repository.mjs';
import * as v from '../prayers/validation.mjs';
import { localDate } from '../utils/time.mjs';
import { prayerLabels } from '../localization/prayers.mjs';
const button=(text,callback_data)=>({text,callback_data});
const content=(text,rows)=>({text,reply_markup:{inline_keyboard:rows}});
export class PrayerInterface {
  constructor(pool,{provider=new AladhanClient(),now=()=>new Date(),repositoryFactory=id=>new PrayerInterfaceRepository(pool,id),serviceFactory=repo=>new PrayerScheduleService(repo,{provider,now})}={}) {
    Object.assign(this,{provider,now,repositoryFactory,serviceFactory});this.services=new Map();
  }
  repository(id){return this.repositoryFactory(id);}
  service(repo){if(!this.services.has(repo.userId))this.services.set(repo.userId,this.serviceFactory(repo));return this.services.get(repo.userId);}
  async reset(id){await this.repository(id).setInterface(null);}
  async state(repo,value){const s={...value,token:randomBytes(6).toString('hex'),expiresAt:new Date(+this.now()+1800000).toISOString()};await repo.setInterface(s);return s;}
  cb(s,operation,arg){return `dd:p:${s.token}:${operation}${arg===undefined?'':`:${arg}`}`;}
  nav(t){return [button(t.home,'dd:menu:home')];}
  async handle(u,language){
    const t=prayerLabels[language]??prayerLabels.en,repo=this.repository(u.userId);
    try {
      const stored=await repo.getInterface();let s=stored.state;
      if(u.action==='prayer')return await this.today(repo,t);
      if(u.action==='prayer_callback'){
        const [, ,token,op,arg]=u.prayerCallback.split(':');
        if(!s||s.token!==token||+new Date(s.expiresAt)<=+this.now())return await this.today(repo,t,t.expired);
        if(op==='settings')return await this.begin(repo,t);
        if(op==='today')return await this.today(repo,t);
        if(op==='cancel'){await repo.setInterface(null);return null;}
        if(s.kind==='wizard'){
          if(op==='back'){s.step=Math.max(0,s.step-1);return await this.wizard(repo,t,s);}
          if(op==='edit'){s.step=0;return await this.wizard(repo,t,s);}
          if(op==='page'){s.page=Math.max(0,Number(arg));return await this.wizard(repo,t,s);}
          if(op==='method'&&s.step===3){const methods=await this.provider.methods();if(!methods.has(Number(arg))||Number(arg)===99)throw new v.PrayerValidationError('Invalid method');s.draft.calculationMethod=Number(arg);s.step=4;return await this.wizard(repo,t,s);}
          if(op==='asr'&&s.step===4&&['standard','hanafi'].includes(arg)){s.draft.asrMethod=arg;s.asrChosen=true;s.step=5;return await this.wizard(repo,t,s);}
          if(op==='save'&&s.step===5){const methods=await this.provider.methods();if(!methods.has(s.draft.calculationMethod)||s.draft.calculationMethod===99)throw new v.PrayerValidationError('Invalid method');await repo.saveInterfaceSettings(token,s.draft,this.now());return await this.today(repo,t,t.saved);}
          if(op==='retry')return await this.wizard(repo,t,s);
        }
        if(['view','detail','correction'].includes(s.kind)){
          await this.current(repo,s);
          if(op==='pick'&&s.kind==='view'&&v.PRAYERS.includes(arg)){
            const records=await repo.getHistory({from:s.date,to:s.date,includeUndone:true});
            const record=records.find(r=>r.prayer===arg)??null;
            return await this.detail(repo,t,{...s,kind:'detail',prayer:arg,recordRevision:record?.revision??0,record});
          }
          if(op==='correct'&&s.kind==='detail'&&s.record&&!s.record.undoneAt)return await this.detail(repo,t,{...s,kind:'correction'});
          if(['complete','undo','restore'].includes(op)&&s.kind==='detail'){
            await repo.mutateInterface({token,operation:op,at:this.now()});return await this.today(repo,t,t.recorded);
          }
        }
        throw new PrayerConflictError();
      }
      if(u.action==='unknown'&&s&&+new Date(s.expiresAt)>+this.now()){
        if(s.kind==='wizard')return await this.input(repo,t,s,u);
        if(s.kind==='correction'){
          const value=['unknown','غير معروف'].includes(u.text?.toLowerCase())?null:v.instant(u.text);
          await repo.mutateInterface({token:s.token,operation:'correct',completedAt:value,at:this.now()});return await this.today(repo,t,t.recorded);
        }
      }
      return null;
    }catch(error){
      if(error instanceof PrayerConflictError)return await this.today(repo,t,t.expired);
      if(error instanceof v.PrayerValidationError){const s=(await repo.getInterface()).state;if(s?.kind==='wizard')return await this.wizard(repo,t,s,t.invalid);if(s?.kind==='correction')return await this.detail(repo,t,s,t.invalid);}
      // Never expose provider payloads, SQL details, coordinates or raw exceptions in error responses.
      return content(t.failed,[[button(t.retry,'dd:menu:prayer')],this.nav(t)]);
    }
  }
  async current(repo,s){const cfg=await repo.getScheduleConfiguration();if(cfg.revision!==s.configurationRevision||cfg.settings.timezone!==s.timezone||localDate(this.now(),s.timezone)!==s.date)throw new PrayerConflictError();}
  async begin(repo,t){const {settings,revision}=await repo.getScheduleConfiguration();return this.wizard(repo,t,{kind:'wizard',step:0,page:0,baseRevision:revision,asrChosen:false,draft:{...settings}});}
  async wizard(repo,t,value,note=''){
    const s=await this.state(repo,value),rows=[];let extra='';
    if(s.step===3){
      try{
        const methods=[...(await this.provider.methods()).values()].filter(m=>m.id!==99).sort((a,b)=>a.id-b.id),pages=Math.ceil(methods.length/6);s.page=Math.min(s.page??0,pages-1);
        for(const m of methods.slice(s.page*6,s.page*6+6))rows.push([button(`${m.id}: ${String(m.name??m.id).slice(0,65)}`,this.cb(s,'method',m.id))]);
        const paging=[];if(s.page>0)paging.push(button(t.previous,this.cb(s,'page',s.page-1)));if(s.page<pages-1)paging.push(button(t.next,this.cb(s,'page',s.page+1)));if(paging.length)rows.push(paging);
      }catch{extra=t.methodsFailed;rows.push([button(t.retry,this.cb(s,'retry'))]);}
    }
    if(s.step===4)rows.push([button(t.standard,this.cb(s,'asr','standard')),button(t.hanafi,this.cb(s,'asr','hanafi'))]);
    if(s.step===5){extra=this.summary(t,s.draft);rows.push([button(t.save,this.cb(s,'save')),button(t.edit,this.cb(s,'edit'))]);}
    if(s.step>0)rows.push([button(t.back,this.cb(s,'back'))]);
    rows.push([button(t.cancel,this.cb(s,'cancel'))]);rows.push(this.nav(t));
    return content([note,t.configure,t.prompts[s.step],extra].filter(Boolean).join('\n\n'),rows);
  }
  async input(repo,t,s,u){
    const draft={...s.draft};
    if(s.step===0)draft.locationName=v.settings({locationName:u.text}).locationName;
    else if(s.step===1){
      let latitude,longitude;
      if(u.location)({latitude,longitude}=u.location);
      else {const match=u.text?.match(/^\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*[,،]\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*$/);if(!match)throw new v.PrayerValidationError('Invalid coordinates');latitude=Number(match[1]);longitude=Number(match[2]);}
      const validated=v.settings({latitude,longitude});draft.latitude=validated.latitude;draft.longitude=validated.longitude;
    }else if(s.step===2)draft.timezone=v.timezone(u.text);
    else throw new v.PrayerValidationError('Use the buttons');
    return this.wizard(repo,t,{...s,draft,step:s.step+1,page:0});
  }
  summary(t,s){return `📍 ${s.locationName}\n${t.coordinates}: ${s.latitude}, ${s.longitude}\n${t.zone}: ${s.timezone}\n${t.method}: ${s.calculationMethod}\n${t.asr}: ${s.asrMethod==='hanafi'?t.hanafi:t.standard}`;}
  async today(repo,t,note=''){
    const cfg=await repo.getScheduleConfiguration(),interfaceState=await repo.getInterface();
    if(!cfg.settings.locationName||cfg.settings.latitude===null||cfg.settings.calculationMethod===null||interfaceState.confirmedRevision!==cfg.revision)return this.begin(repo,t);
    const date=localDate(this.now(),cfg.settings.timezone);
    const schedule=await this.service(repo).get({date});
    // Calls may span midnight or a settings edit. Do not attach actions to the old context.
    const latest=await repo.getScheduleConfiguration();
    if(latest.revision!==cfg.revision||localDate(this.now(),cfg.settings.timezone)!==date)return content(t.expired,[[button(t.refresh,'dd:menu:prayer')],this.nav(t)]);
    const daily=await repo.getDaily(date);const count=daily.prayers.filter(p=>p.state==='completed').length;
    const s=await this.state(repo,{kind:'view',date,timezone:cfg.settings.timezone,configurationRevision:cfg.revision});
    const format=at=>new Intl.DateTimeFormat('en-GB',{timeZone:s.timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(at));
    const lines=daily.prayers.map((p,i)=>`${p.state==='completed'?'✅':'⬜'} ${t.names[i]} — ${schedule.schedule?format(schedule.schedule.times[p.prayer]):'—'}`);
    const source=schedule.state==='expired'?t.stale:schedule.state==='cached'?t.cached:schedule.state==='fresh'?t.fresh:t.unavailable;
    const rows=v.PRAYERS.map((p,i)=>[button(`${daily.prayers[i].state==='completed'?'✅':'⬜'} ${t.names[i]}`,this.cb(s,'pick',p))]);
    rows.push([button(t.settings,this.cb(s,'settings')),button(t.refresh,this.cb(s,'today'))],this.nav(t));
    return content([note,t.title,`📍 ${cfg.settings.locationName}\n📅 ${date} · ${s.timezone}`,lines.join('\n'),schedule.schedule?`${t.sunrise}: ${format(schedule.schedule.times.sunrise)}`:'',`${t.progress}: ${count}/5 · ${count*20}%\n${'🟩'.repeat(count)}${'⬜'.repeat(5-count)}`,source,t.reporting].filter(Boolean).join('\n\n'),rows);
  }
  async detail(repo,t,value,note=''){
    const s=await this.state(repo,value),record=s.record,rows=[];
    if(s.kind==='correction')rows.push([button(t.back,this.cb(s,'today'))]);
    else{
      if(!record)rows.push([button(t.complete,this.cb(s,'complete'))]);
      else if(record.undoneAt)rows.push([button(t.restore,this.cb(s,'restore'))]);
      else rows.push([button(t.undo,this.cb(s,'undo')),button(t.correct,this.cb(s,'correct'))]);
      rows.push([button(t.back,this.cb(s,'today'))]);
    }
    rows.push(this.nav(t));
    const text=[note,`${t.names[v.PRAYERS.indexOf(s.prayer)]} · ${s.date} · ${s.timezone}`,record?(record.undoneAt?t.undone:t.completed):t.unrecorded,`${t.actual}: ${record?.completedAt??t.unknown}`,record?`${t.reported}: ${record.reportedAt}`:'',s.kind==='correction'?t.correction:t.reporting].filter(Boolean).join('\n\n');
    return content(text,rows);
  }
}
