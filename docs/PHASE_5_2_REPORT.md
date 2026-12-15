# Phase 5.2 — Prayer Times API Integration and Caching

Date: 2026-12-15. Development branch: `feat/prayer-tracker`. Phase 5.2 source is complete for review and remains unstaged/uncommitted. Nothing was deployed or migrated in production.

## Phase 5.1 finalization

Before Phase 5.2 implementation, migration 003, forced row-level security, transaction-local user context, constraints, concurrency/revision handling and all uncommitted Phase 5.1 files were reviewed. Validation passed: 27 automated tests, 15 isolated PostgreSQL scenarios, both existing foundation integration tests, six workflow definitions, health checks, candidate/staged secret scans, and the live signed Telegram regression. Production still had only migrations 001/002.

Approved commit: **`d281474bd358636e7b494bb34e84716741eca1a2`**

Message: `feat: implement prayer tracking database foundation`

Push: successful to `origin/feat/prayer-tracker`, with upstream tracking configured and remote hash verified. No force push or merge into `main` occurred. Migration 003 was not applied to production. Phase 5.1's handoff report is a historical snapshot of its previously uncommitted state; this report records its approved publication.

## Architecture decisions

- `AladhanClient` uses native Node fetch against the fixed HTTPS AlAdhan v1 origin. No dependencies, API credentials or paid services were added.
- `PrayerScheduleService` is an unconnected library that composes the existing per-user prayer repository. The server/router does not import or invoke it.
- Retrieval is cache-first. PostgreSQL remains authoritative for persisted schedules/settings, and forced RLS/user predicates remain in force.
- The provider's method catalog validates selected IDs and returned calculation parameters. Asr and timezone come from the supplied/stored context; missing context is rejected, not replaced with a guessed religious method or location.
- Provider dates, location, timezone, ISO offsets, method/school/tuning metadata, required fields and ordering are checked before persistence. Stored cache rows are revalidated before return.
- Sunrise is stored as supporting information and remains excluded from the five-prayer completion model.
- Calculation settings revisions invalidate old cache generations without deleting rows. A transactional settings-row guard rejects old in-flight responses. API calls stay outside database transactions.
- Concurrent same-key loads on a retained service instance share a promise. This is in-process coalescing, not a distributed lock. Shared provider instances can also coalesce method-catalog requests.
- Structured results distinguish fresh, cached, expired/stale and unavailable. Incorrect or incomplete schedules are never filled with guessed values.

## Endpoints and validation

Official documentation consulted: [Prayer Times API](https://aladhan.com/prayer-times-api), [calculation methods](https://aladhan.com/calculation-methods). API calls:

```text
GET https://api.aladhan.com/v1/methods
GET https://api.aladhan.com/v1/timings/{DD-MM-YYYY}
    ?latitude=...&longitude=...&method=...&school=...
    &timezonestring=...&iso8601=true
```

No address/IP geolocation, auto-method selection, redirects, calendar bulk download or custom endpoint is used. Method 0 is preserved as a valid explicit choice; unknown methods fail catalog validation. Custom method 99 is unavailable because its required custom parameters are not modeled. Other unmodeled provider options use provider defaults and are not presented as user-selected controls.

The returned Gregorian date/components must match the exact request. The named timezone and every embedded offset must agree with current IANA rules. All six fields must be explicit instants in order: Fajr, Sunrise, Dhuhr, Asr, Maghrib, Isha. Daytime events must belong to the requested local date; ordered Isha may cross into the next local date. Nonzero tuning is unsupported and rejected. No missing/invalid field is substituted using another timing.

## Cache and offline semantics

Persistent key: user + local date + six-decimal coordinates + timezone + calculation method + Asr method + source (`aladhan-v1`). Service lookups additionally require the current settings revision. TTL defaults to six hours and is configurable. Expired fallback defaults to a maximum age of 24 hours after expiry and can be disabled per call or policy.

Calculation-relevant settings changes increment a server-owned revision; label-only/no-op changes do not. A → B → A changes still invalidate the original A cache. Legacy five-time manual entries are retained with null Sunrise; the API service does not treat those incomplete entries as validated AlAdhan schedules.

Provider failure permits only an exact, previously validated, age-permitted fallback with `state: expired` and `stale: true`. Another date/configuration/user/revision is never substituted. Requests crossing local midnight return `date_changed` if they implicitly requested today, rather than returning yesterday under a today request. Explicit historical and future dates remain exact.

Database uncertainty fails closed with `state: unavailable` and no schedule. A valid API response is not falsely reported as cached if persistence fails. Stale raw provider data that no longer passes validation is not returned.

## Error and security strategy

AlAdhan's independent policy defaults to eight seconds per attempt and at most two read-only GET attempts. Only recognized DNS/connection/timeout failures and HTTP 429/500/502/503/504 are retryable. Certificate failures, invalid schemas/configuration, ordinary 4xx errors and unknown transport failures are not blindly retried. Waits are bounded, and positive 429/503 `Retry-After` values establish an in-memory client cooldown across subsequent calls. No TLS bypass or infrastructure workaround is introduced.

Bodies are stream-limited (256 KiB default), redirects are rejected, request configuration is validated and errors contain only stable categories/codes/safe transport details. Raw exceptions, token-bearing URLs, request headers and provider error messages are not logged. Precise coordinates are not printed by the live-check script. RLS and authenticated repository principals prevent cross-user schedule mixing; shared database credentials remain a privileged backend boundary.

No existing Telegram timeout/retry code was modified. Credentials, environment files, Docker/Tailscale configuration, PostgreSQL version and webhook routes were preserved.

## Files created

```text
database/migrations/004_prayer_schedule_api.sql
src/prayers/aladhan.mjs
src/prayers/schedule-service.mjs
scripts/check-aladhan.mjs
tests/fixtures/aladhan.mjs
tests/prayer-schedules.test.mjs
docs/ALADHAN.md
docs/PHASE_5_2_REPORT.md
```

## Files modified

```text
src/prayers/validation.mjs
src/prayers/repository.mjs
tests/prayer-database/repository.test.mjs
package.json
README.md
docs/ARCHITECTURE.md
docs/DATABASE.md
docs/DEPLOYMENT.md
docs/ROADMAP.md
```

Migration 003, bootstrap's explicit 001/002 migration list, dependency versions/lockfile, server/Telegram source, Dockerfile/Compose and workflow JSON were not changed during Phase 5.2.

## Actual automated/integration results

| Check | Result |
|---|---|
| Automated tests | **46 passed, 0 failed** (all previous tests plus provider/service tests) |
| Isolated PostgreSQL scenarios | **22 passed, 0 failed** |
| Existing foundation integration | **2 passed, 0 failed**; fixtures rolled back |
| Full integration command | **3 top-level tests passed**, including the wrapper for the 22-scenario suite |
| Migration safety | 003 and 004 rollback/reapplication tested in disposable PostgreSQL 16; populated settings/cache/log/event data preserved |
| API cache persistence | Verified across new service/repository instances; same-user concurrency fetched timings once; other users remained isolated |
| Invalid/stale data | Wrong dates/zones/offsets/configuration/order/fields rejected; stale policy, future/history dates, midnight changes and corrupted cache rejection passed |
| Failures | Mocked DNS/TLS/reset/timeout, HTTP errors, rate limiting/cooldown, invalid JSON/body limits, method catalog errors and DB failures passed |
| Existing Telegram live regression | Signed simulated `/start`, deduplication, authorization rejection, deletion of only test-created bot messages and fresh menu all passed |
| Workflow validation | All six unchanged definitions passed |
| Health | n8n/private app healthy; existing two failed updates retained without replay |
| Production schema | Read-only check confirmed only migrations 001/002 and no prayer tables |
| Secret scan | Candidate-file scan passed; no configured secrets/personal identifiers detected |
| Cleanup | No labeled test containers/networks remained |

External APIs are mocked in deterministic unit/database tests. The disposable suite mounts current source/migrations/tests read-only, uses synthetic credentials, an isolated internal network and tmpfs PostgreSQL data, and never connects to the production database. No Docker volume deletion or production restart was performed. Restart-persistence checks were intentionally not run because they restart production services.

## Controlled live API verification

Real HTTPS requests to `/methods` and `/timings` succeeded using public sample coordinates from the official documentation, explicit method 3, and explicit test Asr values. These are test selections, not recommendations or changes to user settings.

- `2026-12-15`, `Asia/Beirut`, standard Asr: implemented client validated all six schedule fields.
- `2026-03-29`, `Asia/Beirut`, standard Asr: strict client validated the historical DST-transition schedule, offsets, configuration and all six fields.
- `2027-01-01`, `Asia/Beirut`, Hanafi Asr: strict client validated the future schedule, offsets, configuration and all six fields.

All live checks made **zero database writes**. Actual PostgreSQL persistence/cache behavior was verified separately with mocked responses in the isolated integration suite. An initial exploratory request with synthetic coordinates 0/0 received provider HTTP 400; no substitute location/times were used. Negative CLI values require `--longitude=-...` syntax; invalid CLI arguments are reported as sanitized configuration errors.

## Production impact, limits and next phase

Production remains operational on 001/002. Migrations 003/004 are pending separate approval and must be applied together under a controlled transaction/backup plan before using this repository version against a deployed database. Bootstrap still cannot apply them automatically. No prayer service endpoint, Telegram prayer controls, reminders, analytics or automatic refresh job was added. No database records were deleted or failed updates replayed.

Known limitations: custom method 99/tuning/high-latitude controls are not supported; strict provider schema/configuration drift can cause unavailable results; pathological location/timezone combinations are rejected instead of shifting prayer dates; concurrency coalescing and cooldown are process-local; database failures do not use an old in-memory user configuration. Existing intermittent Telegram TLS reliability remains unresolved and unrelated to this library.

Recommended next phase after review: authenticated Telegram prayer configuration/schedule display and five-prayer recording, retaining supporting Sunrise, explicit date/stale/unavailable labeling, callback acknowledgment before network work, one Telegram Trigger and tracked outgoing messages. Obtain migration/deployment approval first; reminders and analytics remain separate later work.

## Final Git state

Branch/upstream: `feat/prayer-tracker` → `origin/feat/prayer-tracker`. HEAD remains Phase 5.1 commit `d281474bd358636e7b494bb34e84716741eca1a2`. Phase 5.2 consists of **9 modified tracked files and 8 new files**, all unstaged/uncommitted. It has not been pushed. `main` was not merged or modified. Stop here for review.
