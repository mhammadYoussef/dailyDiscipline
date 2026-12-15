# DailyDiscipline foundation implementation report

Date: 2026-12-15. Scope: phases 1–4 only. No commits or pushes were made.

This report records the original foundation implementation. The subsequent publication review hardened Git exclusions, moved all local workflow identifiers to deployment-time binding, and added a template-privacy regression test (20 unit tests total). Publication itself is recorded in Git history; statements below about an uncommitted repository describe the original implementation handoff.

Publication review checks: 20 unit tests and 2 integration tests passed; workflow validation, candidate/staged secret scans, and health checks passed. The live smoke recheck encountered request failures, with subsequent attempts reporting Telegram API status 0 (network failure) during metadata lookup. This does not replace the historical successful smoke run below. Restart-persistence verification was deliberately not repeated because the publication task prohibited interrupting running services. No Docker services or Tailscale routes were changed during publication review.

## Repository and deployment outcome

The repository initially had no commits or application implementation. Existing untracked Compose/configuration files were preserved and extended. The running n8n installation contained two inactive Telegram test/draft workflows, with a shared Telegram credential and an existing single-user allowlist. These were inspected, reused where appropriate, backed up privately, and retained.

The foundation app is deployed as a private Compose service. WF-01 was imported and published using verified n8n 3.5.8 Server CLI commands. WF-06 is linked as its error workflow. WF-02–05 are inactive, explicit placeholders. No additional Telegram credential binding or publishing step is currently required. The existing credential remains in n8n; a copy of the token is stored only in ignored `.env` for the application and setup script. An internal HTTP credential was added without changing the existing Telegram credential.

n8n and app were actually restarted to verify persistence. Final health checks passed. PostgreSQL 16 remained running and healthy. Existing database records, Docker volumes, workflows and Telegram credentials were not deleted. Tailscale routes were not modified: HTTPS 443 still proxies to local 3847, while 8443 retains the existing `/webhook` and `/webhook-test` proxies. An external request to the 8443 root returned 404; an unsigned external request to the production webhook returned 403.

## Architecture decisions

- One Telegram Trigger owns the bot webhook; normalization/authorization are generated from the shared JavaScript implementation. The private app repeats authorization, persists and deduplicates updates transactionally, then serializes command routing and Telegram side effects using a durable PostgreSQL inbox and advisory worker lock.
- App role `dd_app` owns the separate `daily_discipline` schema and has no SELECT privilege on n8n credentials. SQL uses parameters. Migrations are additive, versioned, idempotent and transactional.
- Incoming and outgoing message IDs persist independently of progress/settings. Clear modifies message-tracking status only. Telegram deletion uses batches of at most 100, expiration filtering, bounded 429 retries, and isolation of permanent partial failures. A fresh menu is sent after deletion attempts.
- Telegram Trigger revision 1.2 was chosen from the installed package because it validates the webhook secret without discarding pending updates on registration. Newer installed revisions set `drop_pending_updates=true`. Optional legacy ID filters were replaced with application/code authorization that handles callbacks correctly.
- The installed Trigger derives its webhook secret from workflow/node IDs. Bootstrap creates a private random node ID in ignored `.env`; deployment injects it into the runtime workflow. The versioned template does not disclose this secret.
- The app reuses the cached pinned n8n runtime image but overrides its entrypoint to run only the Node app. Host tests ran on Node 24.15.0; the container runtime is Node 26.14.0. This avoids a stalled separate Node-image download, at the cost of inheriting a larger base image. A smaller Node base can be selected later with the documented build argument.

## Implemented behavior

Bot identity verification and repeated-safe metadata setup; English/Arabic descriptions; only implemented slash commands registered (start/menu/help/clear/cancel); Telegram command menu button; tracked welcome via `/start` or explicit setup flag.

Eight real inline menu entries, all with handlers. Main Menu and appropriate habit-creation Back navigation work in automated tests. Settings saves English/Arabic selection persistently. Prayer/habit/goals/progress/streak/report screens explicitly disclose that their modules are not implemented.

Private allowlisted access for both messages and callbacks; callback acknowledgment; callback/input validation; durable update deduplication; persistent incoming/outgoing message tracking; `clear` and `/clear`; expired/inaccessible/deleted-message handling; a fresh menu without a confirmation prompt; sanitized logs; authenticated private ingestion; modular versioned workflow JSON, generation, validation, draft deployment, linked error handling, and health/persistence/security verification scripts.

## Files

Existing files extended: `README.md`, `docker-compose.yml`, `.env.example`. Ignored `.env` was extended with bootstrap-generated settings/secrets; its existing n8n/PostgreSQL settings were retained. Existing `.gitignore` already excluded environment files, dependencies and backups and did not need changes.

Created:

```text
.dockerignore
Dockerfile
package.json
package-lock.json
database/migrations/001_foundation.sql
database/migrations/002_response_receipts.sql
scripts/bootstrap.mjs
scripts/docker.mjs
scripts/inspect-environment.mjs
scripts/setup-telegram.mjs
scripts/generate-workflows.mjs
scripts/validate-workflows.mjs
scripts/deploy-workflows.mjs
scripts/health-check.mjs
scripts/runtime-smoke.mjs
scripts/security-check.mjs
scripts/verify-persistence.mjs
src/config/index.mjs
src/database.mjs
src/server.mjs
src/security/updates.mjs
src/localization/index.mjs
src/utils/time.mjs
src/telegram/api.mjs
src/telegram/handler.mjs
src/telegram/menus/index.mjs
src/telegram/clear-conversation/index.mjs
tests/foundation.test.mjs
tests/integration/database.test.mjs
workflows/telegram-router.json
workflows/prayer-tracker.json
workflows/habit-manager.json
workflows/reminder-engine.json
workflows/analytics.json
workflows/error-handler.json
docs/ARCHITECTURE.md
docs/DEPLOYMENT.md
docs/TROUBLESHOOTING.md
docs/ROADMAP.md
docs/IMPLEMENTATION_REPORT.md
```

Private workflow backups are in ignored `backups/`. The repository still has only untracked files because its original branch had no initial commit; no files were staged, committed or pushed.

## Actual validation results

| Check | Result |
|---|---|
| Automated foundation tests | **19 passed, 0 failed** |
| Real PostgreSQL/private HTTP integration tests | **2 passed, 0 failed**; DB fixtures rolled back |
| Six workflow JSON definitions | Passed graph, chosen version, credential-reference and embedded-token validation |
| Installed node compatibility | Read installed Trigger/HTTP Request/Code/Error Trigger/NoOp implementations; live n8n routing succeeded |
| CLI deployment | Imported all six drafts, then published WF-01 successfully; original drafts retained |
| Repeated bootstrap | Passed; existing credential, role/schema and data retained |
| Live Telegram setup | `getMe` verified, metadata/menu methods succeeded; readback confirmed commands including clear and menu button |
| Live signed pipeline smoke | Simulated signed `/start` reached live n8n → private app → PostgreSQL → real Telegram send |
| Live duplicate protection | Repeated simulated update dispatched once (attempt count remained 1) |
| Live authorization | Signed unauthorized update rejected before persistence |
| Live webhook authenticity | Missing-secret requests returned 403 locally and over public HTTPS |
| Live Telegram deletion | Deleted only the two bot messages created by the smoke test and sent a fresh tracked menu |
| Actual restart persistence | Tracked message IDs and processed update IDs survived n8n and app restarts |
| Final services | n8n health 200; private app health OK, no pending/failed/uncertain updates; PostgreSQL healthy |
| Public exposure | 8443 root 404; no dashboard or database published publicly |
| Tailscale preservation | 443 → 3847 and existing 8443 webhook routes unchanged |
| Configured-secret scan | Passed; no configured secret values in source/workflow/docs outside ignored secret/dependency/backup paths |
| Dependency audit | npm reported 0 vulnerabilities for the app dependency set at installation/audit time |

Automated tests cover routing, all eight menu callbacks, navigation, access rejection, language persistence, tracked IDs, both clear spellings, bulk limits, partial errors, expired IDs, missing IDs, retries, fresh-menu behavior, progress-preservation fixtures, duplicate updates, setup idempotency, network failures, UTC/Beirut date boundaries and workflow validation. Real DB tests exercise uniqueness, foreign keys, checks, settings preservation and role isolation; private HTTP tests verify missing-key, invalid-JSON and invalid-update rejection.

The smoke used **simulated updates**, not messages typed or buttons tapped by a human in Telegram. It did **not** run clear against pre-existing conversation history. Human callback acknowledgment and full visible clear-command behavior remain manual acceptance checks. No claim is made that every Telegram chat message can be deleted, or that future prayer/habit/reminder/analytics features work.

## Security and known limits

Bot tokens, database passwords, encryption keys, the private internal API key and runtime webhook node ID remain outside versioned files and were not printed. Runtime workflow exports/backups contain confidential configuration and must be protected. The app has no host port, uses a non-root user/read-only filesystem, and cannot read n8n credentials through its database role. Existing n8n editor localhost binding and PostgreSQL's lack of published ports were retained.

Telegram generally limits deletion to 48 hours and has additional message-specific restrictions. Untracked history cannot be enumerated by the bot. Transient deletion failures remain tracked for a later attempt; inaccessible/expired IDs are skipped subsequently. Clearing retains settings and progress. Future real prayer/habit tables are deliberately absent; current progress-preservation assertions use fixtures and real user/settings preservation, rather than claiming existing prayer records were exercised.

Telegram sending and PostgreSQL writes are not atomic. Interrupted in-flight updates become `uncertain` rather than being replayed blindly; known duplicates are deduplicated. A send accepted by Telegram just before a DB failure can leave an untracked response. n8n's Telegram Trigger acknowledges ingress before durable downstream processing, so a crash before app ingestion is another documented delivery boundary. Pending work already stored is recovered after restart. Full exact-once delivery is not claimed.

n8n reports PostgreSQL 16 as compatibility-only support. No major upgrade was performed. Full disaster-recovery restore, human Telegram interaction, and future feature modules remain unverified. Backup/restore procedures and these delivery boundaries are documented in DEPLOYMENT/ARCHITECTURE.

## Commands to run now

Deployment, credentials and publication are already completed. For local verification:

```powershell
cd <project-directory>
npm.cmd test
npm.cmd run test:integration
npm.cmd run workflows:validate
npm.cmd run health
```

Optional operational rechecks (these have already passed in this implementation):

```powershell
npm.cmd run test:runtime
npm.cmd run test:persistence
```

The first sends/deletes only its test bot menus; the second restarts n8n/app. Full install/redeploy commands, binding exceptions, rollback and backup/restore instructions are in DEPLOYMENT.md. Do not rerun deployment against a published router without following its explicit unpublish/import/publish procedure.

## Manual acceptance and next phase

In your authorized Telegram private chat: send `/start`, inspect the registered command menu, open every button, verify Habit Tracker → Create New Habit → Back, change Settings language, exchange several messages, then type `clear` and `/clear` separately. Verify deletable tracked messages disappear and a fresh menu appears; language remains saved. Test an unauthorized account/group for no app access. The detailed checklist is in DEPLOYMENT.md.

Stop for foundation review here. Recommended next phase is AlAdhan prayer-schedule caching and five-prayer logging, after agreeing location, calculation method and completion-window policy. Habit creation/reminders/analytics remain deferred as requested.

Official references consulted: [Telegram Bot API](https://core.telegram.org/bots/api#deletemessages), [n8n Server CLI](https://docs.n8n.io/deploy/host-n8n/configure-n8n/use-the-command-line.md), and [AlAdhan API](https://aladhan.com/prayer-times-api). Installed package source and actual execution took precedence over assumptions about node revisions.
