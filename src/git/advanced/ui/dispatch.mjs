// @ts-check
// Диспетчер advanced-Git: callback_data, права на запись и обработка ввода.
import { log, say } from '../../../ctx.mjs';
import { canModifyProject } from '../../../abilities.mjs';
import { addRemote, checkBranch, createLightweightTag, createTag, renameBranch, renameRemote, setRemotePushUrl, setRemoteUrl, stashBranch, stashSave, tagName } from '../domain/index.mjs';
import { createBranch } from '../../../gitInspect.mjs';
import { failText } from '../../../gitCtx.mjs';
import { t } from '../../../i18n.mjs';
import { clearPendingInput, pendingKindsOf, renewPendingInput, setPendingInput } from '../../../pendingInput.mjs';
import { errorRootOf } from '../../../state.mjs';
import { cbCtx, fmtDate } from '../../../uiActions.mjs';
import { th } from '../../../ui.mjs';
import { advOf, backRow, code, context, HTML } from './shared.mjs';
import { branchesView, commitView, extrasView, historyView, menuView, mrView, remotesView, stashView, tagsView } from './views.mjs';
import { onCommitAction, onHistoryAction, doCommit } from './commits.mjs';
import { onStashAction } from './stash.mjs';
import { branchOperation } from './branches.mjs';
import { onTagAction } from './tags.mjs';
import { onRemoteAction } from './remotes.mjs';
import { EXTRAS_INPUT_HANDLERS, onExtrasAction } from './extras.mjs';
import { onMrAction } from './merge-requests.mjs';
import { ISSUE_INPUT_HANDLERS, onIssuesAction } from './issues.mjs';

export const ADV_ACTIONS = ['adv', 'advm', 'advh', 'advhd', 'advhr', 'advhR', 'advhp', 'advhP', 'advhC', 'advhA', 'advhM', 'advhu', 'advhU', 'advs', 'advb', 'advt', 'advr', 'advx', 'advmr', 'advi'];
export const ADV_INPUTS = pendingKindsOf('advanced');

// Действия, которые меняют репозиторий: без права управлять файлами проекта их не выполняем.
const NEED_WRITE = ['advm', 'advhr', 'advhR', 'advhp', 'advhP', 'advhC', 'advhA', 'advhM', 'advhu', 'advhU', 'advs', 'advb', 'advt', 'advr', 'advx'];

// Одно семейство кнопок истории: все они обслуживаются onHistoryAction.
const HISTORY_ACTIONS = ['advh', 'advhd', 'advhr', 'advhR', 'advhp', 'advhP', 'advhC', 'advhA', 'advhM', 'advhu', 'advhU'];

export async function onAdvancedCallback(st, h) {
  const { action, arg, lang, ack, edit, project, view } = h;
  if (!project) return ack(t('state.projectGone', lang));
  const ctx = await context(st, project);
  if (!ctx) return ack(t('git.noRepo', lang));
  const needWrite = NEED_WRITE.includes(action);
  if (needWrite && !canModifyProject(st.userId)) return ack(t('files.noRights', lang));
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
    if (HISTORY_ACTIONS.includes(action)) return onHistoryAction(st, h, ctx);
    if (action === 'advs') return onStashAction(st, h, ctx, view);
    if (action === 'advb') return branchOperation(st, h, ctx, view);
    if (action === 'advt') return onTagAction(st, h, ctx);
    if (action === 'advr') return onRemoteAction(st, h, ctx);
    if (action === 'advx') return onExtrasAction(st, h, ctx);
    if (action === 'advmr') return onMrAction(st, h, ctx);
    if (action === 'advi') return onIssuesAction(st, h, ctx); // ошибки и «Назад» обрабатывает сам модуль
    return ack(t('proj.stale', lang));
  } catch (e) {
    log(`git: ${action}:`, e.message, '| пользователь', st.userId);
    await ack();
    return edit({ text: failText(e, lang, ctx.repo.host, errorRootOf(st.userId)), markup: { inline_keyboard: [backRow(lang, 'gt:adv:')] } });
  }
}

/** Что делать с текстом, который ждёт действие «Дополнительно»: вид ожидания → обработчик. */
export const ADV_INPUT_HANDLERS = {
  async gitBranchNew(st, value, { lang, project, send }, ctx) {
    const branch = await checkBranch(project, value, ctx.opts);
    await createBranch(project, branch, ctx.opts);
    clearPendingInput(st);
    const v = await branchesView(st, project, ctx.opts, lang, 0);
    await send({ ...v, text: `${th('git.adv.branchCreated', lang, { branch: code(branch) })}\n\n${v.text}` });
    return true;
  },
  async gitBranchRename(st, value, { wait, lang, project, send }, ctx) {
    const adv = advOf(st);
    const branch = await checkBranch(project, value, ctx.opts);
    await renameBranch(project, wait.branch, branch, ctx.opts);
    clearPendingInput(st);
    const v = await branchesView(st, project, ctx.opts, lang, adv.branchPage ?? 0);
    await send({ ...v, text: `${th('git.adv.branchRenamed', lang, { old: code(wait.branch), new: code(branch) })}\n\n${v.text}` });
    return true;
  },
  async gitCommitMessage(st, value, { wait, lang, project, send, view }, ctx) {
    const adv = advOf(st);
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
  },
  async gitStashMessage(st, value, { lang, project, send, view }, ctx) {
    clearPendingInput(st);
    const r = await stashSave(project, value.slice(0, 200) || t('git.autoMessage', lang, { date: fmtDate(new Date().toISOString(), lang) }), ctx.opts);
    const v = await view();
    const note = r.saved ? th('git.adv.stashSaved', lang, { id: code(r.id) }) : t('git.adv.stashEmpty', lang);
    await send({ ...v, text: `${note}\n\n${v.text}` });
    return true;
  },
  async gitStashBranch(st, value, { wait, lang, project, send, view }, ctx) {
    const branch = await checkBranch(project, value, ctx.opts);
    const created = await stashBranch(project, branch, wait.id, ctx.opts);
    clearPendingInput(st);
    const v = await view();
    await send({ ...v, text: `${th('git.adv.stashBranchCreated', lang, { branch: code(created), id: code(wait.id) })}\n\n${v.text}` });
    return true;
  },
  async gitTagName(st, value, { wait, lang, project, send, view, now }, ctx) {
    const adv = advOf(st);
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
  },
  async gitTagMessage(st, value, { wait, lang, project, send, view }, ctx) {
    const adv = advOf(st);
    clearPendingInput(st);
    const name = await createTag(project, adv.tagName ?? wait.tag, value.slice(0, 200) || t('git.autoMessage', lang, { date: fmtDate(new Date().toISOString(), lang) }), ctx.opts);
    const v = await view();
    await send({ ...v, text: `${th('git.adv.tagCreated', lang, { tag: code(name) })}\n\n${v.text}` });
    return true;
  },
  async gitRemoteName(st, value, { wait, lang, project, send, now }, ctx) {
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
  },
  async gitRemoteUrl(st, value, { wait, lang, project, send }, ctx) {
    clearPendingInput(st);
    const name = wait.name;
    if (wait.action === 'push') await setRemotePushUrl(project, name, value, ctx.opts);
    else if (wait.action === 'set') await setRemoteUrl(project, name, value, ctx.opts);
    else await addRemote(project, name, value, ctx.opts);
    const v = await remotesView(st, project, ctx.opts, lang);
    await send({ ...v, text: `${th('git.adv.remoteSaved', lang, { name: code(name) })}\n\n${v.text}` });
    return true;
  },
  ...ISSUE_INPUT_HANDLERS,
  ...EXTRAS_INPUT_HANDLERS,
};

export async function onAdvancedInput(st, text, h) {
  const { wait, lang, project, send } = h;
  if (!project || !canModifyProject(st.userId)) return false;
  const ctx = await context(st, project);
  if (!ctx) return false;
  const value = text.trim();
  try {
    return await ADV_INPUT_HANDLERS[wait.kind](st, value, h, ctx);
  } catch (e) {
    log('git: ввод:', e.message, '| пользователь', st.userId);
    await send({ text: failText(e, lang, ctx.repo.host, errorRootOf(st.userId)), parse_mode: 'HTML' });
    return true;
  }
}