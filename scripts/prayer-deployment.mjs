// Read-only by default. --apply is a future, explicitly approved deployment step.
import { readFileSync, mkdirSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { docker } from './docker.mjs';
export const prayerMigrations=['003_prayer_foundation.sql','004_prayer_schedule_api.sql','005_prayer_interface.sql'];
export function migrationSQL(){
  return `BEGIN; SELECT pg_advisory_xact_lock(817346002); SET LOCAL ROLE dd_app;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM daily_discipline.schema_migrations WHERE version NOT IN ('001_foundation','002_response_receipts','003_prayer_foundation','004_prayer_schedule_api','005_prayer_interface'))
 OR (SELECT count(*) FROM daily_discipline.schema_migrations WHERE version IN ('001_foundation','002_response_receipts'))<>2 THEN
 RAISE EXCEPTION 'Unexpected foundation migration baseline'; END IF;
END $$;
${prayerMigrations.map(file=>readFileSync(new URL(`../database/migrations/${file}`,import.meta.url),'utf8')).join('\n')}
COMMIT;`;
}
function psql(sql){return docker(['compose','exec','-T','postgres','sh','-c','exec psql -X -v ON_ERROR_STOP=1 -At -U "$POSTGRES_USER" -d "$POSTGRES_DB"'],sql);}
export function inspectPrayerSchema(){
  const raw=psql(`SELECT json_build_object('postgresMajor',current_setting('server_version_num')::int/10000,'versions',(SELECT json_agg(version ORDER BY version) FROM daily_discipline.schema_migrations),
  'prayerTables',(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='daily_discipline' AND c.relname IN ('prayer_settings','prayer_schedules','prayer_logs','prayer_log_events','prayer_interface_states')),
  'forcedRlsTables',(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='daily_discipline' AND c.relname IN ('prayer_settings','prayer_schedules','prayer_logs','prayer_log_events','prayer_interface_states') AND c.relrowsecurity AND c.relforcerowsecurity));`);
  return JSON.parse(raw.trim());
}
export async function main(args=process.argv.slice(2)){
  if(args.length>1||args.some(arg=>!['--check','--apply'].includes(arg)))throw new Error('Use --check or --apply after explicit deployment approval');
  if(args[0]!=='--apply'){console.log(JSON.stringify(inspectPrayerSchema()));return;}
  const before=inspectPrayerSchema();
  if(before.postgresMajor!==16||!before.versions?.includes('001_foundation')||!before.versions?.includes('002_response_receipts'))throw new Error('Unexpected foundation baseline');
  const name=`prayer-predeploy-${Date.now()}.dump`,remote=`/tmp/${name}`,backup=`backups/${name}`;
  mkdirSync('backups',{recursive:true});
  docker(['compose','exec','-T','postgres','sh','-c','exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f "$1"','sh',remote]);
  docker(['compose','exec','-T','postgres','pg_restore','--list',remote]);
  docker(['compose','cp',`postgres:${remote}`,backup]);
  const header=Buffer.alloc(5),fd=openSync(backup,'r');try{readSync(fd,header,0,5,0);}finally{closeSync(fd);}
  if(statSync(backup).size<6||header.toString()!=='PGDMP')throw new Error('Backup verification failed');
  // Keep the backup in both locations. No DROP, destructive restore or service control.
  psql(migrationSQL());
  const after=inspectPrayerSchema();
  if(after.prayerTables!==5||after.forcedRlsTables!==5||!after.versions.includes('005_prayer_interface'))throw new Error('Post-migration verification failed; preserve backup and investigate');
  console.log(JSON.stringify({migrated:true,backup,schema:after}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{await main();}catch{console.error('Prayer deployment check/migration failed. No secret details printed. Preserve backups; inspect privately before retrying.');process.exitCode=1;}
}
