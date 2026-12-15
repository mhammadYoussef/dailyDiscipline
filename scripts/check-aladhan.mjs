// Read-only live check. Requires explicit fixture/user-supplied configuration; writes no DB state.
import {parseArgs} from 'node:util';
import {AladhanClient,safeProviderError} from '../src/prayers/aladhan.mjs';
import {PrayerValidationError} from '../src/prayers/validation.mjs';
try {
  const {values}=parseArgs({options:{date:{type:'string'},latitude:{type:'string'},longitude:{type:'string'},timezone:{type:'string'},method:{type:'string'},asr:{type:'string'}}});
  if(['date','latitude','longitude','timezone','method','asr'].some(k=>values[k]===undefined||!values[k].trim()))throw new PrayerValidationError('Explicit configuration required');
  const result=await new AladhanClient().getSchedule({date:values.date,context:{latitude:Number(values.latitude),longitude:Number(values.longitude),timezone:values.timezone,calculationMethod:Number(values.method),asrMethod:values.asr}});
  console.log(JSON.stringify({ok:true,date:result.date,timezone:result.context.timezone,calculationMethod:result.context.calculationMethod,asrMethod:result.context.asrMethod,validatedFields:Object.keys(result.times),databaseWrites:0}));
}catch(error){const invalid=error instanceof PrayerValidationError||typeof error.code==='string'&&error.code.startsWith('ERR_PARSE_ARGS');console.error(JSON.stringify({ok:false,error:invalid?{kind:'configuration',code:'invalid_arguments'}:safeProviderError(error)}));process.exitCode=1;}
