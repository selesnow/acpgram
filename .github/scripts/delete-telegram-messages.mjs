import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function parseTargets(raw) {
  return String(raw ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const match = /^([^:]+):(\d+)$/.exec(item);
      if (!match) throw new Error(`Invalid DELETE_MESSAGES target: ${item}`);
      return { chatId: match[1], messageId: match[2] };
    });
}

async function main() {
  const token = process.env.BOT_TOKEN;
  const raw = process.env.DELETE_MESSAGES;
  if (!token) throw new Error('BOT_TOKEN is not set');
  const targets = parseTargets(raw);
  if (!targets.length) throw new Error('DELETE_MESSAGES is not set');
  let failed = false;
  for (const { chatId, messageId } of targets) {
    let response;
    try {
      response = await fetch(`https://api.telegram.org/bot${token}/deleteMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, message_id: Number(messageId) })
      });
    } catch {
      console.error(`${chatId}:${messageId}: network error`);
      failed = true;
      continue;
    }
    const result = await response.json().catch(() => ({}));
    if (response.ok && result.ok === true) console.log(`${chatId}:${messageId}: deleted`);
    else {
      console.error(`${chatId}:${messageId}: ${result.description || `HTTP ${response.status}`}`);
      failed = true;
    }
  }
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
