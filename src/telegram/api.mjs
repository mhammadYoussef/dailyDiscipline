import { setTimeout as sleep } from 'node:timers/promises';
const safeNetworkCodes = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET', 'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID', 'ERR_SSL_WRONG_VERSION_NUMBER']);
export function failureDetails(error) {
  const queue = [error]; let code; let timedOut = false;
  for (let i = 0; i < queue.length && i < 12; i++) {
    const item = queue[i];
    if (!item || typeof item !== 'object') continue;
    if (item.name === 'TimeoutError') timedOut = true;
    if (!code && safeNetworkCodes.has(item.code)) code = item.code;
    if (item.cause) queue.push(item.cause);
    if (Array.isArray(item.errors)) queue.push(...item.errors.slice(0, 4));
  }
  const kind = timedOut || code?.includes('TIMEOUT') || code === 'ETIMEDOUT' ? 'timeout'
    : ['ENOTFOUND', 'EAI_AGAIN'].includes(code) ? 'dns'
    : code && /CERT|TLS|SSL|SIGNATURE/.test(code) ? 'tls'
    : code ? 'connection' : error?.name === 'SyntaxError' ? 'response' : 'transport';
  return { kind, ...(code ? { networkCode: code } : {}) };
}
export class TelegramError extends Error {
  constructor(code, description = '', retryAfter = 0, details = {}) {
    super(code === 0 ? `Telegram ${details.kind ?? 'transport'} failure${details.networkCode ? ` (${details.networkCode})` : ''}` : `Telegram API error (${code})`);
    this.code = code; this.description = description; this.retryAfter = retryAfter;
    this.kind = code === 0 ? details.kind ?? 'transport' : 'api';
    if (details.networkCode) this.networkCode = details.networkCode;
  }
}
export class TelegramAPI {
  constructor(token, { fetcher = fetch, wait = sleep, timeout = 10000 } = {}) {
    this.token = token; this.fetcher = fetcher; this.wait = wait; this.timeout = timeout;
  }
  async call(method, body = {}) {
    for (let attempt = 0; attempt < 3; attempt++) {
      let response, data;
      try {
        response = await this.fetcher(`https://api.telegram.org/bot${this.token}/${method}`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(this.timeout)
        });
        data = await response.json();
      } catch (error) { throw new TelegramError(0, '', 0, failureDetails(error)); } // Keep only allowlisted error codes, never raw causes, URLs or tokens.
      if (response.ok && data.ok) return data.result;
      const code = data.error_code ?? response.status;
      const retry = data.parameters?.retry_after ?? 1;
      if (code === 429 && attempt < 2 && retry <= 10) { await this.wait(retry * 1000); continue; }
      // Do not retry ambiguous sendMessage failures: Telegram has no idempotency key.
      throw new TelegramError(code, data.description ?? '', retry);
    }
  }
}
