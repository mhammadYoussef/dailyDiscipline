# Foundation architecture

## Phase 5.5 history source

The accepted deployed baseline is f05f6b4 with migrations 001–005. History source now layers UTC calendar arithmetic, read-only saved-schedule selection and date-bound UI state onto the same controller/repositories. Mutation transactions validate both current profile context and immutable historical record timezones. No new service, migration, trigger or transport policy is introduced. See [PRAYER_HISTORY.md](PRAYER_HISTORY.md); earlier source-only status statements below are historical milestones.

## Current feature source: phases 5.3/5.4

The private server now wires a retained bilingual prayer UI into the same Handler/worker. One provider instance and per-user retained schedule services reuse existing cache/coalescing/cooldown behavior. Forced-RLS migration 005 persists wizard drafts, explicit Asr confirmation, and token/date/configuration/record-revision context. A guarded interface repository applies callback mutations and consumes the token atomically. The app refuses to claim updates if migrations 003–005 are absent. No automatic migration, extra trigger, webhook change or production rollout occurred. See [PRAYER_TELEGRAM.md](PRAYER_TELEGRAM.md) and [PRAYER_DEPLOYMENT.md](PRAYER_DEPLOYMENT.md); earlier phase sections below describe milestone history.

## Repository assessment

The initial Git branch had no commits. `.env.example`, `.gitignore`, an empty README and `docker-compose.yml` were untracked. The database/docs/workflows directories contained no implementation. Docker had n8n 3.5.8 and healthy PostgreSQL 16 Alpine. Two inactive n8n workflows existed only in the database: a Telegram connectivity test and a draft menu router. Their Telegram credential and existing single-user allowlist were reused. Existing workflows were backed up and retained.

## Execution path

Telegram → **one n8n Telegram Trigger** → Normalize and Authorize → internal authenticated HTTP ingestion → PostgreSQL unique update ID → durable pending queue → serialized command/callback router → feature screen or clear handler → Telegram response → persist returned message ID.

The n8n workflow performs normalization and authorization using the same generated function as the application. The app repeats these checks before storage. Deduplication and side effects live in ordinary JavaScript with real PostgreSQL transactions, rather than n8n static workflow data. A single worker holds a PostgreSQL advisory lock, preventing competing workers and interleaved clear/response operations. The pending queue survives app and n8n restarts. Authorization requires allowlisted sender ID, matching private chat ID, valid message/update shape, and a recognized callback format. Unknown actions get a safe menu response.

The n8n Telegram Trigger validates `X-Telegram-Bot-Api-Secret-Token`. Revision **1.2** is intentionally used: source inspection of the installed 3.5.8 distribution confirmed 1.3+ sets `drop_pending_updates=true` on registration. Revision 1.2 still validates secrets; its optional ID filters mishandle callbacks, so authorization is implemented in Code and the backend instead. HTTP Request 4.2, Code 2, Error Trigger 1 and NoOp 1 are supported by this installation. Validation checks the generated graph and selected node versions, and deployment verifies the exact installed n8n version; it is not a substitute for runtime execution testing after future upgrades.

Installed n8n derives the Telegram secret from workflow ID and node ID. A predictable versioned node ID would expose this secret. Bootstrap therefore persists a cryptographically random `DD_TELEGRAM_TRIGGER_NODE_ID` only in ignored `.env`; deployment injects it into the imported workflow in memory and removes the temporary import file. The versioned template contains only a placeholder node ID. Treat runtime workflow exports and backups as confidential. Do not rotate this value without deliberately republishing/re-registering the webhook.

The additional Node service has no published ports. n8n reaches it over the existing Compose network using an encrypted `httpHeaderAuth` credential. The app runs as an unprivileged user with a read-only root filesystem, dropped capabilities and no new privileges. One runtime dependency (`pg`) is locked. It does not mount the Docker socket.

The app image reuses the already cached, pinned n8n 3.5.8 base image's Node runtime (Node 26.14.0 on this installation) and explicitly replaces its entrypoint; it runs only `src/server.mjs`, not another n8n instance. Host development/tests use Node 24.15.0. This avoids a second large runtime download in this environment. It inherits the larger n8n base; `docker compose build --build-arg NODE_RUNTIME_IMAGE=node:24.15.0-alpine app` can switch to a smaller dedicated Node base later, with integration checks. Dependencies still install reproducibly via `npm ci` and the lockfile.

## Storage and migrations

Application tables are in `daily_discipline`, owned by login role `dd_app`. This role does not receive access to n8n's public-schema tables. A versioned migration creates users, settings, message tracking, update inbox and migration history. Foreign keys, check constraints, unique keys and indexes enforce integrity. Setup runs under a transaction and advisory migration lock. App SQL uses bound parameters. Administrative bootstrap escapes its generated role password literal; no Telegram input is interpolated into SQL.

UTC `timestamptz` stores timestamps. Locale preferences survive clearing. Beirut calendar dates use `Intl.DateTimeFormat` with the IANA `Asia/Beirut` zone, including daylight saving rules from the runtime's timezone database. Phase 5.1 adds a pending prayer migration with explicit local dates and separate actual/reporting instants; habit storage remains deferred.

## Clear conversation

Accepted incoming messages, callback-origin bot message IDs, and every response sent through `Handler.send` are tracked persistently. `clear` and `/clear` are selected before feature screens. Incoming clear commands are persisted before queue processing, so the command itself is included. Clear marks IDs older than 48 hours expired, then calls `deleteMessages` in batches of up to 100. Telegram silently skips missing IDs. A permanent bulk 400 is split recursively to isolate inaccessible messages. Permanent singleton errors are recorded and not retried on each clear. Transient/network/rate-limit failures leave IDs tracked. Rate-limit waits and retries are bounded. Deletion failures do not prevent a fresh welcome/menu attempt. Clear changes only message-tracking statuses; it never deletes users, settings or application progress.

External deletion and database writes cannot form one atomic transaction. A successful Telegram send followed by a DB failure may leave one untracked message. Likewise, a crash between send acceptance and recording completion creates an uncertain update. The worker marks interrupted processing `uncertain` on restart and does **not** replay it automatically. Telegram does not provide an idempotency key for sending; claiming exact-once end-to-end delivery would be inaccurate. Known duplicate update IDs are never dispatched again. Network/5xx sends are not retried automatically; only explicit 429 rejection permits bounded retry. Failed/uncertain work is visible in health counts and sanitized logs. A new `/start` recovers the interface.

Telegram's Trigger acknowledges the webhook before downstream durable ingestion. An n8n failure before DB insertion can lose that update. HTTP ingestion uses bounded n8n retries; pending work already inserted survives downtime. This is a documented boundary of the mandated Telegram Trigger architecture, not a guaranteed Telegram delivery queue. There are no scheduled reminders or catch-up notifications in this foundation.

Future notifications must also use the shared send-and-track path. Messages from old workflows, manual API calls, or before installation are not discoverable as arbitrary chat history by the Bot API. The general 48-hour deletion rule and other Telegram restrictions apply (including special dice/service-message cases).

## Modular workflows

- WF-01: active foundation router after publication.
- WF-02/03/04/05: explicit inert placeholders for prayers, habits, reminders, analytics. They do not pretend to implement future features.
- WF-06: sanitized execution-error event forwarded to app logs. Referenced by WF-01, without a recursive error handler.

Settings supports language selection; all other feature screens disclose their implementation status. Multi-step habit conversation state and application tracking tables will be added in later reviewed phases.

## Phase 5.1 — database-only prayer foundation

The new `PrayerRepository` is an unconnected library: the server, Telegram routing and workflow JSON do not import it. It supports prayer settings, context-keyed schedule caching, completion, correction, undo/restoration and historical retrieval. All four new tables have forced user-scoped RLS. Complete/correct/undo operations and their append-only audit events share one transaction; active duplicates are no-ops and revision checks protect corrections from stale callers.

Actual completion time can be unknown, while reporting time is always server-owned. Explicit prayer dates support after-midnight reporting without reassigning the prayer day. Unrecorded prayers remain unrecorded; no missed/on-time/late inference, reminders or analytics are present.

Migration 003 is tested only in disposable PostgreSQL 16. Foundation bootstrap is pinned to 001/002 so it cannot apply pending feature migrations automatically. Production approval and deliberate migration/deployment are still required. See [database model and repository contract](DATABASE.md).

## Phase 5.2 — provider and cache library

`PrayerScheduleService` reads a settings/revision snapshot, checks an exact persisted cache key, validates cached data, and only then calls `AladhanClient` on a miss/expiry. The client validates current catalog method support and all returned date/location/timezone/calculation metadata, offsets and six ordered instants. Settings revisions invalidate prior results without deletion, and a transactional write guard rejects responses from older settings. Sunrise is supporting schedule data; completion tracking still has five prayers.

Results explicitly distinguish fresh, cached, expired/stale and unavailable. Offline fallback is exact-match and age-bounded, while database uncertainty fails closed. Concurrent loads are coalesced within a retained service instance. The libraries are not imported by the production server or workflow router. Migration 004, like 003, remains unapproved for production. See [ALADHAN.md](ALADHAN.md) for policies, API contract and future Telegram requirements.
