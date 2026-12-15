import { normalize } from '../src/security/updates.mjs';
import { features } from '../src/telegram/menus/index.mjs';
export function authorizationCode(ids = [], botUsername = '') {
  return `const features=${JSON.stringify(features)};\n${normalize.toString()}\nconst update=$input.first().json;\nreturn normalize(update,${JSON.stringify(ids)},${JSON.stringify(botUsername)}) ? [{json:update}] : [];`;
}
// Keep personal identifiers and runtime webhook secrets out of versioned templates.
export function bindWorkflows(templates, env = process.env) {
  const ids = (env.TELEGRAM_ALLOWED_USER_IDS ?? '').split(',').map(x => x.trim()).filter(Boolean);
  if (!ids.length || ids.some(x => !/^[1-9]\d{0,14}$/.test(x)) || !env.N8N_TELEGRAM_CREDENTIAL_ID) throw new Error('Run bootstrap to configure local workflow bindings');
  if (!/^[a-f0-9]{64}$/.test(env.DD_TELEGRAM_TRIGGER_NODE_ID ?? '')) throw new Error('Run bootstrap to create the private Telegram webhook node ID');
  const workflows = structuredClone(templates);
  const router = workflows.find(w => w.id === 'ddTelegramRouter01');
  const trigger = router.nodes.find(n => n.type === 'n8n-nodes-base.telegramTrigger');
  trigger.id = env.DD_TELEGRAM_TRIGGER_NODE_ID;
  trigger.credentials.telegramApi = { id: env.N8N_TELEGRAM_CREDENTIAL_ID, name: env.N8N_TELEGRAM_CREDENTIAL_NAME ?? 'Telegram account' };
  router.nodes.find(n => n.name === 'Normalize and Authorize').parameters.jsCode = authorizationCode(ids, env.TELEGRAM_BOT_USERNAME ?? '');
  return workflows;
}
