-- Applied under a transaction and an advisory migration lock. No n8n tables touched.
CREATE TABLE IF NOT EXISTS daily_discipline.schema_migrations (
  version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS daily_discipline.users (
  telegram_id bigint PRIMARY KEY CHECK (telegram_id > 0), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS daily_discipline.user_settings (
  user_id bigint PRIMARY KEY REFERENCES daily_discipline.users(telegram_id),
  language text NOT NULL DEFAULT 'en' CHECK (language IN ('en','ar')),
  timezone text NOT NULL DEFAULT 'Asia/Beirut'
);
CREATE TABLE IF NOT EXISTS daily_discipline.processed_telegram_updates (
  update_id bigint PRIMARY KEY, chat_id bigint NOT NULL REFERENCES daily_discipline.users(telegram_id),
  payload jsonb NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','done','failed','uncertain')),
  attempts integer NOT NULL DEFAULT 0, received_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
  error_code text
);
CREATE INDEX IF NOT EXISTS dd_update_status ON daily_discipline.processed_telegram_updates(status, received_at);
CREATE TABLE IF NOT EXISTS daily_discipline.telegram_messages (
  chat_id bigint NOT NULL REFERENCES daily_discipline.users(telegram_id), message_id bigint NOT NULL CHECK(message_id > 0),
  direction text NOT NULL CHECK (direction IN ('incoming','outgoing')),
  sent_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'tracked' CHECK(status IN ('tracked','deleted','expired','inaccessible')),
  PRIMARY KEY(chat_id, message_id)
);
CREATE INDEX IF NOT EXISTS dd_tracked_messages ON daily_discipline.telegram_messages(chat_id, sent_at) WHERE status='tracked';
INSERT INTO daily_discipline.schema_migrations(version) VALUES('001_foundation') ON CONFLICT DO NOTHING;
