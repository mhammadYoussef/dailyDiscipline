// Disposable PostgreSQL 16 + runner, on a new private network. No production connection.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
const suffix = randomBytes(6).toString('hex');
const network = `dd-prayer-test-${suffix}`, database = `dd_prayer_test_${suffix}`;
const db = `${network}-postgres`, runner = `${network}-runner`;
const label = `daily-discipline.prayer-test=${suffix}`;
let networkCreated = false, dbCreated = false;
function run(args, { allowFailure = false } = {}) {
  const r = spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (r.status !== 0 && !allowFailure) throw new Error('Isolated Docker test operation failed');
  return r;
}
function owned(kind, name) {
  if (kind === 'container') {
    const c = run(['container','inspect',name,'--format','{{json .Config.Labels}}'],{allowFailure:true});
    return c.status === 0 && JSON.parse(c.stdout)?.['daily-discipline.prayer-test'] === suffix;
  }
  const r = run([kind,'inspect',name,'--format','{{json .Labels}}'],{allowFailure:true});
  return r.status === 0 && JSON.parse(r.stdout)?.['daily-discipline.prayer-test'] === suffix;
}
try {
  run(['network','create','--internal','--label',label,network]); networkCreated = true;
  run(['run','--detach','--rm','--name',db,'--label',label,'--network',network,'--network-alias','prayer-test-db',
    '--tmpfs','/var/lib/postgresql/data:rw','--env','POSTGRES_USER=dd_test_admin','--env',`POSTGRES_DB=${database}`,
    '--env','POSTGRES_PASSWORD=isolated-test-fixture','postgres:16-alpine']); dbCreated = true;
  let ready = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    if (run(['exec',db,'pg_isready','-h','127.0.0.1','-U','dd_test_admin','-d',database],{allowFailure:true}).status === 0) { ready = true; break; }
    await sleep(500);
  }
  if (!ready) throw new Error('Isolated PostgreSQL startup timed out');
  const args = ['run','--rm','--name',runner,'--label',label,'--network',network,'--read-only','--cap-drop','ALL','--security-opt','no-new-privileges:true',
    '--env','DD_ISOLATED_PRAYER_TEST=1','--env','DD_DB_HOST=prayer-test-db','--env',`POSTGRES_DB=${database}`,'--env','DD_DB_PASSWORD=isolated-test-fixture'];
  for (const folder of ['src','database','tests']) args.push('--mount',`type=bind,source=${resolve(folder)},target=/app/${folder},readonly`);
  args.push('dailydiscipline-app','--test','tests/prayer-database/repository.test.mjs');
  const result = run(args,{allowFailure:true});
  // This environment has synthetic fixture credentials only; no .env is mounted or forwarded.
  process.stdout.write(result.stdout ?? ''); process.stderr.write(result.stderr ?? '');
  if (result.status !== 0) throw new Error('Isolated prayer database tests failed');
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally {
  // Only resources with this run's private label can be stopped or removed.
  if (owned('container',runner)) run(['stop',runner],{allowFailure:true});
  if (dbCreated && owned('container',db)) run(['stop',db],{allowFailure:true});
  if (networkCreated && owned('network',network)) run(['network','rm',network],{allowFailure:true});
  console.log('Isolated test cleanup finished; production services and databases were not targeted.');
}
