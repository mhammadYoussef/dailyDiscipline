import { labels } from '../../localization/index.mjs';
export const features = ['prayer', 'habits', 'create', 'today', 'progress', 'streaks', 'weekly', 'settings'];
export const commands = [
  { command: 'start', description: 'Open DailyDiscipline' },
  { command: 'menu', description: 'Show the main menu' },
  { command: 'help', description: 'Help and available features' },
  { command: 'clear', description: 'Clear tracked conversation messages' },
  { command: 'cancel', description: 'Return to the main menu' }
];
const button = (text, callback_data) => ({ text, callback_data });
export function screen(action = 'home', language = 'en') {
  const t = labels[language] ?? labels.en;
  if (action === 'home') return { text: t.welcome, reply_markup: { inline_keyboard: Array.from({ length: 4 }, (_, i) => features.slice(i * 2, i * 2 + 2).map(k => button(t[k], `dd:menu:${k}`))) } };
  if (action === 'help') return { text: `${t.welcome}\n\n${language === 'ar' ? 'استخدم clear أو /clear لمسح الرسائل المتتبعة القابلة للحذف فقط، دون تغيير بياناتك.' : 'Use clear or /clear to remove tracked, deletable conversation messages without changing your progress.'}\n\n${t.pending}`, reply_markup: { inline_keyboard: [[button(t.home, 'dd:menu:home')]] } };
  const rows = [];
  if (action === 'settings') rows.push([button('English', 'dd:lang:en'), button('العربية', 'dd:lang:ar')]);
  if (action === 'habits') rows.push([button(t.create, 'dd:menu:create')]);
  if (action === 'create') rows.push([button(t.back, 'dd:menu:habits')]);
  rows.push([button(t.home, 'dd:menu:home')]);
  return { text: features.includes(action) ? `${t[action]}\n\n${action === 'settings' ? t.settingsText : t.pending}` : t.invalid, reply_markup: { inline_keyboard: rows } };
}
