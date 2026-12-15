import { Handler } from '../../src/telegram/handler.mjs';
import { PrayerInterface } from '../../src/telegram/prayers.mjs';
import { AladhanClient } from '../../src/prayers/aladhan.mjs';
import { providerFetcher } from './aladhan.mjs';
let updateSequence=100000;
export function interfaceHarness({repo,store,now=()=>new Date('2026-01-01T12:00:00Z'),serviceFactory,provider}={}) {
  const mock=providerFetcher();provider??=new AladhanClient({fetcher:mock.fetcher});
  const calls=[];let sequence=1000,responseId=2000,last;
  store??={updates:new Map(),languages:new Map(),messages:[],async ingest(u){if(this.updates.has(u.updateId))return false;this.updates.set(u.updateId,u);await this.track(u.chatId,u.messageId,u.direction,u.date);return true;},async track(...args){this.messages.push(args);},async language(id,language){if(language)this.languages.set(id,language);return this.languages.get(id)??'en';},async deletable(){return [];},async mark(){}};
  const api={failure:null,async call(method,body){calls.push({method,body});if(this.failure)await this.failure(method,body);if(['sendMessage','editMessageText'].includes(method)){last=body;return {message_id:method==='sendMessage'?++responseId:body.message_id,date:Math.floor(+now()/1000)};}return true;}};
  const ui=new PrayerInterface(null,{provider,now,repositoryFactory:()=>repo,...(serviceFactory?{serviceFactory}:{})});
  const handler=new Handler(store,api,{ids:[repo.userId],botUsername:'FixtureBot'},ui);
  async function dispatch(value,{callback=false,location=false,raw=null}={}){
    const id=Number(repo.userId),message={message_id:callback?(last?.message_id??responseId):++sequence,date:Math.floor(Date.now()/1000),chat:{id,type:'private'},from:{id},...(location?{location:value}:{text:value})};
    const update=raw??{update_id:++updateSequence,...(callback?{callback_query:{id:`fixture-${updateSequence}`,from:{id},message,data:value}}:{message})};
    const normalized=handler.normalize(update),receipt=await handler.receive(update);
    if(receipt.accepted&&!receipt.duplicate)await handler.process(normalized);
    return last;
  }
  const press=async(op,arg)=>{const suffix=`:${op}${arg===undefined?'':`:${arg}`}`;const b=last.reply_markup.inline_keyboard.flat().find(b=>b.callback_data.endsWith(suffix));if(!b)throw new Error(`Missing fixture button ${suffix}`);return dispatch(b.callback_data,{callback:true});};
  const configure=async()=>{
    await dispatch('dd:menu:prayer',{callback:true});await dispatch('Test place');await dispatch({latitude:50,longitude:1},{location:true});await dispatch('Asia/Beirut');await press('method','3');await press('asr','standard');await press('save');
  };
  return {api,calls,handler,ui,store,mock,dispatch,press,configure,get last(){return last;}};
}
