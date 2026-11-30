import { log, say } from './ctx.mjs';
import { isSecretName } from './files.mjs';
import { canManageFiles } from './filesUi.mjs';
import {
  abortMerge, addRemote, amendCommit, cherryPickCommit, commitHistory, commitSelection, commitShow, compareBranches,
  continueMerge, createTag, deleteBranch, deleteRemoteBranch, deleteTag, listRemotes, listTags,
  lfsStatus, mergeChanges, pushTag, removeRemote, repoSecurityInfo, revertCommit, setRemoteUrl, stashApply,
  stashDrop, stashList, stashSave, submoduleStatus, submoduleUpdate, tagName,
} from './gitAdvanced.mjs';
import { listMergeRequests, mergeRequestStatus } from './gitApi.mjs';
import { GIT_BUSY, failText, gitNetOpts, gitOpts, repoOf, withGitLock } from './gitCtx.mjs';
import { changedFiles, hasCommits, listBranches } from './gitInspect.mjs';
import { recall, remember } from './gitKeys.mjs';
import { t } from './i18n.mjs';
import { clearPendingInput, renewPendingInput, setPendingInput } from './pendingInput.mjs';
import { errorRootOf } from './state.mjs';
import { escHtml } from './telegram.mjs';
import { hCode, th } from './ui.mjs';
import { btnText, cbCtx, fmtDate } from './uiActions.mjs';

export const ADV_ACTIONS = ['adv', 'advm', 'advh', 'advhd', 'advhr', 'advhR', 'advhp', 'advhP', 'advs', 'advb', 'advt', 'advr', 'advx', 'advmr'];
export const ADV_INPUTS = ['gitCommitMessage', 'gitStashMessage', 'gitTagName', 'gitTagMessage', 'gitRemoteName', 'gitRemoteUrl'];

const HTML = { parse_mode: 'HTML', link_preview_options: { is_disabled: true } };

const backRow = (lang, cb = 'gt:v') => [{ text: t('btn.back', lang), callback_data: cb }];
const advOf = (st) => (st.gitAdv ??= { selection: [], compare: [], mrState: 'all', merge: null });
const esc = (value) => escHtml(String(value ?? ''));
const code = (value) => hCode(String(value ?? '—'));
const short = (value, n = 70) => {
  const s = String(value ?? '');
  return [...s].length > n ? `${[...s].slice(0, n - 1).join('')}…` : s;
};
const mark = (state) => ({ open: '🟢', opened: '🟢', merged: '🟣', closed: '⚪️', success: '✅', failed: '❌', running: '⏳' }[String(state ?? '').toLowerCase()] ?? '•');

async function context(st, project) {
  const repo = await repoOf(st, project);
  if (!repo) return null;
  return { repo, opts: gitOpts(st, project, repo.account), net: repo.account ? gitNetOpts(st, project, repo) : null };
}

function menuView(lang) {
  return {
    text: th('git.adv.head', lang),
    markup: { inline_keyboard: [
      [{ text: t('git.adv.commit', lang), callback_data: 'gt:adv:c' }, { text: t('git.adv.history', lang), callback_data: 'gt:adv:h' }],
      [{ text: t('git.adv.stash', lang), callback_data: 'gt:adv:s' }, { text: t('git.adv.branches', lang), callback_data: 'gt:adv:b' }],
      [{ text: t('git.adv.mrs', lang), callback_data: 'gt:adv:m' }, { text: t('git.adv.tags', lang), callback_data: 'gt:adv:t' }],
      [{ text: t('git.adv.remotes', lang), callback_data: 'gt:adv:r' }, { text: t('git.adv.extras', lang), callback_data: 'gt:adv:x' }],
      backRow(lang),
    ] },
  };
}

async function commitView(st, project, opts, lang) {
  const adv = advOf(st);
  const { files } = await changedFiles(project, opts);
  const usable = files.filter((f) => f.kind !== 'conflict' && !isSecretName(`/${f.path}`));
  adv.selection = adv.selection.filter((p) => usable.some((f) => f.path === p));
  const rows = usable.slice(0, 30).map((f) => [{
    text: btnText(`${adv.selection.includes(f.path) ? '☑' : '☐'} ${short(f.path, 44)}`),
    callback_data: `gt:advm:x:${remember(st, { path: f.path })}`,
  }]);
  rows.push([
    { text: t('git.adv.commitMsg', lang), callback_data: 'gt:advm:m', style: 'success' },
    { text: t('git.adv.commitNow', lang), callback_data: 'gt:advm:i' },
  ]);
  rows.push([{ text: t('git.adv.commitAll', lang), callback_data: 'gt:advm:u' }, { text: t('git.adv.amend', lang), callback_data: 'gt:advm:a' }]);
  rows.push(backRow(lang, 'gt:adv:'));
  const note = files.length > usable.length ? `\n\n<i>${th('git.adv.secretSkip', lang, { n: files.length - usable.length })}</i>` : '';
  return { text: th('git.adv.commitHead', lang, { n: adv.selection.length, total: usable.length }) + note, markup: { inline_keyboard: rows } };
}

async function doCommit(st, project, opts, paths, message, lang, edit, view, { amend = false } = {}) {
  const result = await withGitLock(st, async () => {
    try {
      await edit({ text: th('git.adv.working', lang) });
      const r = amend
        ? { committed: true, hash: await amendCommit(project, message, opts), skipped: [], tracked: [], ignoreWarning: false }
        : await commitSelection(project, paths, message, opts);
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

async function historyView(st, project, opts, lang) {
  const list = await commitHistory(project, opts, { limit: 20 });
  const rows = list.map((c) => [{ text: btnText(`${c.short} ${short(c.subject, 46)}`), callback_data: `gt:advh:${remember(st, { hash: c.hash })}` }]);
  rows.push(backRow(lang, 'gt:adv:'));
  return { text: th('git.adv.historyHead', lang, { n: list.length }), markup: { inline_keyboard: rows } };
}

function historyItemView(_st, hash, lang) {
  return {
    text: th('git.adv.historyItem', lang, { hash: code(hash) }),
    markup: { inline_keyboard: [
      [{ text: t('git.adv.diffBtn', lang), callback_data: 'gt:advhd:0' }, { text: t('git.adv.revertBtn', lang), callback_data: 'gt:advhr:0' }],
      [{ text: t('git.adv.cherryBtn', lang), callback_data: 'gt:advhp:0' }, ...backRow(lang, 'gt:adv:h')],
    ] },
  };
}

async function stashView(st, project, opts, lang) {
  const list = await stashList(project, opts);
  const rows = list.map((s) => {
    const key = remember(st, { id: s.id });
    return [{ text: btnText(`${s.id} ${short(s.message, 38)}`), callback_data: `gt:advs:a:${key}` }, { text: '🗑', callback_data: `gt:advs:d:${key}` }];
  });
  rows.push([{ text: t('git.adv.stashSave', lang), callback_data: 'gt:advs:n', style: 'success' }, ...backRow(lang, 'gt:adv:')]);
  return { text: th('git.adv.stashHead', lang, { n: list.length }), markup: { inline_keyboard: rows } };
}

async function branchesView(st, project, _repo, opts, _net, lang) {
  const { current, branches } = await listBranches(project, opts);
  const protectedNames = new Set(['main', 'master', 'develop', 'release', 'HEAD']);
  const rows = [];
  for (const b of branches) {
    const key = remember(st, { branch: b.name });
    const row = [{ text: btnText(`${b.current ? '✓' : b.local ? '🌿' : '☁️'} ${short(b.name, 40)}`), callback_data: `gt:advb:c:${key}` }];
    if (!b.current && !protectedNames.has(b.name)) row.push({ text: '🗑', callback_data: `gt:advb:d:${key}` }, { text: '🌐🗑', callback_data: `gt:advb:r:${key}` });
    rows.push(row);
    if (!b.current) rows.push([{ text: t('git.adv.merge', lang), callback_data: `gt:advb:g:${key}` }, { text: t('git.adv.rebase', lang), callback_data: `gt:advb:e:${key}` }]);
  }
  const adv = advOf(st);
  rows.push([{ text: t('git.adv.compare', lang), callback_data: 'gt:advb:C' }, ...backRow(lang, 'gt:adv:')]);
  const chosen = adv.compare.map((b) => code(b)).join(' ↔ ') || '—';
  return { text: th('git.adv.branchHead', lang, { current: code(current ?? '—'), chosen }), markup: { inline_keyboard: rows } };
}

async function tagsView(st, project, opts, lang) {
  const list = await listTags(project, opts);
  const rows = list.map((name) => {
    const key = remember(st, { tag: name });
    return [{ text: btnText(`🏷 ${short(name, 42)}`), callback_data: `gt:advt:p:${key}` }, { text: '🗑', callback_data: `gt:advt:d:${key}` }];
  });
  rows.push([{ text: t('git.adv.tagNew', lang), callback_data: 'gt:advt:n', style: 'success' }, ...backRow(lang, 'gt:adv:')]);
  return { text: th('git.adv.tagHead', lang, { n: list.length }), markup: { inline_keyboard: rows } };
}

async function remotesView(project, opts, lang) {
  const list = await listRemotes(project, opts);
  const rows = list.map((r) => [{ text: btnText(`${r.name} — ${short(r.url, 36)}`), callback_data: `gt:advr:u:${r.name}` }, { text: '🗑', callback_data: `gt:advr:d:${r.name}` }]);
  rows.push([{ text: t('git.adv.remoteAdd', lang), callback_data: 'gt:advr:n', style: 'success' }, ...backRow(lang, 'gt:adv:')]);
  return { text: th('git.adv.remoteHead', lang, { n: list.length }), markup: { inline_keyboard: rows } };
}

async function extrasView(project, opts, lang) {
  const [subs, lfs, security] = await Promise.all([submoduleStatus(project, opts), lfsStatus(project, opts), repoSecurityInfo(project, opts)]);
  const lines = [
    th('git.adv.subHead', lang, { n: subs.length }),
    ...subs.slice(0, 10).map((s) => `• ${esc(s.path)} — ${esc(s.status)}`),
    lfs.available ? th('git.adv.lfsHead', lang, { n: lfs.files.length }) : t('git.adv.lfsNone', lang),
    th('git.adv.security', lang, { key: code(security.signingKey ?? '—'), gpg: esc(security.gpgSign ?? '—'), ssh: code(security.sshCommand ?? '—') }),
  ];
  return {
    text: lines.join('\n\n'),
    markup: { inline_keyboard: [[{ text: t('git.adv.subUpdate', lang), callback_data: 'gt:advx:u' }, ...backRow(lang, 'gt:adv:')]] },
  };
}

async function mrView(st, _project, repo, lang) {
  if (!repo?.account) return { text: th('git.needAccount', lang, { host: repo?.host?.label ?? 'Git' }), markup: { inline_keyboard: [backRow(lang, 'gt:adv:')] } };
  const adv = advOf(st);
  const list = await listMergeRequests(repo.host, repo.account.token, repo.state.remote, { state: adv.mrState, limit: 20 });
  const rows = list.map((mr) => {
    const key = remember(st, { number: mr.number });
    return [{ text: btnText(`${mark(mr.state)} #${mr.number} ${short(mr.title, 34)}`), callback_data: `gt:advmr:${key}` }];
  });
  rows.push([
    { text: t('git.adv.mrOpen', lang), callback_data: 'gt:adv:o' },
    { text: t('git.adv.mrClosed', lang), callback_data: 'gt:adv:c' },
    { text: t('git.adv.mrAll', lang), callback_data: 'gt:adv:a' },
  ]);
  rows.push(backRow(lang, 'gt:adv:'));
  return { text: th('git.adv.mrHead', lang, { n: list.length }), markup: { inline_keyboard: rows } };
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
    setPendingInput(st, arg === 'a' ? 'gitCommitMessage' : 'gitCommitMessage', { amend: arg === 'a' });
    return say(st.to, t(arg === 'a' ? 'git.adv.amendAsk' : 'git.adv.messageAsk', lang), { ...HTML, reply_markup: { inline_keyboard: [backRow(lang, 'gt:adv:c')] } });
  }
  if (arg === 'u' || arg === 'i') {
    let paths = adv.selection;
    if (arg === 'u') {
      const { files } = await changedFiles(project, ctx.opts);
      paths = files.filter((f) => f.kind !== 'conflict' && !isSecretName(`/${f.path}`)).map((f) => f.path);
    }
    if (!paths.length) return edit({ text: t('git.adv.selectFirst', lang), markup: { inline_keyboard: [backRow(lang, 'gt:adv:c')] } });
    return doCommit(st, project, ctx.opts, paths, t('git.autoMessage', lang, { date: fmtDate(new Date().toISOString(), lang) }), lang, edit, view);
  }
  return ack(t('proj.stale', lang));
}

async function onHistoryAction(st, h, ctx) {
  const { action, arg, lang, ack, edit, project } = h;
  const hash = st.gitAdv?.hash ?? recall(st, arg)?.hash;
  if (!hash) return ack(t('proj.stale', lang));
  if (action === 'advh') {
    await ack();
    advOf(st).hash = hash;
    return edit(historyItemView(st, hash, lang));
  }
  await ack();
  if (action === 'advhd') {
    const diff = (await commitShow(project, hash, ctx.opts)).slice(0, 12000);
    return edit({
      text: `${th('git.adv.diffOf', lang, { hash: code(hash) })}\n<pre><code class="language-diff">${esc(diff)}</code></pre>`,
      markup: { inline_keyboard: [backRow(lang, 'gt:adv:h')] },
    });
  }
  if (action === 'advhr' || action === 'advhp') {
    return edit({
      text: th(action === 'advhr' ? 'git.adv.revertAsk' : 'git.adv.cherryAsk', lang, { hash: code(hash) }),
      markup: { inline_keyboard: [[{ text: t('git.adv.yes', lang), callback_data: `gt:${action === 'advhr' ? 'advhR' : 'advhP'}:0` }, ...backRow(lang, 'gt:adv:h')]] },
    });
  }
  return safeAction(st, project, lang, edit, 'gt:adv:h', async () => {
    const r = action === 'advhR' ? await revertCommit(project, hash, ctx.opts) : await cherryPickCommit(project, hash, ctx.opts);
    log('git: история:', st.userId, project, action, hash);
    return edit({ text: th(action === 'advhR' ? 'git.adv.reverted' : 'git.adv.cherryDone', lang, { hash: code(r.hash) }), markup: { inline_keyboard: [backRow(lang, 'gt:adv:h')] } });
  });
}

async function onStashAction(st, h, ctx, view) {
  const { arg, lang, ack, edit, project } = h;
  await ack();
  if (arg === 'n') {
    setPendingInput(st, 'gitStashMessage');
    return say(st.to, t('git.adv.stashAsk', lang), { ...HTML, reply_markup: { inline_keyboard: [backRow(lang, 'gt:adv:s')] } });
  }
  const adv = advOf(st);
  const id = arg === 'D' ? adv.stash : (arg === 'a' || arg === 'd' ? recall(st, h.pageStr)?.id : null);
  if ((arg === 'a' || arg === 'd' || arg === 'D') && !id) return edit({ text: t('proj.stale', lang) });
  if (arg === 'd') {
    adv.stash = id;
    return edit({ text: th('git.adv.stashDropAsk', lang, { id: code(id) }), markup: { inline_keyboard: [[{ text: t('git.adv.yes', lang), callback_data: 'gt:advs:D:0' }, ...backRow(lang, 'gt:adv:s')]] } });
  }
  return safeAction(st, project, lang, edit, 'gt:adv:s', async () => {
    if (arg === 'a') await stashApply(project, id, ctx.opts);
    if (arg === 'D') {
      await stashDrop(project, id, ctx.opts);
      adv.stash = null;
    }
    log('git: stash:', st.userId, project, arg, id ?? '');
    const v = await view();
    return edit({ text: `${th(arg === 'a' ? 'git.adv.stashApplied' : 'git.adv.stashDropped', lang, { id: code(id ?? '—') })}\n\n${v.text}`, markup: v.markup });
  });
}

async function branchOperation(st, h, ctx, view) {
  const { arg, lang, ack, edit, project } = h;
  const adv = advOf(st);
  const value = recall(st, h.pageStr)?.branch;
  await ack();
  if (arg === 'c') {
    adv.compare = adv.compare.includes(value) ? adv.compare.filter((b) => b !== value) : [...adv.compare, value].slice(-2);
    return edit(await branchesView(st, project, ctx.repo, ctx.opts, ctx.net, lang));
  }
  if (arg === 'C') {
    if (adv.compare.length !== 2) return edit({ text: t('git.adv.compareNeed', lang), markup: { inline_keyboard: [backRow(lang, 'gt:adv:b')] } });
    const r = await compareBranches(project, adv.compare[0], adv.compare[1], ctx.opts);
    const lines = r.commits.slice(0, 20).map((c) => `${c.side === 'ahead' ? '‹' : '›'} ${esc(c.hash)} ${esc(c.subject)}`);
    return edit({
      text: `${th('git.adv.compareHead', lang, { left: code(r.left), right: code(r.right), ahead: r.ahead, behind: r.behind })}\n\n${lines.join('\n') || '—'}`,
      markup: { inline_keyboard: [backRow(lang, 'gt:adv:b')] },
    });
  }
  if (arg === 'g' || arg === 'e') {
    adv.merge = { branch: value, mode: arg === 'g' ? 'merge' : 'rebase' };
    return edit({ text: th(arg === 'g' ? 'git.adv.mergeAsk' : 'git.adv.rebaseAsk', lang, { branch: code(value) }), markup: { inline_keyboard: [[{ text: t('git.adv.yes', lang), callback_data: `gt:advb:${arg === 'g' ? 'G' : 'E'}:0` }, ...backRow(lang, 'gt:adv:b')]] } });
  }
  if (arg === 'd' || arg === 'r') {
    adv.branch = value;
    return edit({ text: th(arg === 'd' ? 'git.adv.branchDelAsk' : 'git.adv.remoteBranchDelAsk', lang, { branch: code(value) }), markup: { inline_keyboard: [[{ text: t('git.adv.yes', lang), callback_data: `gt:advb:${arg === 'd' ? 'D' : 'R'}:0` }, ...backRow(lang, 'gt:adv:b')]] } });
  }
  if (arg === 'k' || arg === 'K') {
    return safeAction(st, project, lang, edit, 'gt:adv:b', async () => {
      const mode = adv.merge?.mode ?? 'merge';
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
      if (arg === 'R') await deleteRemoteBranch(project, name, ctx.net ?? ctx.opts);
      else await deleteBranch(project, name, ctx.opts);
      log('git: ветка удалена:', st.userId, project, name, arg === 'R' ? '(сервер)' : '');
    } else {
      const name = adv.merge?.branch ?? value;
      const mode = adv.merge?.mode ?? (arg === 'E' ? 'rebase' : 'merge');
      const r = await mergeChanges(project, name, mode, ctx.opts);
      conflicts = r.conflicts;
      adv.merge = { branch: name, mode, conflicts };
      log('git: слияние:', st.userId, project, mode, name, conflicts.length ? 'конфликты' : '');
    }
    if (conflicts.length) {
      return edit({
        text: `${th('git.adv.conflicts', lang, { files: conflicts.map((f) => code(f)).join('\n') })}`,
        markup: { inline_keyboard: [[{ text: t('git.adv.continue', lang), callback_data: 'gt:advb:k:0' }, { text: t('git.adv.abort', lang), callback_data: 'gt:advb:K:0' }]] },
      });
    }
    const v = await view();
    return edit({ text: `${th('git.adv.mergeStarted', lang)}\n\n${v.text}`, markup: v.markup });
  });
}

async function onTagAction(st, h, ctx, view) {
  const { arg, lang, ack, edit, project } = h;
  await ack();
  if (arg === 'n') {
    setPendingInput(st, 'gitTagName');
    return say(st.to, t('git.adv.tagAsk', lang), { ...HTML, reply_markup: { inline_keyboard: [backRow(lang, 'gt:adv:t')] } });
  }
  const adv = advOf(st);
  const tag = arg === 'D' ? adv.tag : recall(st, h.pageStr)?.tag;
  if ((arg === 'p' || arg === 'd' || arg === 'D') && !tag) return edit({ text: t('proj.stale', lang) });
  if (arg === 'd') {
    adv.tag = tag;
    return edit({ text: th('git.adv.tagDelAsk', lang, { tag: code(tag) }), markup: { inline_keyboard: [[{ text: t('git.adv.yes', lang), callback_data: 'gt:advt:D:0' }, ...backRow(lang, 'gt:adv:t')]] } });
  }
  return safeAction(st, project, lang, edit, 'gt:adv:t', async () => {
    if (arg === 'p') await pushTag(project, tag, ctx.net ?? ctx.opts);
    if (arg === 'D') {
      await deleteTag(project, tag, ctx.opts);
      adv.tag = null;
    }
    log('git: тег:', st.userId, project, arg, tag ?? '');
    const v = await view();
    return edit({ text: `${th(arg === 'p' ? 'git.adv.tagPushed' : 'git.adv.tagDeleted', lang, { tag: code(tag ?? '—') })}\n\n${v.text}`, markup: v.markup });
  });
}

async function onRemoteAction(st, h, ctx, view) {
  const { arg, lang, ack, edit, project } = h;
  const adv = advOf(st);
  await ack();
  if (arg === 'n') {
    setPendingInput(st, 'gitRemoteName', { action: 'add' });
    return say(st.to, t('git.adv.remoteNameAsk', lang), { ...HTML, reply_markup: { inline_keyboard: [backRow(lang, 'gt:adv:r')] } });
  }
  if (arg === 'u') {
    setPendingInput(st, 'gitRemoteUrl', { action: 'set', name: h.pageStr });
    return say(st.to, t('git.adv.remoteUrlAsk', lang), { ...HTML, reply_markup: { inline_keyboard: [backRow(lang, 'gt:adv:r')] } });
  }
  if (arg === 'd') {
    adv.remote = h.pageStr;
    return edit({ text: th('git.adv.remoteDelAsk', lang, { name: code(h.pageStr) }), markup: { inline_keyboard: [[{ text: t('git.adv.yes', lang), callback_data: 'gt:advr:D:0' }, ...backRow(lang, 'gt:adv:r')]] } });
  }
  return safeAction(st, project, lang, edit, 'gt:adv:r', async () => {
    const name = adv.remote;
    if (!name) return edit({ text: t('proj.stale', lang) });
    await removeRemote(project, name, ctx.opts);
    adv.remote = null;
    log('git: remote удалён:', st.userId, project, name);
    const v = await view();
    return edit({ text: `${th('git.adv.remoteDeleted', lang, { name: code(name) })}\n\n${v.text}`, markup: v.markup });
  });
}

async function onMrAction(st, h, ctx) {
  const { arg, lang, ack, edit } = h;
  const number = recall(st, arg)?.number;
  if (!number) return ack(t('proj.stale', lang));
  await ack();
  if (!ctx.repo?.account) return edit({ text: th('git.needAccount', lang, { host: ctx.repo?.host?.label ?? 'Git' }) });
  const status = await mergeRequestStatus(ctx.repo.host, ctx.repo.account.token, ctx.repo.state.remote, number);
  return edit({
    text: th('git.adv.mrStatus', lang, { n: number, state: `${mark(status.state)} ${esc(status.state)}`, checks: esc(status.checks ?? '—') }),
    markup: { inline_keyboard: [backRow(lang, 'gt:adv:m')] },
  });
}

export async function onAdvancedCallback(st, h) {
  const { action, arg, lang, ack, edit, project, view } = h;
  if (!project) return ack(t('state.projectGone', lang));
  const ctx = await context(st, project);
  if (!ctx) return ack(t('git.noRepo', lang));
  const needWrite = ['advm', 'advhr', 'advhR', 'advhp', 'advhP', 'advs', 'advb', 'advt', 'advr', 'advx'].includes(action);
  if (needWrite && !canManageFiles(st.userId)) return ack(t('files.noRights', lang));
  try {
    if (action === 'adv') {
      await ack();
      if (!arg) return edit(menuView(lang));
      if (arg === 'c') return edit(await commitView(st, project, ctx.opts, lang));
      if (arg === 'h') return edit(await historyView(st, project, ctx.opts, lang));
      if (arg === 's') return edit(await stashView(st, project, ctx.opts, lang));
      if (arg === 'b') return edit(await branchesView(st, project, ctx.repo, ctx.opts, ctx.net, lang));
      if (arg === 't') return edit(await tagsView(st, project, ctx.opts, lang));
      if (arg === 'r') return edit(await remotesView(project, ctx.opts, lang));
      if (arg === 'x') return edit(await extrasView(project, ctx.opts, lang));
      if (arg === 'm' || arg === 'o' || arg === 'c' || arg === 'a') {
        if (arg === 'o' || arg === 'c' || arg === 'a') advOf(st).mrState = arg === 'o' ? 'open' : arg === 'c' ? 'closed' : 'all';
        return edit(await mrView(st, project, ctx.repo, lang));
      }
      return ack(t('proj.stale', lang));
    }
    if (action === 'advm') return onCommitAction(st, h, ctx, view);
    if (['advh', 'advhd', 'advhr', 'advhR', 'advhp', 'advhP'].includes(action)) return onHistoryAction(st, h, ctx);
    if (action === 'advs') return onStashAction(st, h, ctx, view);
    if (action === 'advb') return branchOperation(st, h, ctx, view);
    if (action === 'advt') return onTagAction(st, h, ctx, view);
    if (action === 'advr') return onRemoteAction(st, h, ctx, view);
    if (action === 'advx') {
      await ack();
      return safeAction(st, project, lang, edit, 'gt:adv:x', async () => {
        await submoduleUpdate(project, ctx.opts);
        return edit(await extrasView(project, ctx.opts, lang));
      });
    }
    if (action === 'advmr') return onMrAction(st, h, ctx);
    return ack(t('proj.stale', lang));
  } catch (e) {
    log(`git: ${action}:`, e.message, '| пользователь', st.userId);
    await ack();
    return edit({ text: failText(e, lang, ctx.repo.host, errorRootOf(st.userId)), markup: { inline_keyboard: [backRow(lang, 'gt:adv:')] } });
  }
}

export async function onAdvancedInput(st, text, h) {
  const { wait, lang, project, send, view, now } = h;
  if (!project || !canManageFiles(st.userId)) return false;
  const ctx = await context(st, project);
  if (!ctx) return false;
  const value = text.trim();
  const adv = advOf(st);
  try {
    if (wait.kind === 'gitCommitMessage') {
      const message = [...value.split(/\r?\n/)[0]].slice(0, 200).join('') || t('git.autoMessage', lang, { date: fmtDate(new Date().toISOString(), lang) });
      const progress = await say(st.to, th('git.adv.working', lang), HTML);
      const edit = cbCtx(st, { message: { chat: { id: st.chatId }, message_id: progress?.message_id } }, {
        html: true,
        notModified: 'loose',
        label: 'git:',
        fallback: (text, markup, view) => send(view ?? { text, markup }),
      }).edit;
      await doCommit(st, project, ctx.opts, adv.selection, message, lang, edit, view, { amend: Boolean(wait.amend) });
      return true;
    }
    if (wait.kind === 'gitStashMessage') {
      clearPendingInput(st);
      const r = await stashSave(project, value.slice(0, 200) || t('git.autoMessage', lang, { date: fmtDate(new Date().toISOString(), lang) }), ctx.opts);
      const v = await view();
      await send({ ...v, text: `${th('git.adv.stashSaved', lang, { id: code(r.id) })}\n\n${v.text}` });
      return true;
    }
    if (wait.kind === 'gitTagName') {
      const name = await tagName(value, { cwd: project, ...ctx.opts });
      if (!name) {
        renewPendingInput(st, wait, now);
        await send({ text: t('git.adv.tagBad', lang) });
        return true;
      }
      adv.tagName = name;
      setPendingInput(st, 'gitTagMessage', { tag: name });
      await send({ text: th('git.adv.tagMessageAsk', lang, { tag: code(name) }) });
      return true;
    }
    if (wait.kind === 'gitTagMessage') {
      clearPendingInput(st);
      const name = await createTag(project, adv.tagName ?? wait.tag, value.slice(0, 200) || t('git.autoMessage', lang, { date: fmtDate(new Date().toISOString(), lang) }), ctx.opts);
      const v = await view();
      await send({ ...v, text: `${th('git.adv.tagCreated', lang, { tag: code(name) })}\n\n${v.text}` });
      return true;
    }
    if (wait.kind === 'gitRemoteName') {
      if (!/^[A-Za-z0-9._-]+$/.test(value) || value.startsWith('-')) {
        renewPendingInput(st, wait, now);
        await send({ text: t('git.adv.remoteBadName', lang) });
        return true;
      }
      const action = wait.action === 'set' ? 'set' : 'add';
      setPendingInput(st, 'gitRemoteUrl', { action, name: value });
      await send({ text: th('git.adv.remoteUrlAsk', lang, { name: code(value) }) });
      return true;
    }
    if (wait.kind === 'gitRemoteUrl') {
      clearPendingInput(st);
      const name = wait.name;
      if (wait.action === 'set') await setRemoteUrl(project, name, value, ctx.opts);
      else await addRemote(project, name, value, ctx.opts);
      const v = await view();
      await send({ ...v, text: `${th('git.adv.remoteSaved', lang, { name: code(name) })}\n\n${v.text}` });
      return true;
    }
    return false;
  } catch (e) {
    log('git: ввод:', e.message, '| пользователь', st.userId);
    await send({ text: failText(e, lang, ctx.repo.host, errorRootOf(st.userId)), parse_mode: 'HTML' });
    return true;
  }
}
