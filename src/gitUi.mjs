// Команда /git: аккаунты GitHub и GitLab пользователя (вход по токену доступа), клонирование репозитория кнопками,
// состояние репозитория проекта, «Получить», «Отправить», «Сохранить и отправить».
// Токен вводится сообщением, которое не передаётся агенту и удаляется из чата; команды git с входом выполняет бот.
import { db, langOf, log, say } from './ctx.mjs';
import { ADV_ACTIONS, ADV_INPUTS, onAdvancedCallback, onAdvancedInput } from './gitAdvancedUi.mjs';
import { canModifyProject, canCreateProject, canManageGitHosts } from './abilities.mjs';
import { fetchRepo, gitAvailable } from './git.mjs';
import { accountsOf, findHost, hosts as allHosts, refreshAccounts } from './gitAccess.mjs';
import { onAccountCallback, onTokenInput, cancelDeviceLogin } from './gitAccountsUi.mjs';
import { cleanFailedClone, onCloneCallback, onSearchInput } from './gitCloneUi.mjs';
import { acquireGitLock, failText, gitNetOpts, hostErrorText, projectOf, releaseGitLock, repoOf, isGitBusy } from './gitCtx.mjs';
import { HostError, showRemote } from './gitHosts.mjs';
import { onHostCallback, onHostNameInput, onHostUrlInput } from './gitHostsUi.mjs';
import { PUBLISH_ACTIONS, PUBLISH_INPUTS, canPublish, onPublishCallback, onPublishInput } from './gitPublishUi.mjs';
import { REPO_ACTIONS, onBranchInput, onRepoCallback } from './gitRepoUi.mjs';
import { onMessageInput, onRepoActionCallback } from './gitRepoAction.mjs';
import { t } from './i18n.mjs';
import { clearPendingInput, isPendingExpired, isSecretPendingInput } from './pendingInput.mjs';
import { errorRootOf, userPath } from './state.mjs';
import { dest, tg } from './telegram.mjs';
import { hCode, th } from './ui.mjs';
import { cbCtx } from './uiActions.mjs';

const HTML = { parse_mode: 'HTML', link_preview_options: { is_disabled: true } };
/** Сколько бот ждёт токен, описание изменений или строку поиска. */
export { GIT_WAIT_MS } from './pendingInput.mjs';

/**
 * Экран /git: состояние репозитория проекта, аккаунты, кнопки. Текст — HTML.
 * sync — сначала свериться с сервером (git fetch), чтобы «новых на сервере» было настоящим числом: при открытии экрана
 * и по кнопке «Обновить». Пока агент выполняет запрос или идёт другая операция git, сверка пропускается.
 */
async function gitView(st, lang = langOf(st.userId), { sync = false } = {}) {
  const project = projectOf(st);
  const hosts = allHosts();
  const accounts = accountsOf(st.userId);
  const lines = [th('git.head', lang, { p: hCode(project ? userPath(st.userId, project, lang) : '—') })];
  const rows = [];
  const load = () => (project ? repoOf(st, project).catch((e) => (log('git: состояние:', e.message), null)) : null);
  let repo = await load();
  let syncError = null;
  let syncKnown = null;
  if (sync && repo?.account && !st.busy && !isGitBusy(st)) {
    const lock = acquireGitLock(st, project);
    if (lock) {
      try {
        await fetchRepo(project, gitNetOpts(st, project, repo));
        repo = await load();
      } catch (e) {
        log('git: сверка с сервером:', e.message, '| пользователь', st.userId);
        syncError = e.message;
        syncKnown = e instanceof HostError ? hostErrorText(e, lang, repo.host) : null; // ошибка сервиса — локализованный текст
      } finally {
        releaseGitLock(st, lock);
      }
    }
  }
  if (repo) {
    const s = repo.state;
    lines.push(th('git.repo', lang, { branch: s.branch ?? '—', changed: s.changed, ahead: s.ahead, behind: s.behind, remote: hCode(s.remote ? showRemote(s.remote) : '—') }));
    if (syncError) lines.push(syncKnown ?? th('git.syncFail', lang, { msg: syncError }));
    if (repo.account) {
      if (canModifyProject(st.userId)) {
        rows.push([{ text: t('git.pull', lang), callback_data: 'gt:pull' }, { text: t('git.push', lang), callback_data: 'gt:push' }]);
        rows.push([{ text: t('git.save', lang), callback_data: 'gt:save', style: 'success' }]);
      }
      // Issues — рядом с запросом на слияние; сам запрос создаёт только тот, кто может менять файлы
      const issuesBtn = { text: t('git.issues.btn', lang), callback_data: 'gt:advi:' };
      rows.push(s.branch && canModifyProject(st.userId) ? [{ text: t('git.mrBtn', lang), callback_data: 'gt:mr' }, issuesBtn] : [issuesBtn]);
    } else if (repo.host) lines.push(th('git.needAccount', lang, { host: repo.host.label }));
    else lines.push(th(s.remote ? 'git.foreign' : 'git.noRemote', lang));
    // что изменено и какие есть ветки — можно смотреть без агента и без аккаунта
    rows.push([{ text: t('git.changesBtn', lang), callback_data: 'gt:ch:0' }, { text: t('git.branchesBtn', lang), callback_data: 'gt:br:0' }]);
    rows.push([{ text: t('git.adv.btn', lang), callback_data: 'gt:adv:' }, { text: t('git.fetchBtn', lang), callback_data: 'gt:ft' }]);
  } else lines.push(th('git.noRepo', lang));
  // папку, которая ещё не связана с сервером, можно опубликовать: бот создаст для неё репозиторий
  const publishable = project && !repo?.state.remote ? await canPublish(st, project).catch(() => false) : false;
  if (publishable) rows.push([{ text: t('git.pbBtn', lang), callback_data: 'gt:pb' }]);
  lines.push(accounts.length ? [t('git.accounts', lang), ...accounts.map(({ host, account }) => th('git.accLine', lang, { host: host.label, login: account.login }))].join('\n') : th('git.noAccounts', lang));
  if (accounts.length && canCreateProject(st.userId)) rows.push([{ text: t('git.clone', lang), callback_data: 'gt:cl' }]);
  for (const h of hosts) {
    const acc = accounts.find((x) => x.host.id === h.id)?.account;
    rows.push([acc ? { text: t('git.accBtn', lang, { host: h.label, login: acc.login }), callback_data: `gt:a:${h.id}` } : { text: t('git.connect', lang, { host: h.label }), callback_data: `gt:c:${h.id}` }]);
  }
  // свои серверы (GitLab, GitHub Enterprise) добавляет администратор — прямо здесь, без правки настроек
  rows.push([...(canManageGitHosts(st.userId) ? [{ text: t('git.hostsBtn', lang), callback_data: 'gt:h' }] : []), { text: t('btn.refresh', lang), callback_data: 'gt:v' }]);
  return { text: lines.join('\n\n'), markup: { inline_keyboard: rows } };
}

/**
 * Перед любой операцией /git: обновить входы, которым пора (вход по коду с истекающим токеном). Если сервис больше
 * не принимает вход, аккаунт отключён — пользователю об этом сообщение.
 */
async function freshen(st) {
  const lost = await refreshAccounts(st.userId).catch((e) => (log('git: обновление входа:', e.message), []));
  for (const x of lost) await say(st.to, t('git.dv.lost', langOf(st.userId), { host: x.host.label, login: x.login }));
}

/** /git */
export async function handleGit(st) {
  const lang = langOf(st.userId);
  if (!gitAvailable()) return say(st.to, t('git.none', lang));
  if (isGitBusy(st)) return say(st.to, t('git.busy', lang));
  await freshen(st);
  const v = await gitView(st, lang, { sync: true });
  return tg('sendMessage', { ...dest(st.to), text: v.text, ...HTML, reply_markup: v.markup }).catch((e) => log('git:', e.message));
}

/**
 * Агент попросил отправить или получить изменения (метки [[git:push]] / [[git:pull]] в ответе): под ответом —
 * сообщение с кнопкой. Нажатие выполняет ту же операцию, что и кнопка на экране /git. Проект не связан с сервером
 * или аккаунт не подключён — подсказка открыть /git.
 * @param {('push'|'pull')[]} actions
 */
export async function offerGitActions(st, actions) {
  if (!gitAvailable() || !actions.length) return;
  await freshen(st);
  const lang = langOf(st.userId);
  const project = projectOf(st);
  const repo = project ? await repoOf(st, project).catch(() => null) : null;
  if (!repo?.account || !canModifyProject(st.userId)) return say(st.to, t('git.offer.noAccount', lang), { reply_markup: { inline_keyboard: [[{ text: t('start.btn.git', lang), callback_data: 'ui:git' }]] } });
  const row = actions.map((a) => ({ text: t(a === 'push' ? 'git.push' : 'git.pull', lang), callback_data: a === 'push' ? 'gt:push' : 'gt:pull' }));
  return say(st.to, t(actions.length > 1 ? 'git.offer.both' : `git.offer.${actions[0]}`, lang), { reply_markup: { inline_keyboard: [row] } });
}

/** Кнопки /git (gt:<действие>[:<аргумент>[:<страница>]]). */
export async function onGitCallback(st, cb, { askAgent } = {}) {
  const [, action, arg, pageStr] = (cb.data || '').split(':');
  const lang = langOf(st.userId);
  const { ack, edit } = cbCtx(st, cb, { html: true, alert: true, notModified: 'loose', label: 'git:' });
  if (!gitAvailable()) return ack(t('git.none', lang));
  await freshen(st);
  if (action === 'x') {
    clearPendingInput(st);
    cancelDeviceLogin(st); // и ожидание входа по коду, если оно шло
    await ack();
    return edit({ text: th('files.cancelled', lang) });
  }
  if (action === 'v') {
    await ack();
    return edit(await gitView(st, lang, { sync: true }));
  }
  const view = () => gitView(st, lang);
  const h = { action, arg, pageStr, lang, ack, edit, view, cloneKeyPrefix: 'gt:k:' };
  // ---- свои серверы: только администратор ----
  if (['h', 'ha', 'hn', 'hd', 'hD'].includes(action)) return onHostCallback(st, h);
  if (action === 'ft') {
    await ack();
    const project = projectOf(st);
    const repo = project ? await repoOf(st, project) : null;
    if (!repo?.account) {
      const v = await gitView(st, lang);
      return edit({ text: `${th('git.needAccount', lang, { host: repo?.host?.label ?? 'Git' })}\n\n${v.text}`, markup: v.markup });
    }
    const lock = acquireGitLock(st, project);
    if (!lock) return edit({ text: t('git.busy', lang) });
    let note;
    try {
      await fetchRepo(project, gitNetOpts(st, project, repo));
      note = t('git.fetchDone', lang);
    } catch (e) {
      note = failText(e, lang, repo.host, errorRootOf(st.userId));
    } finally {
      releaseGitLock(st, lock);
    }
    const v = await gitView(st, lang);
    return edit({ text: `${note}\n\n${v.text}`, markup: v.markup });
  }
  // расширенные возможности Git
  if (ADV_ACTIONS.includes(action)) return onAdvancedCallback(st, { action, arg, pageStr, lang, ack, edit, project: projectOf(st), view, askAgent });
  // экраны «Изменения» и «Ветки» — gitRepoUi
  if (REPO_ACTIONS.includes(action)) return onRepoCallback(st, { action, arg, lang, ack, edit, project: projectOf(st) });
  // «Опубликовать проект» и «Запрос на слияние» — gitPublishUi
  if (PUBLISH_ACTIONS.includes(action)) return onPublishCallback(st, { action, arg, lang, ack, edit, project: projectOf(st), view });
  const host = findHost(arg);
  const account = host ? db.getGitAccount(st.userId, host.id) : null;
  h.host = host;
  h.account = account;
  try {
    // ---- аккаунты ----
    if (['c', 'dv', 'a', 'd', 'D', 'rt'].includes(action)) return onAccountCallback(st, h);
    // ---- клонирование ----
    if (['cl', 'r', 's', 'k'].includes(action)) return onCloneCallback(st, h);
    // ---- репозиторий проекта ----
    if (['pull', 'push', 'pushf', 'pusho', 'save', 'savenow'].includes(action)) return onRepoActionCallback(st, h);
    return ack(t('proj.stale', lang));
  } catch (e) {
    log('git:', e.message, '| пользователь', st.userId);
    await ack();
    return edit({ text: failText(e, lang, null, errorRootOf(st.userId)) });
  }
}

/** Всё, что может ждать /git: вид ожидания → обработчик. */
export const GIT_INPUT_HANDLERS = {
  gitToken: onTokenInput,
  gitSearch: onSearchInput,
  gitMessage: onMessageInput, // описание изменений: первая строка, не длиннее 200 символов
  gitBranch: onBranchInput,
  // свои серверы — только от администратора
  gitHostUrl: onHostUrlInput,
  gitHostName: onHostNameInput,
  ...Object.fromEntries(ADV_INPUTS.map((kind) => [kind, onAdvancedInput])),
  ...Object.fromEntries(PUBLISH_INPUTS.map((kind) => [kind, onPublishInput])),
};

/**
 * Текст пользователя, пока бот ждёт токен доступа, строку поиска репозитория или описание изменений. true — текст
 * обработан здесь и агенту не передаётся. Токен агенту не уходит никогда: даже если ожидание истекло, сообщение
 * удаляется, а не превращается в запрос.
 */
export async function onGitInput(st, text, { messageId, now = Date.now() } = {}) {
  const wait = st.pendingInput;
  if (!Object.hasOwn(GIT_INPUT_HANDLERS, wait?.kind ?? '')) return false;
  const lang = langOf(st.userId);
  await freshen(st);
  const expired = isPendingExpired(wait, now);
  const send = (v) => tg('sendMessage', { ...dest(st.to), text: v.text, ...HTML, reply_markup: v.markup ?? { inline_keyboard: [] } }).catch((e) => log('git:', e.message));
  const view = () => gitView(st, lang);

  const h = { wait, now, lang, send, view, expired, messageId };
  const handler = GIT_INPUT_HANDLERS[wait.kind];
  // секрет обработчик принимает и после срока: сообщение с ним надо удалить, а не отдать агенту
  if (isSecretPendingInput(wait)) return handler(st, text, h);

  clearPendingInput(st);
  if (expired) return false; // адрес сервера, строка поиска и описание изменений — не секреты: позже это обычный запрос агенту
  return handler(st, text, { ...h, project: projectOf(st) });
}

export { cleanFailedClone };
