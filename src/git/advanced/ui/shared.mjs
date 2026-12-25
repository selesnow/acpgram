// @ts-check
// Общие хелперы advanced-Git UI: кнопки, экранирование, diff и безопасные действия.
import { log } from '../../../ctx.mjs';
import { safeFileName } from '../../../files.mjs';
import { GIT_BUSY, failText, gitNetOpts, gitOpts, repoOf, withGitLock } from '../../../gitCtx.mjs';
import { t } from '../../../i18n.mjs';
import { errorRootOf } from '../../../state.mjs';
import { escHtml, RICH_LIMIT, sendBuffer } from '../../../telegram.mjs';
import { hCode, th } from '../../../ui.mjs';
import { dialogSlot } from '../../../dialogData.mjs';

const HTML = { parse_mode: 'HTML', link_preview_options: { is_disabled: true } };

const backRow = (lang, cb = 'gt:v') => [{ text: t('btn.back', lang), callback_data: cb }];
const conflictRow = (lang, cont, abort, mark) => [
  { text: t('git.adv.continue', lang), callback_data: cont },
  { text: t('git.adv.abort', lang), callback_data: abort },
  { text: t('git.adv.markResolved', lang), callback_data: mark },
];
export const advSlot = dialogSlot(); // выбор и позиции экранов /git
const advOf = (st) => advSlot.ensure(st, () => ({ selection: [], compare: [], mrState: 'all', merge: null }));
const esc = (value) => escHtml(String(value ?? ''));
const code = (value) => hCode(String(value ?? '—'));
const short = (value, n = 70) => {
  const s = String(value ?? '');
  return [...s].length > n ? `${[...s].slice(0, n - 1).join('')}…` : s;
};
const remoteRef = (meta, name) => `${meta.remoteName || 'origin'}/${name}`;
const branchRef = (meta, name) => (meta.local ? name : remoteRef(meta, name));
const branchLabel = (b) => (b.local || !b.remoteName ? b.name : `${b.remoteName}/${b.name}`);
const mark = (state) => ({ open: '🟢', opened: '🟢', merged: '🟣', closed: '⚪️', success: '✅', failed: '❌', running: '⏳' }[String(state ?? '').toLowerCase()] ?? '•');

// Обычное сообщение Telegram — 4096 символов, rich-разметка — 32768 (в проекте держим RICH_LIMIT = 30000).
// Короткий diff показываем обычным текстом, длинный — сворачиваемой цитатой в rich-сообщении, очень длинный — файлом.
const DIFF_INLINE_MAX = 3200;
const DIFF_RICH_BUDGET = RICH_LIMIT - 1200; // запас на заголовок, теги и пометку об обрезке
const DIFF_FILE_MAX = 1024 * 1024;
const BRANCH_PAGE = 8;

/** Режет raw так, чтобы экранированный HTML уложился в бюджет (экранирование может увеличить строку в разы). */
function fitEscapedHtml(raw, budget) {
  if (escHtml(raw).length <= budget) return { body: raw, truncated: false };
  let lo = 0;
  let hi = raw.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (escHtml(raw.slice(0, mid)).length <= budget) lo = mid;
    else hi = mid - 1;
  }
  return { body: raw.slice(0, lo), truncated: true };
}

/** Экран diff коммита или stash: короткий — текстом, длинный — rich-цитатой, при сбое rich — файлом. */
function diffView(st, hash, raw, lang, edit, { titleKey = 'git.adv.diffOf', title, fileBase = `commit-${String(hash).slice(0, 7)}`, back = 'gt:adv:h' } = /** @type {{titleKey?: string, title?: string, fileBase?: string, back?: string}} */ ({})) {
  const head = title ?? th(titleKey, lang, { hash: code(hash) });
  const open = '<pre><code class="language-diff">';
  const close = '</code></pre>';
  const markup = { inline_keyboard: [backRow(lang, back)] };
  const plain = `${head}\n${open}${escHtml(raw)}${close}`;
  if (plain.length <= DIFF_INLINE_MAX) return { text: plain, markup };
  const { body, truncated } = fitEscapedHtml(raw, DIFF_RICH_BUDGET);
  const note = truncated ? `\n${t('git.adv.diffTruncated', lang)}` : '';
  const codeHtml = `${open}${escHtml(body)}${close}`;
  const richHtml = `<p>${head}</p><blockquote expandable>${codeHtml}</blockquote>${truncated ? `<p>${escHtml(t('git.adv.diffTruncated', lang))}</p>` : ''}`;
  const sendAsFile = async () => {
    const content = raw.length > DIFF_FILE_MAX ? `${raw.slice(0, DIFF_FILE_MAX)}\n… (truncated)\n` : `${raw}\n`;
    const fileName = `${safeFileName(fileBase)}.diff`;
    await sendBuffer(st.to, Buffer.from(content), fileName);
    return edit({ text: th('git.diff.sent', lang, { path: code(fileName) }), markup });
  };
  return { text: `${head}\n${codeHtml}${note}`, richHtml, markup, onRichError: sendAsFile };
}

async function context(st, project) {
  const repo = await repoOf(st, project);
  if (!repo) return null;
  return { repo, opts: gitOpts(st, project, repo.account), net: repo.account ? gitNetOpts(st, project, repo) : null };
}

async function safeAction(st, project, lang, edit, back, fn) {
  const result = await withGitLock(st, async () => {
    try {
      return await fn();
    } catch (e) {
      log('git: расширенное действие:', e.message, '| пользователь', st.userId);
      return edit({ text: failText(e, lang, null, errorRootOf(st.userId)), markup: { inline_keyboard: [backRow(lang, back)] } });
    }
  }, project);
  return result === GIT_BUSY ? edit({ text: t('git.busy', lang) }) : result;
}

export { HTML, backRow, conflictRow, advOf, esc, code, short, remoteRef, branchRef, branchLabel, mark, BRANCH_PAGE, diffView, context, safeAction };
