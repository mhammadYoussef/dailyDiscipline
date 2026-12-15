import { localDate } from '../utils/time.mjs';
export const PRAYERS = Object.freeze(['fajr','dhuhr','asr','maghrib','isha']);
export const SCHEDULE_FIELDS = Object.freeze(['fajr','sunrise','dhuhr','asr','maghrib','isha']);
export const DEFAULT_SETTINGS = Object.freeze({ latitude: null, longitude: null, locationName: null, timezone: 'Asia/Beirut', calculationMethod: null, asrMethod: 'standard' });
export class PrayerValidationError extends Error { constructor(message) { super(message); this.name = 'PrayerValidationError'; } }
const invalid = message => { throw new PrayerValidationError(message); };
export function userId(value) {
  if (!['string','bigint','number'].includes(typeof value) || typeof value === 'number' && !Number.isSafeInteger(value)) invalid('Invalid user ID');
  const text = String(value);
  if (!/^[1-9]\d{0,18}$/.test(text) || BigInt(text) > 9223372036854775807n) invalid('Invalid user ID');
  return text;
}
export function dateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) invalid('Use a valid YYYY-MM-DD prayer date');
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0,10) !== value) invalid('Use a valid YYYY-MM-DD prayer date');
  return value;
}
export function instant(value) {
  if (value instanceof Date) {
    if (!Number.isFinite(+value) || !/^\d{4}-/.test(value.toISOString())) invalid('Invalid timestamp');
    dateOnly(value.toISOString().slice(0,10)); return value.toISOString();
  }
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)) invalid('Timestamp requires an explicit UTC or numeric offset');
  dateOnly(value.slice(0,10));
  const parsed = new Date(value);
  if (!Number.isFinite(+parsed)) invalid('Invalid timestamp');
  if (!/^\d{4}-/.test(parsed.toISOString())) invalid('Invalid timestamp');
  dateOnly(parsed.toISOString().slice(0,10));
  return parsed.toISOString();
}
export function timezone(value) {
  if (typeof value !== 'string' || value.length > 80 || !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(value)) invalid('Use an IANA timezone');
  try { return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone; }
  catch { invalid('Use an IANA timezone'); }
}
export function prayer(value) { if (!PRAYERS.includes(value)) invalid('Invalid prayer'); return value; }
export function revision(value) { if (!Number.isInteger(value) || value < 1 || value > 2147483647) invalid('A positive expected revision is required'); return value; }
export function keys(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !allowed.includes(k))) invalid('Invalid fields');
}
export function settings(value) {
  keys(value, Object.keys(DEFAULT_SETTINGS));
  const result = { ...DEFAULT_SETTINGS, ...value };
  for (const [key, max] of [['latitude',90],['longitude',180]]) {
    if (result[key] !== null) {
      if (typeof result[key] !== 'number' || !Number.isFinite(result[key]) || Math.abs(result[key]) > max) invalid('Invalid location coordinates');
      result[key] = Number(result[key].toFixed(6));
    }
  }
  if ((result.latitude === null) !== (result.longitude === null)) invalid('Both coordinates must be configured together');
  if (result.locationName !== null) {
    if (typeof result.locationName !== 'string' || !result.locationName.trim() || result.locationName.trim().length > 120 || /[\u0000-\u001f\u007f]/.test(result.locationName)) invalid('Invalid location name');
    result.locationName = result.locationName.trim();
  }
  result.timezone = timezone(result.timezone);
  if (result.calculationMethod !== null && (!Number.isInteger(result.calculationMethod) || result.calculationMethod < 0 || result.calculationMethod > 32767)) invalid('Invalid calculation method');
  if (!['standard','hanafi'].includes(result.asrMethod)) invalid('Invalid Asr method');
  return result;
}
export function context(value) {
  const fields = ['latitude','longitude','timezone','calculationMethod','asrMethod'];
  keys(value, fields);
  if (fields.some(field => !Object.hasOwn(value,field))) invalid('A schedule requires the complete calculation context');
  const { locationName: omitted, ...result } = settings(value);
  if (result.latitude === null || result.calculationMethod === null) invalid('A schedule requires explicit coordinates and calculation method');
  return result;
}
export function schedule(value) {
  keys(value, ['date','context','source','times','fetchedAt','expiresAt','rawResponse','settingsRevision']);
  const result = { date: dateOnly(value.date), context: context(value.context), source: value.source ?? 'manual' };
  if (typeof result.source !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/.test(result.source)) invalid('Invalid schedule source');
  keys(value.times, SCHEDULE_FIELDS);
  result.times = Object.fromEntries(PRAYERS.map(p => [p, instant(value.times[p])]));
  if (Object.hasOwn(value.times,'sunrise')) {
    result.times.sunrise = instant(value.times.sunrise);
    if (!(result.times.fajr < result.times.sunrise && result.times.sunrise < result.times.dhuhr) || localDate(new Date(result.times.sunrise),result.context.timezone) !== result.date) invalid('Invalid sunrise');
  }
  result.settingsRevision = value.settingsRevision == null ? null : revision(value.settingsRevision);
  if (result.source === 'aladhan-v1' && (!result.times.sunrise || result.settingsRevision === null)) invalid('Provider schedules require Sunrise and a settings revision');
  if (PRAYERS.some((p,i) => i && result.times[p] <= result.times[PRAYERS[i-1]])) invalid('Prayer times must be strictly increasing');
  if (localDate(new Date(result.times.fajr),result.context.timezone) !== result.date) invalid('Fajr must belong to the schedule date');
  const next = new Date(`${result.date}T00:00:00Z`); next.setUTCDate(next.getUTCDate()+1);
  const ishaDate = localDate(new Date(result.times.isha),result.context.timezone);
  if (ishaDate < result.date || ishaDate > next.toISOString().slice(0,10)) invalid('Isha must be on the schedule date or the following local date');
  result.fetchedAt = instant(value.fetchedAt ?? new Date()); result.expiresAt = instant(value.expiresAt);
  if (result.expiresAt <= result.fetchedAt) invalid('Cache expiry must be after fetch time');
  result.rawResponse = value.rawResponse ?? null;
  if (result.rawResponse !== null) {
    if (typeof result.rawResponse !== 'object' || Array.isArray(result.rawResponse) || ![Object.prototype,null].includes(Object.getPrototypeOf(result.rawResponse))) invalid('Raw response must be an object');
    let encoded; try { encoded = JSON.stringify(result.rawResponse); } catch { invalid('Invalid raw response'); }
    if (Buffer.byteLength(encoded) > 262144) invalid('Raw response is too large');
  }
  return result;
}
export function page({ limit = 100, offset = 0 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !Number.isSafeInteger(offset) || offset < 0) invalid('Invalid history pagination');
  return { limit, offset };
}
