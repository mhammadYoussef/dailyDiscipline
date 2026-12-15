import { spawnSync } from 'node:child_process';
export function docker(args, input, { json = false } = {}) {
  const r = spawnSync('docker', args, { encoding: 'utf8', input, maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('Docker operation failed (details suppressed to protect credentials)');
  return json ? JSON.parse(r.stdout) : r.stdout;
}
export const exec = (service, ...args) => docker(['compose', 'exec', '-T', service, ...args]);
export function containerScript(service, source) {
  return docker(['compose', 'exec', '-T', service, 'node', '--input-type=module'], source);
}
