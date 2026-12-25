// @ts-check
// Действия с коммитами и историей advanced-Git.
import { log, say } from '../../../ctx.mjs';
import { commitAll } from '../../../git.mjs';
import { GIT_BUSY, failText, withGitLock } from '../../../gitCtx.mjs';
import { hasCommits } from '../../../gitInspect.mjs';
import { recall } from '../../../gitKeys.mjs';
import { t } from '../../../i18n.mjs';
import { setPendingInput } from '../../../pendingInput.mjs';
import { errorRootOf } from '../../../state.mjs';
import { fmtDate } from '../../../uiActions.mjs';
import { th } from '../../../ui.mjs';
import {
  abortHistory, amendCommit, cherryPickCommit, commitHistory, commitSelection, commitShow, conflictFiles,
  continueHistory, markResolved, revertCommit, undoCommit,
} from '../domain/index.mjs';
import { advOf, backRow, code, conflictRow, diffView, HTML, safeAction, advSlot } from './shared.mjs';
import { commitView, historyItemView } from './views.mjs';

async function doCommit(st, project, opts, paths, message, lang, edit, view, { amend = false, all = false } = {}) {
  const result = await withGitLock(st, async () => {
    try {
      await edit({ text: th('git.adv.working', lang) });
      /** @type {{committed: boolean, hash?: string|null, skipped: string[], tracked: string[], ignoreWarning: boolean}} */
      let r;
      if (amend) r = { committed: true, hash: await amendCommit(project, message, opts), skipped: [], tracked: [], ignoreWarning: false };
      else if (all) {
        r = await commitAll(project, message, opts);
        if (r.committed) r = { ...r, hash: (await commitHistory(project, opts, { limit: 1 }))[0]?.hash };
      } else r = await commitSelection(project, paths, message, opts);
      const notes = [
        r.committed ? th('git.adv.committed', lang, { hash: code(r.hash) }) : th('git.savedNothing', lang),
        ...(r.skipped.length ? [th('git.skipped', lang, { files: r.skipped.join(', ') })] : []),
        ...(r.tracked.length ? [th('git.tracked', lang, { files: r.tracked.join(', ') })] : []),
      ].join('\n');
      log('git: коммит:', st.userId, project, r.hash ?? '—', amend ? '(amend)' : '');
      advOf(st).selection = [];
      const v = await view();
      return edit({ text: `${notes}\n\n${v.text}`, markup: v.markup });
    } catch (e) {
      log('git: коммит:', e.message, '| пользователь', st.userId);
      return edit({ text: failText(e, lang, null, errorRootOf(st.userId)), markup: { inline_keyboard: [backRow(lang, 'gt:adv:c')] } });
    }
  }, project);
  return result === GIT_BUSY ? edit({ text: t('git.busy', lang) }) : result;
}

async function onCommitAction(st, h, ctx, view) {
  const { action, arg, lang, ack, edit, project } = h;
  const adv = advOf(st);
  if (action === 'advm' && arg === 'x') {
    const path = recall(st, h.pageStr)?.path;
    if (!path) return ack(t('proj.stale', lang));
    adv.selection = adv.selection.includes(path) ? adv.selection.filter((p) => p !== path) : [...adv.selection, path];
    await ack();
    return edit(await commitView(st, project, ctx.opts, lang));
  }
  await ack();
  if (arg === 'm' || arg === 'a') {
    if (arg === 'a' && !(await hasCommits(project, ctx.opts))) return edit({ text: t('git.adv.noCommits', lang) });
    setPendingInput(st, 'gitCommitMessage', { amend: arg === 'a' });
    return say(st.to, t(arg === 'a' ? 'git.adv.amendAsk' : 'git.adv.messageAsk', lang), { ...HTML, reply_markup: { inline_keyboard: [backRow(lang, 'gt:adv:c')] } });
  }
  if (arg === 'u' || arg === 'i') {
    const paths = adv.selection;
    if (arg === 'i' && !paths.length) return edit({ text: t('git.adv.selectFirst', lang), markup: { inline_keyboard: [backRow(lang, 'gt:adv:c')] } });
    return doCommit(st, project, ctx.opts, paths, t('git.autoMessage', lang, { date: fmtDate(new Date().toISOString(), lang) }), lang, edit, view, { all: arg === 'u' });
  }
  return ack(t('proj.stale', lang));
}

async function onHistoryAction(st, h, ctx) {
  const { action, arg, lang, ack, edit, project } = h;
  const adv = advOf(st);
  if (action === 'advhC' || action === 'advhA' || action === 'advhM') {
    await ack();
    const op = adv.historyOp;
    if (!op) return edit({ text: t('proj.stale', lang) });
    if (action === 'advhM') {
      return safeAction(st, project, lang, edit, 'gt:adv:h', async () => {
        const r = await markResolved(project, ctx.opts);
        log('git: история:', st.userId, project, 'mark-resolved', op, r.remaining.length);
        const files = r.remaining.map((f) => code(f)).join('\n') || '—';
        return edit({
          text: `${th('git.adv.markedResolved', lang, { n: r.files.length, m: r.remaining.length })}\n\n${th('git.adv.conflicts', lang, { files })}`,
          markup: { inline_keyboard: [conflictRow(lang, 'gt:advhC:0', 'gt:advhA:0', 'gt:advhM:0')] },
        });
      });
    }
    return safeAction(st, project, lang, edit, 'gt:adv:h', async () => {
      if (action === 'advhC') await continueHistory(project, op, ctx.opts);
      else await abortHistory(project, op, ctx.opts);
      adv.historyOp = null;
      log('git: история:', st.userId, project, action, op);
      return edit({
        text: th(action === 'advhC' ? 'git.adv.histContinued' : 'git.adv.histAborted', lang),
        markup: { inline_keyboard: [backRow(lang, 'gt:adv:h')] },
      });
    });
  }
  const hash = recall(st, arg)?.hash ?? advSlot.get(st)?.hash;
  if (!hash) return ack(t('proj.stale', lang));
  if (action === 'advh') {
    await ack();
    adv.hash = hash;
    return edit(historyItemView(st, hash, lang));
  }
  if (action === 'advhu') {
    await ack();
    return edit({
      text: th('git.adv.undoAsk', lang, { hash: code(hash) }),
      markup: { inline_keyboard: [
        [{ text: t('git.adv.undoSoft', lang), callback_data: 'gt:advhU:s' }],
        [{ text: t('git.adv.undoMixed', lang), callback_data: 'gt:advhU:m' }],
        backRow(lang, 'gt:adv:h'),
      ] },
    });
  }
  if (action === 'advhU') {
    return safeAction(st, project, lang, edit, 'gt:adv:h', async () => {
      const mode = arg === 's' ? 'soft' : 'mixed';
      const r = await undoCommit(project, mode, ctx.opts);
      adv.historyOp = null;
      adv.headHash = r.hash;
      log('git: отмена коммита:', st.userId, project, mode, r.hash);
      const v = await h.view();
      return edit({ text: `${th('git.adv.undone', lang, { hash: code(r.hash) })}\n\n${v.text}`, markup: v.markup });
    });
  }
  await ack();
  if (action === 'advhd') {
    return edit(diffView(st, hash, await commitShow(project, hash, ctx.opts), lang, edit));
  }
  if (action === 'advhr' || action === 'advhp') {
    return edit({
      text: th(action === 'advhr' ? 'git.adv.revertAsk' : 'git.adv.cherryAsk', lang, { hash: code(hash) }),
      markup: { inline_keyboard: [[{ text: t('git.adv.yes', lang), callback_data: `gt:${action === 'advhr' ? 'advhR' : 'advhP'}:0` }, ...backRow(lang, 'gt:adv:h')]] },
    });
  }
  return safeAction(st, project, lang, edit, 'gt:adv:h', async () => {
    try {
      const r = action === 'advhR' ? await revertCommit(project, hash, ctx.opts) : await cherryPickCommit(project, hash, ctx.opts);
      adv.historyOp = null;
      log('git: история:', st.userId, project, action, hash);
      return edit({ text: th(action === 'advhR' ? 'git.adv.reverted' : 'git.adv.cherryDone', lang, { hash: code(r.hash) }), markup: { inline_keyboard: [backRow(lang, 'gt:adv:h')] } });
    } catch (e) {
      const conflicts = await conflictFiles(project, ctx.opts);
      if (!conflicts.length) throw e;
      adv.historyOp = action === 'advhR' ? 'revert' : 'cherry-pick';
      return edit({
        text: th('git.adv.conflicts', lang, { files: conflicts.map((f) => code(f)).join('\n') }),
        markup: { inline_keyboard: [conflictRow(lang, 'gt:advhC:0', 'gt:advhA:0', 'gt:advhM:0')] },
      });
    }
  });
}

export { doCommit, onCommitAction, onHistoryAction };
