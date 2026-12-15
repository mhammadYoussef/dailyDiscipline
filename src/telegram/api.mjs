import { setTimeout as sleep } from 'node:timers/promises';
export class TelegramError extends Error {
  constructor(code, description = '', retryAfter = 0) {
    super(`Telegram API error (${code})`); this.code = code; this.description = description; this.retryAfter = retryAfter;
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
      } catch { throw new TelegramError(0); } // Never include URL/token or raw network exceptions.
      if (response.ok && data.ok) return data.result;
      const code = data.error_code ?? response.status;
      const retry = data.parameters?.retry_after ?? 1;
      if (code === 429 && attempt < 2 && retry <= 10) { await this.wait(retry * 1000); continue; }
      // Do not retry ambiguous sendMessage failures: Telegram has no idempotency key.
      throw new TelegramError(code, data.description ?? '', retry);
    }
  }
}
