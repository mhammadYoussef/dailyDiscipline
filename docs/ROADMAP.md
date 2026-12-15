# Reviewed scope and next phase

Phases 1–4 provide Telegram metadata/menus, English/Arabic navigation, access control, persistent message tracking/deduplication, clear-conversation behavior and code-first workflow tooling. WF-02–05 remain inert placeholders.

Phase 5.1 database source is approved, committed and pushed on `feat/prayer-tracker`. Migration 003 is still pending separate production approval. See [DATABASE.md](DATABASE.md).

Phase 5.2 adds the AlAdhan client and cache-first schedule service for review. Migration 004 is validated only in isolation; the source is not committed/deployed yet. Production still has only migrations 001/002. See [ALADHAN.md](ALADHAN.md).

After reviewing Phase 5.2 and approving the migration/deployment plan, the recommended next phase is authenticated Telegram prayer schedule display and five-prayer recording, with explicit configuration selection, stale/unavailable messages, supporting Sunrise display and real-user end-to-end tests. Keep a single Telegram Trigger. Do not infer religious on-time/late cutoffs without an agreed policy.

Later phases: persistent habit creation and schedule history; deduplicated reminder outbox with capped retries, bounded downtime catch-up and preferences; then daily/weekly/monthly analytics. Historical denominators must exclude paused and unscheduled habits. No statistics are fabricated in the current UI.

Before enabling reminders, route every notification through the tracked sender and add persistent notification idempotency and operator recovery. Do not schedule placeholder workflows.
