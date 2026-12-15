-- Source-only: requires explicit production migration/deployment approval.
CREATE TABLE IF NOT EXISTS daily_discipline.prayer_interface_states (
  user_id bigint PRIMARY KEY REFERENCES daily_discipline.users(telegram_id),
  state jsonb CHECK (jsonb_typeof(state)='object' AND octet_length(state::text)<=16384),
  confirmed_revision integer CHECK (confirmed_revision > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE daily_discipline.prayer_interface_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_discipline.prayer_interface_states FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS prayer_user_isolation ON daily_discipline.prayer_interface_states;
CREATE POLICY prayer_user_isolation ON daily_discipline.prayer_interface_states
  USING (user_id=daily_discipline.prayer_user_id()) WITH CHECK (user_id=daily_discipline.prayer_user_id());
INSERT INTO daily_discipline.schema_migrations(version) VALUES('005_prayer_interface') ON CONFLICT DO NOTHING;
