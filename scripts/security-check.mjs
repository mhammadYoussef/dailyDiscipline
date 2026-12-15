import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const git = args => {
  const r = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('Git inventory failed');
  return r.stdout;
};
const staged = process.argv.includes('--staged');
const files = [...new Set(git(staged ? ['diff','--cached','--name-only','--diff-filter=ACMR','-z'] : ['ls-files','--cached','--others','--exclude-standard','-z']).split('\0').filter(Boolean))];
const secretNames = ['POSTGRES_PASSWORD','N8N_ENCRYPTION_KEY','TELEGRAM_BOT_TOKEN','DD_INTERNAL_API_KEY','DD_DB_PASSWORD','DD_TELEGRAM_TRIGGER_NODE_ID','N8N_TELEGRAM_CREDENTIAL_ID','TELEGRAM_BOT_USERNAME'];
const privateValues = secretNames.map(k => process.env[k]).filter(s => s?.length >= 6);
privateValues.push(...(process.env.TELEGRAM_ALLOWED_USER_IDS ?? '').split(',').map(s => s.trim()).filter(s => s.length >= 6));
if (process.env.WEBHOOK_URL) privateValues.push(new URL(process.env.WEBHOOK_URL).hostname);
const patterns = [
  /\b\d{6,}:[A-Za-z0-9_-]{25,}\b/,
  /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY(?: BLOCK)?-----/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[A-Z0-9]{16}|sk_live_[A-Za-z0-9]{20,})\b/,
  /(?:postgres(?:ql)?|https?):\/\/[^\s:/]+:[^\s@/]+@/,
  /[A-Z0-9._%+-]+@(?!example\.(?:com|org)\b|users\.noreply\.github\.com\b)[A-Z0-9.-]+\.[A-Z]{2,}/i,
  /\b(?:desktop|laptop)-[a-z0-9]+\.[a-z0-9]+\.ts\.net\b/i
];
const failures = [];
for (const file of files) {
  if (/(^|\/)(?:\.env(?:\..+)?|backups|dumps|exports|node_modules|postgres_data|n8n_data)(?:\/|$)/.test(file) && file !== '.env.example' || /\.(?:dump|backup|pem|key)$/.test(file)) failures.push(`${file}: forbidden private artifact`);
  const content = staged ? git(['show', `:${file}`]) : readFileSync(file, 'utf8');
  if (privateValues.some(value => content.includes(value))) failures.push(`${file}: configured secret or personal identifier`);
  if (patterns.some(pattern => pattern.test(content))) failures.push(`${file}: credential or personal-information pattern`);
  if (/^\s*(?:-- PostgreSQL database dump|PGDMP)/m.test(content)) failures.push(`${file}: database dump content`);
}
if (failures.length) { console.error(failures.join('\n')); process.exitCode = 1; }
else console.log(`PASS: ${files.length} ${staged ? 'staged' : 'candidate'} files scanned for configured secrets, personal identifiers, credential patterns and private artifacts. No matches.`);
