// @ts-check
// Действия с ветками, сравнение и слияние advanced-Git.
import { log, say } from '../../../ctx.mjs';
import { switchBranch } from '../../../gitInspect.mjs';
import { recall } from '../../../gitKeys.mjs';
import { t } from '../../../i18n.mjs';
import { setPendingInput } from '../../../pendingInput.mjs';
import { th } from '../../../ui.mjs';
import {
  abortMerge, compareBranches, compareDiff, continueMerge, deleteBranch, deleteRemoteBranch, markResolved,
  mergeChanges, pushBranch, setUpstream,
} from '../domain/index.mjs';
import { advOf, backRow, branchRef, code, conflictRow, diffView, esc, HTML, remoteRef, safeAction } from './shared.mjs';
import { branchActionsView, branchesView } from './views.mjs';

async function branchOperation(st, h, ctx, view) {
  const { arg, lang, ack, edit, project } = h;
  const adv = advOf(st);
  const meta = recall(st, h.pageStr) ?? {};
  const value = meta.branch;
  await ack();
  if (arg === 'n') {
    setPendingInput(st, 'gitBranchNew');
    return say(st.to, t('git.adv.branchNewAsk', lang), { ...HTML, reply_markup: { inline_keyboard: [backRow(lang, 'gt:adv:b')] } });
  }
  if (arg === 'p') return edit(await branchesView(st, project, ctx.opts, lang, Number(h.pageStr) || 0));
  if (arg === 'o') return edit(branchActionsView(meta, h.pageStr, lang));
  if (arg === 'm') {
    if (!value) return edit({ text: t('proj.stale', lang) });
    setPendingInput(st, 'gitBranchRename', { branch: value });
    return say(st.to, th('git.adv.branchRenameAsk', lang, { branch: code(value) }), { ...HTML, reply_markup: { inline_keyboard: [backRow(lang, `gt:advb:o:${h.pageStr}`)] } });
  }
  if (arg === 'f') {
    if (!value) return edit({ text: t('proj.stale', lang) });
    adv.force = { branch: value };
    return edit({ text: th('git.adv.branchForceAsk', lang, { branch: code(value) }), markup: { inline_keyboard: [[{ text: t('git.adv.yes', lang), callback_data: `gt:advb:F:${h.pageStr}` }, ...backRow(lang, `gt:advb:o:${h.pageStr}`)]] } });
  }
  if (arg === 's' || arg === 'u' || arg === 'P' || arg === 'F') {
    return safeAction(st, project, lang, edit, 'gt:adv:b', async () => {
      if (!value) return edit({ text: t('proj.stale', lang) });
      let note;
      if (arg === 's') {
        await switchBranch(project, { name: value, local: meta.local, remoteName: meta.remoteName }, ctx.opts);
        note = th('git.adv.branchSwitched', lang, { branch: code(branchRef(meta, value)) });
      } else if (arg === 'u') {
        const upstream = await setUpstream(project, value, ctx.opts, { remote: meta.remoteName });
        note = th('git.adv.branchUpstreamDone', lang, { branch: code(value), upstream: code(upstream) });
      } else {
        const force = arg === 'F';
        const branch = force ? adv.force?.branch : value;
        if (!branch) return edit({ text: t('proj.stale', lang) });
        await pushBranch(project, branch, ctx.net ?? ctx.opts, { force, remote: meta.remoteName });
        note = th(force ? 'git.adv.branchForceDone' : 'git.adv.branchPushed', lang, { branch: code(branch) });
        if (force) adv.force = null;
      }
      log('git: ветка:', st.userId, project, arg, value ?? '');
      const v = await branchesView(st, project, ctx.opts, lang, adv.branchPage ?? 0);
      return edit({ text: `${note}\n\n${v.text}`, markup: v.markup });
    });
  }
  if (arg === 'c') {
    const ref = branchRef(meta, value);
    adv.compare = adv.compare.includes(ref) ? adv.compare.filter((b) => b !== ref) : [...adv.compare, ref].slice(-2);
    return edit(await branchesView(st, project, ctx.opts, lang, adv.branchPage ?? 0));
  }
  if (arg === 'C') {
    if (adv.compare.length !== 2) return edit({ text: t('git.adv.compareNeed', lang), markup: { inline_keyboard: [backRow(lang, 'gt:adv:b')] } });
    const r = await compareBranches(project, adv.compare[0], adv.compare[1], ctx.opts);
    const lines = r.commits.slice(0, 20).map((c) => `${c.side === 'ahead' ? '‹' : '›'} ${esc(c.hash)} ${esc(c.subject)}`);
    const rows = [[{ text: t('git.adv.compareDiff', lang), callback_data: 'gt:advb:Y' }]];
    rows.push(backRow(lang, 'gt:adv:b'));
    return edit({
      text: `${th('git.adv.compareHead', lang, { left: code(r.left), right: code(r.right), ahead: r.ahead, behind: r.behind })}\n\n${lines.join('\n') || '—'}`,
      markup: { inline_keyboard: rows },
    });
  }
  if (arg === 'Y') {
    if (adv.compare.length !== 2) return edit({ text: t('git.adv.compareNeed', lang), markup: { inline_keyboard: [backRow(lang, 'gt:adv:b')] } });
    return safeAction(st, project, lang, edit, 'gt:adv:b', async () => {
      const [left, right] = adv.compare;
      return edit(diffView(st, `${left}...${right}`, await compareDiff(project, left, right, ctx.opts), lang, edit, {
        title: th('git.adv.compareDiffHead', lang, { left: code(left), right: code(right) }),
        fileBase: `compare-${left}-${right}`,
        back: 'gt:advb:C',
      }));
    });
  }
  if (arg === 'g' || arg === 'e') {
    adv.merge = { branch: value, target: branchRef(meta, value), mode: arg === 'g' ? 'merge' : 'rebase' };
    return edit({ text: th(arg === 'g' ? 'git.adv.mergeAsk' : 'git.adv.rebaseAsk', lang, { branch: code(branchRef(meta, value)) }), markup: { inline_keyboard: [[{ text: t('git.adv.yes', lang), callback_data: `gt:advb:${arg === 'g' ? 'G' : 'E'}:0` }, ...backRow(lang, 'gt:adv:b')]] } });
  }
  if (arg === 'd' || arg === 'r') {
    adv.branch = value;
    return edit({ text: th(arg === 'd' ? 'git.adv.branchDelAsk' : 'git.adv.remoteBranchDelAsk', lang, { branch: code(arg === 'r' ? remoteRef(meta, value) : value) }), markup: { inline_keyboard: [[{ text: t('git.adv.yes', lang), callback_data: `gt:advb:${arg === 'd' ? 'D' : 'R'}:0` }, ...backRow(lang, 'gt:adv:b')]] } });
  }
  if (arg === 'k' || arg === 'K' || arg === 'M') {
    return safeAction(st, project, lang, edit, 'gt:adv:b', async () => {
      const mode = adv.merge?.mode ?? 'merge';
      if (arg === 'M') {
        const r = await markResolved(project, ctx.opts);
        adv.merge = { ...adv.merge, conflicts: r.remaining };
        const files = r.remaining.map((f) => code(f)).join('\n') || '—';
        return edit({
          text: `${th('git.adv.markedResolved', lang, { n: r.files.length, m: r.remaining.length })}\n\n${th('git.adv.conflicts', lang, { files })}`,
          markup: { inline_keyboard: [conflictRow(lang, 'gt:advb:k:0', 'gt:advb:K:0', 'gt:advb:M:0')] },
        });
      }
      if (arg === 'K') await abortMerge(project, mode, ctx.opts);
      else await continueMerge(project, mode, ctx.opts);
      adv.merge = null;
      const v = await view();
      return edit({ text: `${th(arg === 'K' ? 'git.adv.mergeAborted' : 'git.adv.mergeDone', lang)}\n\n${v.text}`, markup: v.markup });
    });
  }
  return safeAction(st, project, lang, edit, 'gt:adv:b', async () => {
    let conflicts = [];
    if (arg === 'D' || arg === 'R') {
      const name = adv.branch ?? value;
      if (arg === 'R') await deleteRemoteBranch(project, name, ctx.net ?? ctx.opts, { remote: meta.remoteName });
      else await deleteBranch(project, name, ctx.opts);
      log('git: ветка удалена:', st.userId, project, name, arg === 'R' ? '(сервер)' : '');
    } else {
      const name = adv.merge?.branch ?? value;
      const target = adv.merge?.target ?? branchRef(meta, value);
      const mode = adv.merge?.mode ?? (arg === 'E' ? 'rebase' : 'merge');
      const r = await mergeChanges(project, target, mode, ctx.opts);
      conflicts = r.conflicts;
      adv.merge = { branch: name, target, mode, conflicts };
      log('git: слияние:', st.userId, project, mode, name, conflicts.length ? 'конфликты' : '');
    }
    if (conflicts.length) {
      return edit({
        text: `${th('git.adv.conflicts', lang, { files: conflicts.map((f) => code(f)).join('\n') })}`,
        markup: { inline_keyboard: [conflictRow(lang, 'gt:advb:k:0', 'gt:advb:K:0', 'gt:advb:M:0')] },
      });
    }
    const v = await view();
    return edit({ text: `${th('git.adv.mergeStarted', lang)}\n\n${v.text}`, markup: v.markup });
  });
}

export { branchOperation };
