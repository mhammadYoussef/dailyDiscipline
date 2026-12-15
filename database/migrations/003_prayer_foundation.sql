-- Phase 5.1. Pending production approval. Test only in the isolated prayer database.
-- The caller supplies a transaction and the existing migration advisory lock.
CREATE OR REPLACE FUNCTION daily_discipline.prayer_valid_timezone(zone text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = zone)
$$;
CREATE OR REPLACE FUNCTION daily_discipline.prayer_user_id()
RETURNS bigint LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT nullif(current_setting('daily_discipline.user_id', true), '')::bigint
$$;

CREATE TABLE IF NOT EXISTS daily_discipline.prayer_settings (
  user_id bigint PRIMARY KEY REFERENCES daily_discipline.users(telegram_id),
  latitude numeric(9,6) CHECK (latitude BETWEEN -90 AND 90),
  longitude numeric(9,6) CHECK (longitude BETWEEN -180 AND 180),
  location_name text CHECK (length(btrim(location_name)) BETWEEN 1 AND 120 AND location_name !~ '[[:cntrl:]]'),
  timezone text NOT NULL DEFAULT 'Asia/Beirut' CHECK (daily_discipline.prayer_valid_timezone(timezone)),
  calculation_method smallint CHECK (calculation_method >= 0),
  asr_method text NOT NULL DEFAULT 'standard' CHECK (asr_method IN ('standard','hanafi')),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((latitude IS NULL) = (longitude IS NULL))
);

CREATE TABLE IF NOT EXISTS daily_discipline.prayer_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id bigint NOT NULL REFERENCES daily_discipline.users(telegram_id),
  local_date date NOT NULL CHECK (isfinite(local_date)),
  latitude numeric(9,6) NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude numeric(9,6) NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  timezone text NOT NULL CHECK (daily_discipline.prayer_valid_timezone(timezone)),
  calculation_method smallint NOT NULL CHECK (calculation_method >= 0),
  asr_method text NOT NULL CHECK (asr_method IN ('standard','hanafi')),
  source text NOT NULL CHECK (source ~ '^[a-z][a-z0-9_-]{0,31}$'),
  fajr_at timestamptz NOT NULL,
  dhuhr_at timestamptz NOT NULL,
  asr_at timestamptz NOT NULL,
  maghrib_at timestamptz NOT NULL,
  isha_at timestamptz NOT NULL,
  fetched_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  stored_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  raw_response jsonb CHECK (jsonb_typeof(raw_response) = 'object' AND octet_length(raw_response::text) <= 262144),
  UNIQUE (user_id,local_date,latitude,longitude,timezone,calculation_method,asr_method,source),
  CHECK (fajr_at < dhuhr_at AND dhuhr_at < asr_at AND asr_at < maghrib_at AND maghrib_at < isha_at),
  CHECK ((fajr_at AT TIME ZONE timezone)::date = local_date),
  CHECK ((isha_at AT TIME ZONE timezone)::date BETWEEN local_date AND local_date + 1),
  CHECK (expires_at > fetched_at AND isfinite(fetched_at) AND isfinite(expires_at)),
  CHECK (isfinite(fajr_at) AND isfinite(isha_at))
);
CREATE INDEX IF NOT EXISTS prayer_schedule_expiry ON daily_discipline.prayer_schedules(user_id, expires_at);

CREATE TABLE IF NOT EXISTS daily_discipline.prayer_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id bigint NOT NULL REFERENCES daily_discipline.users(telegram_id),
  prayer_date date NOT NULL CHECK (isfinite(prayer_date)),
  prayer text NOT NULL CHECK (prayer IN ('fajr','dhuhr','asr','maghrib','isha')),
  timezone text NOT NULL CHECK (daily_discipline.prayer_valid_timezone(timezone)),
  completed_at timestamptz,
  reported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  undone_at timestamptz,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  UNIQUE (user_id,prayer_date,prayer),
  UNIQUE (user_id,id),
  CHECK (reported_at <= updated_at),
  CHECK (completed_at IS NULL OR (isfinite(completed_at) AND completed_at <= updated_at)),
  CHECK (undone_at IS NULL OR undone_at <= updated_at)
);
CREATE INDEX IF NOT EXISTS prayer_active_history ON daily_discipline.prayer_logs(user_id, prayer_date DESC) WHERE undone_at IS NULL;

CREATE TABLE IF NOT EXISTS daily_discipline.prayer_log_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id bigint NOT NULL,
  log_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  action text NOT NULL CHECK (action IN ('complete','correct','undo','restore')),
  completed_at timestamptz,
  recorded_at timestamptz NOT NULL,
  UNIQUE (log_id,revision),
  FOREIGN KEY (user_id,log_id) REFERENCES daily_discipline.prayer_logs(user_id,id)
);

-- Server-owned reporting times and revision numbers; never infer an actual time.
CREATE OR REPLACE FUNCTION daily_discipline.prayer_log_before_write()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog,daily_discipline AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.undone_at IS NOT NULL THEN RAISE EXCEPTION 'A new prayer record must be active' USING ERRCODE='23514'; END IF;
    NEW.reported_at := clock_timestamp();
    NEW.updated_at := NEW.reported_at;
    NEW.revision := 1;
  ELSE
    IF (NEW.id,NEW.user_id,NEW.prayer_date,NEW.prayer,NEW.timezone)
       IS DISTINCT FROM (OLD.id,OLD.user_id,OLD.prayer_date,OLD.prayer,OLD.timezone) THEN
      RAISE EXCEPTION 'Prayer identity and timezone snapshot are immutable' USING ERRCODE='23514';
    END IF;
    IF NEW.completed_at IS NOT DISTINCT FROM OLD.completed_at AND NEW.undone_at IS NOT DISTINCT FROM OLD.undone_at THEN RETURN NULL; END IF;
    IF OLD.undone_at IS NOT NULL AND NEW.undone_at IS NOT NULL THEN
      RAISE EXCEPTION 'Restore a prayer before correcting it' USING ERRCODE='23514';
    END IF;
    NEW.reported_at := OLD.reported_at;
    NEW.updated_at := clock_timestamp();
    NEW.revision := OLD.revision + 1;
    IF NEW.undone_at IS NOT NULL THEN NEW.undone_at := NEW.updated_at; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION daily_discipline.prayer_log_audit()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog,daily_discipline AS $$
DECLARE event_action text;
BEGIN
  IF TG_OP = 'INSERT' THEN event_action := 'complete';
  ELSIF NEW.undone_at IS NOT NULL THEN event_action := 'undo';
  ELSIF OLD.undone_at IS NOT NULL THEN event_action := 'restore';
  ELSE event_action := 'correct'; END IF;
  INSERT INTO daily_discipline.prayer_log_events(user_id,log_id,revision,action,completed_at,recorded_at)
    VALUES(NEW.user_id,NEW.id,NEW.revision,event_action,NEW.completed_at,NEW.updated_at);
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION daily_discipline.prayer_event_immutable()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN RAISE EXCEPTION 'Prayer audit events are append-only' USING ERRCODE='23514'; END $$;
DROP TRIGGER IF EXISTS prayer_log_before_write ON daily_discipline.prayer_logs;
CREATE TRIGGER prayer_log_before_write BEFORE INSERT OR UPDATE ON daily_discipline.prayer_logs FOR EACH ROW EXECUTE FUNCTION daily_discipline.prayer_log_before_write();
DROP TRIGGER IF EXISTS prayer_log_audit ON daily_discipline.prayer_logs;
CREATE TRIGGER prayer_log_audit AFTER INSERT OR UPDATE ON daily_discipline.prayer_logs FOR EACH ROW EXECUTE FUNCTION daily_discipline.prayer_log_audit();
DROP TRIGGER IF EXISTS prayer_event_immutable ON daily_discipline.prayer_log_events;
CREATE TRIGGER prayer_event_immutable BEFORE UPDATE OR DELETE ON daily_discipline.prayer_log_events FOR EACH ROW EXECUTE FUNCTION daily_discipline.prayer_event_immutable();

ALTER TABLE daily_discipline.prayer_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_discipline.prayer_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE daily_discipline.prayer_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_discipline.prayer_schedules FORCE ROW LEVEL SECURITY;
ALTER TABLE daily_discipline.prayer_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_discipline.prayer_logs FORCE ROW LEVEL SECURITY;
ALTER TABLE daily_discipline.prayer_log_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_discipline.prayer_log_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS prayer_user_isolation ON daily_discipline.prayer_settings;
CREATE POLICY prayer_user_isolation ON daily_discipline.prayer_settings USING (user_id=daily_discipline.prayer_user_id()) WITH CHECK (user_id=daily_discipline.prayer_user_id());
DROP POLICY IF EXISTS prayer_user_isolation ON daily_discipline.prayer_schedules;
CREATE POLICY prayer_user_isolation ON daily_discipline.prayer_schedules USING (user_id=daily_discipline.prayer_user_id()) WITH CHECK (user_id=daily_discipline.prayer_user_id());
DROP POLICY IF EXISTS prayer_user_isolation ON daily_discipline.prayer_logs;
CREATE POLICY prayer_user_isolation ON daily_discipline.prayer_logs USING (user_id=daily_discipline.prayer_user_id()) WITH CHECK (user_id=daily_discipline.prayer_user_id());
DROP POLICY IF EXISTS prayer_user_isolation ON daily_discipline.prayer_log_events;
CREATE POLICY prayer_user_isolation ON daily_discipline.prayer_log_events USING (user_id=daily_discipline.prayer_user_id()) WITH CHECK (user_id=daily_discipline.prayer_user_id());

INSERT INTO daily_discipline.schema_migrations(version) VALUES('003_prayer_foundation') ON CONFLICT DO NOTHING;
