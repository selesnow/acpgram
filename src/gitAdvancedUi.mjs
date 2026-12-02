import { log, say } from './ctx.mjs';
import { isSecretName, safeFileName } from './files.mjs';
import { canManageFiles } from './filesUi.mjs';
import {
  abortHistory, abortMerge, addRemote, addSubmodule, amendCommit, checkBranch, cherryPickCommit, commitHistory, commitSelection, commitShow,
  compareBranches, compareDiff, conflictFiles, continueHistory, continueMerge, createLightweightTag, createTag, deleteBranch, deleteRemoteBranch,
  deleteRemoteTag, deleteTag, fetchRemote, listRemotes, listTags, lfsInstall, lfsPull, lfsStatus, lfsTrack, markResolved, mergeChanges, protectedBranches, pushAllTags, pushBranch, pushTag,
  removeRemote, renameBranch, renameRemote, repoSecurityInfo, revertCommit, setRemotePushUrl, setRemoteUrl, setUpstream, stashApply, stashBranch, stashDiff, stashDrop, stashList,
  stashPop, stashSave, submoduleStatus, submoduleUpdate, syncSubmodules, tagName, undoCommit,
} from './gitAdvanced.mjs';
import { listMergeRequests, mergeRequestStatus } from './gitApi.mjs';
import { commitAll } from './git.mjs';
import { GIT_BUSY, failText, gitNetOpts, gitOpts, repoOf, withGitLock } from './gitCtx.mjs';
import { changedFiles, createBranch, hasCommits, listBranches, switchBranch } from './gitInspect.mjs';
import { recall, remember } from './gitKeys.mjs';
import { t } from './i18n.mjs';
import { pageInfo, pageNav } from './pagination.mjs';
import { clearPendingInput, renewPendingInput, setPendingInput } from './pendingInput.mjs';
import { errorRootOf } from './state.mjs';
import { escHtml, RICH_LIMIT, sendBuffer } from './telegram.mjs';
import { hCode, th } from './ui.mjs';
import { btnText, cbCtx, fmtDate } from './uiActions.mjs';

export const ADV_ACTIONS = ['adv', 'advm', 'advh', 'advhd', 'advhr', 'advhR', 'advhp', 'advhP', 'advhC', 'advhA', 'advhM', 'advhu', 'advhU', 'advs', 'advb', 'advt', 'advr', 'advx', 'advmr'];
export const ADV_INPUTS = [
  'gitBranchNew', 'gitBranchRename', 'gitCommitMessage', 'gitStashMessage', 'gitStashBranch',
  'gitTagName', 'gitTagMessage', 'gitRemoteName', 'gitRemoteUrl',
  'gitSubmoduleUrl', 'gitSubmodulePath', 'gitLfsPattern',
];

const HTML = { parse_mode: 'HTML', link_preview_options: { is_disabled: true } };

const backRow = (lang, cb = 'gt:v') => [{ text: t('btn.back', lang), callback_data: cb }];
const conflictRow = (lang, cont, abort, mark) => [
  { text: t('git.adv.continue', lang), callback_data: cont },
  { text: t('git.adv.abort', lang), callback_data: abort },
  { text: t('git.adv.markResolved', lang), callback_data: mark },
];
const advOf = (st) => (st.gitAdv ??= { selection: [], compare: [], mrState: 'all', merge: null });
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
function diffView(st, hash, raw, lang, edit, { titleKey = 'git.adv.diffOf', title, fileBase = `commit-${String(hash).slice(0, 7)}`, back = 'gt:adv:h' } = {}) {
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

async function doCommit(st, project, opts, paths, message, lang, edit, view, { amend = false, all = false } = {}) {
  const result = await withGitLock(st, async () => {
    try {
      await edit({ text: th('git.adv.working', lang) });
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

async function historyView(st, project, opts, lang) {
  const list = await commitHistory(project, opts, { limit: 20 });
  advOf(st).headHash = list[0]?.hash ?? null;
  const rows = list.map((c) => [{ text: btnText(`${c.short} ${short(c.subject, 46)}`), callback_data: `gt:advh:${remember(st, { hash: c.hash })}` }]);
  rows.push(backRow(lang, 'gt:adv:'));
  return { text: th('git.adv.historyHead', lang, { n: list.length }), markup: { inline_keyboard: rows } };
}

function historyItemView(st, hash, lang) {
  const canUndo = st.gitAdv?.headHash === hash;
  return {
    text: th('git.adv.historyItem', lang, { hash: code(hash) }),
    markup: { inline_keyboard: [
      [{ text: t('git.adv.diffBtn', lang), callback_data: 'gt:advhd:0' }, { text: t('git.adv.revertBtn', lang), callback_data: 'gt:advhr:0' }],
      [{ text: t('git.adv.cherryBtn', lang), callback_data: 'gt:advhp:0' }, ...backRow(lang, 'gt:adv:h')],
      ...(canUndo ? [[{ text: t('git.adv.undoBtn', lang), callback_data: 'gt:advhu:0', style: 'danger' }]] : []),
    ] },
  };
}

async function stashView(st, project, opts, lang) {
  const list = await stashList(project, opts);
  const rows = [];
  for (const s of list) {
    const key = remember(st, { id: s.id });
    rows.push([{ text: btnText(`${s.id} ${short(s.message, 38)}`), callback_data: `gt:advs:a:${key}` }, { text: '🗑', callback_data: `gt:advs:d:${key}` }]);
    rows.push([
      { text: t('git.adv.stashPop', lang), callback_data: `gt:advs:p:${key}` },
      { text: t('git.adv.stashDiff', lang), callback_data: `gt:advs:s:${key}` },
      { text: t('git.adv.stashBranch', lang), callback_data: `gt:advs:b:${key}` },
    ]);
  }
  rows.push([{ text: t('git.adv.stashSave', lang), callback_data: 'gt:advs:n', style: 'success' }, ...backRow(lang, 'gt:adv:')]);
  return { text: th('git.adv.stashHead', lang, { n: list.length }), markup: { inline_keyboard: rows } };
}

function branchActionsView(meta, key, lang) {
  const branch = meta.branch;
  if (!branch) return { text: t('proj.stale', lang), markup: { inline_keyboard: [backRow(lang, 'gt:adv:b')] } };
  const removable = !meta.current && !protectedBranches().has(branch);
  const rows = [];
  if (!meta.current) rows.push([{ text: t('git.adv.branchSwitch', lang), callback_data: `gt:advb:s:${key}`, style: 'success' }]);
  if (meta.local) rows.push([{ text: t('git.adv.branchRename', lang), callback_data: `gt:advb:m:${key}` }]);
  if (meta.local && meta.remote) rows.push([{ text: t('git.adv.branchUpstream', lang), callback_data: `gt:advb:u:${key}` }]);
  if (meta.local) {
    rows.push([{ text: t('git.adv.branchPush', lang), callback_data: `gt:advb:P:${key}` }]);
    rows.push([{ text: t('git.adv.branchForce', lang), callback_data: `gt:advb:f:${key}`, style: 'danger' }]);
  }
  const remove = [];
  // удалять локальную ветку можно только если она есть локально, удалённую — только если есть на сервере
  if (removable && meta.local) remove.push({ text: `🗑 ${t('git.adv.branchDeleteLocal', lang)}`, callback_data: `gt:advb:d:${key}` });
  if (removable && meta.remote) remove.push({ text: `🌐🗑 ${t('git.adv.branchDeleteRemote', lang)}`, callback_data: `gt:advb:r:${key}` });
  if (remove.length) rows.push(remove);
  rows.push(backRow(lang, 'gt:adv:b'));
  return {
    text: th('git.adv.branchActionsHead', lang, { branch: code(branch), upstream: code(meta.upstream || '—') }),
    markup: { inline_keyboard: rows },
  };
}

async function branchesView(st, project, opts, lang, page = 0) {
  const { current, branches } = await listBranches(project, opts);
  const adv = advOf(st);
  adv.branchPage = page;
  const { page: shown, pages } = pageInfo(branches.length, BRANCH_PAGE, page);
  const rows = [];
  for (const b of branches.slice(shown * BRANCH_PAGE, (shown + 1) * BRANCH_PAGE)) {
    const key = remember(st, { branch: b.name, local: b.local, remote: b.remote, remoteName: b.remoteName, current: b.current, upstream: b.upstream });
    const row = [{ text: btnText(`${b.current ? '✓' : b.local ? '🌿' : '☁️'} ${short(branchLabel(b), 40)}`), callback_data: `gt:advb:c:${key}` }];
    if (!b.current) row.push({ text: '⇄', callback_data: `gt:advb:s:${key}` });
    row.push({ text: '⚙️', callback_data: `gt:advb:o:${key}` });
    rows.push(row);
    if (!b.current) rows.push([{ text: t('git.adv.merge', lang), callback_data: `gt:advb:g:${key}` }, { text: t('git.adv.rebase', lang), callback_data: `gt:advb:e:${key}` }]);
  }
  rows.push(...pageNav(shown, pages, (p) => `gt:advb:p:${p}`));
  rows.push([{ text: t('git.adv.branchNew', lang), callback_data: 'gt:advb:n', style: 'success' }, { text: t('git.adv.compare', lang), callback_data: 'gt:advb:C' }]);
  rows.push(backRow(lang, 'gt:adv:'));
  const chosen = adv.compare.map((b) => code(b)).join(' ↔ ') || '—';
  return { text: th('git.adv.branchHead', lang, { current: code(current ?? '—'), chosen }), markup: { inline_keyboard: rows } };
}

async function tagsView(st, project, opts, lang) {
  const list = await listTags(project, opts);
  const rows = list.map((name) => {
    const key = remember(st, { tag: name });
    return [
      { text: btnText(`🏷 ${short(name, 42)}`), callback_data: `gt:advt:p:${key}` },
      { text: '🗑', callback_data: `gt:advt:d:${key}` },
      { text: '🌐🗑', callback_data: `gt:advt:e:${key}` },
    ];
  });
  rows.push([{ text: t('git.adv.tagNew', lang), callback_data: 'gt:advt:n', style: 'success' }, { text: t('git.adv.tagLight', lang), callback_data: 'gt:advt:l' }]);
  if (list.length) rows.push([{ text: t('git.adv.tagPushAll', lang), callback_data: 'gt:advt:P' }]);
  rows.push(backRow(lang, 'gt:adv:'));
  return { text: th('git.adv.tagHead', lang, { n: list.length }), markup: { inline_keyboard: rows } };
}

function remoteActionsView(meta, key, lang) {
  const name = meta.remote;
  if (!name) return { text: t('proj.stale', lang), markup: { inline_keyboard: [backRow(lang, 'gt:adv:r')] } };
  return {
    text: th('git.adv.remoteActionsHead', lang, { name: code(name), fetch: code(meta.url ?? '—'), push: code(meta.pushUrl ?? meta.url ?? '—') }),
    markup: {
      inline_keyboard: [
        [{ text: t('git.adv.remoteSetFetch', lang), callback_data: `gt:advr:u:${key}` }],
        [{ text: t('git.adv.remoteSetPush', lang), callback_data: `gt:advr:p:${key}` }],
        [{ text: t('git.adv.remoteRename', lang), callback_data: `gt:advr:m:${key}` }],
        [{ text: t('git.adv.remoteFetch', lang), callback_data: `gt:advr:f:${key}`, style: 'success' }],
        [{ text: t('git.adv.remoteDel', lang), callback_data: `gt:advr:d:${key}`, style: 'danger' }],
        backRow(lang, 'gt:adv:r'),
      ],
    },
  };
}

async function remotesView(st, project, opts, lang) {
  const list = await listRemotes(project, opts);
  const rows = list.map((r) => {
    const key = remember(st, { remote: r.name, url: r.url, pushUrl: r.pushUrl });
    return [
      { text: btnText(`${r.name} — ${short(r.url, 36)}`), callback_data: `gt:advr:o:${key}` },
      { text: '⟳', callback_data: `gt:advr:f:${key}` },
      { text: '🗑', callback_data: `gt:advr:d:${key}` },
    ];
  });
  rows.push([{ text: t('git.adv.remoteAdd', lang), callback_data: 'gt:advr:n', style: 'success' }, ...backRow(lang, 'gt:adv:')]);
  return { text: th('git.adv.remoteHead', lang, { n: list.length }), markup: { inline_keyboard: rows } };
}

async function extrasView(project, opts, lang) {
  const [subs, lfs, security] = await Promise.all([submoduleStatus(project, opts), lfsStatus(project, opts), repoSecurityInfo(project, opts)]);
  const lines = [
    th('git.adv.subHead', lang, { n: subs.length }),
    ...subs.slice(0, 10).map((s) => `• ${esc(s.path)} — ${esc(s.status)}`),
    lfs.available ? th('git.adv.lfsHead', lang, { n: lfs.files.length }) : t('git.adv.lfsNone', lang),
    th('git.adv.security', lang, { key: code(security.signingKey ?? '—'), gpg: esc(security.gpgSign ?? '—'), ssh: security.sshCommand ? '✓' : '—' }),
  ];
  const rows = [
    [{ text: t('git.adv.subUpdate', lang), callback_data: 'gt:advx:u' }, { text: t('git.adv.subSync', lang), callback_data: 'gt:advx:s' }],
    [{ text: t('git.adv.subAdd', lang), callback_data: 'gt:advx:a', style: 'success' }],
  ];
  if (lfs.available) {
    rows.push([
      { text: t('git.adv.lfsInstall', lang), callback_data: 'gt:advx:i' },
      { text: t('git.adv.lfsTrack', lang), callback_data: 'gt:advx:t' },
      { text: t('git.adv.lfsPull', lang), callback_data: 'gt:advx:p' },
    ]);
  }
  rows.push(backRow(lang, 'gt:adv:'));
  return { text: lines.join('\n\n'), markup: { inline_keyboard: rows } };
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
    { text: t('git.adv.mrOpen', lang), callback_data: 'gt:adv:mo' },
    { text: t('git.adv.mrClosed', lang), callback_data: 'gt:adv:mc' },
    { text: t('git.adv.mrAll', lang), callback_data: 'gt:adv:ma' },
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
  const hash = recall(st, arg)?.hash ?? st.gitAdv?.hash;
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
  const needWrite = ['advm', 'advhr', 'advhR', 'advhp', 'advhP', 'advhC', 'advhA', 'advhM', 'advhu', 'advhU', 'advs', 'advb', 'advt', 'advr', 'advx'].includes(action);
  if (needWrite && !canManageFiles(st.userId)) return ack(t('files.noRights', lang));
  try {
    if (action === 'adv') {
      await ack();
      if (!arg) return edit(menuView(lang));
      if (arg === 'c') return edit(await commitView(st, project, ctx.opts, lang));
      if (arg === 'h') return edit(await historyView(st, project, ctx.opts, lang));
      if (arg === 's') return edit(await stashView(st, project, ctx.opts, lang));
      if (arg === 'b') return edit(await branchesView(st, project, ctx.opts, lang, 0));
      if (arg === 't') return edit(await tagsView(st, project, ctx.opts, lang));
      if (arg === 'r') return edit(await remotesView(st, project, ctx.opts, lang));
      if (arg === 'x') return edit(await extrasView(project, ctx.opts, lang));
      if (arg === 'm' || arg === 'mo' || arg === 'mc' || arg === 'ma') {
        if (arg === 'mo' || arg === 'mc' || arg === 'ma') advOf(st).mrState = arg === 'mo' ? 'open' : arg === 'mc' ? 'closed' : 'all';
        return edit(await mrView(st, project, ctx.repo, lang));
      }
      return ack(t('proj.stale', lang));
    }
    if (action === 'advm') return onCommitAction(st, h, ctx, view);
    if (['advh', 'advhd', 'advhr', 'advhR', 'advhp', 'advhP', 'advhC', 'advhA', 'advhM', 'advhu', 'advhU'].includes(action)) return onHistoryAction(st, h, ctx);
    if (action === 'advs') return onStashAction(st, h, ctx, view);
    if (action === 'advb') return branchOperation(st, h, ctx, view);
    if (action === 'advt') return onTagAction(st, h, ctx);
    if (action === 'advr') return onRemoteAction(st, h, ctx);
    if (action === 'advx') {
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
    if (wait.kind === 'gitBranchNew') {
      const branch = await checkBranch(project, value, ctx.opts);
      await createBranch(project, branch, ctx.opts);
      clearPendingInput(st);
      const v = await branchesView(st, project, ctx.opts, lang, 0);
      await send({ ...v, text: `${th('git.adv.branchCreated', lang, { branch: code(branch) })}\n\n${v.text}` });
      return true;
    }
    if (wait.kind === 'gitBranchRename') {
      const branch = await checkBranch(project, value, ctx.opts);
      await renameBranch(project, wait.branch, branch, ctx.opts);
      clearPendingInput(st);
      const v = await branchesView(st, project, ctx.opts, lang, adv.branchPage ?? 0);
      await send({ ...v, text: `${th('git.adv.branchRenamed', lang, { old: code(wait.branch), new: code(branch) })}\n\n${v.text}` });
      return true;
    }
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
      const note = r.saved ? th('git.adv.stashSaved', lang, { id: code(r.id) }) : t('git.adv.stashEmpty', lang);
      await send({ ...v, text: `${note}\n\n${v.text}` });
      return true;
    }
    if (wait.kind === 'gitStashBranch') {
      const branch = await checkBranch(project, value, ctx.opts);
      const created = await stashBranch(project, branch, wait.id, ctx.opts);
      clearPendingInput(st);
      const v = await view();
      await send({ ...v, text: `${th('git.adv.stashBranchCreated', lang, { branch: code(created), id: code(wait.id) })}\n\n${v.text}` });
      return true;
    }
    if (wait.kind === 'gitTagName') {
      const name = await tagName(value, { cwd: project, ...ctx.opts });
      if (!name) {
        renewPendingInput(st, wait, now);
        await send({ text: t('git.adv.tagBad', lang) });
        return true;
      }
      if (wait.lightweight) {
        const created = await createLightweightTag(project, name, ctx.opts);
        clearPendingInput(st);
        const v = await view();
        await send({ ...v, text: `${th('git.adv.tagCreatedLight', lang, { tag: code(created) })}\n\n${v.text}` });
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
      if (wait.action === 'rename') {
        await renameRemote(project, wait.name, value, ctx.opts);
        clearPendingInput(st);
        const v = await remotesView(st, project, ctx.opts, lang);
        await send({ ...v, text: `${th('git.adv.remoteRenamed', lang, { old: code(wait.name), new: code(value) })}\n\n${v.text}` });
        return true;
      }
      setPendingInput(st, 'gitRemoteUrl', { action: 'add', name: value });
      await send({ text: th('git.adv.remoteUrlAsk', lang, { name: code(value) }) });
      return true;
    }
    if (wait.kind === 'gitRemoteUrl') {
      clearPendingInput(st);
      const name = wait.name;
      if (wait.action === 'push') await setRemotePushUrl(project, name, value, ctx.opts);
      else if (wait.action === 'set') await setRemoteUrl(project, name, value, ctx.opts);
      else await addRemote(project, name, value, ctx.opts);
      const v = await remotesView(st, project, ctx.opts, lang);
      await send({ ...v, text: `${th('git.adv.remoteSaved', lang, { name: code(name) })}\n\n${v.text}` });
      return true;
    }
    if (wait.kind === 'gitSubmoduleUrl') {
      if (!/^https:\/\//i.test(value) || /\s/.test(value)) {
        renewPendingInput(st, wait, now);
        await send({ text: t('err.gitBadRemoteUrl', lang) });
        return true;
      }
      setPendingInput(st, 'gitSubmodulePath', { url: value });
      await send({ text: t('git.adv.subPathAsk', lang) });
      return true;
    }
    if (wait.kind === 'gitSubmodulePath') {
      await addSubmodule(project, wait.url, value, ctx.opts);
      clearPendingInput(st);
      const v = await extrasView(project, ctx.opts, lang);
      await send({ ...v, text: `${th('git.adv.subAdded', lang, { path: code(value) })}\n\n${v.text}` });
      return true;
    }
    if (wait.kind === 'gitLfsPattern') {
      await lfsTrack(project, value, ctx.opts);
      clearPendingInput(st);
      const v = await extrasView(project, ctx.opts, lang);
      await send({ ...v, text: `${th('git.adv.lfsTracked', lang, { pattern: code(value) })}\n\n${v.text}` });
      return true;
    }
    return false;
  } catch (e) {
    log('git: ввод:', e.message, '| пользователь', st.userId);
    await send({ text: failText(e, lang, ctx.repo.host, errorRootOf(st.userId)), parse_mode: 'HTML' });
    return true;
  }
}
