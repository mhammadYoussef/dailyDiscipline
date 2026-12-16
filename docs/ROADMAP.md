# Reviewed scope and next phase

Phases 1–4 provide Telegram metadata/menus, English/Arabic navigation, access control, persistent message tracking/deduplication, clear-conversation behavior and code-first workflow tooling. WF-02–05 remain inert placeholders.

Phases 5.1–5.4 are approved and deployed as f05f6b4, with migrations 001–005 and user-confirmed manual Telegram acceptance. See [DATABASE.md](DATABASE.md) and [PRAYER_TELEGRAM.md](PRAYER_TELEGRAM.md).

Phase 5.2's AlAdhan integration remains the shared provider/cache foundation; its timeout/retry policies and configuration isolation are unchanged. See [ALADHAN.md](ALADHAN.md).

Phase 5.5 adds bilingual Prayer History, previous/next dates, direct selection, Monday–Sunday calendar and historical completion management. It preserves original date/zone identities and distinguishes stored schedule snapshots from explicit current-setting calculations. Source is awaiting review and is uncommitted/undeployed; no new migration is required. Next: review [history](PRAYER_HISTORY.md), separately approve its app-only release, then perform real-user acceptance. Keep a single Telegram Trigger. No religious on-time/late cutoffs are inferred.

Later phases: persistent habit creation and schedule history; deduplicated reminder outbox with capped retries, bounded downtime catch-up and preferences; then daily/weekly/monthly analytics. Historical denominators must exclude paused and unscheduled habits. No statistics are fabricated in the current UI.

Before enabling reminders, route every notification through the tracked sender and add persistent notification idempotency and operator recovery. Do not schedule placeholder workflows.
