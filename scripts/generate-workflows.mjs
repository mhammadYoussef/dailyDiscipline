import { mkdirSync, writeFileSync } from 'node:fs';
import { authorizationCode } from './workflow-bindings.mjs';
const binding = { id: 'BIND_EXISTING_TELEGRAM_CREDENTIAL', name: 'Telegram account' };
const credential = { httpHeaderAuth: { id: 'ddInternalApi01', name: 'DailyDiscipline Internal API' } };
const base = (id, name, nodes, connections = {}) => ({ id, name, active: false, nodes, connections, settings: { executionOrder: 'v1', saveDataErrorExecution: 'none', saveDataSuccessExecution: 'none', saveExecutionProgress: false, errorWorkflow: 'ddErrorHandler01' }, pinData: {} });
const node = (name, type, typeVersion, parameters, x, extra = {}) => ({ id: name.toLowerCase().replaceAll(' ', '-'), name, type: `n8n-nodes-base.${type}`, typeVersion, parameters, position: [x, 0], ...extra });
const edge = name => ({ main: [[{ node: name, type: 'main', index: 0 }]] });
const request = (name, path, body, x) => node(name, 'httpRequest', 4.2, {
  method: 'POST', url: `http://app:3000/${path}`, authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
  sendBody: true, specifyBody: 'json', jsonBody: body, options: { timeout: 15000 }
}, x, { credentials: credential, retryOnFail: true, maxTries: 3, waitBetweenTries: 2000 });
const router = base('ddTelegramRouter01', 'WF-01 — Telegram Router', [
  // Installed 1.3+ unconditionally drops pending updates when registering. 1.2 retains
  // pending updates and still validates Telegram's webhook secret. Authorize in code,
  // since the older trigger's optional ID filters do not support callback senders.
  node('Telegram Trigger', 'telegramTrigger', 1.2, { updates: ['message', 'callback_query'], additionalFields: {} }, 0, { webhookId: 'dd-telegram-router-v1', credentials: { telegramApi: binding } }),
  node('Normalize and Authorize', 'code', 2, { jsCode: authorizationCode() }, 250),
  request('Persist and Deduplicate', 'updates', '={{ $json }}', 500)
], { 'Telegram Trigger': edge('Normalize and Authorize'), 'Normalize and Authorize': edge('Persist and Deduplicate') });
const names = [
  ['prayer-tracker', 'ddPrayerTracker01', 'WF-02 — Prayer Tracker'],
  ['habit-manager', 'ddHabitManager01', 'WF-03 — Habit Manager'],
  ['reminder-engine', 'ddReminderEngine01', 'WF-04 — Reminder Engine'],
  ['analytics', 'ddAnalytics01', 'WF-05 — Analytics and Reports']
];
const workflows = [['telegram-router', router], ...names.map(([file, id, name]) => [file, base(id, `${name} (not implemented)`, [node('Foundation Placeholder', 'noOp', 1, {}, 0, { notesInFlow: true, notes: 'Not implemented. No tracking or scheduled notifications in phases 1–4.' })])])];
const errors = base('ddErrorHandler01', 'WF-06 — Error Handling and Monitoring', [
  node('Error Trigger', 'errorTrigger', 1, {}, 0),
  node('Sanitize Error', 'code', 2, { jsCode: "return [{json:{code:'n8n_execution_failed'}}];" }, 250),
  request('Record Safe Error', 'errors', '={{ $json }}', 500)
], { 'Error Trigger': edge('Sanitize Error'), 'Sanitize Error': edge('Record Safe Error') });
delete errors.settings.errorWorkflow;
workflows.push(['error-handler', errors]);
mkdirSync('workflows', { recursive: true });
for (const [file, workflow] of workflows) writeFileSync(`workflows/${file}.json`, JSON.stringify(workflow, null, 2) + '\n');
console.log('Generated six inactive workflow definitions. Only WF-01 contains a Telegram Trigger.');
