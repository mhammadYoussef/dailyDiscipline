import { exec } from './docker.mjs';
try {
  const r = await fetch('http://localhost:5678/healthz', { signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error('n8n unavailable');
  console.log('n8n localhost health: OK');
  console.log(exec('app', 'node', '-e', "fetch('http://127.0.0.1:3000/health').then(async r=>{if(!r.ok)process.exit(1);console.log(JSON.stringify(await r.json()))}).catch(()=>process.exit(1))").trim());
} catch { console.error('Health check failed. Verify Docker and app configuration.'); process.exitCode = 1; }
