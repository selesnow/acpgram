// GitHub и GitLab: создание репозитория (публикация проекта), запрос на слияние и issues — действия, которым нужен API
// сервиса, а не git. Запросы идут от имени владельца токена (gitHosts.api); у GitLab для них нужно право api.
import { HostError, api, showRemote } from './gitHosts.mjs';

/**
 * Где пользователь может создать репозиторий: личное пространство и группы (GitLab, вместе с подгруппами) или
 * организации (GitHub). search — часть названия группы.
 * @returns {Promise<{id: string|number|null, path: string, kind: 'user'|'group'}[]>} id — для createRepo (у личного — null)
 */
export async function listNamespaces(host, token, login, { search = '', ...opts } = {}) {
  const q = search.trim().toLowerCase();
  const own = { id: null, path: login, kind: 'user' };
  if (host.kind === 'gitlab') {
    // 30 — уровень Developer: с него группа может разрешать создание проектов
    const { data } = await api(host, token, `/groups?min_access_level=30&order_by=path&per_page=50${q ? `&search=${encodeURIComponent(q)}` : ''}`, opts);
    return [...(!q || login.toLowerCase().includes(q) ? [own] : []), ...data.map((g) => ({ id: g.id, path: g.full_path, kind: 'group' }))];
  }
  const { data } = await api(host, token, '/user/orgs?per_page=100', opts);
  const orgs = data.map((o) => ({ id: o.login, path: o.login, kind: 'group' })).filter((o) => !q || o.path.toLowerCase().includes(q));
  return [...(!q || login.toLowerCase().includes(q) ? [own] : []), ...orgs];
}

/** Видимость нового репозитория, которую умеет сервис: «внутренний» (виден всем пользователям сервера) — только GitLab. */
export const visibilities = (host) => (host.kind === 'gitlab' ? ['private', 'internal', 'public'] : ['private', 'public']);

/**
 * Имя репозитория в адресе из названия папки: латиница, цифры, «.», «-», «_»; остальное — в «-». Не получилось
 * (например, название целиком кириллицей) — null: имя нужно спросить у пользователя.
 */
export function repoSlug(name) {
  const slug = String(name ?? '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').replace(/\.git$/, '').slice(0, 100);
  return slug && /[a-z0-9]/.test(slug) ? slug : null;
}

/**
 * Создаёт пустой репозиторий. namespace — запись из listNamespaces; visibility — private | internal | public.
 * @returns {Promise<{url: string, web: string, path: string}>} url — адрес для git (https), web — страница репозитория
 */
export async function createRepo(host, token, { name, slug, namespace = null, visibility = 'private' }, opts = {}) {
  if (host.kind === 'gitlab') {
    const body = { name, path: slug, visibility, initialize_with_readme: false, ...(namespace?.id ? { namespace_id: namespace.id } : {}) };
    const { data } = await api(host, token, '/projects', { ...opts, body });
    return { url: data.http_url_to_repo, web: data.web_url, path: data.path_with_namespace };
  }
  const body = { name: slug, private: visibility !== 'public', auto_init: false };
  const { data } = await api(host, token, namespace?.id ? `/orgs/${encodeURIComponent(namespace.id)}/repos` : '/user/repos', { ...opts, body });
  return { url: data.clone_url, web: data.html_url, path: data.full_name };
}

/** Путь репозитория на сервисе по адресу origin: «group/sub/app» (у GitHub — «owner/repo»). */
export const repoPath = (host, remote) => showRemote(remote).slice(showRemote(host.web).length).replace(/^\/+|\/+$/g, '');

const projectRef = (host, remote) => (host.kind === 'gitlab' ? `/projects/${encodeURIComponent(repoPath(host, remote))}` : `/repos/${repoPath(host, remote).split('/').map(encodeURIComponent).join('/')}`);

/** Основная ветка репозитория на сервере и адрес его страницы. */
export async function repoInfo(host, token, remote, opts = {}) {
  const { data } = await api(host, token, projectRef(host, remote), opts);
  return { defaultBranch: data.default_branch ?? null, web: data.web_url ?? data.html_url ?? null };
}

/**
 * Запрос на слияние ветки branch в ветку target (у GitHub — pull request). Если открытый запрос из этой ветки уже есть,
 * возвращает его, а не создаёт второй.
 * @returns {Promise<{url: string, number: number, existed: boolean}>}
 */
export async function openMergeRequest(host, token, remote, { branch, target, title }, opts = {}) {
  const ref = projectRef(host, remote);
  if (host.kind === 'gitlab') {
    const found = await api(host, token, `${ref}/merge_requests?state=opened&source_branch=${encodeURIComponent(branch)}&target_branch=${encodeURIComponent(target)}`, opts);
    if (found.data[0]) return { url: found.data[0].web_url, number: found.data[0].iid, existed: true };
    const { data } = await api(host, token, `${ref}/merge_requests`, { ...opts, body: { source_branch: branch, target_branch: target, title } });
    return { url: data.web_url, number: data.iid, existed: false };
  }
  const owner = repoPath(host, remote).split('/')[0];
  const found = await api(host, token, `${ref}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}&base=${encodeURIComponent(target)}`, opts);
  if (found.data[0]) return { url: found.data[0].html_url, number: found.data[0].number, existed: true };
  const { data } = await api(host, token, `${ref}/pulls`, { ...opts, body: { title, head: branch, base: target } });
  return { url: data.html_url, number: data.number, existed: false };
}

const MR_STATES = {
  gitlab: { all: 'all', open: 'opened', opened: 'opened', closed: 'closed', merged: 'closed' },
  github: { all: 'all', open: 'open', opened: 'open', closed: 'closed', merged: 'closed' },
};

const mrState = (host, state) => {
  const key = String(state ?? 'all').toLowerCase();
  return MR_STATES[host.kind]?.[key] ?? key;
};

/** Целое число в пределах [min, max]; не число — fallback. */
const clampInt = (value, min, max, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : fallback;
};

/** Сортировка «недавно менявшиеся первыми» в запросе списка: у сервисов она называется по-разному. */
const UPDATED_FIRST = { gitlab: 'order_by=updated_at&sort=desc', github: 'sort=updated&direction=desc' };

/** Номер issue или запроса на слияние: целое положительное число. */
const itemNumber = (number) => {
  if (!Number.isInteger(number) || number <= 0) throw new TypeError('number must be a positive integer');
  return number;
};

const mrLimit = (limit) => clampInt(limit, 1, 50, 20);

export async function listMergeRequests(host, token, remote, { state = 'all', limit = 20 } = {}, opts = {}) {
  const ref = projectRef(host, remote);
  const query = `state=${mrState(host, state)}&per_page=${mrLimit(limit)}`;
  const path = `${ref}/${host.kind === 'gitlab' ? 'merge_requests' : 'pulls'}?${query}&${UPDATED_FIRST[host.kind]}`;
  const { data } = await api(host, token, path, opts);
  if (!Array.isArray(data)) return [];
  if (host.kind === 'gitlab') {
    return data.map((mr) => ({
      number: mr.iid ?? null,
      title: mr.title ?? null,
      state: mr.state ?? null,
      draft: Boolean(mr.draft),
      author: mr.author?.username ?? null,
      branch: mr.source_branch ?? null,
      target: mr.target_branch ?? null,
      url: mr.web_url ?? null,
      mergedAt: mr.merged_at ?? null,
      checks: mr.head_pipeline?.status ?? null,
    }));
  }
  return data.map((pr) => ({
    number: pr.number ?? null,
    title: pr.title ?? null,
    state: pr.state === 'open' ? 'open' : pr.merged_at ? 'merged' : 'closed',
    draft: Boolean(pr.draft),
    author: pr.user?.login ?? null,
    branch: pr.head?.ref ?? null,
    target: pr.base?.ref ?? null,
    url: pr.html_url ?? null,
    mergedAt: pr.merged_at ?? null,
    checks: null,
  }));
}

export async function mergeRequestStatus(host, token, remote, number, opts = {}) {
  itemNumber(number);
  const ref = projectRef(host, remote);
  if (host.kind === 'gitlab') {
    const { data } = await api(host, token, `${ref}/merge_requests/${number}`, opts);
    const state = data?.state ?? null;
    return { number, state, merged: state === 'merged', checks: data?.head_pipeline?.status ?? null };
  }
  const { data } = await api(host, token, `${ref}/pulls/${number}`, opts);
  const merged = Boolean(data?.merged) || (data?.state === 'closed' && Boolean(data?.merged_at));
  const checks = await api(host, token, `${ref}/commits/${encodeURIComponent(data?.head?.sha ?? '')}/status`, opts).then((r) => r.data?.state ?? null, () => null);
  return { number, state: merged ? 'merged' : data?.state === 'open' ? 'open' : 'closed', merged, checks };
}

const labelName = (l) => (typeof l === 'string' ? l : l?.name);
const issueStateOf = (i) => (i?.state === 'closed' ? 'closed' : 'open');

/**
 * Всё, чем issues GitHub и GitLab различаются, в одном месте: состояния фильтра, сортировка, признак следующей
 * страницы, исключение pull request-ов, разбор записи и тело создания. Остальной код от хоста не зависит.
 */
const ISSUE_API = {
  github: {
    states: { all: 'all', open: 'open', closed: 'closed' },
    order: UPDATED_FIRST.github,
    hasNext: (get) => /rel="next"/.test(get('link') ?? ''),
    isIssue: (i) => !i?.pull_request, // pull request-ы приходят вперемешку с issues
    read: (i) => ({
      number: i?.number ?? null,
      title: i?.title ?? null,
      state: issueStateOf(i),
      author: i?.user?.login ?? null,
      labels: (i?.labels ?? []).map(labelName).filter(Boolean),
      updatedAt: i?.updated_at ?? null,
      url: i?.html_url ?? null,
      comments: i?.comments ?? 0,
    }),
    readFull: (i) => ({ body: i?.body ?? '', createdAt: i?.created_at ?? null }),
    createBody: (title, body) => ({ title, body }),
    created: (d) => ({ number: d?.number ?? null, url: d?.html_url ?? null }),
  },
  gitlab: {
    states: { all: 'all', open: 'opened', closed: 'closed' },
    order: UPDATED_FIRST.gitlab,
    hasNext: (get) => Boolean(get('x-next-page')),
    isIssue: () => true,
    read: (i) => ({
      number: i?.iid ?? null,
      title: i?.title ?? null,
      state: issueStateOf(i),
      author: i?.author?.username ?? null,
      labels: (i?.labels ?? []).map(String),
      updatedAt: i?.updated_at ?? null,
      url: i?.web_url ?? null,
      comments: i?.user_notes_count ?? 0,
    }),
    readFull: (i) => ({ body: i?.description ?? '', createdAt: i?.created_at ?? null }),
    createBody: (title, body) => ({ title, description: body }),
    created: (d) => ({ number: d?.iid ?? null, url: d?.web_url ?? null }),
  },
};

const issueState = (host, state) => {
  const states = ISSUE_API[host.kind].states;
  const key = String(state ?? 'open').toLowerCase();
  return states[key === 'opened' ? 'open' : key] ?? states.open;
};

const issuePage = (value) => clampInt(value, 1, Number.MAX_SAFE_INTEGER, 1);
const issuePerPage = (value) => clampInt(value, 1, 50, 10);
/** Шаг листания: к более ранним страницам (direction < 0) или к следующим. */
const stepOf = (direction) => (direction < 0 ? -1 : 1);

/**
 * Ответ сервиса об отключённых issues: у GitHub — 410, у GitLab при отключённых issues приходит 403 или 404, и тогда
 * смотрим настройку проекта. Отключены — HostError с кодом 'disabled', иначе исходная ошибка.
 */
async function rethrowIssuesError(e, host, token, ref, opts) {
  if (e instanceof HostError && (e.status === 410 || (host.kind === 'gitlab' && (e.status === 403 || e.status === 404)))) {
    const disabled = e.status === 410 || (await api(host, token, ref, opts).then((r) => r.data?.issues_enabled === false || r.data?.issues_access_level === 'disabled', () => false));
    if (disabled) throw new HostError('disabled', `${host.label}: issues disabled`, e.status);
  }
  throw e;
}

/** Есть ли следующая страница: у GitLab — заголовок x-next-page, у GitHub — rel="next" в Link. */
function hasNextPage(host, headers) {
  return ISSUE_API[host.kind].hasNext((name) => (typeof headers?.get === 'function' ? headers.get(name) : null));
}

/**
 * Берёт страницу start; если на ней нет записей (одни pull request у GitHub, одни служебные записи у GitLab) и есть
 * куда идти — следующую в том же направлении, не больше ISSUE_EMPTY_SKIPS раз. load(at) → {items, more}: more — есть
 * ли страница дальше вперёд; назад идти можно, пока at > lowest. Возвращает {res, at}: ответ и номер показанной страницы.
 */
async function skipEmptyPages(start, step, lowest, load) {
  for (let at = start, skips = 0; ; skips += 1, at += step) {
    const res = await load(at);
    const canGo = step > 0 ? res.more : at > lowest;
    if (res.items.length || !canGo || skips >= ISSUE_EMPTY_SKIPS) return { res, at };
  }
}

/**
 * Issues репозитория (у GitHub pull request-ы из списка исключены). state — open | closed | all, page — с 1.
 * Если issues в репозитории отключены, бросает HostError с кодом 'disabled'.
 * @returns {Promise<{items: {number: number|null, title: string|null, state: 'open'|'closed', author: string|null, labels: string[], updatedAt: string|null, url: string|null, comments: number}[], hasNext: boolean}>}
 */
async function fetchIssuesPage(host, token, remote, { state = 'open', page = 1, perPage = 10 } = {}, opts = {}) {
  const ref = projectRef(host, remote);
  const query = `state=${issueState(host, state)}&per_page=${issuePerPage(perPage)}&page=${issuePage(page)}`;
  const path = `${ref}/issues?${query}&${ISSUE_API[host.kind].order}`;
  const res = await api(host, token, path, opts).catch((e) => rethrowIssuesError(e, host, token, ref, opts));
  const { data, headers } = res;
  if (!Array.isArray(data)) return { items: [], hasNext: false };
  const api_ = ISSUE_API[host.kind];
  return { hasNext: hasNextPage(host, headers), items: data.filter(api_.isIssue).map(api_.read) };
}

/** Направление листания при переходе со страницы current на target: -1 — к более ранним, 1 — вперёд. */
export const pageDirection = (target, current) => (target < current ? -1 : 1);

// Сколько страниц подряд пропускаем, если на странице GitHub остались одни pull request
const ISSUE_EMPTY_SKIPS = 3;

/**
 * Страница issues репозитория (у GitHub pull request-ы исключены). state — open | closed | all, page — с 1.
 * У GitHub pull request-ы приходят вперемешку с issues, поэтому страница может опустеть после фильтра: тогда берём
 * следующую (не больше нескольких раз), а в page возвращаем номер страницы, которая показана на самом деле.
 * Если issues в репозитории отключены, бросает HostError с кодом 'disabled'.
 * @returns {Promise<{items: {number: number|null, title: string|null, state: 'open'|'closed', author: string|null, labels: string[], updatedAt: string|null, url: string|null, comments: number}[], hasNext: boolean, hasPrev: boolean, page: number}>}
 */
export async function listIssues(host, token, remote, { state = 'open', page = 1, perPage = 10, direction = 1 } = {}, opts = {}) {
  const step = stepOf(direction); // листание назад пропускает пустые страницы вниз, иначе «◀» возвращало бы вперёд
  const requested = issuePage(page);
  const { res, at } = await skipEmptyPages(requested, step, 1, async (current) => {
    const r = await fetchIssuesPage(host, token, remote, { state, page: current, perPage }, opts);
    return { ...r, more: r.hasNext };
  });
  // Назад есть куда идти, только если ниже показанной страницы бывают issues. Пропуск вперёд от первой страницы
  // означает, что все страницы ниже пусты (одни pull request), и «◀» вела бы на пустой экран.
  const hasPrev = step > 0 && at > requested ? requested > 1 : at > 1;
  return { items: res.items, hasNext: res.hasNext, hasPrev, page: at };
}

/**
 * Карточка issue: заголовок, состояние, автор, метки, описание, даты, число комментариев. У GitHub номер может
 * принадлежать pull request — такой записи как issue нет, это 'notfound'.
 * @returns {Promise<{number: number, title: string|null, state: 'open'|'closed', author: string|null, labels: string[], body: string, url: string|null, createdAt: string|null, updatedAt: string|null, comments: number}>}
 */
export async function getIssue(host, token, remote, number, opts = {}) {
  const { data: i } = await api(host, token, `${projectRef(host, remote)}/issues/${itemNumber(number)}`, opts);
  if (host.kind === 'github' && i?.pull_request) throw new HostError('notfound', `${host.label}: #${number} is a pull request`, 404);
  const kind = ISSUE_API[host.kind];
  return { ...kind.read(i), ...kind.readFull(i), number };
}

/**
 * Страница комментариев issue в хронологическом порядке. page — с 0: 0 — самые свежие, 1 — на страницу старше и т. д.
 * total — число комментариев из карточки: у GitHub комментарии идут только по возрастанию, поэтому страницу
 * считаем с конца. У GitLab служебные записи («поменял метку») отбрасываются.
 * page в ответе — какая страница показана на самом деле (у GitLab пустые страницы из служебных записей пропускаются).
 * @returns {Promise<{items: {author: string|null, body: string, createdAt: string|null}[], hasOlder: boolean, page: number}>}
 */
export async function listIssueComments(host, token, remote, number, { page = 0, perPage = 5, total = 0, direction = 1 } = {}, opts = {}) {
  const ref = `${projectRef(host, remote)}/issues/${itemNumber(number)}`;
  const size = issuePerPage(perPage);
  const back = Math.max(0, Math.trunc(Number(page)) || 0);
  if (host.kind === 'gitlab') {
    // служебные записи отбрасываются после запроса: страница из одних них пуста, поэтому берём следующую (не больше нескольких раз)
    // direction < 0 — листание к новым: пустые страницы пропускаем вниз, иначе «Позже» возвращало бы к старым
    const { res, at } = await skipEmptyPages(back, stepOf(direction), 0, async (n) => {
      const { data, headers } = await api(host, token, `${ref}/notes?sort=desc&order_by=created_at&per_page=${size}&page=${n + 1}`, opts);
      const items = (Array.isArray(data) ? data : []).filter((note) => !note.system).map((note) => ({ author: note.author?.username ?? null, body: note.body ?? '', createdAt: note.created_at ?? null }));
      return { items, more: hasNextPage(host, headers) };
    });
    return { items: res.items.reverse(), hasOlder: res.more, page: at };
  }
  // окно из size последних комментариев со сдвигом back экранов: [from, to). Оно может лежать на двух страницах сервера
  const count = Math.max(0, Number(total) || 0);
  const to = count - back * size;
  if (count === 0 || to < 1) return { items: [], hasOlder: false, page: back };
  const from = Math.max(0, to - size);
  const firstPage = Math.floor(from / size) + 1;
  const lastPage = Math.floor((to - 1) / size) + 1;
  const comments = [];
  for (let at = firstPage; at <= lastPage; at += 1) {
    const { data } = await api(host, token, `${ref}/comments?per_page=${size}&page=${at}`, opts);
    comments.push(...(Array.isArray(data) ? data : []));
  }
  const offset = from - (firstPage - 1) * size;
  const items = comments.slice(offset, offset + (to - from)).map((c) => ({ author: c.user?.login ?? null, body: c.body ?? '', createdAt: c.created_at ?? null }));
  return { items, hasOlder: from > 0, page: back };
}

/**
 * Наши лимиты на заголовок и описание issue. Заголовок — 255 символов (GitHub допускает 256). Описание ограничено 20000
 * символов с запасом: GitHub принимает до 65536, но превью, подтверждение и файл карточки рассчитаны на текст умеренного размера.
 */
export const ISSUE_TITLE_MAX = 255;
export const ISSUE_BODY_MAX = 20000;

/**
 * 403 при записи: чаще всего не хватает прав, но бывает и архивный репозиторий, токен, не авторизованный для организации
 * через SSO/SAML, и заблокированное обсуждение — тогда совет «проверьте права» вводил бы в заблуждение. Сырой текст
 * сервиса пользователю не нужен: по нему выбирается только класс ошибки. fallback — код «нет прав» этой операции.
 */
function rethrowWriteError(e, host, fallback) {
  if (!(e instanceof HostError && e.code === 'forbidden')) throw e;
  const code = /archived|read-only/i.test(e.message) ? 'archived' : /saml|single sign-on|\bsso\b/i.test(e.message) ? 'sso' : /\blocked\b/i.test(e.message) ? 'locked' : fallback;
  throw new HostError(code, `${host.label}: ${code === fallback ? 'no permission to write' : code}`, e.status);
}

/**
 * Создаёт issue от имени владельца токена.
 * @returns {Promise<{number: number|null, url: string|null}>}
 */
export async function createIssue(host, token, remote, { title, body = '' }, opts = {}) {
  const ref = projectRef(host, remote);
  const text = String(title ?? '').trim();
  if (!text || [...text].length > ISSUE_TITLE_MAX) throw new TypeError('title must be 1-255 characters');
  const kind = ISSUE_API[host.kind];
  const payload = kind.createBody(text, String(body ?? ''));
  const { data } = await api(host, token, `${ref}/issues`, { ...opts, body: payload })
    .catch((e) => rethrowIssuesError(e, host, token, ref, opts))
    .catch((e) => rethrowWriteError(e, host, 'nowrite'));
  return kind.created(data);
}

/**
 * Комментарий к issue от имени владельца токена. issueUrl — веб-страница issue: GitLab не возвращает ссылку на запись,
 * она строится от неё. GitLab выполняет строки вида «/close» как команды; если кроме команд в тексте ничего нет, записи
 * не создаётся — тогда commandsOnly: true.
 * @returns {Promise<{url: string|null, commandsOnly: boolean}>}
 */
export async function createIssueComment(host, token, remote, number, { body, issueUrl = null }, opts = {}) {
  const ref = projectRef(host, remote);
  const issue = `${ref}/issues/${itemNumber(number)}`;
  const text = String(body ?? '').trim();
  if (!text || [...text].length > ISSUE_BODY_MAX) throw new TypeError(`comment must be 1-${ISSUE_BODY_MAX} characters`);
  const gitlab = host.kind === 'gitlab';
  const { data } = await api(host, token, `${issue}/${gitlab ? 'notes' : 'comments'}`, { ...opts, body: { body: text } })
    .catch((e) => rethrowIssuesError(e, host, token, ref, opts))
    .catch((e) => rethrowWriteError(e, host, 'nocomment'));
  if (!gitlab) return { url: data?.html_url ?? issueUrl, commandsOnly: false };
  if (!data?.id) return { url: issueUrl, commandsOnly: true };
  return { url: issueUrl && `${issueUrl}#note_${data.id}`, commandsOnly: false };
}

/**
 * Закрывает issue или открывает заново: state — closed | open. Сервис может ответить успехом и молча не поменять
 * состояние (GitLab без нужной роли) — это тоже отказ по правам, код 'nostate'.
 */
export async function setIssueState(host, token, remote, number, state, opts = {}) {
  const ref = projectRef(host, remote);
  const issue = `${ref}/issues/${itemNumber(number)}`;
  if (state !== 'open' && state !== 'closed') throw new TypeError('state must be open or closed');
  const request = host.kind === 'gitlab'
    ? { method: 'PUT', body: { state_event: state === 'closed' ? 'close' : 'reopen' } }
    : { method: 'PATCH', body: { state } };
  const { data } = await api(host, token, issue, { ...opts, ...request })
    .catch((e) => rethrowIssuesError(e, host, token, ref, opts))
    .catch((e) => rethrowWriteError(e, host, 'nostate'));
  if (issueStateOf(data) !== state) throw new HostError('nostate', `${host.label}: issue state was not changed`);
}
