// @ts-check
// Действия со stash advanced-Git.
import { log, say } from '../../../ctx.mjs';
import { recall } from '../../../gitKeys.mjs';
import { t } from '../../../i18n.mjs';
import { setPendingInput } from '../../../pendingInput.mjs';
import { th } from '../../../ui.mjs';
import { stashApply, stashDiff, stashDrop, stashPop } from '../domain/index.mjs';
import { advOf, backRow, code, diffView, HTML, safeAction } from './shared.mjs';

async function onStashAction(st, h, ctx, view) {
  const { arg, lang, ack, edit, project } = h;
  await ack();
  if (arg === 'n') {
    setPendingInput(st, 'gitStashMessage');
    return say(st.to, t('git.adv.stashAsk', lang), { ...HTML, reply_markup: { inline_keyboard: [backRow(lang, 'gt:adv:s')] } });
  }
  const adv = advOf(st);
  const keyed = ['a', 'p', 's', 'b', 'd'].includes(arg) ? recall(st, h.pageStr)?.id : null;
  const id = arg === 'D' || arg === 'P' ? adv.stash : keyed;
  if (['a', 'p', 's', 'b', 'd', 'D', 'P'].includes(arg) && !id) return edit({ text: t('proj.stale', lang) });
  if (arg === 'd') {
    adv.stash = id;
    return edit({ text: th('git.adv.stashDropAsk', lang, { id: code(id) }), markup: { inline_keyboard: [[{ text: t('git.adv.yes', lang), callback_data: 'gt:advs:D:0' }, ...backRow(lang, 'gt:adv:s')]] } });
  }
  if (arg === 'p') {
    adv.stash = id;
    return edit({ text: th('git.adv.stashPopAsk', lang, { id: code(id) }), markup: { inline_keyboard: [[{ text: t('git.adv.yes', lang), callback_data: 'gt:advs:P:0' }, ...backRow(lang, 'gt:adv:s')]] } });
  }
  if (arg === 'b') {
    setPendingInput(st, 'gitStashBranch', { id });
    return say(st.to, th('git.adv.stashBranchAsk', lang, { id: code(id) }), { ...HTML, reply_markup: { inline_keyboard: [backRow(lang, 'gt:adv:s')] } });
  }
  if (arg === 's') {
    return safeAction(st, project, lang, edit, 'gt:adv:s', async () => {
      const raw = await stashDiff(project, id, ctx.opts);
      return edit(diffView(st, id, raw, lang, edit, {
        titleKey: 'git.adv.diffOfStash',
        fileBase: `stash-${String(id).replace(/[^A-Za-z0-9._-]+/g, '_')}`,
        back: 'gt:adv:s',
      }));
    });
  }
  return safeAction(st, project, lang, edit, 'gt:adv:s', async () => {
    let key = arg === 'a' ? 'git.adv.stashApplied' : 'git.adv.stashDropped';
    if (arg === 'a') await stashApply(project, id, ctx.opts);
    if (arg === 'P') {
      await stashPop(project, id, ctx.opts);
      adv.stash = null;
      key = 'git.adv.stashPopped';
    }
    if (arg === 'D') {
      await stashDrop(project, id, ctx.opts);
      adv.stash = null;
    }
    log('git: stash:', st.userId, project, arg, id ?? '');
    const v = await view();
    return edit({ text: `${th(key, lang, { id: code(id ?? '—') })}\n\n${v.text}`, markup: v.markup });
  });
}

export { onStashAction };
