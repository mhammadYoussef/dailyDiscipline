# Phase 5.3/5.4 implementation report

Date: 2026-12-15. Branch: `feat/prayer-tracker`. Implementation complete for review; all phase 5.3/5.4 files remain unstaged/uncommitted and undeployed.

## Phase 5.2 publication

Reviewed the AlAdhan client, catalog/response/date/zone validation, per-user configuration-specific cache, settings revisions, coalescing/cooldown, stale policy, migration 004 and tests. Before publication, 46 unit/domain tests, 22 isolated PostgreSQL scenarios, both foundation integration tests, six workflows, health and candidate/staged secret scans passed.

Committed/pushed: **`9f6a3a1a5f49b6262271a6c7798b0ff2f22e0ea5`**, `feat: integrate AlAdhan prayer schedules and persistent caching`. Remote feature hash verified, upstream preserved, no force push or main merge. Migration 004 was not applied to production.

## Implemented behavior

- Prayer Tracker opens a persistent bilingual wizard until all settings and explicit Asr confirmation are complete. Configure label, numeric/Telegram-shared coordinates, IANA timezone, validated catalog method and Standard/Hanafi calculation; Back/Edit/Cancel/Save are supported. Draft expiration is 30 minutes. Location sharing uses the client attachment menu, with numeric input always available.
- A retained controller/provider/per-user schedule-service set reuses the approved API cache and network policies. The view shows local date/zone/location, actual calculated times, five record states, count/percentage/bar, supporting Sunrise, Settings/Refresh/Main Menu. Fresh/cache/stale/unavailable states are explicit; no times are fabricated.
- Prayer details allow Record, Undo, Restore and explicit actual-time correction. New records have unknown actual time; immutable database report timestamps stay separate. Corrections require an offset-bearing timestamp or unknown; future times are rejected. Unrecorded is never classified as missed. Logging remains available with provider failure and known date/configuration.
- Callback tokens bind server-held date, timezone, settings revision and record revision. State-row/record locks and token consumption share the mutation transaction. Old/repeated/concurrent actions cannot overwrite a newer correction/restoration; midnight reloads instead of recording under the wrong date.
- Existing callback acknowledgment, private authorization, deduplication and tracked sender remain in use. The handler edits existing callback menus, handles unmodified edits, uses a tracked send for definitive edit rejection, and does not duplicate sends after ambiguous transport failure. Clear invalidates UI state while retaining confirmation/settings/schedules/records/audit data.

## Database and deployment

Migration 005 adds one bounded JSON UI-state row per user, explicit-confirmation revision and UTC update timestamp, with FK/PK/check constraints and forced RLS. It does not alter the prayer completion contract. The interface repository extends the existing transaction-local principal/revision/audit architecture; SQL parameters bind data values.

The new server verifies migrations 003/004/005 before claiming updates. Bootstrap still only applies 001/002. The prepared deployment runner is read-only by default; its future `--apply` path backs up all schemas, verifies the archive listing/header, applies three migrations in one locked transaction as dd_app and checks forced RLS/table markers. That mutating path was not executed. Full archive restoration and code-image rollback are documented but not executed. See [PRAYER_DEPLOYMENT.md](PRAYER_DEPLOYMENT.md).

Production remains on PostgreSQL 16 and migrations 001/002 with zero prayer tables. No new app image was deployed, no service restarted, no Tailscale/webhook route changed, no second trigger added, no failed update replayed, no Telegram policy changed, no application data/volume deleted. Existing two failed Telegram updates remain retained. Existing intermittent Telegram TLS timeouts remain an unresolved reliability issue.

## Actual tests

| Check | Result |
|---|---|
| Unit/domain/mock suites | 62 passed, zero failed |
| Disposable PostgreSQL 16 suite | 36 passed, zero failed |
| Existing foundation integration | Both passed; fixtures rolled back |
| Full integration command | Three top-level tests passed, including the 36-case isolated wrapper |
| Current source compatibility | New server started against isolated migrated schema; health and authenticated/malformed/unauthorized HTTP checks passed; test child shut down |
| Migration safety | 003/004/005 failure rollback, reapplication and preservation checked in isolation |
| UI/database coverage | Settings/drafts, English/Arabic, all five records, duplicates, undo/restore/correction, stale revisions/configurations/tokens, concurrency, Beirut midnight/DST, offline/stale schedules, tracked fallback, clear preservation, persistence and forced RLS passed |
| Workflow validation | Six definitions passed; only the neutral router normalization definition changed |
| Production schema/health | Read-only baseline check: PostgreSQL 16, 001/002, zero prayer tables; n8n/app healthy, two pre-existing failed updates retained |
| Existing live foundation smoke | Passed: bot/command/menu/webhook checks, signature rejection, simulated signed start, duplicate/unauthorized rejection, deletion of only two test-created bot messages and fresh tracked menu |
| Secret scan | 73 candidate files passed, with no configured secrets/personal identifiers/private artifacts detected |
| Git whitespace validation | Passed; only Windows line-ending conversion notices |

External provider and Telegram calls are mocked in new UI/integration tests. Isolated source/tests/migrations are mounted read-only, synthetic credentials are used, and an internal network/tmpfs database prevents production connectivity. An initial integration fixture reused global update IDs; it was corrected and all cases passed on rerun. Isolated test resources are cleaned up automatically.

Real client prayer acceptance is **pending deployment**. The passing signed foundation smoke is a separate simulated-update/live-send test against the old running app; it does not exercise the new prayer UI. No production restart-persistence test was performed. New repository/controller instances verify persistent state without restarting services.

## File inventory

New files:

```text
database/migrations/005_prayer_interface.sql
src/prayers/interface-repository.mjs
src/telegram/prayers.mjs
src/localization/prayers.mjs
scripts/prayer-deployment.mjs
tests/fixtures/prayer-interface.mjs
tests/prayer-interface.test.mjs
docs/PRAYER_TELEGRAM.md
docs/PRAYER_DEPLOYMENT.md
docs/PHASE_5_3_5_4_REPORT.md
```

Modified:

```text
src/security/updates.mjs
src/telegram/handler.mjs
src/server.mjs
src/localization/index.mjs
tests/prayer-database/repository.test.mjs
workflows/telegram-router.json
README.md
docs/ARCHITECTURE.md
docs/DATABASE.md
docs/DEPLOYMENT.md
docs/ROADMAP.md
docs/ALADHAN.md
```

No dependency/lockfile/Compose/Dockerfile/environment/Tailscale/Telegram API transport or existing migration 003/004 changes were made in phases 5.3/5.4. Other workflow definitions remain semantically unchanged.

## Security, limitations and next action

Private-user authorization occurs before ingestion and acknowledgment and again before processing. Callback grammar and inputs are bounded, dates/context come from persisted server state, all UI data is user-isolated, and raw provider/SQL errors are suppressed. Precise coordinates/drafts/runtime failed payloads/backups are private data; keep them out of Git and protect database/archive access. SQL role credentials remain privileged and must not be shared with end users.

Only today's prayer date is exposed in Telegram. Historical date entry, custom method 99/tuning/high-latitude settings, reminders and advanced analytics are outside scope. Provider method names remain supplied in their original language with localized explanation. Coalescing/cooldown is process-local under the foundation's single-worker model. A committed DB change can precede an unsuccessful Telegram edit; reopen the view rather than replaying failed updates. Backup archive listing is not proof of full disaster recovery.

Next action: review this source and the runbook, approve deployment separately, then perform the manual real Telegram checklist. HEAD remains the published Phase 5.2 commit; 12 modified tracked files and 10 new files remain unstaged/uncommitted. No merge to main occurred.
