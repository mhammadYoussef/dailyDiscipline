# Phase 5.1 — Prayer Tracker Database Foundation

Implemented on `feat/prayer-tracker`. This is a source/test-only phase, pending review. No commit, push, production migration, production service restart, or network configuration change was performed.

## Architecture assessment and decisions

The existing application has a single n8n Telegram router, a private Node worker, a `pg` pool, five foundation tables in `daily_discipline`, and migrations 001/002. There was no prayer repository or prayer schema. Existing integration tests exercise real foundation tables using rolled-back fixtures. The existing `dd_app` database role separates application access from n8n's internal tables.

The new prayer module is a library and is not imported by the Telegram handler, server, reminder workflows or analytics. It reuses `pg` and the existing pool contract; no runtime dependencies or services were added. `PrayerRepository(pool, authenticatedUserId)` scopes every operation to an authenticated principal. It sets transaction-local database user context and also binds user predicates. Four forced-RLS tables add defense against accidental cross-user queries, including queries made by their table owner. This is a trusted shared backend context, not protection from someone who already holds its database credentials.

Settings updates serialize per user, including concurrent first creation. Completion records use a user/date/prayer unique key and row locks. Active duplicates return the stored record unchanged. Corrections and undo use expected revisions; duplicate no-op requests do not create more events. A restored completion keeps its identity and original reporting time. Triggers create append-only audit events in the same transaction and own revision/report timestamps.

Actual completion time is separate from reporting time and can be unknown. In that case it stays null and the caller must supply a prayer date. A supplied actual instant can derive the local prayer date using the configured timezone; an explicit date permits after-midnight or later reporting for a different prayer day. Daily retrieval returns completed/unrecorded states only. No missing record is automatically classified as missed, and no on-time/late or percentage/streak calculation is added.

Cache entries snapshot their entire calculation context and five ordered absolute instants. Explicit expiry supports future fresh/stale reads. An older fetch cannot replace a newer cache row. No network API, scheduler or cache cleanup job is implemented.

## Database schema

| New table | Primary relationships and guarantees |
|---|---|
| `prayer_settings` | User primary/foreign key; optional coordinate pair and label; configurable IANA timezone, calculation method and Asr method |
| `prayer_schedules` | UUID; user FK; unique user/date/coordinates/timezone/method/Asr/source key; five ordered timestamps; fetch/expiry/storage timestamps; bounded optional JSON |
| `prayer_logs` | UUID; user FK; unique user/prayer-date/prayer; timezone snapshot; nullable actual completion time; server report/update/undo times; revision |
| `prayer_log_events` | UUID; composite user/log FK; unique log/revision; complete/correct/undo/restore action and time snapshot; append-only |

Prayer keys: `fajr`, `dhuhr`, `asr`, `maghrib`, `isha`. Instants use UTC `timestamptz`; calendar dates use `date` and ISO strings. Named-zone conversion handles Beirut's winter/summer offsets and DST boundaries. Ambiguous offset-free timestamp input is rejected. Actual future completion instants, invalid prayer names, malformed dates, invalid coordinate pairs and invalid zones are rejected. Database constraints supplement JavaScript validation.

Default settings retain `Asia/Beirut`, no coordinates, no location label, no calculation method, and `standard` Asr. `hanafi` is also supported. Method values are shape-validated nonnegative small integers, not externally validated provider method IDs. Complete schedule context is mandatory even when defaults might otherwise be inferred.

See [DATABASE.md](DATABASE.md) for field semantics, repository signatures, cache contract, authorization boundaries and the future approved migration procedure.

## Files created

```text
database/migrations/003_prayer_foundation.sql
src/prayers/validation.mjs
src/prayers/repository.mjs
scripts/test-prayer-database.mjs
tests/prayers.test.mjs
tests/prayer-database/repository.test.mjs
tests/integration/prayer-database.test.mjs
docs/DATABASE.md
docs/PHASE_5_1_REPORT.md
```

## Existing files modified

```text
src/utils/time.mjs
scripts/bootstrap.mjs
package.json
README.md
docs/ARCHITECTURE.md
docs/DEPLOYMENT.md
docs/ROADMAP.md
```

The shared local-date formatter now emits zero-padded ISO calendar components, including four-digit years. Bootstrap is deliberately pinned to reviewed migrations 001/002 instead of globbing every migration, preventing accidental application of pending migration 003. The integration script set now includes the disposable prayer suite. Dependency versions, `package-lock.json`, previous migrations, Dockerfile/Compose, credentials, environment files, application handlers and workflow JSON are unchanged.

## Actual validation

| Check | Result |
|---|---|
| Automated regression/domain tests | **27 passed, 0 failed**: existing 21 plus 6 prayer/domain tests |
| Isolated PostgreSQL prayer suite | **15 passed, 0 failed** |
| Full integration command | **3 top-level tests passed**: 2 existing foundation tests plus the isolated-suite wrapper |
| Migration validation | All three migrations applied in isolated PostgreSQL 16; 003 deliberately rolled back after an injected failure; repeated successfully; reapplied with populated data and counts preserved |
| Concurrency | 8 competing completions produced one record/event; conflicting corrections serialized with stale-revision rejection; concurrent partial settings retained both changes |
| Timezone validation | Node/PostgreSQL agreed across Beirut spring/fall DST boundaries; UTC midnight boundaries and explicit after-midnight prayer dates passed |
| User isolation | Forced owner RLS, missing-context behavior, cross-user reads/write rejection, and transaction-local context reset passed |
| Cache behavior | Complete schedule round-trip, expiry boundary, explicit stale reads, context/user separation and older-fetch protection passed |
| Workflow validation | Six unchanged workflow definitions passed |
| Secret scan | Configured secrets, personal identifiers and artifact-pattern scan passed |
| Live Telegram regression | First attempt failed during metadata lookup with `ECONNRESET`; one repeat passed all signed-start, deduplication, rejection, test-message deletion and fresh-menu checks |
| Production health | n8n/app healthy; existing two failed update records retained; no replay |
| Production migration verification | Read-only query confirmed only `001_foundation`/`002_response_receipts`; all four prayer tables absent |
| Test cleanup | No labeled prayer test containers or networks remained |

The isolated runner uses a unique internal Docker network, PostgreSQL 16 with tmpfs data and fixture-only credentials, and the existing app image as a disposable Node test runner. It mounts only source, migrations and tests read-only. No production network, existing volume, `.env` mount, host database port or real database credential is used. Strict marker/host/database guards refuse unintended migration targets. Cleanup checks the unique ownership label before stopping/removing only test resources.

Existing foundation integration fixtures were rolled back. The live Telegram smoke uses simulated signed updates and only deletes messages it created; it is not a human button-tap test. Restart-persistence verification was intentionally not run because production service restarts are prohibited for this phase.

## Deployment impact and review boundary

Nothing has been deployed. Production is still on migrations 001/002 with no prayer tables. The new repository is not reachable through Telegram or HTTP. Existing bot placeholders remain appropriate. No Docker/Tailscale configuration or running service was changed; temporary test containers were created and removed separately.

Production migration 003 requires explicit approval, backup and a controlled transaction under the existing migration lock. Bootstrap does not apply it. Do not run a production migration, publish a prayer workflow or rebuild production merely to review this phase.

Repeat verification commands:

```powershell
npm.cmd test
npm.cmd run test:prayers:integration
npm.cmd run test:integration
npm.cmd run workflows:validate
npm.cmd run health
node --env-file=.env scripts/security-check.mjs
```

## Limitations and remaining issues

- Intermittent Telegram TLS/connectivity failures remain unresolved and are unrelated to the unconnected prayer module; [NETWORK_DIAGNOSTICS.md](NETWORK_DIAGNOSTICS.md) retains the investigation.
- No AlAdhan integration or external method-ID validation, Telegram prayer buttons, reminders, missed/late classification, analytics or habit work was implemented.
- Cache entries require all five valid ordered instants. A future provider adapter must decide how to handle absent high-latitude timings, custom calculation parameters, refresh failures and stale fallback.
- Prayer identity and its original timezone snapshot are immutable. Correct actual time directly; undo a wrong prayer/date and complete the intended identity. Broader identity/timezone corrections are not introduced silently.
- Forced RLS still trusts the backend to choose the authenticated user; superusers and holders of shared database credentials remain privileged.
- Migration rollback/reapplication was tested in isolation. Live migration, restore/disaster recovery and a deployed prayer UI were not tested or claimed.

## Final Git state

Branch: `feat/prayer-tracker`. Base commit remains `f907f6701ba901c9959f9d268ca56d27ee4d01a1`. All Phase 5.1 changes are uncommitted and unstaged (7 modified existing files, 9 new files). No commit or push was performed. Stop here for review before further prayer development or production migration approval.
