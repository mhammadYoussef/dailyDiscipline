import * as v from './validation.mjs';

export function savedRecordTimezone(records, fallback) {
  const zones=[...new Set(records.map(r=>v.timezone(r.timezone)))];
  return {timezone:zones.length===1?zones[0]:v.timezone(fallback),mixed:zones.length>1,hasSnapshot:zones.length>0};
}
// Historical snapshots are read under their stored context/revision, never the current profile.
// Expiration is disclosed; this is an archive read, not the current-service stale fallback policy.
export async function historicalSchedule(repository,service,{date,snapshotId=null,calculateCurrent=false}) {
  v.dateOnly(date);
  if(calculateCurrent)return {...await service.get({date}),provenance:'current',choices:[]};
  const rows=await repository.getStoredSchedules({date,limit:20}),valid=[];
  for(const row of rows){
    try{
      v.revision(row.settingsRevision);
      const context=v.context(Object.fromEntries(['latitude','longitude','timezone','calculationMethod','asrMethod'].map(k=>[k,row[k]])));
      const schedule=service.validated(row,date,context,row.settingsRevision);
      if(schedule)valid.push({id:row.id,schedule});
    }catch{ /* An invalid archive is never displayed or used as an implicit fallback. */ }
  }
  const choices=valid.map(({id,schedule})=>({id,context:schedule.context,fetchedAt:schedule.fetchedAt}));
  const selected=snapshotId?valid.find(s=>s.id===snapshotId):valid.length===1?valid[0]:null;
  if(selected)return {state:'archive',provenance:'saved',schedule:selected.schedule,choices,snapshotId:selected.id};
  return {state:valid.length>1&&!snapshotId?'choices':'unavailable',provenance:'saved',schedule:null,choices};
}
