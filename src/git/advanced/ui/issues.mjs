// @ts-check
// Issues репозитория проекта: список с фильтром и страницами, карточка с комментариями (GitHub и GitLab).
import { log, say } from '../../../ctx.mjs';
import { canModifyProject } from '../../../abilities.mjs';
import { failText } from '../../../gitCtx.mjs';
import { createIssue, createIssueComment, getIssue, ISSUE_BODY_MAX, ISSUE_TITLE_MAX, listIssueComments, listIssues, pageDirection, repoPath, setIssueState } from '../../../gitApi.mjs';
import { HostError } from '../../../gitHosts.mjs';
import { recall, remember } from '../../../gitKeys.mjs';
import { t } from '../../../i18n.mjs';
import { pageNav } from '../../../pagination.mjs';
import { clearPendingInput, isPendingExpired, renewPendingInput, setPendingInput } from '../../../pendingInput.mjs';
import { errorRootOf } from '../../../state.mjs';
import { sendBuffer } from '../../../telegram.mjs';
import { th } from '../../../ui.mjs';
import { btnText, cancelRow, fmtDate } from '../../../uiActions.mjs';
import { armWrite, confirmRows, dropWrite, takeWrite, targetOf } from './confirm.mjs';
import { issuePrompt } from './issuePrompt.mjs';
import { advOf, backRow, esc, mark, short } from './shared.mjs';

const ISSUES_PAGE = 10;
const COMMENTS_PAGE = 5;
// Обычное сообщение Telegram — 4096 символов; карточка длиннее этого порога уходит файлом
const CARD_INLINE_MAX = 3500;
// Комментарий в превью: предел длины после экранирования, чтобы вместе с шапкой уложиться в сообщение
const PREVIEW_COMMENT_MAX = 3000;
// Запрос агенту: сколько последних комментариев берём и до какой длины показываем в чате (иначе файлом)
const PROMPT_COMMENTS = 20;
const PROMPT_INLINE_MAX = 3300;
const FILTERS = { o: 'open', c: 'closed', a: 'all' };

/** Пояснение вместо экрана, если репозиторий не поддерживается или нет аккаунта; иначе null. */
function blockedView(repo, lang) {
  const back = { inline_keyboard: [backRow(lang)] };
  if (!repo?.host) return { text: th(repo?.state?.remote ? 'git.foreign' : 'git.noRemote', lang), markup: back };
  if (!repo.account) return { text: th('git.needAccount', lang, { host: repo.host.label }), markup: back };
  return null;
}

/** Экран списка issues. Без аккаунта и для неподдерживаемого репозитория — пояснение вместо списка. */
async function issuesView(st, repo, lang) {
  const blocked = blockedView(repo, lang);
  if (blocked) return blocked;
  const adv = advOf(st);
  const state = adv.issueState ?? 'open';
  const { items, hasNext, hasPrev, page } = await listIssues(repo.host, repo.account.token, repo.state.remote, { state, page: (adv.issuePage ?? 0) + 1, perPage: ISSUES_PAGE, direction: adv.issueDir ?? 1 });
  const shown = page - 1; // GitHub мог пропустить страницы из одних pull request: запоминаем ту, что показана
  adv.issuePage = shown;
  const rows = items.map((issue) => {
    const key = remember(st, { number: issue.number });
    return [{ text: btnText(`${mark(issue.state)} #${issue.number} ${short(issue.title, 34)}`), callback_data: `gt:advi:i:${key}` }];
  });
  // общее число страниц сервис не сообщает: в кнопках только ◀ и ▶, номер страницы — в заголовке
  rows.push(...pageNav(shown, shown + (hasNext ? 2 : 1), (p) => `gt:advi:p:${p}`, { center: false, prev: hasPrev, next: hasNext }));
  if (canModifyProject(st.userId)) rows.push([{ text: t('git.issues.newBtn', lang), callback_data: 'gt:advi:n', style: 'success' }]);
  rows.push(['o', 'c', 'a'].map((f) => ({ text: `${FILTERS[f] === state ? '✓ ' : ''}${t(`git.issues.f.${FILTERS[f]}`, lang)}`, callback_data: `gt:advi:${f}` })));
  rows.push(backRow(lang));
  const head = th('git.issues.head', lang, { state: t(`git.issues.f.${state}`, lang), page: shown + 1 });
  const lines = items.map((i) => `${mark(i.state)} #${i.number} ${esc(short(i.title, 60))} · ${esc(i.author ?? '—')} · ${fmtDate(i.updatedAt, lang)}`);
  return { text: `${head}\n\n${items.length ? lines.join('\n') : t('git.issues.empty', lang)}`, markup: { inline_keyboard: rows } };
}

const who = (name) => (name ? `@${name}` : '—');

/**
 * Карточка issue и страница её комментариев. file — полный текст для отправки файлом, если он не поместился в чат.
 * auto — файл отправится сам (первый показ карточки); иначе (листание комментариев) его можно запросить кнопкой.
 */
async function issueCardView(st, repo, lang, { auto = true } = {}) {
  const blocked = blockedView(repo, lang);
  if (blocked) return { view: blocked, file: null };
  const open = advOf(st).issueOpen;
  const { host, account, state } = repo;
  const issue = await getIssue(host, account.token, state.remote, open.number);
  // без комментариев запрос не нужен (у GitLab в issue могут быть одни служебные записи, их число в счётчике не учтено)
  const { items, hasOlder, page } = issue.comments
    ? await listIssueComments(host, account.token, state.remote, open.number, { page: open.page, perPage: COMMENTS_PAGE, total: issue.comments, direction: open.dir ?? 1 })
    : { items: [], hasOlder: false, page: 0 };
  open.page = page; // GitLab мог пропустить страницы из одних служебных записей
  open.url = issue.url;
  const title = issue.title || '—';
  const stateText = t(`git.issues.state.${issue.state}`, lang);
  const meta = `${mark(issue.state)} ${stateText} · ${who(issue.author)} · ${fmtDate(issue.createdAt, lang)}${issue.labels.length ? ` · ${issue.labels.join(', ')}` : ''}`;
  // одни и те же части идут и в сообщение (HTML), и в файл (Markdown)
  const body = issue.body.trim() || t('git.issues.noDesc', lang);
  const commentsHead = t('git.issues.commentsHead', lang, { n: issue.comments });
  const comments = items.map((c) => ({ who: who(c.author), date: fmtDate(c.createdAt, lang, { time: true }), text: c.body.trim() }));
  const html = [
    `<b>#${issue.number} ${esc(title)}</b>`,
    esc(meta),
    esc(body),
    esc(commentsHead),
    ...(comments.length ? comments.map((c) => `<b>${esc(c.who)}</b> · ${c.date}\n${esc(c.text)}`) : [esc(t('git.issues.noComments', lang))]),
  ];
  const full = html.join('\n\n');
  const rows = [];
  const nav = [];
  if (hasOlder) nav.push({ text: t('git.issues.older', lang), callback_data: `gt:advi:m:${open.page + 1}` });
  if (open.page > 0) nav.push({ text: t('git.issues.newer', lang), callback_data: `gt:advi:m:${open.page - 1}` });
  if (nav.length) rows.push(nav);
  // номер и репозиторий едут в кнопке: в чате может остаться карточка другой issue или другого проекта
  if (canModifyProject(st.userId)) {
    const ref = { number: issue.number, url: issue.url, target: targetOf(repo) };
    const to = issue.state === 'closed' ? 'open' : 'closed';
    rows.push([
      { text: t('git.issues.commentBtn', lang), callback_data: `gt:advi:k:${remember(st, ref)}` },
      { text: t(to === 'closed' ? 'git.issues.closeBtn' : 'git.issues.reopenBtn', lang), callback_data: `gt:advi:s:${remember(st, { ...ref, to })}` },
    ]);
  }
  // передать агенту может любой, кто видит карточку: это обычный запрос от его имени, на сервер Git ничего не пишется
  rows.push([{ text: t('git.issues.agentBtn', lang), callback_data: `gt:advi:g:${remember(st, { number: issue.number, url: issue.url, target: targetOf(repo) })}` }]);
  if (issue.url) rows.push([{ text: t('git.issues.web', lang), url: issue.url }]);
  rows.push([{ text: t('git.issues.toList', lang), callback_data: 'gt:advi:l' }]);
  if (full.length <= CARD_INLINE_MAX) return { view: { text: full, markup: { inline_keyboard: rows } }, file: null };
  rows.splice(nav.length ? 1 : 0, 0, [{ text: t('git.issues.fileBtn', lang), callback_data: 'gt:advi:f' }]);
  const markup = { inline_keyboard: rows };
  const name = `issue-${issue.number}.md`;
  const content = [
    `# #${issue.number} ${title}`, meta, body,
    `## ${commentsHead}`,
    ...comments.map((c) => `**${c.who}** · ${c.date}\n\n${c.text}`),
  ].join('\n\n');
  // шапка в чате ограничена: длинные заголовок и метки не должны сами превысить лимит сообщения
  const text = [`<b>#${issue.number} ${esc(short(title, 200))}</b>`, esc(short(meta, 300)), esc(t(auto ? 'git.issues.bigFile' : 'git.issues.bigFileHint', lang, { name }))].join('\n\n');
  return { view: { text, markup }, file: { name, content: `${content}\n` } };
}

/** Показывает карточку; большой текст дополнительно уходит файлом. */
async function showCard(st, ctx, lang, edit, { auto = true } = {}) {
  const { view, file } = await issueCardView(st, ctx.repo, lang, { auto });
  // Сам файл уходит только при первом показе карточки: при листании комментариев он каждый раз был бы другим и засорял бы
  // чат, поэтому там он отправляется по кнопке «Файлом». То же содержимое повторно не шлём: возврат в карточку из списка
  // иначе присылал бы одинаковые файлы.
  // набор помнит файлы только одной карточки: повторное открытие той же не дублирует файл, другая карточка начинает заново
  const adv = advOf(st);
  if (adv.sentFiles?.number !== adv.issueOpen.number) adv.sentFiles = { number: adv.issueOpen.number, files: new Set() };
  const sentFiles = adv.sentFiles.files;
  const fingerprint = file && `${file.name}\0${file.content}`;
  if (auto && file && !sentFiles.has(fingerprint)) {
    await sendBuffer(st.to, Buffer.from(file.content), file.name);
    sentFiles.add(fingerprint); // после отправки: при сбое файл можно будет прислать снова
  }
  return edit(view);
}

/** Превью новой issue с кнопками «Отправить» и «Отмена»; без аккаунта — пояснение. */
function previewView(st, repo, lang, title, body) {
  const blocked = blockedView(repo, lang);
  if (blocked) return blocked;
  const key = armWrite(st, targetOf(repo), { type: 'createIssue', title, body });
  // описание в превью урезано: экранирование может вырастить текст, а сообщение Telegram ограничено 4096 символами
  const head = t('git.issues.previewHead', lang, { repo: repoPath(repo.host, repo.state.remote), host: repo.host.label });
  const text = [`<b>${esc(head)}</b>`, `<b>${esc(title)}</b>`, body ? esc(short(body, 500)) : esc(t('git.issues.noDesc', lang))].join('\n\n');
  return { text, markup: { inline_keyboard: confirmRows(lang, t('git.issues.sendBtn', lang), `gt:advi:ok:${key}`, 'gt:advi:no') } };
}

/** Экран после успешного создания issue: ссылки на карточку, веб-страницу и список. */
function createdView(st, lang, created) {
  const rows = [];
  if (created.number) rows.push([{ text: t('git.issues.openCard', lang), callback_data: `gt:advi:i:${remember(st, { number: created.number })}` }]);
  if (created.url) rows.push([{ text: t('git.issues.web', lang), url: created.url }]);
  rows.push([{ text: t('git.issues.toList', lang), callback_data: 'gt:advi:l' }]);
  return { text: esc(t('git.issues.created', lang, { n: created.number ?? '?' })), markup: { inline_keyboard: rows } };
}

/** Начало текста, которое после экранирования не длиннее budget. */
function headOf(text, budget) {
  let size = 0;
  let out = '';
  for (const ch of text) {
    size += esc(ch).length;
    if (size > budget) return { body: out, cut: true };
    out += ch;
  }
  return { body: out, cut: false };
}

/** Кнопка отмены: возвращает в карточку той issue, с которой начиналось действие. */
const cancelToCard = (st, lang, { number, url, target }) => ({ text: t('btn.cancel', lang), callback_data: `gt:advi:x:${remember(st, { number, url, target })}` });

/** Превью комментария с кнопками «Отправить» и «Отмена»; без аккаунта — пояснение. */
function commentPreviewView(st, repo, lang, { number, url }, body) {
  const blocked = blockedView(repo, lang);
  if (blocked) return blocked;
  const target = targetOf(repo);
  const key = armWrite(st, target, { type: 'createComment', number, url, body });
  const head = t('git.issues.commentPreviewHead', lang, { n: number, repo: repoPath(repo.host, repo.state.remote), host: repo.host.label });
  const { body: shown, cut } = headOf(body, PREVIEW_COMMENT_MAX);
  const notes = [];
  if (cut) notes.push(t('git.issues.previewCut', lang));
  if (repo.host.kind === 'gitlab' && /^\s*\/[a-z_]+/m.test(body)) notes.push(t('git.issues.quickActions', lang));
  const text = [`<b>${esc(head)}</b>`, `${esc(shown)}${cut ? '…' : ''}`, ...notes.map(esc)].join('\n\n');
  const row = [{ text: t('git.issues.sendBtn', lang), callback_data: `gt:advi:ok:${key}`, style: 'success' }, cancelToCard(st, lang, { number, url, target })];
  return { text, markup: { inline_keyboard: [row] } };
}

const toCardRow = (st, lang, number) => [{ text: t('git.issues.toCard', lang), callback_data: `gt:advi:i:${remember(st, { number })}` }];

/** Экран после отправки комментария: ссылки на комментарий и на карточку. */
function commentedView(st, lang, write, sent) {
  const rows = [];
  if (sent.url) rows.push([{ text: t('git.issues.web', lang), url: sent.url }]);
  rows.push(toCardRow(st, lang, write.number));
  const key = sent.commandsOnly ? 'git.issues.commandsDone' : 'git.issues.commented';
  return { text: esc(t(key, lang, { n: write.number })), markup: { inline_keyboard: rows } };
}

/** Экран ошибки комментария: черновик остаётся; без ответа сервиса повтор только отдельной кнопкой (как при создании). */
function failedCommentView(st, repo, lang, write, e) {
  const target = targetOf(repo);
  const key = armWrite(st, target, write);
  const text = issueFailText(e, lang, repo, st.userId);
  const cancel = cancelToCard(st, lang, { number: write.number, url: write.url, target });
  if (!isUncertain(e)) return { text, markup: { inline_keyboard: [[{ text: t('git.issues.sendBtn', lang), callback_data: `gt:advi:ok:${key}`, style: 'success' }, cancel]] } };
  return {
    text: `${text}\n\n${t('git.issues.commentUncertain', lang)}`,
    markup: { inline_keyboard: [
      toCardRow(st, lang, write.number),
      [{ text: t('git.issues.resendAnyway', lang), callback_data: `gt:advi:ok:${key}` }, cancel],
    ] },
  };
}

/** Отправляет подтверждённый комментарий и показывает результат. */
async function sendComment(st, ctx, lang, edit, write) {
  let sent;
  try {
    sent = await createIssueComment(ctx.repo.host, ctx.repo.account.token, ctx.repo.state.remote, write.number, { body: write.body, issueUrl: write.url });
  } catch (e) {
    log('git: комментарий к issue:', e.message, '| пользователь', st.userId);
    return edit(failedCommentView(st, ctx.repo, lang, write, e));
  }
  // комментарий уже опубликован: сбой показа результата не должен возвращать «Отправить», иначе получится дубль
  try {
    return await edit(commentedView(st, lang, write, sent));
  } catch (e) {
    log('git: показ результата комментария:', e.message, '| пользователь', st.userId);
    const note = [esc(t(sent.commandsOnly ? 'git.issues.commandsDone' : 'git.issues.commented', lang, { n: write.number })), sent.url ? esc(sent.url) : ''].filter(Boolean).join('\n');
    return say(st.to, note, { parse_mode: 'HTML' }).catch((err) => log('git: сообщение о комментарии:', err.message));
  }
}

/** Подтверждение смены состояния (без превью текста): до «Отправить» запрос не уходит. */
function stateConfirmView(st, repo, lang, { number, url, to }) {
  const target = targetOf(repo);
  const key = armWrite(st, target, { type: 'setState', number, url, to });
  const closing = to === 'closed';
  const ask = t(closing ? 'git.issues.closeAsk' : 'git.issues.reopenAsk', lang, { n: number, repo: repoPath(repo.host, repo.state.remote), host: repo.host.label });
  const row = [{ text: t(closing ? 'git.issues.closeBtn' : 'git.issues.reopenBtn', lang), callback_data: `gt:advi:ok:${key}`, style: 'success' }, cancelToCard(st, lang, { number, url, target })];
  return { text: esc(ask), markup: { inline_keyboard: [row] } };
}

/**
 * Меняет состояние issue и показывает обновлённую карточку. При ошибке — повтор той же кнопкой: закрыть или открыть
 * дважды безвредно, поэтому и без ответа сервиса отдельная защита от дубля не нужна.
 */
async function changeState(st, ctx, lang, edit, write) {
  const { host, account, state } = ctx.repo;
  try {
    await setIssueState(host, account.token, state.remote, write.number, write.to);
  } catch (e) {
    log('git: состояние issue:', e.message, '| пользователь', st.userId);
    const view = stateConfirmView(st, ctx.repo, lang, write);
    const text = [issueFailText(e, lang, ctx.repo, st.userId), isUncertain(e) ? t('git.issues.stateUncertain', lang) : ''].filter(Boolean).join('\n\n');
    return edit({ ...view, text });
  }
  advOf(st).issueOpen = { number: write.number, page: 0 };
  try {
    return await showCard(st, ctx, lang, edit, { auto: false });
  } catch (e) {
    // состояние уже изменено: сбой показа карточки не должен выглядеть как неудача операции
    log('git: показ карточки после смены состояния:', e.message, '| пользователь', st.userId);
    const text = esc(t(write.to === 'closed' ? 'git.issues.closed' : 'git.issues.reopened', lang, { n: write.number }));
    return edit({ text, markup: { inline_keyboard: [toCardRow(st, lang, write.number)] } });
  }
}

/** Показывает итоговый запрос агенту и ждёт «Отправить»; не помещающийся в сообщение уходит файлом. */
async function agentPreview(st, repo, lang, edit, { number, url }) {
  const { host, account, state } = repo;
  const issue = await getIssue(host, account.token, state.remote, number);
  const { items, hasOlder } = issue.comments
    ? await listIssueComments(host, account.token, state.remote, number, { page: 0, perPage: PROMPT_COMMENTS, total: issue.comments })
    : { items: [], hasOlder: false };
  const text = issuePrompt({ issue, comments: items, hasOlder, repo: repoPath(host, state.remote), lang });
  const target = targetOf(repo);
  const key = armWrite(st, target, { type: 'askAgent', number, text });
  const inline = esc(text).length <= PROMPT_INLINE_MAX;
  const name = `issue-${number}-request.md`;
  if (!inline) await sendBuffer(st.to, Buffer.from(`${text}\n`), name);
  const head = `<b>${esc(t('git.issues.agentAsk', lang, { n: number }))}</b>`;
  const shown = inline ? esc(text) : esc(t('git.issues.agentFile', lang, { name }));
  const row = [{ text: t('git.issues.sendBtn', lang), callback_data: `gt:advi:go:${key}`, style: 'success' }, cancelToCard(st, lang, { number, url, target })];
  return edit({ text: `${head}\n\n${shown}`, markup: { inline_keyboard: [row] } });
}

/** Отдаёт подтверждённый запрос агенту: занятому — в очередь. Ход не ждём, чтобы не держать обработку кнопки. */
async function sendToAgent(st, { lang, edit, askAgent }, { number, text }) {
  await edit({ text: esc(t('git.issues.agentSent', lang, { n: number })), markup: { inline_keyboard: [toCardRow(st, lang, number)] } });
  log('git: issue передана агенту: #', number, '| пользователь', st.userId);
  void Promise.resolve(askAgent(st, text)).catch((e) => log('git: запрос агенту по issue:', e.message, '| пользователь', st.userId));
}

/** Ввод текста комментария, затем превью. Слишком длинный или пустой — ждём ввод заново. */
async function onCommentInput(st, text, { wait, lang, send, now }, ctx) {
  const body = text.trim();
  // проект или репозиторий сменились, пока бот ждал ввод: номер issue относился к другому репозиторию
  if (wait.target !== targetOf(ctx.repo)) {
    clearPendingInput(st);
    await send({ text: t('proj.stale', lang) });
    return true;
  }
  if (!body || [...body].length > ISSUE_BODY_MAX) {
    renewPendingInput(st, wait, now);
    await send({ text: t('git.issues.commentBad', lang, { max: ISSUE_BODY_MAX }), markup: { inline_keyboard: [[cancelToCard(st, lang, wait)]] } });
    return true;
  }
  clearPendingInput(st);
  await send(commentPreviewView(st, ctx.repo, lang, wait, body));
  return true;
}

/** Текст ошибки для экранов issues: «issues отключены» знает только этот модуль, остальное — общий разбор. */
const issueFailText = (e, lang, repo, userId) => (e instanceof HostError && e.code === 'disabled'
  ? th('git.issues.disabled', lang, { host: repo.host.label })
  : failText(e, lang, repo.host, errorRootOf(userId)));

// Ответа сервиса не было (связь оборвалась, таймаут) или он упал: issue могла успеть создаться
const isUncertain = (e) => e instanceof HostError && (e.code === 'network' || e.code === 'server');

/**
 * Экран ошибки создания. Если сервис ответил отказом, черновик остаётся и его можно отправить снова. Если ответа не
 * было, issue могла создаться: повтор предлагается отдельной кнопкой с предупреждением, рядом — переход к списку.
 */
function failedCreateView(st, repo, lang, write, e) {
  const key = armWrite(st, targetOf(repo), { type: write.type, title: write.title, body: write.body });
  const text = issueFailText(e, lang, repo, st.userId);
  if (!isUncertain(e)) return { text, markup: { inline_keyboard: confirmRows(lang, t('git.issues.sendBtn', lang), `gt:advi:ok:${key}`, 'gt:advi:no') } };
  return {
    text: `${text}

${t('git.issues.uncertain', lang)}`,
    markup: { inline_keyboard: [
      [{ text: t('git.issues.toList', lang), callback_data: 'gt:advi:l' }],
      [{ text: t('git.issues.resendAnyway', lang), callback_data: `gt:advi:ok:${key}` }, { text: t('btn.cancel', lang), callback_data: 'gt:advi:no' }],
    ] },
  };
}

/** Заканчивает ввод черновика: проверяет описание и показывает превью. Описание слишком длинное — ждём ввод заново. */
async function finishDraft(st, ctx, lang, send, { wait, title, body, now }) {
  if ([...body].length > ISSUE_BODY_MAX) {
    // заголовок уже принят: следующий ответ — это описание, а не новый заголовок
    setPendingInput(st, 'gitIssueBody', { title, target: wait.target }, now);
    await send({ text: t('git.issues.bodyBad', lang, { max: ISSUE_BODY_MAX }), markup: cancelRow('gt', lang) });
    return true;
  }
  clearPendingInput(st);
  // проект или репозиторий сменились, пока бот ждал ввод: заголовок относился к другому репозиторию
  if (wait.target !== targetOf(ctx.repo)) {
    await send({ text: t('proj.stale', lang) });
    return true;
  }
  await send(previewView(st, ctx.repo, lang, title, body));
  return true;
}

/** Заголовок новой issue (можно сразу с описанием — тогда следом превью). */
async function onTitleInput(st, text, { wait, lang, send, now }, ctx) {
  // первая строка — заголовок; если прислали сразу и описание, остальное становится описанием, а не пропадает
  const [first, ...rest] = text.trim().split(/\r?\n/);
  const title = first.trim();
  const inlineBody = rest.join('\n').trim();
  if (!title || [...title].length > ISSUE_TITLE_MAX) {
    renewPendingInput(st, wait, now);
    await send({ text: t('git.issues.titleBad', lang, { max: ISSUE_TITLE_MAX }), markup: cancelRow('gt', lang) });
    return true;
  }
  if (inlineBody) return finishDraft(st, ctx, lang, send, { wait, title, body: inlineBody, now });
  setPendingInput(st, 'gitIssueBody', { title, target: wait.target }, now);
  await send({ text: t('git.issues.askBody', lang), markup: { inline_keyboard: [[{ text: t('git.issues.skip', lang), callback_data: 'gt:advi:nb' }], ...cancelRow('gt', lang).inline_keyboard] } });
  return true;
}

/** Описание новой issue, затем превью. */
async function onBodyInput(st, text, { wait, lang, send, now }, ctx) {
  return finishDraft(st, ctx, lang, send, { wait, title: wait.title, body: text.trim(), now });
}

/** Ввод текста issue: вид ожидания → обработчик. */
const ISSUE_INPUT_HANDLERS = {
  gitIssueTitle: onTitleInput,
  gitIssueBody: onBodyInput,
  gitIssueComment: onCommentInput,
};

// Кнопки карточки: комментарий, закрыть или открыть, передать агенту и «Отмена» этих действий
const CARD_ACTIONS = ['k', 's', 'g', 'x'];

/** Номер issue и репозиторий едут в самой кнопке: карточка в чате могла остаться от другой issue или проекта. */
async function onCardButton(st, h, ctx) {
  const { arg, pageStr, lang, ack, edit } = h;
  const card = recall(st, pageStr ?? '');
  if (!card?.number || card.target !== targetOf(ctx.repo)) return ack(t('proj.stale', lang));
  if (arg === 'x') {
    dropWrite(st);
    if (st.pendingInput?.kind === 'gitIssueComment') clearPendingInput(st);
    advOf(st).issueOpen = { number: card.number, page: 0 };
    await ack();
    return showCard(st, ctx, lang, edit, { auto: false });
  }
  const blocked = blockedView(ctx.repo, lang);
  if (blocked) return (await ack(), edit(blocked));
  if (arg === 'k') setPendingInput(st, 'gitIssueComment', { number: card.number, url: card.url, target: card.target });
  await ack();
  if (arg === 's') return edit(stateConfirmView(st, ctx.repo, lang, card));
  if (arg === 'g') return agentPreview(st, ctx.repo, lang, edit, card);
  return edit({ text: esc(t('git.issues.askComment', lang, { n: card.number, max: ISSUE_BODY_MAX })), markup: { inline_keyboard: [[cancelToCard(st, lang, card)]] } });
}

/** Кнопки gt:advi:<arg>[:<страница или ключ>]: список, фильтр, страница, карточка issue и её комментарии, создание issue, комментарий, закрытие и открытие, передача агенту. */
async function runIssuesAction(st, h, ctx) {
  const { arg, pageStr, lang, ack, edit } = h;
  const adv = advOf(st);
  if (['n', 'nb', 'k', 's', 'ok'].includes(arg) && !canModifyProject(st.userId)) return ack(t('files.noRights', lang));
  if (arg === 'n') {
    setPendingInput(st, 'gitIssueTitle', { target: targetOf(ctx.repo) });
    await ack();
    return edit({ text: t('git.issues.askTitle', lang, { max: ISSUE_TITLE_MAX }), markup: cancelRow('gt', lang) });
  }
  if (arg === 'nb') {
    const wait = st.pendingInput;
    if (wait?.kind !== 'gitIssueBody' || isPendingExpired(wait) || wait.target !== targetOf(ctx.repo)) return ack(t('proj.stale', lang));
    clearPendingInput(st);
    await ack();
    return edit(previewView(st, ctx.repo, lang, wait.title, ''));
  }
  if (CARD_ACTIONS.includes(arg)) return onCardButton(st, h, ctx);
  if (arg === 'go') {
    const write = takeWrite(st, pageStr ?? '', targetOf(ctx.repo));
    if (write?.type !== 'askAgent') return ack(t('proj.stale', lang));
    await ack();
    return sendToAgent(st, h, write);
  }
  if (arg === 'ok') {
    // сначала аккаунт: черновик одноразовый, и при отключённом аккаунте его нельзя забирать — после повторного входа
    // превью ещё можно отправить
    const blocked = blockedView(ctx.repo, lang);
    if (blocked) return (await ack(), edit(blocked));
    const write = takeWrite(st, pageStr ?? '', targetOf(ctx.repo));
    // запрос агенту подтверждается своей кнопкой «go»: «ok» только пишет на сервер Git
    if (!write || write.type === 'askAgent') return ack(t('proj.stale', lang));
    await ack();
    if (write.type === 'createComment') return sendComment(st, ctx, lang, edit, write);
    if (write.type === 'setState') return changeState(st, ctx, lang, edit, write);
    let created;
    try {
      created = await createIssue(ctx.repo.host, ctx.repo.account.token, ctx.repo.state.remote, { title: write.title, body: write.body });
    } catch (e) {
      log('git: создание issue:', e.message, '| пользователь', st.userId);
      return edit(failedCreateView(st, ctx.repo, lang, write, e));
    }
    // issue уже создана: сбой показа результата не должен возвращать «Отправить», иначе получится дубль
    try {
      return await edit(createdView(st, lang, created));
    } catch (e) {
      log('git: показ результата создания issue:', e.message, '| пользователь', st.userId);
      const note = [esc(t('git.issues.created', lang, { n: created.number ?? '?' })), created.url ? esc(created.url) : ''].filter(Boolean).join('\n');
      return say(st.to, note, { parse_mode: 'HTML' }).catch((err) => log('git: сообщение о создании issue:', err.message));
    }
  }
  if (arg === 'i') {
    const number = recall(st, pageStr ?? '')?.number;
    if (!number) return ack(t('proj.stale', lang));
    adv.issueOpen = { number, page: 0 };
    await ack();
    return showCard(st, ctx, lang, edit);
  }
  if (arg === 'm') {
    if (!adv.issueOpen) return ack(t('proj.stale', lang));
    const target = Math.max(0, Math.trunc(Number(pageStr)) || 0);
    adv.issueOpen.dir = pageDirection(target, adv.issueOpen.page); // к новым: пустые страницы пропускаются вниз, не назад к старым
    adv.issueOpen.page = target;
    await ack();
    return showCard(st, ctx, lang, edit, { auto: false });
  }
  if (arg === 'f') {
    if (!adv.issueOpen) return ack(t('proj.stale', lang));
    const { file } = await issueCardView(st, ctx.repo, lang, { auto: false });
    if (!file) return ack(t('proj.stale', lang));
    await ack();
    return sendBuffer(st.to, Buffer.from(file.content), file.name); // явная просьба: присылаем даже то, что уже было
  }
  if (arg && FILTERS[arg]) {
    adv.issueState = FILTERS[arg];
    adv.issuePage = 0;
    adv.issueDir = 1;
  } else if (arg === 'p') {
    const target = Math.max(0, Math.trunc(Number(pageStr)) || 0);
    adv.issueDir = pageDirection(target, adv.issuePage ?? 0); // «◀» пропускает пустые страницы вниз, а не возвращается вперёд
    adv.issuePage = target;
  } else if (!arg) {
    adv.issuePage = 0;
    adv.issueDir = 1;
  } else if (arg === 'no') {
    dropWrite(st);
    adv.issueDir = 1;
  } else if (arg === 'l') {
    adv.issueDir = 1; // возврат к списку: прежнее «◀» не должно менять сторону пропуска пустых страниц
  } else {
    return ack(t('proj.stale', lang));
  }
  adv.issueOpen = null; // вернулись к списку: кнопки комментариев прежней карточки устарели
  await ack();
  return edit(await issuesView(st, ctx.repo, lang));
}

/** Обработчик кнопок issues: ошибки показывает сам, с «Назад» к списку (если открыта карточка) или на экран Git. */
async function onIssuesAction(st, h, ctx) {
  try {
    return await runIssuesAction(st, h, ctx);
  } catch (e) {
    log('git: advi:', e.message, '| пользователь', st.userId);
    await h.ack();
    const back = advOf(st).issueOpen ? 'gt:advi:l' : 'gt:v';
    return h.edit({ text: issueFailText(e, h.lang, ctx.repo, st.userId), markup: { inline_keyboard: [backRow(h.lang, back)] } });
  }
}

export { issuesView, issueCardView, onIssuesAction, ISSUE_INPUT_HANDLERS };
