import pg from 'pg';
export function createPool(env = process.env) {
  return new pg.Pool({ host: env.DD_DB_HOST ?? 'postgres', port: Number(env.DD_DB_PORT ?? 5432), database: env.POSTGRES_DB, user: 'dd_app', password: env.DD_DB_PASSWORD, max: 5, connectionTimeoutMillis: 5000, statement_timeout: 15000, options: '-c search_path=daily_discipline,pg_catalog' });
}
export class Store {
  constructor(pool) { this.pool = pool; }
  async ingest(u) {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('INSERT INTO users(telegram_id) VALUES($1) ON CONFLICT DO NOTHING', [u.userId]);
      await c.query('INSERT INTO user_settings(user_id) VALUES($1) ON CONFLICT DO NOTHING', [u.userId]);
      const r = await c.query('INSERT INTO processed_telegram_updates(update_id,chat_id,payload) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING update_id', [u.updateId, u.chatId, u]);
      await this.track(u.chatId, u.messageId, u.direction, u.date, c);
      await c.query('COMMIT'); return r.rowCount > 0;
    } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
  }
  async track(chatId, messageId, direction, date, c = this.pool) {
    await c.query('INSERT INTO telegram_messages(chat_id,message_id,direction,sent_at) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [chatId, messageId, direction, date]);
  }
  async language(id, value) {
    if (value) await this.pool.query('UPDATE user_settings SET language=$2 WHERE user_id=$1', [id, value]);
    return (await this.pool.query('SELECT language FROM user_settings WHERE user_id=$1', [id])).rows[0]?.language ?? 'en';
  }
  async deletable(chatId, now = new Date()) {
    await this.pool.query("UPDATE telegram_messages SET status='expired' WHERE chat_id=$1 AND status='tracked' AND sent_at <= $2::timestamptz - interval '48 hours'", [chatId, now]);
    return (await this.pool.query("SELECT message_id FROM telegram_messages WHERE chat_id=$1 AND status='tracked' AND sent_at > $2::timestamptz - interval '48 hours' ORDER BY message_id", [chatId, now])).rows.map(r => Number(r.message_id));
  }
  async mark(chatId, ids, status) {
    await this.pool.query('UPDATE telegram_messages SET status=$3 WHERE chat_id=$1 AND message_id=ANY($2::bigint[])', [chatId, ids, status]);
  }
}
