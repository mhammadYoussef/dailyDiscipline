import { PrayerRepository, PrayerConflictError } from './repository.mjs';
import * as v from './validation.mjs';
import { localDate } from '../utils/time.mjs';

// UI claims and mutations share one transaction. The existing audit triggers own revisions/timestamps.
export class PrayerInterfaceRepository extends PrayerRepository {
  getInterface() {
    return this.transaction(async c => (await c.query('SELECT state,confirmed_revision AS "confirmedRevision" FROM prayer_interface_states WHERE user_id=$1',[this.userId])).rows[0] ?? {state:null,confirmedRevision:null});
  }
  setInterface(state) {
    return this.transaction(c => c.query(`INSERT INTO prayer_interface_states(user_id,state) VALUES($1,$2)
      ON CONFLICT(user_id) DO UPDATE SET state=$2,updated_at=clock_timestamp()`,[this.userId,state]));
  }
  async claim(c, token, at) {
    const row=(await c.query('SELECT state FROM prayer_interface_states WHERE user_id=$1 FOR UPDATE',[this.userId])).rows[0];
    if(!row?.state || row.state.token!==token || +new Date(row.state.expiresAt)<=+at)throw new PrayerConflictError();
    return row.state;
  }
  async invalidate(c) { await c.query('UPDATE prayer_interface_states SET state=NULL,updated_at=clock_timestamp() WHERE user_id=$1',[this.userId]); }
  saveInterfaceSettings(token, settings, at=new Date()) {
    const s=v.settings(settings);v.context(safeContext(s));
    if(!s.locationName)throw new v.PrayerValidationError('Location label required');
    return this.transaction(async c => {
      const state=await this.claim(c,token,at);
      if(state.kind!=='wizard'||state.step!==5||!state.asrChosen)throw new PrayerConflictError();
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended('prayer-settings:' || $1,0))",[this.userId]);
      const old=(await c.query('SELECT settings_revision FROM prayer_settings WHERE user_id=$1 FOR UPDATE',[this.userId])).rows[0];
      if((old?.settings_revision??0)!==state.baseRevision)throw new PrayerConflictError();
      // Save the full validated draft, never merge a stale wizard with newer preferences.
      const row=await c.query(`INSERT INTO prayer_settings(user_id,latitude,longitude,location_name,timezone,calculation_method,asr_method) VALUES($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT(user_id) DO UPDATE SET latitude=$2,longitude=$3,location_name=$4,timezone=$5,calculation_method=$6,asr_method=$7,updated_at=clock_timestamp() RETURNING settings_revision`,[this.userId,s.latitude,s.longitude,s.locationName,s.timezone,s.calculationMethod,s.asrMethod]);
      await c.query('UPDATE prayer_interface_states SET state=NULL,confirmed_revision=$2,updated_at=clock_timestamp() WHERE user_id=$1',[this.userId,row.rows[0].settings_revision]);
    });
  }
  mutateInterface({token,operation,completedAt=null,at=new Date()}) {
    if(!['complete','undo','restore','correct'].includes(operation))throw new v.PrayerValidationError('Invalid operation');
    const actual=completedAt===null?null:v.instant(completedAt);
    if(actual&&+new Date(actual)>+at)throw new v.PrayerValidationError('Future actual completion time');
    return this.transaction(async c => {
      const s=await this.claim(c,token,at);
      if(!['detail','correction'].includes(s.kind))throw new PrayerConflictError();
      v.prayer(s.prayer);v.dateOnly(s.date);
      v.timezone(s.timezone);
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended('prayer-settings:' || $1,0))",[this.userId]);
      const cfg=(await c.query('SELECT timezone,settings_revision FROM prayer_settings WHERE user_id=$1 FOR SHARE',[this.userId])).rows[0]??{timezone:v.DEFAULT_SETTINGS.timezone,settings_revision:0};
      const history=s.mode==='history';
      if(cfg.settings_revision!==s.configurationRevision||cfg.timezone!==(s.configurationTimezone??s.timezone)
        ||s.date>localDate(at,s.timezone)||(!history&&localDate(at,cfg.timezone)!==s.date))throw new PrayerConflictError();
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended('prayer-log:' || $1 || ':' || $2 || ':' || $3,0))",[this.userId,s.date,s.prayer]);
      const current=await this.findLocked(c,s.date,s.prayer);
      if((current?.revision??0)!==s.recordRevision)throw new PrayerConflictError();
      const recordTimezone=current?.timezone??s.timezone;
      if(s.date>localDate(at,recordTimezone)||(s.recordTimezone&&s.recordTimezone!==recordTimezone))throw new PrayerConflictError();
      if(operation==='complete') {
        if(current)throw new PrayerConflictError();
        await c.query('INSERT INTO prayer_logs(user_id,prayer_date,prayer,timezone,completed_at) VALUES($1,$2,$3,$4,NULL) ON CONFLICT DO NOTHING',[this.userId,s.date,s.prayer,recordTimezone]);
      } else {
        if(!current || (operation==='restore')!==(current.undoneAt!==null) || operation==='correct'&&s.kind!=='correction')throw new PrayerConflictError();
        if(operation==='undo')await c.query('UPDATE prayer_logs SET undone_at=clock_timestamp() WHERE user_id=$1 AND id=$2',[this.userId,current.id]);
        if(operation==='restore')await c.query('UPDATE prayer_logs SET undone_at=NULL WHERE user_id=$1 AND id=$2',[this.userId,current.id]);
        if(operation==='correct')await c.query('UPDATE prayer_logs SET completed_at=$3 WHERE user_id=$1 AND id=$2',[this.userId,current.id,actual]);
      }
      await this.invalidate(c);
    });
  }
}
function safeContext(s) { return Object.fromEntries(['latitude','longitude','timezone','calculationMethod','asrMethod'].map(k=>[k,s[k]])); }
