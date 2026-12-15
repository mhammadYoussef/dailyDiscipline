import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
test('isolated PostgreSQL 16 prayer migration and repository suite', () => {
  const result = spawnSync(process.execPath,['scripts/test-prayer-database.mjs'],{encoding:'utf8',maxBuffer:8*1024*1024});
  process.stdout.write(result.stdout ?? ''); process.stderr.write(result.stderr ?? '');
  assert.equal(result.status,0,'Disposable prayer database suite must pass');
});
