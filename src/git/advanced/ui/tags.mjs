// @ts-check
// Действия с тегами advanced-Git.
import { log, say } from '../../../ctx.mjs';
import { recall } from '../../../gitKeys.mjs';
import { t } from '../../../i18n.mjs';
import { setPendingInput } from '../../../pendingInput.mjs';
import { th } from '../../../ui.mjs';
import { deleteRemoteTag, deleteTag, pushAllTags, pushTag } from '../domain/index.mjs';
import { advOf, backRow, code, HTML, safeAction } from './shared.mjs';
import { tagsView } from './views.mjs';

async function onTagAction(st, h, ctx) {
  const { arg, lang, ack, edit, project } = h;
  await ack();
  if (arg === 'n') {
    setPendingInput(st, 'gitTagName');
    return say(st.to, t('git.adv.tagAsk', lang), { ...HTML, reply_markup: { inline_keyboard: [backRow(lang, 'gt:adv:t')] } });
  }
  if (arg === 'l') {
    setPendingInput(st, 'gitTagName', { lightweight: true });
    return say(st.to, t('git.adv.tagLightAsk', lang), { ...HTML, reply_markup: { inline_keyboard: [backRow(lang, 'gt:adv:t')] } });
  }
  if (arg === 'P') {
    return safeAction(st, project, lang, edit, 'gt:adv:t', async () => {
      await pushAllTags(project, ctx.net ?? ctx.opts);
      log('git: теги: все отправлены', st.userId, project);
      const v = await tagsView(st, project, ctx.opts, lang);
      return edit({ text: `${th('git.adv.tagsPushed', lang)}\n\n${v.text}`, markup: v.markup });
    });
  }
  const adv = advOf(st);
  const tag = arg === 'D' || arg === 'E' ? adv.tag : recall(st, h.pageStr)?.tag;
  if ((arg === 'p' || arg === 'd' || arg === 'e' || arg === 'D' || arg === 'E') && !tag) return edit({ text: t('proj.stale', lang) });
  if (arg === 'd') {
    adv.tag = tag;
    return edit({ text: th('git.adv.tagDelAsk', lang, { tag: code(tag) }), markup: { inline_keyboard: [[{ text: t('git.adv.yes', lang), callback_data: 'gt:advt:D:0' }, ...backRow(lang, 'gt:adv:t')]] } });
  }
  if (arg === 'e') {
    adv.tag = tag;
    return edit({ text: th('git.adv.remoteTagDelAsk', lang, { tag: code(tag) }), markup: { inline_keyboard: [[{ text: t('git.adv.yes', lang), callback_data: 'gt:advt:E:0' }, ...backRow(lang, 'gt:adv:t')]] } });
  }
  return safeAction(st, project, lang, edit, 'gt:adv:t', async () => {
    if (arg === 'p') await pushTag(project, tag, ctx.net ?? ctx.opts);
    if (arg === 'D') {
      await deleteTag(project, tag, ctx.opts);
      adv.tag = null;
    }
    if (arg === 'E') {
      await deleteRemoteTag(project, tag, ctx.net ?? ctx.opts);
      adv.tag = null;
    }
    log('git: тег:', st.userId, project, arg, tag ?? '');
    const v = await tagsView(st, project, ctx.opts, lang);
    const key = arg === 'p' ? 'git.adv.tagPushed' : arg === 'D' ? 'git.adv.tagDeleted' : 'git.adv.remoteTagDeleted';
    return edit({ text: `${th(key, lang, { tag: code(tag ?? '—') })}\n\n${v.text}`, markup: v.markup });
  });
}

export { onTagAction };
