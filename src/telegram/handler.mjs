import { normalize } from '../security/updates.mjs';
import { screen } from './menus/index.mjs';
import { clearConversation } from './clear-conversation/index.mjs';
import { TelegramError } from './api.mjs';
export class Handler {
  constructor(store, api, config) { Object.assign(this, { store, api, config }); }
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
    if (u.action === 'clear') await clearConversation(this.store, this.api, u.chatId);
    const language = await this.store.language(u.userId, u.language);
    return this.send(u.chatId, screen(u.action === 'clear' ? 'home' : u.action, language));
  }
}
