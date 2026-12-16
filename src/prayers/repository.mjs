import { localDate } from '../utils/time.mjs';
import * as v from './validation.mjs';
export class PrayerConflictError extends Error { constructor() { super('Prayer record changed; reload before correcting it'); this.name = 'PrayerConflictError'; } }
export class PrayerStateError extends Error { constructor() { super('An active completion is required for correction'); this.name = 'PrayerStateError'; } }
export class PrayerConfigurationChangedError extends Error { constructor() { super('Prayer calculation settings changed during retrieval'); this.name = 'PrayerConfigurationChangedError'; } }
const settingFields = `latitude::double precision,longitude::double precision,location_name AS "locationName",timezone,calculation_method AS "calculationMethod",asr_method AS "asrMethod"`;
const logFields = `id,user_id::text AS "userId",prayer_date::text AS date,prayer,timezone,completed_at AS "completedAt",reported_at AS "reportedAt",updated_at AS "updatedAt",undone_at AS "undoneAt",revision`;
const scheduleFields = `id,user_id::text AS "userId",local_date::text AS date,${settingFields.replace('location_name AS "locationName",','')},source,fajr_at AS fajr,sunrise_at AS sunrise,dhuhr_at AS dhuhr,asr_at AS asr,maghrib_at AS maghrib,isha_at AS isha,fetched_at AS "fetchedAt",expires_at AS "expiresAt",stored_at AS "storedAt",raw_response AS "rawResponse",settings_revision AS "settingsRevision"`;
const serialize = row => row ? Object.fromEntries(Object.entries(row).map(([k,val]) => [k,val instanceof Date ? val.toISOString() : val])) : null;
export class PrayerRepository {
  constructor(pool, authenticatedUserId) { this.pool = pool; this.userId = v.userId(authenticatedUserId); }
  async transaction(operation) {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('daily_discipline.user_id',$1,true)",[this.userId]);
      const result = await operation(c);
      await c.query('COMMIT'); return result;
    } catch (error) { await c.query('ROLLBACK'); throw error; } finally { c.release(); }
  }
  async readSettings(c) {
    return (await c.query(`SELECT ${settingFields} FROM daily_discipline.prayer_settings WHERE user_id=$1`,[this.userId])).rows[0] ?? { ...v.DEFAULT_SETTINGS };
  }
  getSettings() { return this.transaction(c => this.readSettings(c)); }
  getScheduleConfiguration() {
    return this.transaction(async c => {
      const row = (await c.query(`SELECT ${settingFields},settings_revision FROM daily_discipline.prayer_settings WHERE user_id=$1`,[this.userId])).rows[0];
      if (!row) return { settings: { ...v.DEFAULT_SETTINGS }, revision: 0 };
      const { settings_revision: revision, ...settings } = row;
      return { settings, revision };
    });
  }
  configure(patch) {
    v.keys(patch,Object.keys(v.DEFAULT_SETTINGS));
    return this.transaction(async c => {
      // Serialize the first insert too, so concurrent partial settings updates cannot be lost.
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended('prayer-settings:' || $1,0))",[this.userId]);
      const s = v.settings({ ...await this.readSettings(c), ...patch });
      const values = [this.userId,s.latitude,s.longitude,s.locationName,s.timezone,s.calculationMethod,s.asrMethod];
      return (await c.query(`INSERT INTO daily_discipline.prayer_settings(user_id,latitude,longitude,location_name,timezone,calculation_method,asr_method) VALUES($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT(user_id) DO UPDATE SET latitude=$2,longitude=$3,location_name=$4,timezone=$5,calculation_method=$6,asr_method=$7,updated_at=clock_timestamp() RETURNING ${settingFields}`,values)).rows[0];
    });
  }
  complete(input) {
    v.keys(input,['prayer','date','completedAt']);
    const name = v.prayer(input.prayer); const completedAt = input.completedAt == null ? null : v.instant(input.completedAt);
    const date = input.date == null ? null : v.dateOnly(input.date);
    if (!date && !completedAt) throw new v.PrayerValidationError('An explicit prayer date is required when actual completion time is unknown');
    return this.transaction(async c => {
      const s = await this.readSettings(c);
      const day = date ?? localDate(new Date(completedAt),s.timezone);
      const inserted = await c.query(`INSERT INTO daily_discipline.prayer_logs(user_id,prayer_date,prayer,timezone,completed_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id,prayer_date,prayer) DO NOTHING RETURNING ${logFields}`,[this.userId,day,name,s.timezone,completedAt]);
      if (inserted.rowCount) return { changed: true, record: serialize(inserted.rows[0]) };
      const current = await this.findLocked(c,day,name);
      if (current.undoneAt === null) return { changed: false, record: current };
      const restored = await c.query(`UPDATE daily_discipline.prayer_logs SET completed_at=$4,undone_at=NULL WHERE user_id=$1 AND prayer_date=$2 AND prayer=$3 RETURNING ${logFields}`,[this.userId,day,name,completedAt]);
      return { changed: true, record: serialize(restored.rows[0]) };
    });
  }
  async findLocked(c,date,prayer) {
    return serialize((await c.query(`SELECT ${logFields} FROM daily_discipline.prayer_logs WHERE user_id=$1 AND prayer_date=$2 AND prayer=$3 FOR UPDATE`,[this.userId,date,prayer])).rows[0]);
  }
  correct(input) {
    v.keys(input,['date','prayer','completedAt','expectedRevision']);
    const date = v.dateOnly(input.date), prayer = v.prayer(input.prayer), expected = v.revision(input.expectedRevision);
    if (!Object.hasOwn(input,'completedAt')) throw new v.PrayerValidationError('Supply the corrected time, or null for unknown');
    const completedAt = input.completedAt === null ? null : v.instant(input.completedAt);
    return this.transaction(async c => {
      const current = await this.findLocked(c,date,prayer);
      if (!current || current.undoneAt !== null) throw new PrayerStateError();
      if (current.completedAt === completedAt) return { changed: false, record: current };
      if (current.revision !== expected) throw new PrayerConflictError();
      const row = await c.query(`UPDATE daily_discipline.prayer_logs SET completed_at=$4 WHERE user_id=$1 AND prayer_date=$2 AND prayer=$3 RETURNING ${logFields}`,[this.userId,date,prayer,completedAt]);
      return { changed: true, record: serialize(row.rows[0]) };
    });
  }
  undo(input) {
    v.keys(input,['date','prayer','expectedRevision']);
    const date = v.dateOnly(input.date), prayer = v.prayer(input.prayer), expected = v.revision(input.expectedRevision);
    return this.transaction(async c => {
      const current = await this.findLocked(c,date,prayer);
      if (!current || current.undoneAt !== null) return { changed: false, record: current };
      if (current.revision !== expected) throw new PrayerConflictError();
      const row = await c.query(`UPDATE daily_discipline.prayer_logs SET undone_at=clock_timestamp() WHERE user_id=$1 AND prayer_date=$2 AND prayer=$3 RETURNING ${logFields}`,[this.userId,date,prayer]);
      return { changed: true, record: serialize(row.rows[0]) };
    });
  }
  getDaily(date = null, { at = new Date() } = {}) {
    const requested = date === null ? null : v.dateOnly(date); const asOf = v.instant(at);
    return this.transaction(async c => {
      const day = requested ?? localDate(new Date(asOf),(await this.readSettings(c)).timezone);
      const rows = (await c.query(`SELECT ${logFields} FROM daily_discipline.prayer_logs WHERE user_id=$1 AND prayer_date=$2 AND undone_at IS NULL`,[this.userId,day])).rows.map(serialize);
      return { date: day, prayers: v.PRAYERS.map(prayer => ({ prayer, state: rows.some(r => r.prayer === prayer) ? 'completed' : 'unrecorded', record: rows.find(r => r.prayer === prayer) ?? null })) };
    });
  }
  getHistory({ from, to, includeUndone = false, limit = 100, offset = 0 }) {
    v.dateOnly(from); v.dateOnly(to); v.page({limit,offset});
    if (from > to || typeof includeUndone !== 'boolean') throw new v.PrayerValidationError('Invalid history range');
    return this.transaction(async c => (await c.query(`SELECT ${logFields} FROM daily_discipline.prayer_logs WHERE user_id=$1 AND prayer_date BETWEEN $2 AND $3 AND ($4::boolean OR undone_at IS NULL) ORDER BY prayer_date DESC,array_position(ARRAY['fajr','dhuhr','asr','maghrib','isha'],prayer) LIMIT $5 OFFSET $6`,[this.userId,from,to,includeUndone,limit,offset])).rows.map(serialize));
  }
  getEvents({ date, prayer, limit = 100, offset = 0 }) {
    v.dateOnly(date); v.prayer(prayer); v.page({limit,offset});
    return this.transaction(async c => (await c.query(`SELECT e.revision,e.action,e.completed_at AS "completedAt",e.recorded_at AS "recordedAt" FROM daily_discipline.prayer_log_events e JOIN daily_discipline.prayer_logs l ON l.id=e.log_id AND l.user_id=e.user_id WHERE e.user_id=$1 AND l.prayer_date=$2 AND l.prayer=$3 ORDER BY e.revision DESC LIMIT $4 OFFSET $5`,[this.userId,date,prayer,limit,offset])).rows.map(serialize));
  }
  getStoredSchedules({date,limit=20}) {
    v.dateOnly(date);v.page({limit,offset:0});
    return this.transaction(async c => (await c.query(`SELECT ${scheduleFields} FROM daily_discipline.prayer_schedules
      WHERE user_id=$1 AND local_date=$2 AND source='aladhan-v1'
      ORDER BY fetched_at DESC,stored_at DESC,id LIMIT $3`,[this.userId,date,limit])).rows.map(serialize));
  }
  saveSchedule(input) {
    const s = v.schedule(input), x = s.context;
    return this.transaction(async c => {
      if (s.settingsRevision !== null) {
        const current = (await c.query(`SELECT ${settingFields},settings_revision FROM daily_discipline.prayer_settings WHERE user_id=$1 FOR SHARE`,[this.userId])).rows[0];
        if (!current || current.settings_revision !== s.settingsRevision || Object.entries(x).some(([key,value])=>current[key] !== value)) throw new PrayerConfigurationChangedError();
      }
      const values = [this.userId,s.date,x.latitude,x.longitude,x.timezone,x.calculationMethod,x.asrMethod,s.source,...v.PRAYERS.map(p=>s.times[p]),s.fetchedAt,s.expiresAt,s.rawResponse,s.times.sunrise ?? null,s.settingsRevision];
      const row = await c.query(`INSERT INTO daily_discipline.prayer_schedules(user_id,local_date,latitude,longitude,timezone,calculation_method,asr_method,source,fajr_at,dhuhr_at,asr_at,maghrib_at,isha_at,fetched_at,expires_at,raw_response,sunrise_at,settings_revision) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
        ON CONFLICT(user_id,local_date,latitude,longitude,timezone,calculation_method,asr_method,source) DO UPDATE SET fajr_at=$9,dhuhr_at=$10,asr_at=$11,maghrib_at=$12,isha_at=$13,fetched_at=$14,expires_at=$15,raw_response=$16,sunrise_at=$17,settings_revision=$18,stored_at=clock_timestamp() WHERE (EXCLUDED.settings_revision IS NOT NULL AND EXCLUDED.settings_revision IS DISTINCT FROM prayer_schedules.settings_revision) OR EXCLUDED.fetched_at>=prayer_schedules.fetched_at RETURNING ${scheduleFields}`,values);
      const saved = row.rows[0] ?? (await c.query(`SELECT ${scheduleFields} FROM daily_discipline.prayer_schedules WHERE user_id=$1 AND local_date=$2 AND latitude=$3 AND longitude=$4 AND timezone=$5 AND calculation_method=$6 AND asr_method=$7 AND source=$8`,values.slice(0,8))).rows[0];
      return { written: row.rowCount > 0, schedule: serialize(saved) };
    });
  }
  getSchedule({ date, context, source = 'manual', at = new Date(), includeExpired = false, settingsRevision = null }) {
    v.dateOnly(date); const x = v.context(context), asOf = v.instant(at);
    if (typeof source !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/.test(source) || typeof includeExpired !== 'boolean') throw new v.PrayerValidationError('Invalid cache lookup');
    if (settingsRevision !== null) v.revision(settingsRevision);
    return this.transaction(async c => serialize((await c.query(`SELECT ${scheduleFields},expires_at <= $9::timestamptz AS expired FROM daily_discipline.prayer_schedules WHERE user_id=$1 AND local_date=$2 AND latitude=$3 AND longitude=$4 AND timezone=$5 AND calculation_method=$6 AND asr_method=$7 AND source=$8 AND fetched_at<=$9::timestamptz AND ($10::boolean OR expires_at>$9::timestamptz) AND settings_revision IS NOT DISTINCT FROM $11::integer`,[this.userId,date,x.latitude,x.longitude,x.timezone,x.calculationMethod,x.asrMethod,source,asOf,includeExpired,settingsRevision])).rows[0]));
  }
}
