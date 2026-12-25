// @ts-check
// Дополнительно advanced-Git: подмодули, LFS и их ввод.
import { log, say } from '../../../ctx.mjs';
import { t } from '../../../i18n.mjs';
import { clearPendingInput, renewPendingInput, setPendingInput } from '../../../pendingInput.mjs';
import { th } from '../../../ui.mjs';
import { addSubmodule, lfsInstall, lfsPull, lfsTrack, submoduleUpdate, syncSubmodules } from '../domain/index.mjs';
import { backRow, code, HTML, safeAction } from './shared.mjs';
import { extrasView } from './views.mjs';

export async function onExtrasAction(st, h, ctx) {
  const { arg, lang, ack, edit, project } = h;
  await ack();
  if (arg === 'a') {
    setPendingInput(st, 'gitSubmoduleUrl');
    return say(st.to, t('git.adv.subUrlAsk', lang), { ...HTML, reply_markup: { inline_keyboard: [backRow(lang, 'gt:adv:x')] } });
  }
  if (arg === 't') {
    setPendingInput(st, 'gitLfsPattern');
    return say(st.to, t('git.adv.lfsTrackAsk', lang), { ...HTML, reply_markup: { inline_keyboard: [backRow(lang, 'gt:adv:x')] } });
  }
  return safeAction(st, project, lang, edit, 'gt:adv:x', async () => {
    if (arg === 'u') await submoduleUpdate(project, ctx.opts);
    else if (arg === 's') await syncSubmodules(project, ctx.opts);
    else if (arg === 'i') await lfsInstall(project, ctx.opts);
    else if (arg === 'p') await lfsPull(project, ctx.net ?? ctx.opts);
    else return edit({ text: t('proj.stale', lang), markup: { inline_keyboard: [backRow(lang, 'gt:adv:x')] } });
    log('git: extras:', st.userId, project, arg);
    const note = { u: 'subUpdated', s: 'subSynced', i: 'lfsInstalled', p: 'lfsPulled' }[arg];
    const v = await extrasView(project, ctx.opts, lang);
    return edit({ text: `${th(`git.adv.${note}`, lang)}\n\n${v.text}`, markup: v.markup });
  });
}

/** Текст для подмодулей и LFS: вид ожидания → обработчик. */
export const EXTRAS_INPUT_HANDLERS = {
  async gitSubmoduleUrl(st, value, { wait, lang, send, now }) {
    if (!/^https:\/\//i.test(value) || /\s/.test(value)) {
      renewPendingInput(st, wait, now);
      await send({ text: t('err.gitBadRemoteUrl', lang) });
      return true;
    }
    setPendingInput(st, 'gitSubmodulePath', { url: value });
    await send({ text: t('git.adv.subPathAsk', lang) });
    return true;
  },
  async gitSubmodulePath(st, value, { wait, lang, send, project }, ctx) {
    await addSubmodule(project, wait.url, value, ctx.opts);
    clearPendingInput(st);
    const v = await extrasView(project, ctx.opts, lang);
    await send({ ...v, text: `${th('git.adv.subAdded', lang, { path: code(value) })}\n\n${v.text}` });
    return true;
  },
  async gitLfsPattern(st, value, { lang, send, project }, ctx) {
    await lfsTrack(project, value, ctx.opts);
    clearPendingInput(st);
    const v = await extrasView(project, ctx.opts, lang);
    await send({ ...v, text: `${th('git.adv.lfsTracked', lang, { pattern: code(value) })}\n\n${v.text}` });
    return true;
  },
};
