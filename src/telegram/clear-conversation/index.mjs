import { TelegramError } from '../api.mjs';
// Telegram skips nonexistent IDs in deleteMessages. Other 400s are isolated by bisection.
export async function clearConversation(store, api, chatId, now = new Date()) {
  const ids = await store.deletable(chatId, now);
  let deferred = false;
  async function remove(batch) {
    try {
      await api.call('deleteMessages', { chat_id: chatId, message_ids: batch });
      await store.mark(chatId, batch, 'deleted');
    } catch (error) {
      if (!(error instanceof TelegramError)) throw error; // Storage failures must remain observable.
      if (error.code === 400 && batch.length > 1) {
        const mid = Math.floor(batch.length / 2); await remove(batch.slice(0, mid)); await remove(batch.slice(mid));
      } else if ([400, 403].includes(error.code)) await store.mark(chatId, batch, 'inaccessible');
      else deferred = true; // Keep retryable failures tracked for the next clear.
    }
  }
  for (let i = 0; i < ids.length && !deferred; i += 100) await remove(ids.slice(i, i + 100));
  return { deferred };
}
