# Troubleshooting

- PowerShell blocks `npm.ps1`: use `npm.cmd`; no execution-policy change is required.
- Docker access denied: run the operation with an approved Docker-capable session. Do not print `docker compose config` or full container environments: these include secrets.
- Missing bot token, allowlist or internal key: run bootstrap, inspect variable **names** privately, regenerate workflows and recreate app. Never paste `.env` or decrypted exports into chat/logs.
- App unhealthy: check `docker compose ps` and sanitized app logs. Verify schema migration and `dd_app` password. The app uses PostgreSQL role `dd_app`; changing an existing `.env` password does not rotate an existing database role. Rotate it deliberately and update the app together.
- n8n receives no updates: verify only WF-01 is published, `WEBHOOK_URL` is HTTPS port 8443, and Funnel still maps the webhook path. A test-mode trigger can overwrite the production bot webhook. Publish again only after resolving the competing trigger.
- Buttons spin: check the private app health and n8n HTTP credential binding. Callback acknowledgment is attempted immediately after durable ingestion; an expired callback ID is ignored safely.
- Failed or uncertain updates: `npm.cmd run health` reports counts; app logs only stable error codes. Pending work is recovered automatically. Failed/uncertain work is not blindly replayed, because a prior Telegram send may have succeeded. Send `/start` again. Review a specific stored normalized update privately before any operator retry.
- Some messages remain after clear: untracked/old/service/dice/inaccessible messages may be undeletable. Transient failures remain tracked for another clear attempt. Telegram may refuse messages outside its normal 48-hour window. Clear never resets progress.
- PostgreSQL 16 warning: this n8n reports compatibility-only support for 16. No major upgrade was made. Plan and approve any upgrade with a tested backup/restore procedure.
- Deployment refuses a published router: explicitly unpublish that bot's current router, then deploy and publish. The refusal protects the existing running webhook.
