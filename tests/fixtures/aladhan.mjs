// Synthetic provider responses; method IDs here are explicit test choices, never application defaults.
export const fixtureContext = {latitude:50,longitude:1,timezone:'Asia/Beirut',calculationMethod:3,asrMethod:'standard'};
export const fixtureDate = '2026-01-01';
const fixtureParams = id => id===0?{Fajr:16,Isha:14}:id===2?{Fajr:15,Isha:15}:{Fajr:18,Isha:17};
export function providerBody({date=fixtureDate,context=fixtureContext}={}) {
  const [year,month,day]=date.split('-');
  const offsetName=new Intl.DateTimeFormat('en',{timeZone:context.timezone,timeZoneName:'longOffset'}).formatToParts(new Date(`${date}T12:00:00Z`)).find(p=>p.type==='timeZoneName').value;
  const offset=offsetName==='GMT'?'Z':offsetName.slice(3);
  return {code:200,status:'OK',data:{date:{gregorian:{date:`${day}-${month}-${year}`,format:'DD-MM-YYYY',year,month:{number:Number(month)},day}},meta:{latitude:context.latitude,longitude:context.longitude,timezone:context.timezone,method:{id:context.calculationMethod,params:fixtureParams(context.calculationMethod)},school:context.asrMethod==='hanafi'?'HANAFI':'STANDARD',offset:{Fajr:0,Sunrise:0,Dhuhr:0,Asr:0,Maghrib:0,Isha:0}},timings:Object.fromEntries([['Fajr','05:00'],['Sunrise','06:30'],['Dhuhr','12:00'],['Asr','15:00'],['Maghrib','17:00'],['Isha','19:00']].map(([key,time])=>[key,`${date}T${time}:00${offset}`]))}};
}
export const jsonResponse = (body,status=200,headers={}) => new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json',...headers}});
export function providerFetcher() {
  const calls=[];
  const fetcher=async url=>{
    const u=new URL(url);calls.push(u.pathname);
    if(u.pathname.endsWith('/methods'))return jsonResponse({code:200,status:'OK',data:{A:{id:0,params:fixtureParams(0)},B:{id:2,params:fixtureParams(2)},C:{id:3,params:fixtureParams(3)},CUSTOM:{id:99}}});
    const [day,month,year]=u.pathname.split('/').at(-1).split('-');
    return jsonResponse(providerBody({date:`${year}-${month}-${day}`,context:{latitude:Number(u.searchParams.get('latitude')),longitude:Number(u.searchParams.get('longitude')),timezone:u.searchParams.get('timezonestring'),calculationMethod:Number(u.searchParams.get('method')),asrMethod:u.searchParams.get('school')==='1'?'hanafi':'standard'}}));
  };
  return {fetcher,calls};
}
