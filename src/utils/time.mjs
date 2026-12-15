export function localDate(date = new Date(), timezone = 'Asia/Beirut') {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  return ['year','month','day'].map((type,index) => parts.find(p => p.type === type).value.padStart(index === 0 ? 4 : 2,'0')).join('-');
}
