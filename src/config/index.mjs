export function config(env = process.env) {
  const ids = (env.TELEGRAM_ALLOWED_USER_IDS ?? '').split(',').map(x => x.trim()).filter(Boolean);
  if (!ids.length || ids.some(x => !/^[1-9]\d{0,14}$/.test(x))) throw new Error('Configure TELEGRAM_ALLOWED_USER_IDS');
  if (!env.TELEGRAM_BOT_TOKEN || !env.DD_INTERNAL_API_KEY || env.DD_INTERNAL_API_KEY.length < 32) throw new Error('Missing bot token or internal API key');
  return { ids, token: env.TELEGRAM_BOT_TOKEN, key: env.DD_INTERNAL_API_KEY, botUsername: env.TELEGRAM_BOT_USERNAME ?? '', timezone: 'Asia/Beirut' };
}
