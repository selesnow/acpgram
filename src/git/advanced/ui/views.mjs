// @ts-check
// Экраны advanced-Git: меню, коммиты, история, stash, ветки, теги, remote, дополнительно, MR.
import { isSecretName } from '../../../files.mjs';
import { listMergeRequests } from '../../../gitApi.mjs';
import { changedFiles, listBranches } from '../../../gitInspect.mjs';
import { remember } from '../../../gitKeys.mjs';
import { t } from '../../../i18n.mjs';
import { pageInfo, pageNav } from '../../../pagination.mjs';
import { btnText } from '../../../uiActions.mjs';
import { th } from '../../../ui.mjs';
import {
  commitHistory, listRemotes, listTags, lfsStatus, protectedBranches, repoSecurityInfo, stashList, submoduleStatus,
} from '../domain/index.mjs';
import { advOf, backRow, branchLabel, BRANCH_PAGE, code, esc, mark, short, advSlot } from './shared.mjs';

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

async function historyView(st, project, opts, lang) {
  const list = await commitHistory(project, opts, { limit: 20 });
  advOf(st).headHash = list[0]?.hash ?? null;
  const rows = list.map((c) => [{ text: btnText(`${c.short} ${short(c.subject, 46)}`), callback_data: `gt:advh:${remember(st, { hash: c.hash })}` }]);
  rows.push(backRow(lang, 'gt:adv:'));
  return { text: th('git.adv.historyHead', lang, { n: list.length }), markup: { inline_keyboard: rows } };
}

function historyItemView(st, hash, lang) {
  const canUndo = advSlot.get(st)?.headHash === hash;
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

export { menuView, commitView, historyView, historyItemView, stashView, branchActionsView, branchesView, tagsView, remoteActionsView, remotesView, extrasView, mrView };
