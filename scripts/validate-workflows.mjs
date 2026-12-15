import { readdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
// Versions verified from the installed 3.5.8 distribution, not inferred from latest docs.
export const supported = { 'n8n-nodes-base.telegramTrigger': [1.2], 'n8n-nodes-base.code': [2], 'n8n-nodes-base.httpRequest': [4.2], 'n8n-nodes-base.noOp': [1], 'n8n-nodes-base.errorTrigger': [1] };
export function validateWorkflows(directory = 'workflows') {
  const files = readdirSync(directory).filter(f => f.endsWith('.json'));
  assert.equal(files.length, 6);
  const workflows = files.map(f => JSON.parse(readFileSync(`${directory}/${f}`, 'utf8')));
  assert.equal(new Set(workflows.map(w => w.id)).size, 6);
  const triggers = [];
  for (const w of workflows) {
    assert.equal(w.active, false, 'Source workflows must remain inactive');
    const names = new Set(w.nodes.map(n => n.name));
    assert.equal(names.size, w.nodes.length);
    if (w.settings.errorWorkflow) assert(workflows.some(x => x.id === w.settings.errorWorkflow));
    for (const n of w.nodes) {
      assert(supported[n.type]?.includes(n.typeVersion), `Unsupported node ${n.type}`);
      assert(Array.isArray(n.position));
      if (n.type.endsWith('.telegramTrigger')) {
        triggers.push(n); assert.deepEqual(n.parameters.updates, ['message', 'callback_query']);
        assert(n.credentials.telegramApi.id);
      }
      if (n.type.endsWith('.code')) new Function('$input', n.parameters.jsCode);
      if (n.type.endsWith('.httpRequest')) {
        assert(n.parameters.url.startsWith('http://app:3000/')); assert.equal(n.parameters.genericAuthType, 'httpHeaderAuth');
        assert.equal(n.credentials.httpHeaderAuth.id, 'ddInternalApi01');
      }
    }
    for (const [source, outputs] of Object.entries(w.connections)) {
      assert(names.has(source)); for (const branch of outputs.main) for (const e of branch) assert(names.has(e.node));
    }
    assert(!/\d{6,}:[A-Za-z0-9_-]{25,}/.test(JSON.stringify(w)), 'Workflow contains a bot token');
  }
  assert.equal(triggers.length, 1);
  return workflows;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  validateWorkflows(); console.log('Validated six workflows: node versions, graph references, credential references and no embedded bot tokens.');
}
