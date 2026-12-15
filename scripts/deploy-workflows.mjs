import { validateWorkflows } from './validate-workflows.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { exec, containerScript } from './docker.mjs';
import { bindWorkflows } from './workflow-bindings.mjs';
try {
  const workflows = bindWorkflows(validateWorkflows());
  const router = workflows.find(w => w.id === 'ddTelegramRouter01');
  if (exec('n8n', 'n8n', '--version').trim() !== '3.5.8') throw new Error('Reverify schemas for the installed n8n version');
  exec('n8n', 'n8n', 'export:workflow', '--all', '--output=/tmp/dd-existing.json');
  const existing = JSON.parse(exec('n8n', 'cat', '/tmp/dd-existing.json'));
  if (existing.some(w => w.active && w.nodes.some(n => n.type === 'n8n-nodes-base.telegramTrigger' && n.credentials?.telegramApi?.id === router.nodes[0].credentials.telegramApi.id))) throw new Error('A router for this bot is already published. Unpublish it explicitly before importing drafts.');
  mkdirSync('backups', { recursive: true }); writeFileSync(`backups/pre-deploy-${Date.now()}.json`, JSON.stringify(existing, null, 2));
  containerScript('n8n', `import fs from 'node:fs';fs.writeFileSync('/tmp/dd-foundation-workflows.json',${JSON.stringify(JSON.stringify(workflows))},{mode:0o600});`);
  try { exec('n8n', 'n8n', 'import:workflow', '--input=/tmp/dd-foundation-workflows.json'); }
  finally { containerScript('n8n', "import fs from 'node:fs';fs.unlinkSync('/tmp/dd-foundation-workflows.json');"); }
  console.log('Imported six inactive workflows. Existing workflows and credentials retained. Publish WF-01 after checking the private app health.');
} catch (error) { console.error(error.message); process.exitCode = 1; }
