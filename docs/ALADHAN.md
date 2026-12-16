# Phase 5.2 — AlAdhan integration and schedule caching

This provider/cache foundation is deployed through f05f6b4 with migrations 001–005 and user-confirmed interface acceptance. Phase 5.5 source adds [history](PRAYER_HISTORY.md): saved snapshots are validated against their own stored configuration/revision, while explicit current-setting calculations keep using this service's normal cache policies. History has not been committed/deployed. Reminders and advanced analytics remain unimplemented.

## Official contract and endpoints

Official references consulted: [Prayer Times API](https://aladhan.com/prayer-times-api) and [calculation methods](https://aladhan.com/calculation-methods). Live requests confirmed the current JSON contract. Only the fixed HTTPS origin `https://api.aladhan.com/v1` is used; no caller-supplied endpoint or redirect is allowed.

- `GET /methods`: validate the configured method against the provider's current catalog. Successful catalogs are cached in process for 24 hours by default, with concurrent catalog loads coalesced.
- `GET /timings/{DD-MM-YYYY}`: explicit `latitude`, `longitude`, `method`, `school`, `timezonestring`, and `iso8601=true` query parameters.

No API key or paid service is needed. No address lookup, IP-based location selection or automatic method selection is used. Coordinates/date/configuration are necessarily sent to AlAdhan; Telegram identifiers and application credentials are not sent.

## Supported configuration

The service reads `PrayerRepository.getScheduleConfiguration()` and uses its settings/revision snapshot. Latitude/longitude, timezone, calculation method and Asr method are required in the calculation context. Existing prayer timezone defaults remain `Asia/Beirut`; another configured IANA timezone is respected. The client maps the supplied `standard`/`hanafi` Asr value to provider `school=0`/`1`; it never defaults an absent API parameter. Phase 5.1's stored settings defaults are unchanged. Future Telegram settings should explicitly present both religious calculation choices to the user.

Method IDs are validated through `/methods`, including ID 0 without treating it as an absent value. Unsupported IDs are rejected before requesting timings. Custom method 99 is explicitly unavailable because its required angle/minute settings are not modeled; there is no silent fallback to another method. Catalog-defined method parameters must exactly match the returned method parameters at fetch time. Provider defaults for other unmodeled options remain provider-defined; custom tuning, twilight/high-latitude rules and midnight-mode selection are not exposed in this phase.

## Validation before persistence and return

The client verifies HTTP success, bounded JSON, the provider envelope, Gregorian date/date components, timezone, six-decimal coordinate identity, method ID/parameters, Asr school, zero tuning offsets, and all required timing fields. It requests ISO timestamps and rejects missing times, placeholders, offset-free wall times, invalid dates and inconsistent timezone offsets.

Required order is `Fajr < Sunrise < Dhuhr < Asr < Maghrib < Isha`. Daytime fields must fall on the exact requested local date; Isha may fall on the following local date if its explicit instant remains ordered. ISO offsets are checked against the named timezone at each instant, then normalized to UTC. No HH:mm guessing or missing-time substitution is performed. A future provider/region combination that cannot satisfy this contract returns unavailable rather than fabricated times.

Sunrise is supporting schedule data only. `PRAYERS`, the prayer-log constraint and daily completion retrieval still contain exactly five prayers. Fetching a schedule does not create completion records or classify unrecorded prayers.

The service validates the raw response again before saving, even for an injected provider. Cache reads revalidate the raw response's envelope/configuration/timings and compare every stored instant/context field with it. Invalid or legacy incomplete cache rows are not returned as API schedules. Current catalog parameters are checked on fetch, not by making a catalog call on every cache hit; later catalog changes are observed on refresh.

## Service contract

```js
const service = new PrayerScheduleService(repository, {
  provider: new AladhanClient(),
  cacheTtlMs: 6 * 60 * 60 * 1000,
  maxStaleMs: 24 * 60 * 60 * 1000,
});
const result = await service.get({ date: '2026-12-15', allowStale: true });
```

Construct the repository with the already-authenticated Telegram principal. The optional date is an ISO local calendar date. Omission computes today in the configured timezone. Historical/future dates are requested literally; provider rejection is reported and never replaced with another day. If a default-today request crosses local midnight while loading, the service returns `date_changed` without a schedule; a later call can request the new local day. Explicit historical-date requests remain valid across midnight.

| State | Meaning |
|---|---|
| `fresh` | Provider response validated and successfully persisted for the current configuration |
| `cached` | Previously validated, unexpired exact-match PostgreSQL cache entry |
| `expired` | Explicitly marked stale fallback after refresh failure, within allowed age |
| `unavailable` | `schedule: null`; no trustworthy permitted schedule can be returned |

Successful results include `schedule.date`, `context`, six UTC `times`, `source`, `fetchedAt`, `expiresAt`, and `settingsRevision`. They also include `stale` and a sanitized `error` when refresh failed. Full raw provider payloads are not included in consumer results. `allowStale: false` hides expired fallback; `maxStaleMs: 0` disables it. There is no prayer-performance status attached to cache expiry.

Unavailable reasons include invalid request, missing/unsupported configuration, configuration changing during retrieval, date changing during retrieval, provider failure, database failure, expired cache policy, and cache-validation failure. Error details contain stable categories/codes, safe network codes, HTTP status and bounded retry information; they never include raw URLs, coordinates from error messages, headers or raw exceptions.

## Cache identity, invalidation and concurrency

The persistent identity remains user/date/latitude/longitude/timezone/calculation method/Asr/source. The API source is `aladhan-v1`. API cache reads also require the current settings revision. TTL is measured in absolute UTC milliseconds after response validation; it is independent of the requested prayer date, so future/historical schedules can be cached. Default TTL is six hours, configurable from 1 ms to seven days. Default maximum stale age is 24 hours after expiry, configurable up to 30 days.

Migration 004 adds an automatically maintained positive settings revision. Calculation-relevant changes increment it; label-only and no-op updates do not. Switching A → B → A increments twice, so the old A cache cannot silently become valid again. Invalidation performs no record deletion. A later fetch may update the same context cache row to its new revision. Within one revision, an older fetch cannot replace a newer one.

API calls occur outside SQL transactions. Persistence briefly locks the settings row and compares revision/context before writing, rejecting late old-configuration responses. The service rechecks settings before returning a cached/fetched result. Results are coherent snapshots; settings can naturally change after a response has already been returned.

Concurrent same-key calls on a reused service instance share one load/refresh promise. Different dates/configurations/users remain separate, and caller results are cloned. Retain service instances for the worker lifetime rather than constructing one per request; share an `AladhanClient` across services to share its method catalog. Cross-process/distributed API deduplication is not implemented: multiple workers may independently fetch an empty cache, while PostgreSQL still protects persistence and isolation. This matches the existing single-worker architecture.

## Offline and failure behavior

The AlAdhan client has its own policy; existing Telegram policies are untouched. Defaults: 8-second overall attempt timeout, at most two attempts per GET, 250 ms retry delay, and at most 2 seconds of server-requested wait. Retryable failures include DNS/connection/timeouts and HTTP 429/500/502/503/504. TLS certificate failures, malformed responses, invalid configuration and ordinary 4xx errors are not retried. A longer `Retry-After` causes an immediate structured failure, permitting stale fallback without violating the requested wait. A valid positive 429/503 `Retry-After` also establishes a client-wide in-memory cooldown, so subsequent calls cannot bypass it; this cooldown is not persisted across processes/restarts. Catalog and timings are separate requests; their bounded attempts can accumulate, so future handlers must keep them out of webhook acknowledgment paths.

Response bodies are stream-limited to 256 KiB by default; oversized bodies are canceled. Safe transport classification reuses the existing diagnostic helper. Unrecognized transport failures use a generic sanitized category and are not retried. No TLS verification bypass, forced address-family change or network configuration workaround is introduced.

After a provider failure, the service rechecks settings and rereads the exact cache entry. Only a previously validated date/context/user/revision match within the permitted stale age can be returned, labeled `expired`/`stale: true`. Yesterday is never substituted for today. Invalid persisted data is not a fallback candidate.

Database failures fail closed with an unavailable result: the service cannot establish the current configuration or claim successful persistence while the database is unavailable. It does not silently return an uncached API success or reuse an old in-memory user configuration. No failed Telegram update is replayed.

## Migration and compatibility

`004_prayer_schedule_api.sql` adds nullable `sunrise_at`/`settings_revision` cache columns, a Sunrise ordering/local-date constraint, and server-owned settings revisions with a change-detection trigger. Existing five-time manual schedules remain unchanged with null Sunrise; no supporting time is invented. API repository writes require Sunrise and a positive settings revision. Existing completion/log/event tables and the five-prayer model are unchanged.

Migrations 003 and 004 were tested only on disposable PostgreSQL 16. Foundation bootstrap remains pinned to 001/002. Do not apply either pending migration to production without approval, backup and a controlled migration transaction. Both migrations are required before using the new repository/service against a deployed database. No live server import or automatic migration was added.

## Tests and live checks

```powershell
npm.cmd test
npm.cmd run test:integration
npm.cmd run workflows:validate
npm.cmd run health
node --env-file=.env scripts/security-check.mjs
```

Deterministic tests mock all provider calls. Isolated PostgreSQL tests exercise persistence, cache reuse across instances, settings revision changes, stale fallback, user isolation, late responses, legacy schedule preservation, migration rollback and idempotent reapplication. These tests do not require outbound internet access.

Optional read-only live check, using **public sample coordinates from the official documentation**, with explicitly selected test method/Asr values:

```powershell
npm.cmd run test:aladhan:live -- --date=2026-12-15 --latitude=51.5194682 --longitude=-0.1360365 --timezone=Asia/Beirut --method=3 --asr=standard
```

Use `--longitude=-...` syntax for negative numeric arguments with Node's argument parser. No user settings are modified and there are no database writes. Method/Asr values here are test selections, not religious recommendations or application defaults. The live check prints only validation status/date/configuration labels and field names, not precise coordinates or raw provider errors.

## Future Telegram integration

Review this phase and obtain separate migration/deployment approval first. Reuse the existing authenticated private-chat router, require/review location/timezone and both calculation choices, and invoke a long-lived service through the existing durable worker. Acknowledge callbacks before network work. Format UTC instants in the returned configured timezone and label the actual calendar date, source/fetch age, stale state or unavailable reason. Keep Sunrise informational and retain only five completion buttons. Track every outgoing message through the existing sender. Do not introduce a second Telegram Trigger, automatic reminders, completion classification or analytics as part of this phase.

Known limitations: custom method/tuning/high-latitude options are not modeled; strict provider schema changes can produce unavailable results; extreme location/timezone combinations that move daytime events outside the requested local date are rejected; persistent distributed deduplication is deferred. Existing intermittent Telegram TLS failures remain an unrelated unresolved reliability issue.
