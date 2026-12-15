DailyDiscipline — Telegram Prayer & Habit Tracker
================================================

Code-first foundation (phases 1–4). The interactive Telegram interface, English/Arabic settings, persistent message tracking, clear-conversation handler, update deduplication and n8n deployment tooling are implemented. Telegram prayer recording, habit CRUD, reminders and analytics are explicitly **not implemented**.

Phase 5.1 adds a **database-only prayer foundation**: settings, schedule-cache storage, completion/correction/undo repositories and isolated database tests. Phase 5.2 adds an AlAdhan client and cache-first schedule service as unconnected backend libraries. Migrations 003/004 are not applied to production; the running Telegram app has no prayer/API integration yet. See [database documentation](docs/DATABASE.md) and [AlAdhan architecture and testing](docs/ALADHAN.md).

The existing n8n/PostgreSQL Compose services and volumes are reused. One private Node service runs tested application code; only n8n owns the Telegram webhook. No paid APIs are required.

Quick start from PowerShell (use `npm.cmd` if execution policy blocks `npm.ps1`):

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

Bootstrap backs up workflows into ignored `backups/`, copies the existing Telegram token into ignored `.env` without logging it, and adds a dedicated PostgreSQL role/schema and an n8n internal HTTP header credential. Review `.env` privately. It never changes the webhook. It reuses the unambiguous allowlist from the existing router, or requires `TELEGRAM_ALLOWED_USER_IDS` explicitly.

For a new installation, configure the existing PostgreSQL/n8n variables and bind an existing Telegram credential before bootstrap. Never replace `N8N_ENCRYPTION_KEY` on an existing installation.

Set `WEBHOOK_URL` in ignored `.env` to your actual public HTTPS Funnel origin (including port and trailing slash). The committed workflow JSON contains neutral templates: deployment injects the local allowlist, bot username and credential reference from `.env` in memory. Generating workflows never writes those personal identifiers into the repository. Keep backups and runtime exports private.

Deployment imports drafts, preserves other workflows and credentials, and refuses to import while any workflow using this bot credential is published. The command above publishes only the foundation router. WF-06 is the router's error workflow; WF-02–05 remain inert placeholders. See [deployment](docs/DEPLOYMENT.md) for upgrades, rollback, backups and manual Telegram verification, [architecture](docs/ARCHITECTURE.md) for processing guarantees, and [actual validation results](docs/IMPLEMENTATION_REPORT.md).

Send `/start` in your authorized private chat. All eight buttons respond; Settings changes language persistently. Send `clear` or `/clear` to delete tracked messages that Telegram permits deleting and open a fresh menu. Progress/settings are retained. Messages predating tracking or outside Telegram's deletion window cannot be removed by this feature.

Run `npm.cmd run test:prayers:integration` for the disposable PostgreSQL 16 prayer/API suite. `npm.cmd run test:integration` includes it alongside the existing foundation integration tests. No production service restart is needed. Bootstrap deliberately remains limited to migrations 001/002; do not apply 003/004 to production before explicit approval.
