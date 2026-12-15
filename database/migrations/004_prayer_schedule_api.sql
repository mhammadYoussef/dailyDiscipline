-- Phase 5.2: pending production approval. Preserve all existing rows.
ALTER TABLE daily_discipline.prayer_settings
  ADD COLUMN IF NOT EXISTS settings_revision integer NOT NULL DEFAULT 1 CHECK (settings_revision > 0);
ALTER TABLE daily_discipline.prayer_schedules
  ADD COLUMN IF NOT EXISTS sunrise_at timestamptz,
  ADD COLUMN IF NOT EXISTS settings_revision integer CHECK (settings_revision > 0);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='prayer_sunrise_order' AND conrelid='daily_discipline.prayer_schedules'::regclass) THEN
    ALTER TABLE daily_discipline.prayer_schedules ADD CONSTRAINT prayer_sunrise_order CHECK (
      sunrise_at IS NULL OR (isfinite(sunrise_at) AND fajr_at < sunrise_at AND sunrise_at < dhuhr_at AND (sunrise_at AT TIME ZONE timezone)::date=local_date));
  END IF;
END $$;
CREATE OR REPLACE FUNCTION daily_discipline.prayer_settings_revision()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP='INSERT' THEN NEW.settings_revision := 1;
  ELSIF (NEW.latitude,NEW.longitude,NEW.timezone,NEW.calculation_method,NEW.asr_method)
      IS DISTINCT FROM (OLD.latitude,OLD.longitude,OLD.timezone,OLD.calculation_method,OLD.asr_method) THEN
    NEW.settings_revision := OLD.settings_revision + 1;
  ELSE NEW.settings_revision := OLD.settings_revision;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS prayer_settings_revision ON daily_discipline.prayer_settings;
CREATE TRIGGER prayer_settings_revision BEFORE INSERT OR UPDATE ON daily_discipline.prayer_settings FOR EACH ROW EXECUTE FUNCTION daily_discipline.prayer_settings_revision();
INSERT INTO daily_discipline.schema_migrations(version) VALUES('004_prayer_schedule_api') ON CONFLICT DO NOTHING;
