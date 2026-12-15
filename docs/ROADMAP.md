# Reviewed scope and next phase

Phases 1–4 provide Telegram metadata/menus, English/Arabic navigation, access control, persistent message tracking/deduplication, clear-conversation behavior and code-first workflow tooling. WF-02–05 remain inert placeholders.

Phase 5.1 database source is approved, committed and pushed on `feat/prayer-tracker`. Migration 003 is still pending separate production approval. See [DATABASE.md](DATABASE.md).

Phase 5.2 is reviewed, committed and pushed as `9f6a3a1a5f49b6262271a6c7798b0ff2f22e0ea5`. Migration 004 remains production-pending. See [ALADHAN.md](ALADHAN.md).

Phases 5.3/5.4 implement authenticated bilingual Telegram prayer configuration, today's validated schedule and recording/correction/undo/restoration. Migration 005 persists drafts and protects against stale callbacks. Source is awaiting review and is uncommitted/undeployed. Production remains at 001/002. Next: review [the interface](PRAYER_TELEGRAM.md), approve [the migration/deployment plan](PRAYER_DEPLOYMENT.md) separately, then perform real-user Telegram acceptance. Keep a single Telegram Trigger. No religious on-time/late cutoffs are inferred.

Later phases: persistent habit creation and schedule history; deduplicated reminder outbox with capped retries, bounded downtime catch-up and preferences; then daily/weekly/monthly analytics. Historical denominators must exclude paused and unscheduled habits. No statistics are fabricated in the current UI.

Before enabling reminders, route every notification through the tracked sender and add persistent notification idempotency and operator recovery. Do not schedule placeholder workflows.
