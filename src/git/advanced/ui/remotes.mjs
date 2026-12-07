// @ts-check
// Действия с remote advanced-Git.
import { log, say } from '../../../ctx.mjs';
import { recall } from '../../../gitKeys.mjs';
import { t } from '../../../i18n.mjs';
import { setPendingInput } from '../../../pendingInput.mjs';
import { th } from '../../../ui.mjs';
import { fetchRemote, removeRemote } from '../domain/index.mjs';
import { advOf, backRow, code, HTML, safeAction } from './shared.mjs';
import { remoteActionsView, remotesView } from './views.mjs';

async function onRemoteAction(st, h, ctx) {
  const { arg, lang, ack, edit, project } = h;
  const adv = advOf(st);
  const meta = recall(st, h.pageStr) ?? {};
  const name = meta.remote;
  await ack();
  if (arg === 'n') {
    setPendingInput(st, 'gitRemoteName', { action: 'add' });
    return say(st.to, t('git.adv.remoteNameAsk', lang), { ...HTML, reply_markup: { inline_keyboard: [backRow(lang, 'gt:adv:r')] } });
  }
  if (arg === 'o') return edit(remoteActionsView(meta, h.pageStr, lang));
  if (['u', 'p', 'm', 'f', 'd'].includes(arg) && !name) return edit({ text: t('proj.stale', lang) });
  if (arg === 'u') {
    setPendingInput(st, 'gitRemoteUrl', { action: 'set', name });
    return say(st.to, th('git.adv.remoteUrlAsk', lang, { name: code(name) }), { ...HTML, reply_markup: { inline_keyboard: [backRow(lang, `gt:advr:o:${h.pageStr}`)] } });
  }
  if (arg === 'p') {
    setPendingInput(st, 'gitRemoteUrl', { action: 'push', name });
    return say(st.to, th('git.adv.remotePushUrlAsk', lang, { name: code(name) }), { ...HTML, reply_markup: { inline_keyboard: [backRow(lang, `gt:advr:o:${h.pageStr}`)] } });
  }
  if (arg === 'm') {
    setPendingInput(st, 'gitRemoteName', { action: 'rename', name });
    return say(st.to, th('git.adv.remoteRenameAsk', lang, { name: code(name) }), { ...HTML, reply_markup: { inline_keyboard: [backRow(lang, `gt:advr:o:${h.pageStr}`)] } });
  }
  if (arg === 'd') {
    adv.remote = name;
    return edit({ text: th('git.adv.remoteDelAsk', lang, { name: code(name) }), markup: { inline_keyboard: [[{ text: t('git.adv.yes', lang), callback_data: 'gt:advr:D:0' }, ...backRow(lang, `gt:advr:o:${h.pageStr}`)]] } });
  }
  if (arg === 'f') {
    return safeAction(st, project, lang, edit, 'gt:adv:r', async () => {
      await fetchRemote(project, name, ctx.net ?? ctx.opts);
      log('git: remote fetch:', st.userId, project, name);
      const v = await remotesView(st, project, ctx.opts, lang);
      return edit({ text: `${th('git.adv.remoteFetched', lang, { name: code(name) })}\n\n${v.text}`, markup: v.markup });
    });
  }
  return safeAction(st, project, lang, edit, 'gt:adv:r', async () => {
    const deleted = adv.remote ?? name;
    if (!deleted) return edit({ text: t('proj.stale', lang) });
    await removeRemote(project, deleted, ctx.opts);
    adv.remote = null;
    log('git: remote удалён:', st.userId, project, deleted);
    const v = await remotesView(st, project, ctx.opts, lang);
    return edit({ text: `${th('git.adv.remoteDeleted', lang, { name: code(deleted) })}\n\n${v.text}`, markup: v.markup });
  });
}

export { onRemoteAction };
