# Prayer deployment and recovery runbook

## Current release and dependency policy (2026-12-17)

Phase 5.5 commit `74b208ab58046c2583377b4926cf01f411be50d6` was deployed as an application-only release. Production remains on migrations 001–005. The existing router already forwards authorized raw updates; no workflow publication, credential binding, route change or database migration was needed. Only the app container was recreated. The dated initial-rollout instructions below are historical and must not be rerun for this update.

The independent Codex Usage API is **not a DailyDiscipline runtime dependency**. Its pre-existing unavailability is a recorded release warning, rather than an automatic deployment blocker. Record authenticated local/public health before and after release. Preserve its existing service configuration, authentication and HTTPS 443 Funnel route. If a release introduces a new outage or worsens its recorded status, stop and investigate; this exception does not excuse shared-infrastructure failures.

Mandatory release gates remain PostgreSQL, n8n and app health; application/schema compatibility; Telegram identity, webhook integrity and authenticity; public HTTPS 8443 webhook availability and dashboard isolation; protected database backup with isolated restoration verification; data preservation; unchanged shared Funnel configuration; and a verified previous app image for rollback. An unavailable mandatory dependency blocks deployment. Do not replay failed Telegram updates or use personal prayer history for synthetic tests.

For this release, the existing protected archive's SHA-256 matched and all 11 application/credential/workflow table fingerprints still matched its verified isolated restoration, so it was reused. All 11 fingerprints, migrations and the three existing failed updates remained unchanged after deployment. Read-only previews of the deployed controller passed in English and Arabic; completion, correction, undo, restoration, authorization and clear behavior are verified with isolated synthetic PostgreSQL tests. Human Telegram acceptance of Phase 5.5 remains pending.

Rollback uses the preserved image `dailydiscipline-app:rollback-pre-history55-74b208a` through an ignored Compose override, recreating only `app` with `--no-build --no-deps`. Leave the database and workflows intact; database restoration is an incident recovery measure, not routine application rollback. Archive paths, checksums, data fingerprints, override and release evidence are retained privately under ignored `.local/` and `backups/` directories. Protect a separate off-host copy before relying on this laptop for disaster recovery.

The Usage API was recovered with an absolute-path supervisor, metadata-only exit diagnostics, task event history, an existing logon trigger, three one-minute restart attempts, battery-compatible task settings and single-instance guards. Its historical termination cause is not established: prior task history was disabled and no captured Node exit evidence proves a crash or battery-triggered stop. Continued observation, including normal sleep/wake and battery use, is required. Neither recurring Usage reliability nor the separate intermittent Telegram TLS timeout is claimed resolved.

## Phase 5.5 review checkpoint

The initial rollout below has completed: production is on `f05f6b4` with migrations 001–005 and user-confirmed manual acceptance. Phase 5.5 history is source-only, awaiting review. It needs no new migration, credential binding, trigger or route change. After separate release approval, preserve the current image/backup and deploy only the updated app; validate the [history checklist](PRAYER_HISTORY.md). Do not repeat the historical initial migration procedure below for this update.

**Preparation only. No production migration, image deployment, restart, workflow publication or restoration was performed during phases 5.3/5.4. Every mutating command below requires the owner's explicit deployment approval.**

## Pre-deployment review

1. Review phases 5.3/5.4 and approve the complete source version plus migrations **003, 004 and 005** together. Current production baseline is 001/002; bootstrap stays pinned there. Do not run the README's original foundation setup as a prayer deployment recipe.
2. Run the unit/integration/workflow/secret checks listed in [PRAYER_TELEGRAM.md](PRAYER_TELEGRAM.md). Isolated tests apply all migrations, roll back failed 003/004/005 DDL, reapply populated migrations, enforce RLS, reconstruct repositories/controllers, and exercise mocked Telegram/AlAdhan end to end. Never point these tests at production.
3. Check production read-only:

   ```powershell
   node scripts/prayer-deployment.mjs --check
   npm.cmd run health
   docker compose ps
   git status --short --branch
   ```

   Expect PostgreSQL 16, versions 001/002 and zero prayer tables before initial deployment. Preserve the two existing failed Telegram updates; do not replay them. Record any additional pending/failed/uncertain counts before maintenance.
4. Save the current app image identity privately for rollback. Protect ignored `.env` and the unchanged n8n encryption key separately; SQL archives do not back up roles/passwords. Reserve a short maintenance window and avoid sending updates during image replacement: n8n's existing finite forwarding retries are not an unlimited downtime queue. Do not change retry policies to mask this limitation.

## Backup and transaction — future approved execution only

The prepared runner is read-only with no arguments or `--check`. It invokes only local Compose commands and prints schema metadata, not user records or credentials. The following **mutates production** and has not been executed:

```powershell
node scripts/prayer-deployment.mjs --apply
```

The apply path:

1. Checks the foundation baseline and PostgreSQL major version.
2. Creates an all-schema custom-format `pg_dump` in a uniquely named `/tmp/prayer-predeploy-<timestamp>.dump` inside PostgreSQL, lists it with `pg_restore --list`, copies it to ignored `backups/`, and checks the copied archive header/size. A failed backup/check aborts before DDL. Keep the archive in both locations and copy it to protected off-host storage. Archive listing is **not a full restore test**; rehearse a restore to a separate empty database before authorizing a production rollout.
3. Applies all three migration files inside one transaction, using the existing migration advisory lock and `SET LOCAL ROLE dd_app`. Unexpected migration versions are rejected. SQL is piped on stdin, not assembled from credentials. Any SQL error aborts the transaction.
4. Verifies five prayer tables, forced RLS on all five and the final migration marker. A post-check failure requires investigation; it does not run destructive rollback SQL.

Migration 003 creates settings, schedules, completion records and audit events; 004 adds Sunrise and settings revisions; 005 adds private UI draft/context state and explicit-Asr confirmation. The changes are additive and preserve foundation/legacy records. No n8n table, role password, PostgreSQL major version or Docker volume is replaced.

## Application deployment — separate approved step

First preserve the previous running image, for example:

```powershell
$priorAppImage = docker compose images -q app
docker image tag $priorAppImage dailydiscipline-app:pre-prayer-approved-backup
```

After successful migration, in the approved maintenance window:

```powershell
docker compose up -d --build --no-deps app
npm.cmd run health
node scripts/prayer-deployment.mjs --check
```

Do not restart n8n, PostgreSQL or Tailscale. The source checks migration markers before claiming updates. Verify the app is healthy and its deployment image/source matches the reviewed version. The existing workflow passes raw updates and already allows all authorized private messages/callbacks, so no new trigger, credential binding or webhook route is needed. The regenerated versioned router embeds the extended normalization grammar; importing/publishing it is a separate optional controlled workflow deployment, not a prerequisite for the raw-update pass-through. Do not run workflow unpublish/republication casually.

## Manual Telegram acceptance after approval/deployment

1. `/start` → Prayer Tracker. Configure label, numeric coordinates or attached location, timezone, provider method and explicit Asr choice. Check Back, Cancel, Edit, Save and saved values after reopening. Reject bad coordinates, timezone and incomplete choices.
2. Verify real calculated times against the exact configured AlAdhan context. Check the displayed date/zone/location, five prayer buttons, supporting Sunrise and 0/5 denominator. Refresh should reuse a valid schedule cache.
3. Record each prayer; verify 20/40/60/80/100 percent progress. Check actual time remains unknown and report time exists. Test repeated presses, undo, restoration, correction with an explicit offset, unknown reset and rejected future time. Reopen an old menu: it must not overwrite newer data.
4. Switch English/Arabic in the existing Settings menu and reopen Prayer Tracker. Verify prompts, prayer names, status messages and navigation.
5. In an isolated/staging deployment, simulate provider failure (dependency injection/test harness), verify labeled exact stale cache or unavailable times and continued recording. Do not alter production DNS/TLS/network policies to manufacture an outage.
6. Type `clear`, then `/clear`; verify tracked deletable messages disappear and a new main menu appears. Reopen prayers and confirm settings and records remain. Telegram may retain expired/untracked messages.
7. Verify a non-allowlisted account/group has no access. Confirm the webhook remains registered as before and no second Telegram Trigger exists.
8. Check existing failed counts remain unchanged and do not replay failed updates. Any restart-persistence exercise requires separate approval; persistent database/reconstructed-instance tests already cover this without production restarts.

Real client acceptance remains pending. The optional signed foundation smoke test is a simulated-update pipeline check, not proof of new prayer-client behavior.

## Rollback and recovery

- If migration SQL fails, its transaction rolls back; the old application can continue. Inspect metadata read-only and retain the pre-deployment backup before retrying.
- If the new app fails after migration, restore the saved **application image**, leaving all additive prayer tables, settings and records intact. After approval, use a temporary ignored Compose override setting the app image to `dailydiscipline-app:pre-prayer-approved-backup`, and run `docker compose -f docker-compose.yml -f .local/prayer-rollback.yml up -d --no-build --no-deps app`. Preserve all existing Compose service settings. Verify health and the existing menu/clear functionality. No migration downgrade, table deletion or workflow rollback is required for this application-only rollback.
- If a workflow was separately changed, restore only the approved workflow backup under the normal publication procedure; never publish a second Telegram Trigger.
- Treat destructive DB recovery as a separate incident requiring explicit approval. Restore the archive **first to a separate empty PostgreSQL 16 database**; recreate roles securely, restore ownership/ACLs appropriately, verify n8n encryption-key compatibility, schema counts, RLS and app tests. Preserve the current live DB and any prayer records created since backup. Do not use `pg_restore --clean`, drop tables/volumes, or overwrite production as a routine rollback.
- The backup/apply runner's mutating Docker path and full disaster restore have not been exercised against production. Isolated migration SQL and default read-only verification have been tested. Keep this distinction in deployment approval.
