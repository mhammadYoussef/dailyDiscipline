import { normalize } from '../security/updates.mjs';
import { screen } from './menus/index.mjs';
import { clearConversation } from './clear-conversation/index.mjs';
import { TelegramError } from './api.mjs';
export class Handler {
  constructor(store, api, config, prayers = null) { Object.assign(this, { store, api, config, prayers }); }
  normalize(update) { return normalize(update, this.config.ids, this.config.botUsername); }
  async receive(update) {
    const u = this.normalize(update);
    if (!u) return { accepted: false };
    const inserted = await this.store.ingest(u);
    if (u.callbackId) {
      try { await this.api.call('answerCallbackQuery', { callback_query_id: u.callbackId }); }
      catch (e) { if (!(e instanceof TelegramError)) throw e; }
    }
    return { accepted: true, duplicate: !inserted };
  }
  async send(chatId, content) {
    const m = await this.api.call('sendMessage', { chat_id: chatId, ...content });
    await this.store.track(chatId, m.message_id, 'outgoing', new Date(m.date * 1000));
    return m;
  }
  async process(u) {
    if (!this.config.ids.includes(u.userId) || u.chatId !== u.userId) throw new Error('Unauthorized persisted update');
    if (this.prayers && !['prayer','prayer_callback','unknown'].includes(u.action)) await this.prayers.reset(u.userId);
    if (u.action === 'clear') await clearConversation(this.store, this.api, u.chatId);
    const language = await this.store.language(u.userId, u.language);
    const prayerContent = this.prayers && ['prayer','prayer_callback','unknown'].includes(u.action) ? await this.prayers.handle(u,language) : null;
    const response = prayerContent ?? screen(u.action === 'clear' || u.action === 'prayer_callback' ? 'home' : u.action, language);
    if (u.callbackId) {
      try { await this.api.call('editMessageText',{chat_id:u.chatId,message_id:u.messageId,...response});return {message_id:u.messageId}; }
      catch(error) {
        if (!(error instanceof TelegramError)) throw error;
        if (error.code===400 && error.description.includes('message is not modified')) return {message_id:u.messageId};
        // Only definitive edit rejection permits a new send. Ambiguous network errors never duplicate responses.
        if (![400,403].includes(error.code)) throw error;
      }
    }
    return this.send(u.chatId, response);
  }
}
