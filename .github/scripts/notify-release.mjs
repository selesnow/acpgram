import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { escapeHtml, notesRoot, parseNotes, readNotes as readLocaleNotes } from './release-notes.mjs';

export { escapeHtml, parseNotes };

const SITE_URL = 'https://alexey-seleznev.pro/acpgram/';
const DOCS_URL = 'https://alexey-seleznev.pro/acpgram/docs';
const API_URL = 'https://api.telegram.org/bot';
const FB_API_URL = 'https://graph.facebook.com/v21.0';

const LOCALES = {
  en: {
    chatEnv: 'CHANNEL_EN',
    fbPageIdEnv: 'FB_PAGE_EN_ID',
    fbTokenEnv: 'FB_PAGE_EN_TOKEN',
    whatsNew: "What's new",
    site: 'Website',
    docs: 'Docs'
  },
  ru: {
    chatEnv: 'CHANNEL_RU',
    fbPageIdEnv: 'FB_PAGE_RU_ID',
    fbTokenEnv: 'FB_PAGE_RU_TOKEN',
    whatsNew: 'Что нового',
    site: 'Сайт',
    docs: 'Документация'
  },
  ua: {
    chatEnv: 'CHANNEL_UA',
    whatsNew: 'Що нового',
    site: 'Сайт',
    docs: 'Документація'
  }
};

export function buildMessage(locale, version, bullets) {
  const text = LOCALES[locale];
  if (!text) throw new Error(`Unknown locale: ${locale}`);
  return [
    `🚀 <b>AcpGram ${escapeHtml(version)}</b>`,
    '',
    `<b>${text.whatsNew}</b>`,
    ...bullets
  ].join('\n');
}

export function buildPayload(locale, version, bullets, chatId) {
  const text = LOCALES[locale];
  if (!text) throw new Error(`Unknown locale: ${locale}`);
  return {
    chat_id: chatId,
    text: buildMessage(locale, version, bullets),
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    reply_markup: {
      inline_keyboard: [[
        { text: `🌐 ${text.site}`, url: SITE_URL },
        { text: `📖 ${text.docs}`, url: DOCS_URL }
      ]]
    }
  };
}

function stripTags(text) {
  let out = text;
  let prev;
  do {
    prev = out;
    out = out.replace(/<[^<>]*>/g, '');
  } while (out !== prev);
  return out;
}

export function buildFacebookMessage(locale, version, bullets) {
  const text = LOCALES[locale];
  if (!text) throw new Error(`Unknown locale: ${locale}`);
  const plain = bullets.map(stripTags);
  return [
    `AcpGram ${version}`,
    '',
    text.whatsNew,
    ...plain,
    '',
    `${text.site}: ${SITE_URL}`,
    `${text.docs}: ${DOCS_URL}`
  ].join('\n');
}

export function facebookEnabled(locale) {
  const text = LOCALES[locale];
  if (!text) throw new Error(`Unknown locale: ${locale}`);
  return Boolean(text.fbPageIdEnv && text.fbTokenEnv);
}

export function resolveTargets(target) {
  if (target === 'none') return { locales: ['en', 'ru'], telegram: false };
  if (target === 'all') return { locales: Object.keys(LOCALES), telegram: true };
  if (!LOCALES[target]) throw new Error(`Unknown target chat: ${target}`);
  return { locales: [target], telegram: true };
}

async function readNotes(locale) {
  const bullets = await readLocaleNotes(notesRoot, locale);
  if (!bullets.length) throw new Error(`No bullets in .github/release-notes/${locale}.md`);
  return bullets;
}

async function send(payload, locale, chatId, token, dryRun) {
  if (dryRun) {
    console.log(`[dry-run] ${locale} → ${chatId}`);
    console.log(JSON.stringify(payload, null, 2));
    return;
  }
  let response;
  try {
    response = await fetch(`${API_URL}${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload)
    });
  } catch {
    throw new Error(`${locale}: Telegram network error`);
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.ok !== true) {
    throw new Error(`${locale}: Telegram API error ${response.status}: ${result.description || 'unknown'}`);
  }
  console.log(`${locale}: sent to ${chatId}`);
}

async function sendFacebook(locale, version, bullets, dryRun, requireFacebook) {
  const text = LOCALES[locale];
  if (!facebookEnabled(locale)) {
    console.log(`${locale}: Facebook skipped (not configured)`);
    return;
  }
  const pageId = process.env[text.fbPageIdEnv] || '';
  const fbToken = process.env[text.fbTokenEnv] || '';
  const missing = [];
  if (!pageId) missing.push(text.fbPageIdEnv);
  if (!fbToken) missing.push(text.fbTokenEnv);
  if (missing.length) {
    if (requireFacebook && !dryRun) throw new Error(`${locale}: Facebook announcements require ${missing.join(' and ')}`);
    console.log(`${locale}: Facebook skipped (${missing.join(', ')} not set)`);
    return;
  }
  const message = buildFacebookMessage(locale, version, bullets);
  if (dryRun) {
    console.log(`[dry-run] ${locale} facebook → ${pageId}`);
    console.log(message);
    return;
  }
  let response;
  try {
    response = await fetch(`${FB_API_URL}/${encodeURIComponent(pageId)}/feed`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ message, access_token: fbToken })
    });
  } catch {
    throw new Error(`${locale}: Facebook network error`);
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.error) {
    throw new Error(`${locale}: Facebook API error ${response.status}: ${result.error?.message || 'unknown'}`);
  }
  console.log(`${locale}: posted to Facebook page ${pageId}`);
}

export async function main() {
  const token = process.env.BOT_TOKEN;
  if (!token) throw new Error('BOT_TOKEN is not set');
  const version = process.env.RELEASE_VERSION;
  if (!version) throw new Error('RELEASE_VERSION is not set');
  const target = process.env.TARGET_CHAT || 'all';
  const { locales, telegram } = resolveTargets(target);
  const dryRun = process.env.DRY_RUN === 'true';
  const requireFacebook = process.env.REQUIRE_FACEBOOK === 'true';
  for (const locale of locales) {
    const bullets = await readNotes(locale);
    if (telegram) {
      const chatId = process.env[LOCALES[locale].chatEnv];
      if (!chatId) throw new Error(`${LOCALES[locale].chatEnv} is not set`);
      await send(buildPayload(locale, version, bullets, chatId), locale, chatId, token, dryRun);
    }
    await sendFacebook(locale, version, bullets, dryRun, requireFacebook);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
