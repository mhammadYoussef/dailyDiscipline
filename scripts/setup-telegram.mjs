import { pathToFileURL } from 'node:url';
import { config } from '../src/config/index.mjs';
import { TelegramAPI } from '../src/telegram/api.mjs';
import { commands } from '../src/telegram/menus/index.mjs';
export async function setupTelegram(api) {
  const identity = await api.call('getMe');
  if (!identity.is_bot) throw new Error('Expected a Telegram bot');
  await api.call('setMyName', { name: 'DailyDiscipline' });
  await api.call('setMyDescription', { description: 'Your personal prayer and habit tracker. Open /start to explore. Prayer recording, habits, reminders and reports are coming after the foundation review.' });
  await api.call('setMyShortDescription', { short_description: 'Build consistency in prayer and daily habits.' });
  await api.call('setMyDescription', { language_code: 'ar', description: 'متابعك الشخصي للصلاة والعادات. افتح /start لاستكشاف القائمة. ستُضاف المتابعة والتذكيرات والتقارير بعد مراجعة الأساس.' });
  await api.call('setMyShortDescription', { language_code: 'ar', short_description: 'عزّز الاستمرارية في الصلاة والعادات اليومية.' });
  await api.call('setMyCommands', { commands, scope: { type: 'all_private_chats' } });
  await api.call('setMyCommands', { commands: commands.map((c, i) => ({ command: c.command, description: ['فتح DailyDiscipline', 'القائمة الرئيسية', 'المساعدة والميزات المتاحة', 'مسح رسائل المحادثة المتتبعة', 'العودة إلى القائمة الرئيسية'][i] })), scope: { type: 'all_private_chats' }, language_code: 'ar' });
  await api.call('setChatMenuButton', { menu_button: { type: 'commands' } });
  return identity;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const cfg = config();
    await setupTelegram(new TelegramAPI(cfg.token));
    // Optional explicit welcome: persistent tracking and chat serialization through the same queue.
    // Normal repeat runs only set metadata; /start always provides the welcome and inline keyboard.
    if (process.argv.includes('--welcome')) {
      const source = `import {createPool} from './src/database.mjs'; import {config} from './src/config/index.mjs'; const c=config();const p=createPool();let sequence=-Date.now();for(const id of c.ids){await p.query('INSERT INTO users(telegram_id) VALUES($1) ON CONFLICT DO NOTHING',[id]);await p.query('INSERT INTO user_settings(user_id) VALUES($1) ON CONFLICT DO NOTHING',[id]);const u={updateId:String(sequence--),chatId:id,userId:id,action:'home'};await p.query('INSERT INTO processed_telegram_updates(update_id,chat_id,payload) VALUES($1,$2,$3)',[u.updateId,id,u]);}await p.end();`;
      // Welcome is queued with a negative synthetic update ID, distinct from Telegram updates.
      const { containerScript } = await import('./docker.mjs');
      await containerScript('app', source);
    }
    console.log('Telegram identity verified; metadata, command menu and chat menu configured. Webhook untouched.');
  } catch { console.error('Telegram setup failed. Check configuration, Docker (for welcome), and network access.'); process.exitCode = 1; }
}
