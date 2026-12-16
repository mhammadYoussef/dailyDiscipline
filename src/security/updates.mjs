import { features } from '../telegram/menus/index.mjs';
export function normalize(update, allowedIds, botUsername = '') {
  const callback = update?.callback_query;
  const message = callback?.message ?? update?.message;
  const sender = callback?.from ?? message?.from;
  const id = String(sender?.id);
  if (!Number.isSafeInteger(update?.update_id) || update.update_id < 0 || !Number.isSafeInteger(message?.message_id) || message.message_id <= 0 || !Number.isSafeInteger(message?.date) || message.date <= 0 || sender?.is_bot || message?.chat?.type !== 'private' || String(message.chat.id) !== id || !allowedIds.includes(id)) return null;
  if (callback && (typeof callback.id !== 'string' || !callback.id.length || callback.id.length > 256)) return null;
  let action = 'unknown';
  let language;
  if (callback) {
    const data = callback.data;
    if (typeof data === 'string' && Buffer.byteLength(data) <= 64) {
      if (/^dd:lang:(en|ar)$/.test(data)) { language = data.split(':')[2]; action = 'settings'; }
      else if (data.startsWith('dd:menu:') && ['home', ...features].includes(data.slice(8))) action = data.slice(8);
      else if (/^dd:p:[a-f0-9]{12}:(?:settings|today|cancel|back|edit|save|retry|correct|complete|undo|restore|history|prev|next|reload|resume|date|calendar|weekprev|weeknext|archives|recalculate|day:\d{4}-\d{2}-\d{2}|snapshot:\d{1,2}|pick:(?:fajr|dhuhr|asr|maghrib|isha)|method:\d{1,5}|page:\d{1,3}|asr:(?:standard|hanafi))$/.test(data)) action = 'prayer_callback';
    }
  } else {
    const text = (typeof message.text === 'string' ? message.text : '').trim();
    const command = text.match(/^\/(start|menu|help|clear|cancel)(?:@([a-zA-Z0-9_]+))?(?:\s.*)?$/i);
    if (/^clear$/i.test(text)) action = 'clear';
    else if (command && (!command[2] || command[2].toLowerCase() === botUsername.toLowerCase())) action = { start: 'home', menu: 'home', cancel: 'home', help: 'help', clear: 'clear' }[command[1].toLowerCase()];
  }
  return { updateId: String(update.update_id), chatId: id, userId: id, messageId: message.message_id, date: new Date(message.date * 1000), callbackId: callback?.id, direction: callback ? 'outgoing' : 'incoming', action, language,
    ...(action==='prayer_callback'?{prayerCallback:callback.data}:{}),
    ...(!callback&&typeof message.text==='string'&&message.text.length<=512?{text:message.text.trim()}:{}),
    ...(!callback&&message.location&&Number.isFinite(message.location.latitude)&&Number.isFinite(message.location.longitude)?{location:{latitude:message.location.latitude,longitude:message.location.longitude}}:{}) };
}
