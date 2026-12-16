import * as v from './validation.mjs';
import { localDate } from '../utils/time.mjs';

// Calendar arithmetic deliberately uses UTC dates, never elapsed 24-hour local days.
export function shiftDate(date, days) {
  v.dateOnly(date);
  if (!Number.isInteger(days) || Math.abs(days)>36600) throw new v.PrayerValidationError('Invalid calendar offset');
  const at=new Date(`${date}T12:00:00Z`);at.setUTCDate(at.getUTCDate()+days);
  return v.dateOnly(at.toISOString().slice(0,10));
}
export function weekDates(date) {
  v.dateOnly(date);const weekday=new Date(`${date}T12:00:00Z`).getUTCDay();
  const monday=shiftDate(date,-((weekday+6)%7));
  return Array.from({length:7},(_,i)=>shiftDate(monday,i));
}
export class FuturePrayerDateError extends v.PrayerValidationError {}
export function pastOrToday(date,timezone,at=new Date()) {
  v.dateOnly(date);v.timezone(timezone);
  if(date>localDate(at,timezone))throw new FuturePrayerDateError('Future prayer dates are unavailable');
  return date;
}
