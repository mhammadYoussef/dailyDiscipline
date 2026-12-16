# Deployment and verification

## Phase 5.5 history source — review only

Production is on f05f6b4 with migrations 001–005 and user-confirmed manual acceptance. Phase 5.5 adds uncommitted/undeployed history source and requires no new migration. **Do not rerun the historical initial migration/bootstrap recipes below for this update.** After review and separate release approval, follow [PRAYER_DEPLOYMENT.md](PRAYER_DEPLOYMENT.md) for an app-only update and [PRAYER_HISTORY.md](PRAYER_HISTORY.md) for feature semantics. No new image was built/deployed or workflow published during Phase 5.5. The initial-deployment descriptions below are historical milestones; `--check` stays read-only and `--apply` stays a separately authorized schema mutation.

## Existing environment

Phases 5.1/5.2 are source/test-only. Do not apply `003_prayer_foundation.sql` or `004_prayer_schedule_api.sql` to the running database before explicit approval. Bootstrap is intentionally pinned to migrations 001/002. The isolated prayer/API test command is `npm.cmd run test:prayers:integration`; it creates and cleans up its own internal network and temporary PostgreSQL database. See [DATABASE.md](DATABASE.md) and [ALADHAN.md](ALADHAN.md) for schema, API and future approved deployment requirements. No API-service wiring or production rebuild is required to review Phase 5.2.

Run commands from `<project-directory>` using Node 24.15.0 and Docker Compose. Keep PostgreSQL 16 and existing named volumes. n8n is private at `http://localhost:5678`. The canonical `WEBHOOK_URL` is now explicitly set alongside the original setting. No Tailscale routes need modification: port 443 continues proxying to 3847; port 8443 proxies only `/webhook` and `/webhook-test` to n8n. The app has no host port.

Before setup, set `WEBHOOK_URL` in ignored `.env` to your public HTTPS Funnel origin, for example `https://your-funnel-host.example:8443/`. Its actual hostname, Telegram allowlist, bot username and n8n credential ID are local configuration. Generation produces neutral versioned templates; deployment binds local values in memory. Source-only publication cleanup does not redeploy or restart running services.

```powershell
npm.cmd ci
npm.cmd run bootstrap
npm.cmd run workflows:generate
npm.cmd run workflows:validate
npm.cmd test
docker compose up -d --build app n8n
npm.cmd run test:integration
npm.cmd run telegram:setup
npm.cmd run workflows:deploy
docker compose exec -T n8n n8n publish:workflow --id=ddTelegramRouter01
npm.cmd run health
```

Bootstrap and Telegram metadata setup are safe to repeat. Normal setup does not send another welcome or modify the webhook. `/start` sends a tracked welcome. For one explicit additional tracked welcome:

```powershell
npm.cmd run telegram:setup -- --welcome
```

This queues a welcome through the same worker without inventing a Telegram message ID. It intentionally sends another message each time the explicit flag is supplied.

## Credentials and publication

Bootstrap copies only the existing Telegram bot token to `.env`, preserving the original encrypted n8n credential. Deployment binds its credential ID to WF-01 in memory. A new encrypted n8n HTTP header credential named `DailyDiscipline Internal API` is imported for the private app; existing credentials remain unchanged. Bootstrap removes its temporary plaintext credential import file in a finally block. Ignored workflow backups can include confidential workflow content: protect them as secrets.

No UI binding is needed when bootstrap finds the single existing Telegram credential and existing router allowlist. If ambiguous, set `N8N_TELEGRAM_CREDENTIAL_ID`, `N8N_TELEGRAM_CREDENTIAL_NAME`, and `TELEGRAM_ALLOWED_USER_IDS` in `.env`, then rerun bootstrap/generation. Versioned workflow templates contain no local allowlist or Telegram credential identifiers. Deployment binds these values from ignored .env in memory.

The Server CLI import and publish capabilities were verified using this installation's `--help`. Publication service normally applies CLI changes within 15 seconds; check that the workflow is active and the production webhook is registered. Do not run a second Telegram Trigger in test mode while this bot is published: Telegram has one webhook per bot.

For an update to a published router, explicitly unpublish first. This prevents importing drafts from silently replacing working published behavior:

```powershell
docker compose exec -T n8n n8n unpublish:workflow --id=ddTelegramRouter01
npm.cmd run workflows:generate
npm.cmd run workflows:validate
npm.cmd test
docker compose up -d --build app
npm.cmd run workflows:deploy
docker compose exec -T n8n n8n publish:workflow --id=ddTelegramRouter01
```

Do not publish the old test/draft router simultaneously. No existing workflow is deleted by deployment. There is no automatic n8n/PostgreSQL major-version upgrade.

## Manual Telegram acceptance checks

1. From the allowlisted account's private chat, send `/start`. Verify welcome and all eight inline buttons. Verify Telegram's command menu contains start/menu/help/clear/cancel.
2. Open each feature. It must disclose that tracking is not implemented yet. Use Main Menu. Open Habit Tracker → Create New Habit → Back. Confirm it returns to Habit Tracker.
3. Open Settings → العربية; verify Arabic labels and subsequent menus. Switch back to English. Restart the app and verify the saved language.
4. Exchange several messages and open several menus. Type `clear`. Tracked deletable messages, including that command, should disappear and one fresh main menu should appear. Repeat with `/clear`.
5. Open a menu, restart n8n (`docker compose restart n8n`), and use `/clear`. Message tracking lives in PostgreSQL and must survive this restart. App restart can also be tested (`docker compose restart app`).
6. Verify Settings language remains saved after clear. No prayer/habit records exist in this phase; database integration tests confirm clearing does not remove users/settings and cannot access n8n tables.
7. Test another account or a group: it must receive no app response and no access to menus. Callback senders are checked independently from message authors.
8. Confirm unrelated history predating tracking and messages beyond Telegram's deletion window may remain. The Bot API cannot clear an entire arbitrary chat history.

Automated tests mock Telegram. Database integration uses real PostgreSQL with rolled-back fixtures. Automated signed webhook smoke tests, if run, inject simulated updates and are not human Telegram interaction tests. Record the distinction in the implementation report.

Optional live pipeline smoke after publication:

```powershell
npm.cmd run test:runtime
```

This sends real bot menus, submits simulated signed `/start` updates through local n8n, checks deduplication and unauthorized rejection, deletes only the two bot messages it just created, and leaves one fresh tracked menu. It does not issue a clear against your existing conversation. It requires the private deployment node ID in `.env`. A full human callback/clear test still follows the checklist above.

Explicit restart-persistence verification (restarts only n8n/app, preserving PostgreSQL and Tailscale):

```powershell
npm.cmd run test:persistence
```

## Backups and restore

Workflow JSON in Git does not back up the database or credentials. Keep `.env` (especially n8n's encryption key) separately encrypted. Never commit it. Use a PostgreSQL custom archive for all schemas so n8n and application state are consistent:

```powershell
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f /tmp/daily-discipline.dump'
docker compose cp postgres:/tmp/daily-discipline.dump backups/daily-discipline.dump
```

Use a dated filename for each backup. Copy it to protected off-host storage. The app role password can be recreated from protected `.env`; `pg_dump` does not include roles. Also securely back up the `n8n_data` volume if used for local binary data/configuration. Do not use `docker compose down -v`.

Restore first to an **empty separate test database**, on PostgreSQL 16, after recreating `dd_app` securely (bootstrap's role-creation step). Copy the archive into the container and use `pg_restore --no-owner --no-acl` as an administrator into that test database. Reassign the `daily_discipline` schema and its tables to `dd_app` and validate app-role access. For a production disaster restore, stop writers, take a current backup, restore only after explicitly approving which existing database is being replaced, preserve the original n8n encryption key, and recheck credentials/webhooks. These restore steps are documented but have not been disaster-recovery tested in this task. Never run destructive restore flags against the live database as a routine deployment action.

To revert application code, unpublish WF-01 and stop only the app service. Preserve its schema and volumes. Existing workflow exports are in ignored `backups/`; inspect and import the selected backup deliberately. Re-publishing an old Telegram workflow changes the bot webhook, so only one router should be published.
