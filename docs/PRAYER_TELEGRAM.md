# Prayer interface — phases 5.3 and 5.4

Source-only implementation on `feat/prayer-tracker`. Production still runs the foundation image and migrations 001/002. Do not rebuild/deploy the app or apply migrations 003–005 until explicitly approved. Phase 5.2 was committed/pushed as `9f6a3a1a5f49b6262271a6c7798b0ff2f22e0ea5`.

## Architecture

The existing single n8n Telegram Trigger forwards authorized raw message/callback updates to the private application. The normalized payload now retains bounded text, coordinates from Telegram location messages, and strictly validated prayer callback data. Authorization is still enforced independently by the application. No webhook route, credential binding, Telegram timeout/retry policy, or public service changed.

`Handler` acknowledges callbacks during receipt, persists/deduplicates updates, and delegates prayer actions to a retained `PrayerInterface`. One retained `AladhanClient` serves the catalog/cooldown and one retained `PrayerScheduleService` per authorized user serves the PostgreSQL cache/coalescing. Network calls stay outside database transactions. The existing single-worker advisory lock serializes UI rendering. Multiple independent workers are not supported by the foundation.

Telegram contracts were checked against the official [editMessageText](https://core.telegram.org/bots/api#editmessagetext), [answerCallbackQuery](https://core.telegram.org/bots/api#answercallbackquery), and [Location](https://core.telegram.org/bots/api#location) documentation. Existing client attachments supply location messages; inline keyboards remain the navigation mechanism.

`PrayerInterfaceRepository` extends the reviewed repository without changing its completion/history API. Migration 005 adds `prayer_interface_states`: one user-owned row, optional bounded JSON draft/view, explicit-Asr confirmed configuration revision, update timestamp, FK and forced RLS. Transactions use the existing transaction-local user context. The app checks migrations 003/004/005 before claiming any pending updates and never auto-migrates.

## Configuration experience

Opening Prayer Tracker starts configuration if location label, coordinates, method or explicit Asr confirmation is missing. Existing backend `standard` defaults are **not** accepted as a UI user's choice: the wizard requires a deliberate Standard/Hanafi selection before Save. Asia/Beirut is the existing timezone suggestion; the user types a valid IANA zone during the wizard. No coordinates, method or Asr choice is guessed.

Steps: location label → latitude/longitude → timezone → calculation method → Asr method → review/save. Attach a Telegram location using the client's attachment/location menu, or type numeric `latitude, longitude`. No second trigger, browser geolocation, address lookup or automatic IP location is introduced. Location attachment availability depends on the Telegram client; numeric coordinates work on every client. Live-location edits are not subscribed to or processed.

Methods come from the validated AlAdhan catalog, paginated six per page; method 99 is excluded because custom parameters are unsupported. Authority names remain provider-supplied text; prompts and explanations are English/Arabic. Standard/Hanafi shadow factors are explained without recommending either choice. Catalog failure offers Retry and never selects a method automatically.

Back revisits the previous step; Edit restarts the draft for replacement values. Values are displayed on final review. Save validates the method again and saves the complete draft atomically with confirmation. Cancel, `/cancel`, `/start`, `/menu`, Main Menu and Clear discard the draft without changing saved prayer settings. Calculation-relevant edits invalidate the API cache through migration 004 revisions; an old wizard cannot overwrite a newer configuration. Unsaved drafts remain available across sessions/app instances for 30 minutes.

## Today and completion semantics

The view shows the configured local date/zone/location, all five calculated prayer times, completion states, count out of five, percentage in 20-point steps, visual bar and supporting Sunrise. Sunrise never creates a completion button or changes the denominator. Fresh/cache/stale/unavailable schedule states are labeled. Refresh reuses a valid cache; it is not an unconditional provider refetch.

Each prayer opens a detail view with its exact date, record status, actual completion time and immutable first-report time. Record completed writes `completed_at=NULL`: it confirms performance without asserting when it happened. The database owns reporting timestamps. Undo retains the row/audit trail; Restore retains its previous actual time; Correct accepts an ISO timestamp with explicit offset or `unknown` / `غير معروف`. Future actual times and ambiguous HH:mm inputs are rejected. Corrections keep the selected prayer date and original report time. No missed/late/on-time inference is added.

Current scope exposes today's date only. Historical storage remains available through the repository, but historical Telegram date selection is not implemented. Midnight invalidates yesterday's controls instead of silently moving a record to another date. A provider failure does not prevent recording for the displayed, validated local date and confirmed user context. Database failure does prevent mutation.

## Stale actions, duplicate protection and messages

Callback data contains a random generation token plus an allowlisted operation/prayer; date, settings revision and record revision come only from persisted server state. Every new view replaces its token. Detail operations lock the state row, validate token/expiry/date/configuration and lock/check the record revision; mutation and token consumption commit together. Concurrent/repeated clicks cannot undo a restoration or overwrite a later correction. Global update-ID deduplication remains unchanged.

Callbacks are acknowledged before provider work. Menus normally use `editMessageText`. “Message is not modified” succeeds; definitive 400/403 rejection permits one tracked `sendMessage` fallback. Ambiguous network/5xx/rate-limit failure does not trigger an extra send. A DB mutation can succeed before Telegram display fails; reopening Prayer Tracker reads the committed record. No automatic failed-update replay was added.

New messages use the existing tracking function; edited IDs were already tracked on ingestion. `clear` and `/clear` invalidate UI state, delete only tracked Telegram messages within supported limits and send the foundation menu. Saved settings, configuration confirmation, schedules, completions and audit events remain intact. Old clear-invalidated buttons cannot mutate records.

## Security and privacy

- Allowlisted private user/chat validation applies before ingestion and acknowledgment; the handler also checks persisted user/chat identity.
- Callback grammar is bounded to Telegram's 64-byte limit. Input is validated and every data query is parameterized.
- Prayer settings, schedules, logs, audit and interface state use forced RLS and transaction-local identity. Shared backend role access remains a privileged trust boundary.
- Precise coordinates and wizard inputs are personal data in PostgreSQL/backups. No raw SQL/provider/network errors or input values are logged as errors; Telegram intentionally displays the user's own settings in the authorized private chat.
- Completed update payloads are erased by the existing worker; failed updates may retain private input for diagnosis. Do not publish runtime payloads, DB archives or exports.

## Validation and limitations

Run `npm.cmd test`, `npm.cmd run test:integration`, `npm.cmd run workflows:validate`, `node --env-file=.env scripts/security-check.mjs`, `node scripts/prayer-deployment.mjs --check`, and `npm.cmd run health`. Integration creates an internal disposable PostgreSQL 16 environment; Telegram and AlAdhan are mocked there. See [the deployment runbook](PRAYER_DEPLOYMENT.md) for approval gates and manual acceptance.

No new prayer UI has been exercised in a real Telegram client or deployed through the live webhook. Existing live foundation health/integration checks do not prove the new UI works on a deployed client. No production restart-persistence test was run; reconstructed repository/controller instances against PostgreSQL test persisted state instead. Known intermittent Telegram TLS timeouts remain unresolved. Provider custom methods/tuning/high-latitude configuration, historical Telegram entry, reminders and advanced analytics are outside this phase.
