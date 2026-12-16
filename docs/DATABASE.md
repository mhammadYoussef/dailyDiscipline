# Prayer database foundation — Phase 5.1

## Current production and Phase 5.5

Production has migrations 001–005. Phase 5.5 requires no new migration or historical migration edits: existing `prayer_logs`/audit preserve dates and timezone snapshots, existing `prayer_schedules` provide per-user/date/configuration snapshots, and bounded interface JSON holds history/calendar/date-selection context. The new stored-schedule lookup intentionally reads saved revisions independently of today's profile; RLS and explicit user predicates remain enforced. Historical mutation locks retain original record zones and reject future dates transactionally. See [PRAYER_HISTORY.md](PRAYER_HISTORY.md). Pending-production statements in earlier milestone sections below describe their pre-rollout history.

## Phase 5.3/5.4 addition (pending production approval)

Migration `005_prayer_interface.sql` adds `prayer_interface_states`: `user_id` PK/FK, bounded nullable `state` JSONB, positive nullable `confirmed_revision`, and UTC `updated_at`. It uses forced RLS and the existing transaction-local principal. JSON stores a short-lived wizard or generation-token-bound view/detail context; saved settings, schedules and completion records remain in the relational tables. Confirmed revision requires an explicit UI Asr choice before schedules are shown, even though older backend settings have a Standard default.

`PrayerInterfaceRepository` validates the persisted local date, timezone, settings revision and record revision inside each mutation transaction, consumes tokens atomically and leaves audit triggers authoritative. Clear invalidates only the optional UI JSON, retaining confirmation and all prayer records. All three pending migrations 003/004/005 must precede deploying the new app. Production remains at 001/002. See [the runbook](PRAYER_DEPLOYMENT.md) for backups, transactional migration, compatible code rollback and separately approved disaster recovery. Earlier-phase status below describes implementation history.

Status: implemented and tested against a disposable PostgreSQL 16 database. Migration `003_prayer_foundation.sql` is **pending production approval**. Phase 5.2 adds a second pending migration, `004_prayer_schedule_api.sql`, and an unconnected API service. The running database remains at foundation migrations 001/002. No production prayer commands, API fetches, reminders, missed-prayer decisions or analytics are enabled.

## Model

All new tables are in `daily_discipline`, owned by the existing non-superuser `dd_app`. Existing tables and previous migration files are unchanged. New tables reference existing `users.telegram_id`.

| Table | Purpose | Identity and important fields |
|---|---|---|
| `prayer_settings` | Per-user configuration | `user_id` primary/foreign key; nullable coordinate pair and location label; IANA timezone; nullable calculation method; Asr method |
| `prayer_schedules` | Complete daily schedule/cache snapshot | UUID; user/date/coordinates/timezone/method/Asr/source unique key; five absolute prayer instants; fetch/expiry/storage times; optional bounded JSON response |
| `prayer_logs` | Current completion state, including undone records | UUID; unique user/prayer-date/prayer; immutable timezone snapshot; nullable actual time; server report/update times; undo time; revision |
| `prayer_log_events` | Correction/undo/restore history | UUID; composite user/log foreign key; unique log/revision; action, actual-time snapshot and server event time |

Prayer keys are exactly `fajr`, `dhuhr`, `asr`, `maghrib`, `isha`. Foreign keys, unique keys, date/time checks, coordinate bounds, timezone validation, named-field checks and indexes are enforced in PostgreSQL as well as repository input validation. Indexes support per-user date history and cache expiration. No cascade deletion is introduced.

## Configuration

Unconfigured users read these defaults without an automatic row insert:

```js
{ latitude: null, longitude: null, locationName: null,
  timezone: 'Asia/Beirut', calculationMethod: null, asrMethod: 'standard' }
```

Both coordinates must be set or cleared together. Coordinates are canonicalized to six decimal places. Location labels are optional; actual location is never inferred. `calculationMethod` is an explicit nonnegative small integer (0–32767), with **no religious calculation-method default**. Phase 5.1 validates its shape only, not whether any external provider supports it. `asrMethod` is `standard` or `hanafi`; a future provider adapter can map these names to its own codes. No Asr or prayer-time calculation is performed here.

Timezone values are validated/canonicalized using `Intl` before writes and checked against PostgreSQL timezone names. Location, timezone and method are snapshot fields in schedules; subsequent settings changes do not reinterpret cached entries or historical completions. Existing general-purpose `user_settings.timezone` remains untouched; prayer configuration is independent for this foundation.

## Date and time semantics

- `prayer_date` / `local_date`: explicit calendar date (`date`), never a UTC-midnight timestamp masquerading as a date.
- `completed_at`: the actual instant the user says the prayer was completed. **Null means the prayer was confirmed complete but its actual time is unknown.**
- `reported_at`: PostgreSQL wall-clock time of the first completion report. This is immutable through correction, undo and restoration.
- `updated_at`: PostgreSQL wall-clock time of the most recent state change.
- Event `recorded_at`: server time of that specific complete/correct/undo/restore operation.

All instants use `timestamptz`, returned as UTC ISO strings. Timestamp input must be a valid `Date` or an ISO timestamp with explicit `Z`/numeric offset. Ambiguous local wall-clock strings are rejected, including around DST folds/gaps. Actual times later than the database's current write time are rejected; unknown times are never filled using reporting time.

If a completion's prayer date is omitted, a supplied actual instant is converted into the user's named timezone. If actual time is unknown, the prayer date is required. An explicit prayer date may differ from the actual instant's local date: for example, a completion reported for January 1 Isha may have occurred after local midnight on January 2. The repository preserves that distinction and performs no religious late/on-time classification.

Daily retrieval derives today's date with the configured IANA zone (default `Asia/Beirut`) and uses UTC instants plus timezone rules, rather than a fixed +02/+03 offset. Tests cover Beirut midnight and the 2026 spring/fall DST transitions, and compare Node and PostgreSQL date conversion. Runtime timezone databases must remain current and compatible.

## Completion lifecycle

`complete` inserts one active record and one event. Repeated/concurrent completion of the same active user/date/prayer returns the existing record unchanged, even if the duplicate carries a different actual time; a correction is an explicit separate action.

`correct` changes only the actual-time assertion (including explicitly changing it to null). It requires the caller's expected revision, increments the revision, and preserves the original report time and prayer identity. A repeated correction to the already-current value is a no-op. Concurrent conflicting corrections serialize; stale revisions fail with `PrayerConflictError`.

`undo` retains the record and its actual time, sets the server undo time, and appends an event. Missing/already-undone records are no-ops. An active record requires a current expected revision. A subsequent explicit `complete` restores the same record identity and appends a restore event. The timezone snapshot remains the original one. Correcting an inactive record is rejected.

To correct the wrong prayer/date identity, undo the original and complete the intended prayer/date. Identity fields are immutable rather than silently moving a completion onto a potentially occupied key. Original and new records retain their separate histories.

Database triggers own revision/report timestamps and append events in the same transaction as each state change. Events cannot be updated or deleted through normal DML. Repository operations roll back both the completion and event on failure. Direct database administration remains a privileged operation and is not an end-user API.

Daily results always contain five entries with state `completed` or `unrecorded`. Undo returns a prayer to `unrecorded`. Absence of a record, an old date, an expired schedule, or an unknown completion time never becomes `missed`. No completion percentages, streaks or other analytics are calculated.

## Repository API

Construct `PrayerRepository(pool, authenticatedUserId)` only after authenticating the caller. User identity cannot be overridden through operation payloads. No repository method creates a Telegram user implicitly; normal registration must already have created the `users` row.

| Method | Behavior |
|---|---|
| `getSettings()` | Stored settings, or non-persisted defaults |
| `configure(patch)` | Validated partial update; per-user advisory lock prevents lost first-insert updates |
| `complete({ prayer, date?, completedAt? })` | Complete or restore; returns `{ changed, record }` |
| `correct({ date, prayer, completedAt, expectedRevision })` | Correct known/unknown actual time with optimistic concurrency |
| `undo({ date, prayer, expectedRevision })` | Undo without deleting record/history |
| `getDaily(date?, { at? })` | Five prayer states; omitted date uses the configured zone at the supplied/current instant |
| `getHistory({ from, to, includeUndone?, limit?, offset? })` | Inclusive date range; descending date then prayer order; defaults to active records |
| `getEvents({ date, prayer, limit?, offset? })` | Newest-first revision history for that user's prayer |
| `saveSchedule({ date, context, source?, times, fetchedAt?, expiresAt, rawResponse?, settingsRevision? })` | Store/upsert a full context-keyed daily cache entry; optional Sunrise for manual records, required for API records |
| `getSchedule({ date, context, source?, at?, includeExpired?, settingsRevision? })` | Fresh entry by default; explicit stale access returns `expired: true`; exact revision match |
| `getScheduleConfiguration()` | Settings plus server-owned revision for API cache coherence |

History defaults to 100 rows and permits at most 200 rows per call. Callers can page using a nonnegative offset. No SQL identifier is derived from request data; all values are bound parameters. This foundation exposes no HTTP/Telegram prayer endpoint.

## Cache contract for a later API adapter

`context` contains explicit `latitude`, `longitude`, `timezone`, `calculationMethod`, and `asrMethod`. Source defaults to `manual`; no remote provider is called. Settings changes must yield a different context key. Caches are user-scoped even when two users share the same location/method.

`times` contains all five named absolute instants in strictly increasing order. Fajr must fall on the specified local date; Isha may fall on that date or the following local date, preserving schedules whose final prayer crosses midnight. Invalid/incomplete schedules are rejected atomically. Future adapters must resolve provider wall times into explicit instants before calling the repository and handle unavailable high-latitude times without fabricating them.

`fetchedAt` describes when the schedule was fetched/prepared; `storedAt` is database storage time; `expiresAt` must be later than `fetchedAt`. Reads require fetch time not after the query instant. Expired entries are hidden unless requested explicitly, so a later adapter can deliberately choose stale fallback. A stale/older fetch cannot replace a newer entry for the same context. Optional raw response must be an object and is limited to 256 KiB by both input and database checks. PostgreSQL's JSON rendering can add whitespace, so its byte check is the final authority near that limit.

No HTTP calls, refresh scheduling, network retries, cache cleanup job or API failure policy is introduced in Phase 5.1. Cache replacement does not rewrite prayer logs/events.

Phase 5.2 extends this contract with nullable Sunrise and cache settings revision fields, plus a server-owned revision in prayer settings. Manual five-time schedules remain compatible; `aladhan-v1` repository writes require all six times and a positive matching revision. Calculation changes increment the settings revision and late old-configuration writes are rejected under a short row lock. [ALADHAN.md](ALADHAN.md) describes the provider service and exact offline/cache semantics. Both migrations 003/004 are required for that source contract; neither is installed in production.

## User isolation

Every repository transaction sets a transaction-local user context, and every query also binds the user ID. All four new tables use enabled **and forced** PostgreSQL row-level security, including for their owner. An absent context returns no rows and prevents writes; context is reset on commit/rollback before a connection returns to the pool. Composite event foreign keys prevent associating one user's audit event with another user's log.

The context is set by the trusted backend. RLS protects against missing query predicates and accidental cross-user access; it does not turn shared application database credentials into separate hostile tenant credentials. Anyone holding the app's database credentials can set another context, and superusers can bypass RLS. Never expose database credentials or a user-context setter to Telegram clients.

## Migration and deployment boundary

`001_foundation.sql` and `002_response_receipts.sql` are unchanged. Bootstrap now explicitly loads only those two reviewed foundation migrations. It does **not** discover/apply 003 automatically. There is no new automatic migration or prayer repository initialization in the running server.

Before any production application of 003: obtain approval, take the documented backup, verify the database/role/search path, run the migration as `dd_app` inside a transaction under advisory migration lock `817346002`, verify the four forced-RLS tables and migration marker, and then deliberately deploy any reviewed consuming code. Do not run it manually against the live database during this review. No destructive down migration is provided; retain records and roll back a failed DDL transaction instead. A production restore is a separately approved operation.

## Isolated validation

```powershell
npm.cmd test
npm.cmd run test:prayers:integration
npm.cmd run test:integration
npm.cmd run workflows:validate
npm.cmd run health
node --env-file=.env scripts/security-check.mjs
```

The prayer integration launcher creates a fresh internal Docker network, a PostgreSQL 16 container with tmpfs data and synthetic credentials, and a disposable test runner from the existing app image. No host database port, existing volume, production network, `.env` mount or production connection is used. Source/migrations/tests are mounted read-only so current repository code is exercised without rebuilding/restarting the production image. Tests refuse to migrate without the isolated marker, dedicated hostname and generated test database name.

All three migrations are tested, including rollback of a deliberately failed migration transaction, repeated application, and preservation of populated data. Tests use a non-superuser `dd_app` owner with no RLS bypass and check concurrency, correction/undo history, cache expiry/context keys, constraints, input validation, user isolation and timezone conversion. Only test resources carrying that run's unique ownership label are stopped/removed afterward. Existing foundation integration tests continue to use their original rolled-back fixtures; production prayer tables remain absent.
