ALTER TABLE daily_discipline.processed_telegram_updates
  ADD COLUMN IF NOT EXISTS response_message_id bigint;
INSERT INTO daily_discipline.schema_migrations(version) VALUES('002_response_receipts') ON CONFLICT DO NOTHING;
