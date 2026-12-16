# Phase 5.5 — Prayer History

Status: implemented in source for review on `feat/prayer-tracker`; not committed, pushed or deployed. The accepted deployed baseline is `f05f6b45c873ea220ae335928b7ea9dbe492fbda`, with production migrations 001–005. The user confirmed manual acceptance of that baseline. Phase 5.5 has no production mutation tests or real Telegram client verification.

## Telegram experience

Open Prayer Tracker → Prayer History to view yesterday. Previous Day/Next Day keep the selected calendar date explicit; Next Day stops at local today. Return to Today restores the original today interface. Select Date accepts a strict `YYYY-MM-DD` calendar date; malformed and future dates are rejected. Back and Main Menu retain existing navigation conventions. History is also available from the settings wizard, so existing records remain accessible when schedule configuration is incomplete.

The weekly calendar runs Monday–Sunday, including month/year boundaries. Each selectable day shows its active count out of five and opens its daily view. Future days are labeled Future and have no selection button. Previous/Next Week cannot move beyond the current week. Calendar counts are record counts, not missed-prayer judgments or advanced analytics.

Each daily view shows five prayers, supporting Sunrise when a validated schedule exists, original record timezone labels, active count, percentage and progress bar. Undone records are visible with an undo symbol and do not contribute to progress. Record/Undo/Restore/Correct use the same detail flow as Today. Actual performance time stays unknown on a new record; an explicit offset-bearing timestamp or unknown value corrects it. First reporting time, date, timezone and audit history remain preserved.

Callback navigation edits the existing Telegram message. Direct date input creates a tracked response through the existing sender. English/Arabic prompts, status messages and navigation are supplied by the existing localization module. Authority names/ISO date inputs and timezone identifiers remain in their original standard forms.

## Date and timezone contract

Prayer dates are calendar identities, not timestamps to be converted through today's profile. Existing log rows and their immutable timezone snapshots are never rewritten when settings change. For a day whose records share one timezone, that saved zone anchors the history view. With mixed saved zones, each record's zone is shown independently; the visibly displayed view zone anchors navigation/new entries. Details show the selected record's own timezone.

For an empty date, a selected saved schedule can supply its stored timezone. Otherwise the displayed profile/view timezone is used, defaulting to the application's Asia/Beirut contract if no prayer settings exist. The interface explicitly explains that a new entry uses that displayed date/zone; it does not claim to know an unrecorded historical location. There is no per-date timezone editor in this phase.

`calendar.mjs` shifts validated ISO dates using UTC calendar fields rather than adding elapsed 24-hour periods. This avoids Beirut DST drift. History controls retain their selected date across midnight; Today controls retain their prior midnight-invalidating behavior. Future checks use the displayed timezone and, for an existing record, its original timezone again inside the mutation transaction. The current profile's timezone is separately recorded for configuration-revision validation; changing it cannot relabel an existing record.

## Historical schedules and current calculations

`PrayerRepository.getStoredSchedules` reads at most the 20 most recently fetched AlAdhan cache rows for the authenticated user and exact date, using parameterized SQL and forced RLS. It intentionally does not filter by the current settings revision. `history.mjs` reuses `PrayerScheduleService.validated` to revalidate each stored row's raw provider date, context, timezone/offsets, six fields, ordering and timestamps under its own saved revision.

An unambiguous valid snapshot can be displayed automatically with its coordinates, timezone, method, Asr method and fetch timestamp. Expired cache entries are explicitly labeled saved archives, not fresh responses or current-service stale fallback. Reading them makes no API request. Multiple valid configurations require explicit selection. Invalid, foreign-user, incomplete or inconsistent snapshots are never displayed. Missing snapshots produce unavailable times and keep recording controls available.

Saved schedules are not linked to individual completion records. The interface says so: a saved cache snapshot is not proof of the settings/location used when a prayer was performed. Historical location labels, past settings not preserved in cache, and exact religious preferences at completion time cannot be reconstructed from this schema and are never invented.

Calculate with current settings is a separate explicit action. It requires the existing configuration/Asr confirmation, calls the retained schedule service for the exact selected date, and prominently labels the result CURRENT settings with a reconstruction warning. The existing configuration-specific cache, coalescing, cooldown, timeout/retry and bounded stale policies remain unchanged. Reopening another historical date returns to saved-snapshot selection rather than silently continuing current-settings calculation.

The cache is not an immutable schedule-version ledger: the existing unique configuration key keeps its latest fetched row. Explicit recalculation for that same key can replace a cache row; it never changes prayer logs, their dates/zones, reporting times or audit events. Unsupported legacy manual five-time rows remain preserved but are not presented as validated six-field AlAdhan snapshots.

## Transactions, authorization and persistence

The existing single Telegram Trigger/router and private application handle every history action. Callback grammar allows only bounded operation/date/index forms within 64 bytes; date values are fully validated after syntax routing. User/chat authorization precedes ingestion and callback acknowledgment. Update deduplication, message tracking, edit fallback and sanitized error handling are reused.

No new table or migration is required. The migration-005 JSON state stores mode, selected date/view timezone, current configuration timezone/revision, snapshot selection and calendar/date-input state. Snapshot-choice callbacks reference server-held IDs, not user-supplied repository identifiers. Session tokens still expire after 30 minutes and change on each view.

`mutateInterface` locks and consumes the session token in the same transaction as completion/correction/undo/restoration. It takes the existing settings advisory lock before validating current profile context, then uses the per-prayer lock and expected record revision. New historical entries snapshot the displayed historical zone, not a silently substituted current zone. Existing records keep their original immutable timezone. Future dates are rejected before insertion/restoration; actual timestamps cannot be in the future. Concurrent or stale clicks cannot overwrite newer records.

Clear and /clear invalidate conversation state and clear only tracked Telegram messages. Settings, all historical logs, schedules and append-only audit events remain intact. Historical logging does not require an available provider or an invented method/Asr choice. Database uncertainty fails closed.

## Validation and operational impact

New files:

```text
src/prayers/calendar.mjs
src/prayers/history.mjs
tests/prayer-history.test.mjs
docs/PRAYER_HISTORY.md
```

Modified files:

```text
src/telegram/prayers.mjs
src/security/updates.mjs
src/localization/prayers.mjs
src/prayers/repository.mjs
src/prayers/interface-repository.mjs
tests/prayer-database/repository.test.mjs
workflows/telegram-router.json
README.md
docs/ALADHAN.md
docs/ARCHITECTURE.md
docs/DATABASE.md
docs/DEPLOYMENT.md
docs/PRAYER_DEPLOYMENT.md
docs/PRAYER_TELEGRAM.md
docs/ROADMAP.md
```

```powershell
npm.cmd test
npm.cmd run test:integration
npm.cmd run workflows:validate
node --env-file=.env scripts/security-check.mjs
npm.cmd run health
node scripts/prayer-deployment.mjs --check
```

The isolated PostgreSQL suite uses synthetic users, mocked Telegram/AlAdhan, a private internal network, read-only source mounts and temporary PostgreSQL 16 data. It exercises history navigation, backfills, duplicate/concurrent actions, correction/undo/restoration, old configuration archives, explicit current calculation, future rejection, DST/midnight, user isolation, language switching, clear preservation and state reconstruction. No synthetic records are inserted into the user's real history.

Actual Phase 5.5 validation on 2026-12-16:

| Check | Result |
|---|---|
| Automated regression/history tests | 75 passed, 0 failed |
| Isolated PostgreSQL cases | 52 passed, 0 failed |
| Foundation integration tests | Both passed; fixtures rolled back |
| Full integration command | 3 top-level tests passed, including the 52-case wrapper |
| Workflow definitions | All 6 validated; one Telegram Trigger |
| Secret scan | 77 candidate files passed; no matches |
| Production read-only schema check | PostgreSQL 16, migrations 001–005, five forced-RLS prayer tables |
| Application/n8n health | Healthy; three existing failed updates retained without replay |
| Usage API health/usage | Local/public authenticated 200; unauthorized 401 |
| Funnel/dashboard | Original routes restored unchanged; public n8n dashboard 404 |

Live Telegram mutation tests and restart-persistence scripts were not run: Phase 5.5 is undeployed and the task prohibits interrupting running services. New history behavior was tested through mocked Telegram plus real isolated PostgreSQL, not a real user's client. The initial isolated-test launch failed because Docker Desktop was stopped; the complete suite passed after starting the existing installation. A public DNS probe likewise failed while the Tailscale frontend was absent, then all required public checks passed after loading the existing saved profile.

Production remains at the existing accepted image/schema. Docker Desktop and the Tailscale user frontend were initially stopped and were started unchanged to restore the existing environment; no image build, production app recreation, configuration change or database migration was performed. Routes match the saved configuration. After review, a separately approved app-only release is sufficient; the existing router already forwards authorized raw updates. The regenerated neutral JSON template carries the extended normalization grammar for future workflow maintenance. Do not rerun the initial 003–005 migration rollout for this phase.

Known limits: the 20-row archive selection bound, no original location-label/settings ledger, no per-date timezone editor, process-local coalescing under the existing single-worker model, ISO date/timestamp input, and the previously documented intermittent Telegram TLS timeout. Reminders, streaks, advanced reports and habits remain outside scope. Real Telegram acceptance of Phase 5.5 must follow its review and approved deployment.
