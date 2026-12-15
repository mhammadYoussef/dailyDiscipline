import { spawnSync } from 'node:child_process';
const run = (...args) => {
  const r = spawnSync('docker', ['compose', 'exec', '-T', 'n8n', ...args], { encoding: 'utf8' });
  if (r.status) throw new Error('Docker inspection failed');
  return r.stdout;
};
const workflows = JSON.parse(run('cat', '/tmp/dd-workflows.json'));
console.log(JSON.stringify(workflows.map(w => ({ id: w.id, name: w.name, active: w.active, nodes: w.nodes.map(n => ({ type: n.type, version: n.typeVersion, credentials: n.credentials, parameterKeys: Object.keys(n.parameters) })) })), null, 2));
for (const file of ['HttpRequest/V3/HttpRequestV3.node.js', 'Code/Code.node.js', 'ErrorTrigger/ErrorTrigger.node.js', 'NoOp/NoOp.node.js']) {
  const source = run('cat', '/usr/local/lib/node_modules/n8n/node_modules/n8n-nodes-base/dist/nodes/' + file);
  console.log(file, source.match(/version:.*|defaultVersion:.*/g)?.slice(0, 3));
}
