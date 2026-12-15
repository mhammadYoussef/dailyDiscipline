// Reuse one existing n8n Telegram credential. Secret values never reach console output.
import { randomBytes } from 'node:crypto';
import { appendFileSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { docker, exec, containerScript } from './docker.mjs';
const env = { ...process.env };
const set = (key, value) => {
  if (env[key]) return;
  if (/[\r\n]/.test(value)) throw new Error('Invalid environment value');
  appendFileSync('.env', `\n${key}=${value}\n`); env[key] = value;
};
try {
  exec('n8n', 'n8n', 'export:workflow', '--all', '--output=/tmp/dd-workflows.json');
  const workflows = JSON.parse(exec('n8n', 'cat', '/tmp/dd-workflows.json'));
  mkdirSync('backups', { recursive: true });
  const backup = `backups/workflows-before-${Date.now()}.json`;
  writeFileSync(backup, JSON.stringify(workflows, null, 2));
  const bindings = workflows.flatMap(w => w.nodes).map(n => n.credentials?.telegramApi).filter(Boolean);
  const binding = bindings.find(x => x.id === env.N8N_TELEGRAM_CREDENTIAL_ID) ?? bindings[0];
  if (!binding || new Set(bindings.map(x => x.id)).size > 1 && !env.N8N_TELEGRAM_CREDENTIAL_ID) throw new Error('Specify N8N_TELEGRAM_CREDENTIAL_ID');
  set('N8N_TELEGRAM_CREDENTIAL_ID', binding.id); set('N8N_TELEGRAM_CREDENTIAL_NAME', JSON.stringify(binding.name));
  // Require an explicit allowlist or reuse the single ID in the existing authorization code.
  const matches = workflows.flatMap(w => w.nodes).flatMap(n => [...(n.parameters.jsCode ?? '').matchAll(/const allowedUserId = '(\d+)'/g)].map(m => m[1]));
  if (!env.TELEGRAM_ALLOWED_USER_IDS && new Set(matches).size !== 1) throw new Error('Configure TELEGRAM_ALLOWED_USER_IDS explicitly');
  set('TELEGRAM_ALLOWED_USER_IDS', matches[0] ?? '');
  if (!env.TELEGRAM_BOT_TOKEN) {
    // Export directly to stdout captured in memory, never to a decrypted file.
    const result = exec('n8n', 'n8n', 'export:credentials', `--id=${binding.id}`, '--decrypted');
    const start = result.search(/^\s*\[/m); const end = result.lastIndexOf(']');
    let data;
    try { data = JSON.parse(result.slice(start, end + 1)); } catch { throw new Error('Could not safely parse credential export'); }
    const token = data[0]?.data?.accessToken;
    if (!/^\d+:[A-Za-z0-9_-]+$/.test(token ?? '')) throw new Error('Invalid Telegram credential');
    set('TELEGRAM_BOT_TOKEN', token);
  }
  set('DD_INTERNAL_API_KEY', randomBytes(32).toString('hex')); set('DD_DB_PASSWORD', randomBytes(32).toString('hex'));
  // n8n derives its Telegram secret from workflow/node IDs. Inject a private random
  // node ID only at deployment; the versioned template must not reveal this secret.
  set('DD_TELEGRAM_TRIGGER_NODE_ID', randomBytes(32).toString('hex'));
  const { TelegramAPI } = await import('../src/telegram/api.mjs');
  const me = await new TelegramAPI(env.TELEGRAM_BOT_TOKEN).call('getMe');
  if (!me.is_bot) throw new Error('Credential is not a bot');
  set('TELEGRAM_BOT_USERNAME', me.username);
  // Password generated above is hex. Escape supplied values for SQL literals.
  const literal = value => "'" + value.replaceAll("'", "''") + "'";
  const password = literal(env.DD_DB_PASSWORD);
  // Foundation bootstrap must not apply pending feature migrations without review.
  const migration = ['001_foundation.sql','002_response_receipts.sql'].map(f => readFileSync(`database/migrations/${f}`, 'utf8')).join('\n');
  const sql = `BEGIN; SELECT pg_advisory_xact_lock(817346002);
DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='dd_app') THEN CREATE ROLE dd_app LOGIN PASSWORD ${password}; END IF; END $$;
CREATE SCHEMA IF NOT EXISTS daily_discipline AUTHORIZATION dd_app;
SET LOCAL ROLE dd_app;
${migration}
COMMIT;`;
  docker(['compose', 'exec', '-T', 'postgres', 'psql', '-v', 'ON_ERROR_STOP=1', '-U', env.POSTGRES_USER, '-d', env.POSTGRES_DB], sql);
  // New internal header credential; existing Telegram credential is never overwritten.
  const credential = [{ id: 'ddInternalApi01', name: 'DailyDiscipline Internal API', type: 'httpHeaderAuth', data: { name: 'X-DD-Key', value: env.DD_INTERNAL_API_KEY } }];
  containerScript('n8n', `import fs from 'node:fs'; fs.writeFileSync('/tmp/dd-internal-credential.json', ${JSON.stringify(JSON.stringify(credential))}, {mode:0o600});`);
  try { exec('n8n', 'n8n', 'import:credentials', '--input=/tmp/dd-internal-credential.json'); }
  finally { containerScript('n8n', "import fs from 'node:fs'; fs.unlinkSync('/tmp/dd-internal-credential.json');"); }
  console.log('Bootstrap complete: existing bot credential reused; schema migrated; private backup saved. No webhook changes.');
} catch (error) { console.error(error.message?.includes('Configure') || error.message?.includes('Specify') ? error.message : 'Bootstrap failed. No secret details printed. Check Docker access, Telegram connectivity, and configuration.'); process.exitCode = 1; }
