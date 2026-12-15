# Reviewed scope and next phase

Completed foundation scope: programmatic Telegram metadata, command menu, private authorized menus with English/Arabic navigation, persistent deduplication and message IDs, clear-conversation behavior, modular workflow generation/validation/import and sanitized error handling.

Stop here for foundation review. WF-02–05 are intentionally placeholders.

Phase 5.1 now implements prayer database settings, schedule-cache storage and completion/correction/undo repositories with isolated PostgreSQL tests. Migration 003 remains pending production approval. Stop for review of this database-only phase; external API integration, Telegram prayer buttons, reminders and analytics remain deferred. See [DATABASE.md](DATABASE.md).

Recommended next phase: prayer schedules and prayer logging. The official [AlAdhan API](https://aladhan.com/prayer-times-api) documents timings/calendar endpoints, coordinates/city inputs, calculation methods and timezone-related outputs. Before implementing, choose location and method explicitly, cache daily schedules by date/location/method/timezone, validate the returned timezone, and preserve a last-known schedule during failures. Do not infer religious on-time/late cutoffs without an agreed calculation policy. Add the five bilingual prayers, UTC completion timestamps and local-date uniqueness, undo, and integration tests before enabling reminders.

Later phases: persistent habit creation state, boolean/quantity/duration/counter habits and schedule history; deduplicated reminder outbox with bounded downtime catch-up and preferences; then daily/weekly/monthly analytics. Document denominators based on scheduled active opportunities, excluding pauses/unscheduled days. Historical schedule/pause data is necessary for accurate past rates and streaks. No percentages, streaks or reports are fabricated in the foundation UI.

Before enabling reminders, ensure every notification uses the shared tracked Telegram sender, add persistent notification idempotency, capped retries and operator recovery. Do not schedule placeholder workflows.
