// @ts-check
// Режим приложения: описание бота-обёртки над код-агентом в файле <APP_PROJECT>/.acpgram/app.json.
// Модуль чистый: проверяет и нормализует конфиг, читает его с диска и хранит текущее состояние (включено / ошибка).
// Он ничего не знает о Telegram и движках: список id движков передаётся снаружи.
import { closeSync, lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { FileSafetyError, openRegular } from '../safeFs.mjs';
import { normalizeLimits } from './limits.mjs';
import { normalizeQuickPrompts } from './quickPrompts.mjs';
import { validTimezone } from '../schedule/cron.mjs';
import { normalizeDomain } from '../profile.mjs';
import { normalizeHygiene } from './hygiene.mjs';
import { normalizeGroups } from './groups.mjs';
import { normalizeTemplates } from './templates.mjs';
import { claimOwner, readOwner, releaseOwner, touchOwner } from './owner.mjs';

export const APP_CONFIG_PATH = join('.acpgram', 'app.json');
export const ENGINE_MODES = Object.freeze(['fixed', 'choice']);
export const MODEL_MODES = Object.freeze(['fixed', 'list', 'any']);
export const AUTH_MODES = Object.freeze(['shared', 'personal', 'both']);
const MAX_FILE_BYTES = 256 * 1024;

/**
 * @typedef {{mode: 'fixed'|'list'|'any', values: string[]}} ModelPolicy
 * @typedef {{auth: 'shared'|'personal'|'both', models: ModelPolicy}} EnginePolicy
 * @typedef {{
 *   name: string,
 *   welcome: string|null,
 *   help: string|null,
 *   engines: {mode: 'fixed'|'choice', default: string, allowed: Record<string, EnginePolicy>},
 *   ui: {showSteps: boolean, showTokens: boolean, showModel: boolean},
 *   writable: string[],
 *   quickPrompts: import('./quickPrompts.mjs').QuickPrompt[],
 *   schedule: {enabled: boolean, maxPerUser: number, timezone: string|null, minIntervalMinutes: number, catchUpHours: number, pinScripts: boolean},
 *   feedback: {chat: string|null, escalate: string|null},
 *   profile: {emailRequired: boolean, emailDomains: string[]},
 *   hygiene: import('./hygiene.mjs').Hygiene,
 *   templates: import('./templates.mjs').Templates,
 *   groups: import('./groups.mjs').Groups,
 *   secrets: {files: string[], minLength: number, ignore: string[]},
 *   userFolders: boolean,
 *   isolated: boolean,
 *   limits: import('./limits.mjs').Limits,
 *   retentionDays: number,
 * }} AppConfig
 * @typedef {{ok: true, config: AppConfig, errors: []} | {ok: false, config: null, errors: AppError[]}} AppResult
 */

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * Ошибка конфига: путь к полю, код (по нему подбирается перевод: app.err.<код>) и значения для подстановки.
 * Модуль не знает языков: текст строится там, где известен язык (app/errorText.mjs).
 * @typedef {{field: string, code: string, vars?: Record<string, string|number>}} AppError
 */
const fail = (/** @type {string} */ field, /** @type {string} */ code, /** @type {Record<string, string|number>|undefined} */ vars = undefined) => ({ field, code, ...(vars ? { vars } : {}) });

/** Относительный путь внутри проекта → вид «dir/sub/» или ошибка. Ссылки и junction внутри проекта запрещены. */
function normalizeWritable(project, rel) {
  const raw = str(rel);
  const bad = (/** @type {string} */ code) => ({ error: fail('writable', code, { path: raw }) });
  if (!raw) return { error: fail('writable', 'pathEmpty') };
  if (isAbsolute(raw) || /^[a-z]:/i.test(raw) || raw.startsWith('\\\\')) return bad('pathAbsolute');
  const parts = raw.split(/[\\/]+/).filter((p) => p && p !== '.');
  if (!parts.length) return bad('pathWhole');
  if (parts.includes('..')) return bad('pathDotDot');
  if (parts[0].toLowerCase() === '.git' || parts[0].toLowerCase() === '.acpgram') return bad('pathService');
  const full = resolve(project, ...parts);
  const back = relative(project, full);
  if (!back || back.startsWith('..') || isAbsolute(back)) return bad('pathOutside');
  let cur = project;
  for (const p of parts) {
    cur = join(cur, p);
    try {
      if (lstatSync(cur).isSymbolicLink()) return bad('pathLink');
    } catch {
      break; // дальше не существует: ссылкой быть не может
    }
  }
  return { value: `${parts.join('/')}/` };
}

/** @returns {{value?: ModelPolicy, error?: AppError}} */
function normalizeModels(raw, where) {
  if (raw === undefined) return { value: { mode: 'any', values: [] } };
  if (!isObject(raw)) return { error: fail(`${where}.models`, 'notObject') };
  const mode = str(raw.mode);
  if (!MODEL_MODES.includes(/** @type {any} */ (mode))) return { error: fail(`${where}.models.mode`, 'badEnum', { allowed: MODEL_MODES.join(' | ') }) };
  if (mode === 'any') return { value: { mode: 'any', values: [] } };
  if (mode === 'fixed') {
    const v = str(raw.value);
    return v ? { value: { mode: 'fixed', values: [v] } } : { error: fail(`${where}.models.value`, 'valueRequired') };
  }
  const list = Array.isArray(raw.values) ? raw.values.map(str).filter(Boolean) : [];
  return list.length ? { value: { mode: 'list', values: [...new Set(list)] } } : { error: fail(`${where}.models.values`, 'valuesEmpty') };
}

/**
 * Раздел secrets: дополнительные файлы с секретами, минимальная длина значения, имена, которые не скрываются.
 * Ошибки типов дописываются в errors.
 * @param {unknown} raw @param {AppError[]} errors @returns {AppConfig['secrets']}
 */
function normalizeSecrets(raw, errors) {
  if (raw !== undefined && !isObject(raw)) errors.push(fail('secrets', 'notObject'));
  const sec = isObject(raw) ? /** @type {Record<string, any>} */ (raw) : {};
  if (sec.files !== undefined && !Array.isArray(sec.files)) errors.push(fail('secrets.files', 'notArray'));
  if (sec.ignore !== undefined && !Array.isArray(sec.ignore)) errors.push(fail('secrets.ignore', 'notArray'));
  return {
    files: Array.isArray(sec.files) ? sec.files.map(str).filter(Boolean).slice(0, 20) : [],
    minLength: Number.isInteger(sec.minLength) && sec.minLength >= 4 && sec.minLength <= 64 ? sec.minLength : 8,
    ignore: Array.isArray(sec.ignore) ? sec.ignore.map(str).filter((n) => /^[A-Za-z_][A-Za-z0-9_.]*$/.test(n)).slice(0, 100) : [],
  };
}

/**
 * Раздел feedback: куда бот присылает оценки (chat) и обращения к человеку (escalate) — число (id чата) или «@канал».
 * Доступность чата проверяется при подключении приложения (feedbackUi.mjs), здесь только форма.
 * @param {unknown} raw @param {AppError[]} errors @returns {AppConfig['feedback']}
 */
function normalizeFeedback(raw, errors) {
  if (raw !== undefined && !isObject(raw)) errors.push(fail('feedback', 'notObject'));
  const fb = isObject(raw) ? /** @type {Record<string, any>} */ (raw) : {};
  const target = (/** @type {'chat'|'escalate'} */ key) => {
    const v = fb[key];
    if (v === undefined || v === null || v === '') return null;
    const s = typeof v === 'number' && Number.isInteger(v) ? String(v) : typeof v === 'string' ? v.trim() : '';
    if (/^-?\d{5,20}$/.test(s) || /^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(s)) return s;
    errors.push(fail(`feedback.${key}`, 'badChat'));
    return null;
  };
  return { chat: target('chat'), escalate: target('escalate') };
}

/**
 * Раздел profile: обязательный email и допустимые домены. Ошибки типов дописываются в errors.
 * @param {unknown} raw @param {AppError[]} errors @returns {AppConfig['profile']}
 */
function normalizeProfile(raw, errors) {
  if (raw !== undefined && !isObject(raw)) errors.push(fail('profile', 'notObject'));
  const prof = isObject(raw) ? /** @type {Record<string, any>} */ (raw) : {};
  if (prof.emailRequired !== undefined && typeof prof.emailRequired !== 'boolean') errors.push(fail('profile.emailRequired', 'notBoolean'));
  /** @type {string[]} */
  const emailDomains = [];
  if (prof.emailDomains !== undefined && !Array.isArray(prof.emailDomains)) errors.push(fail('profile.emailDomains', 'notArray'));
  else {
    for (const item of prof.emailDomains ?? []) {
      const dom = normalizeDomain(item);
      if (!dom) errors.push(fail('profile.emailDomains', 'badDomain', { value: String(item).slice(0, 60) }));
      else if (!emailDomains.includes(dom)) emailDomains.push(dom);
    }
  }
  return { emailRequired: prof.emailRequired === true, emailDomains };
}

/**
 * Проверяет и нормализует конфиг. Все ошибки собираются сразу, чтобы администратор исправил их за один раз.
 * @param {unknown} raw разобранный JSON
 * @param {{engineIds: string[], projectDir: string}} ctx
 * @returns {AppResult}
 */
export function validateAppConfig(raw, { engineIds, projectDir }) {
  /** @type {AppError[]} */
  const errors = [];
  if (!isObject(raw)) return { ok: false, config: null, errors: [fail('.', 'rootObject')] };
  const o = /** @type {Record<string, any>} */ (raw);

  const name = str(o.name);
  if (!name) errors.push(fail('name', 'nameRequired'));

  const eng = isObject(o.engines) ? o.engines : null;
  /** @type {Record<string, EnginePolicy>} */
  const allowed = {};
  let engineMode = 'fixed';
  let defaultEngine = '';
  if (!eng) errors.push(fail('engines', 'notObject'));
  else {
    engineMode = str(eng.mode) || 'fixed';
    if (!ENGINE_MODES.includes(/** @type {any} */ (engineMode))) errors.push(fail('engines.mode', 'badEnum', { allowed: ENGINE_MODES.join(' | ') }));
    if (!isObject(eng.allowed) || !Object.keys(eng.allowed).length) errors.push(fail('engines.allowed', 'allowedRequired'));
    else {
      for (const [id, pol] of Object.entries(eng.allowed)) {
        const where = `engines.allowed.${id}`;
        if (!engineIds.includes(id)) {
          errors.push(fail(where, 'unknownEngine'));
          continue;
        }
        if (!isObject(pol)) {
          errors.push(fail(where, 'notObject'));
          continue;
        }
        const auth = str(pol.auth) || 'shared';
        if (!AUTH_MODES.includes(/** @type {any} */ (auth))) errors.push(fail(`${where}.auth`, 'badEnum', { allowed: AUTH_MODES.join(' | ') }));
        const m = normalizeModels(pol.models, where);
        if (m.error) errors.push(m.error);
        else allowed[id] = { auth: /** @type {any} */ (auth), models: /** @type {ModelPolicy} */ (m.value) };
      }
    }
    const ids = Object.keys(allowed);
    defaultEngine = str(eng.default) || (ids.length === 1 ? ids[0] : '');
    if (!defaultEngine) errors.push(fail('engines.default', 'defaultRequired'));
    else if (ids.length && !allowed[defaultEngine]) errors.push(fail('engines.default', 'defaultNotAllowed', { id: defaultEngine }));
    if (engineMode === 'fixed' && ids.length > 1) errors.push(fail('engines.mode', 'fixedOne'));
  }

  const uiRaw = isObject(o.ui) ? o.ui : {};
  const flag = (v, def) => (typeof v === 'boolean' ? v : def);
  const ui = { showSteps: flag(uiRaw.showSteps, true), showTokens: flag(uiRaw.showTokens, false), showModel: flag(uiRaw.showModel, false) };

  /** @type {string[]} */
  const writable = [];
  if (o.writable !== undefined) {
    if (!Array.isArray(o.writable)) errors.push(fail('writable', 'notArray'));
    else {
      for (const p of o.writable) {
        const r = normalizeWritable(projectDir, p);
        if (r.error) errors.push(r.error);
        else if (r.value && !writable.includes(r.value)) writable.push(r.value);
      }
    }
  }

  const quickPrompts = normalizeQuickPrompts(o.quickPrompts, errors);
  const sch = isObject(o.schedule) ? o.schedule : {};
  if (o.schedule !== undefined && !isObject(o.schedule)) errors.push(fail('schedule', 'notObject'));
  const maxPerUser = Number.isInteger(sch.maxPerUser) && sch.maxPerUser > 0 && sch.maxPerUser <= 100 ? sch.maxPerUser : 5;
  const timezone = str(sch.timezone) || null;
  if (timezone && !validTimezone(timezone)) errors.push(fail('schedule.timezone', 'badTimezone', { value: timezone }));
  const intField = (/** @type {string} */ key, /** @type {number} */ min, /** @type {number} */ max, /** @type {number} */ def) => {
    const v = sch[key];
    if (v === undefined) return def;
    if (Number.isInteger(v) && v >= min && v <= max) return v;
    errors.push(fail(`schedule.${key}`, 'badRange', { min, max }));
    return def;
  };
  if (sch.pinScripts !== undefined && typeof sch.pinScripts !== 'boolean') errors.push(fail('schedule.pinScripts', 'notBoolean'));
  const minIntervalMinutes = intField('minIntervalMinutes', 1, 10080, 60);
  const catchUpHours = intField('catchUpHours', 0, 168, 12);
  const feedback = normalizeFeedback(o.feedback, errors);
  const profile = normalizeProfile(o.profile, errors);
  const hygiene = normalizeHygiene(o.hygiene, errors);
  const templates = normalizeTemplates(o.templates, errors);
  const groups = normalizeGroups(o.groups, errors);
  if (o.userFolders !== undefined && typeof o.userFolders !== 'boolean') errors.push(fail('userFolders', 'notBoolean'));
  if (o.isolated !== undefined && typeof o.isolated !== 'boolean') errors.push(fail('isolated', 'notBoolean'));
  const isolated = o.isolated !== false;
  const secrets = normalizeSecrets(o.secrets, errors);
  const userFolders = o.userFolders === true;
  if (userFolders && !writable.length) errors.push(fail('userFolders', 'userFoldersNeedWritable'));
  const retentionDays = Number.isInteger(o.retentionDays) && o.retentionDays >= 1 && o.retentionDays <= 3650 ? o.retentionDays : 30;
  const lim = normalizeLimits(o.limits);
  for (const key of lim.bad) errors.push(fail(key === '.' ? 'limits' : `limits.${key}`, key === '.' ? 'notObject' : 'badLimit'));

  if (errors.length) return { ok: false, config: null, errors };
  return {
    ok: true,
    errors: [],
    config: {
      name,
      welcome: str(o.welcome) || null,
      help: str(o.help) || null,
      engines: { mode: /** @type {any} */ (engineMode), default: defaultEngine, allowed },
      ui,
      writable,
      quickPrompts,
      schedule: { enabled: flag(sch.enabled, false), maxPerUser, timezone, minIntervalMinutes, catchUpHours, pinScripts: flag(sch.pinScripts, false) },
      feedback,
      profile,
      hygiene,
      templates,
      groups,
      secrets,
      userFolders,
      isolated,
      retentionDays,
      limits: lim.limits,
    },
  };
}

/**
 * Читает и разбирает сырой <projectDir>/.acpgram/app.json (без нормализации и проверки полей).
 * Нужен редакторам конфига, которые сохраняют остальные поля файла без изменений.
 * @param {string} projectDir
 * @returns {{ok: true, raw: unknown, errors: []} | {ok: false, raw: null, errors: AppError[]}}
 */
export function readRawAppConfig(projectDir) {
  const file = join(projectDir, APP_CONFIG_PATH);
  const failRead = (/** @type {AppError} */ e) => ({ ok: /** @type {const} */ (false), raw: null, errors: [e] });
  let opened;
  try {
    opened = openRegular(file);
  } catch (e) {
    const code = /** @type {NodeJS.ErrnoException} */ (e).code;
    if (e instanceof FileSafetyError || code === 'EISDIR') return failRead(fail(APP_CONFIG_PATH, 'notFile'));
    return failRead(fail(APP_CONFIG_PATH, 'unreadable', { code: code ?? '?' }));
  }
  let text;
  try {
    if (opened.stat.size > MAX_FILE_BYTES) return failRead(fail(APP_CONFIG_PATH, 'tooBig', { kb: MAX_FILE_BYTES / 1024 }));
    text = readFileSync(opened.fd, 'utf8');
  } catch (e) {
    return failRead(fail(APP_CONFIG_PATH, 'unreadable', { code: /** @type {NodeJS.ErrnoException} */ (e).code ?? '?' }));
  } finally {
    closeSync(opened.fd);
  }
  try {
    return { ok: true, raw: JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text), errors: [] };
  } catch (e) {
    return failRead(fail(APP_CONFIG_PATH, 'badJson', { message: /** @type {Error} */ (e).message }));
  }
}

/**
 * Читает и проверяет <projectDir>/.acpgram/app.json.
 * @param {string} projectDir @param {{engineIds: string[]}} opts @returns {AppResult}
 */
export function loadAppConfig(projectDir, { engineIds }) {
  const read = readRawAppConfig(projectDir);
  if (!read.ok) return { ok: false, config: null, errors: read.errors };
  return validateAppConfig(read.raw, { engineIds, projectDir });
}

// ---------- текущее состояние ----------

/** @type {{project: string|null, root: string|null, result: AppResult|null, loadedAt: number|null, engineIds: string[]|null}} */
const state = { project: null, root: null, result: null, loadedAt: null, engineIds: null };

/**
 * Включает режим приложения для папки (или выключает при пустом значении) и сразу читает конфиг.
 * @param {string|null|undefined} projectDir @param {{engineIds: string[]}} opts
 */
export function initApp(projectDir, { engineIds }) {
  const dir = str(projectDir);
  const previous = state.project;
  state.project = dir ? resolve(dir) : null;
  state.engineIds = engineIds;
  // проект сменился или приложение выключили — прежний замок отпускаем
  if (previous && previous !== state.project) releaseAppOwner(previous);
  state.result = state.project ? loadAppConfig(state.project, { engineIds }) : null;
  // конфиг в порядке, но проектом уже владеет другой экземпляр бота: приложение не готово (fail-closed)
  if (state.project && state.result?.ok && owner) {
    const c = claimOwner(state.project, owner);
    if ('owner' in c) {
      state.result = { ok: false, config: null, errors: [fail('project', 'ownedByOther', { instance: c.owner.instance ?? '—', home: c.owner.home })] };
    }
  }
  state.root = null;
  if (state.project) {
    try {
      state.root = realpathSync.native(state.project);
    } catch {
      /* папки нет: корня приложения тоже нет, доступ пользователей приложения закрыт */
    }
  }
  state.loadedAt = state.project ? Date.now() : null;
  return appStatus();
}

/** @type {{home: string, instance: string|null}|null} кто мы: папка данных и имя экземпляра; null — замок проекта не используется */
let owner = null;

/** Включает замок проекта приложения для этого экземпляра (бот вызывает при старте; в тестах не вызывается). */
export function setAppOwner(/** @type {{home: string, instance: string|null}|null} */ identity) {
  owner = identity;
}

/** Приложение не готово только потому, что проектом владеет другой экземпляр. */
const waitingForOwner = () => {
  const r = state.result;
  return Boolean(r && r.ok === false && r.errors.length && r.errors.every((e) => e.code === 'ownedByOther'));
};

/**
 * Heartbeat замка (бот вызывает раз в 5 минут). Заодно два перехода без участия администратора:
 * - ждали чужой замок, а его владелец остановился или пропал — перепроверяем и забираем проект;
 * - замок перехватил другой экземпляр (наш heartbeat долго не обновлялся, например сон машины) — перепроверяем и уходим
 *   в «не готово», иначе на одном репозитории работали бы два стража.
 * Конфиг при этом перечитывается — как кнопкой «Перечитать конфиг».
 * @returns {boolean} замок наш и обновлён
 */
export function touchAppOwner(now = Date.now()) {
  if (!owner || !state.project) return false;
  if (touchOwner(state.project, { home: owner.home, now })) return true;
  const holder = readOwner(state.project);
  const lost = Boolean(state.result?.ok && holder);
  if ((waitingForOwner() || lost) && state.engineIds) initApp(state.project, { engineIds: state.engineIds });
  return false;
}

/** Освобождает замок проекта (остановка бота, смена проекта). */
export function releaseAppOwner(project = state.project) {
  return Boolean(owner && project && releaseOwner(project, owner.home));
}

/** Перечитывает конфиг без перезапуска бота (кнопка в /settings). */
export const reloadApp = (/** @type {{engineIds: string[]}} */ opts) => initApp(state.project, opts);

/** Режим приложения включён (задан APP_PROJECT) — независимо от того, корректен ли конфиг. */
export const appEnabled = () => state.project !== null;
/** Папка приложения или null. */
export const appProject = () => state.project;
/** Приложение готово к работе: включено и конфиг корректен. Иначе пользователи приложения не допускаются (fail-closed). */
export const appReady = () => Boolean(state.result?.ok);
/**
 * Реальный путь папки приложения (после разрешения ссылок) — по нему сверяются проекты пользователей приложения.
 * null — приложение выключено или папки не существует.
 */
export const appRoot = () => (appReady() ? state.root : null);
/** Конфиг или null (выключено либо ошибка). */
export const appConfig = () => (state.result?.ok ? state.result.config : null);
/** Состояние для /settings: {enabled, ready, project, errors, loadedAt}. */
export const appStatus = () => ({ enabled: appEnabled(), ready: appReady(), project: state.project, errors: state.result?.ok === false ? state.result.errors : [], loadedAt: state.loadedAt });

export const WELCOME_MAX_BYTES = 8 * 1024;
export const HELP_MAX_BYTES = 16 * 1024;

/** Текст файла из проекта по относительному пути: выход за проект, ссылки, не файл и размер больше лимита → null. */
function readProjectText(rel, project, maxBytes) {
  if (!rel || !project) return null;
  const parts = rel.split(/[\\/]+/).filter((p) => p && p !== '.');
  if (!parts.length || parts.includes('..') || isAbsolute(rel) || /^[a-z]:/i.test(rel)) return null;
  const file = join(project, ...parts);
  try {
    let cur = project;
    for (const p of parts.slice(0, -1)) {
      cur = join(cur, p);
      if (lstatSync(cur).isSymbolicLink()) return null;
    }
    const { fd, stat } = openRegular(file);
    try {
      if (stat.size > maxBytes) return null;
      const text = readFileSync(fd, 'utf8');
      return (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).trim() || null;
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}

/**
 * Текст приветствия приложения из файла (app.json → welcome) — путь от папки приложения. Любая проблема (выход за
 * проект, ссылка, большой файл, нет файла) — null: приветствие не обязательно, /start покажет текст по умолчанию.
 * @param {string|null} rel @param {string|null} [project]
 */
export function readWelcome(rel, project = state.project) {
  return readProjectText(rel, project, WELCOME_MAX_BYTES);
}

/** Справка приложения из файла (app.json → help) — путь от папки приложения, до 16 КБ; проблема → null. */
export function readHelp(rel, project = state.project) {
  return readProjectText(rel, project, HELP_MAX_BYTES);
}

/** Приводит путь к реальному: для несуществующего хвоста раскрывает ближайшего существующего родителя. */
export function realizePath(target) {
  let cur = resolve(target);
  /** @type {string[]} */
  const tail = [];
  for (;;) {
    try {
      const real = realpathSync.native(cur);
      return tail.length ? join(real, ...tail.reverse()) : real;
    } catch {
      const parent = dirname(cur);
      if (parent === cur) return resolve(target);
      tail.push(cur.slice(parent.length).replace(/^[\\/]+/, ''));
      cur = parent;
    }
  }
}

/** Путь p (абсолютный) лежит внутри папок writable приложения. */
export function inWritable(p, config = appConfig(), project = state.root ?? state.project) {
  if (!config || !project) return false;
  const rel = relative(realizePath(project), realizePath(p));
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return false;
  const norm = `${rel.split(sep).join('/')}/`;
  return config.writable.some((w) => norm.startsWith(w));
}

// ---------- личные папки пользователей (userFolders) ----------

/**
 * Папки записи пользователя: без userFolders — общие writable, с ним каждая папка w превращается в w<id>/.
 * @param {number} userId @param {AppConfig|null} [config]
 */
export const userWritable = (userId, config = appConfig()) => (!config ? [] : config.userFolders ? config.writable.map((w) => `${w}${userId}/`) : config.writable);

/** Путь p внутри папок записи именно этого пользователя (его личных или общих при выключенном userFolders). */
export function inUserWritable(p, userId, config = appConfig(), project = state.root ?? state.project) {
  return Boolean(config) && inWritable(p, { ...config, writable: userWritable(userId, config) }, project);
}

/** Абсолютный путь первой личной папки пользователя (ACPGRAM_WORKDIR) или null, если личных папок нет. */
export function userWorkdir(userId, config = appConfig(), project = state.root ?? state.project) {
  if (!config?.userFolders || !project) return null;
  const first = userWritable(userId, config)[0];
  return first ? join(project, ...first.split('/').filter(Boolean)) : null;
}

/** Создаёт личные папки пользователя (до хода). Без userFolders ничего не делает. Возвращает созданные пути. */
export function ensureUserFolders(userId, config = appConfig(), project = state.root ?? state.project) {
  if (!config?.userFolders || !project) return [];
  const made = [];
  for (const w of userWritable(userId, config)) {
    const dir = join(project, ...w.split('/').filter(Boolean));
    try {
      mkdirSync(dir, { recursive: true });
      made.push(dir);
    } catch {
      /* папку не создать (права, файл с таким именем): запись в неё просто не пройдёт проверку */
    }
  }
  return made;
}

/** Путь p лежит в личной папке другого пользователя (внутри writable, первый сегмент после папки — чужой id). */
export function inOtherUserFolder(p, userId, config = appConfig(), project = state.root ?? state.project) {
  if (!config?.userFolders || !project) return false;
  const rel = relative(realizePath(project), realizePath(p));
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return false;
  const norm = `${rel.split(sep).join('/')}/`;
  // самая длинная подходящая папка: writable может содержать вложенные папки («out/» и «out/sub/»)
  const w = config.writable.filter((x) => norm.startsWith(x)).sort((a, b) => b.length - a.length)[0];
  if (!w) return false;
  const first = norm.slice(w.length).split('/')[0];
  return first !== '' && first !== String(userId);
}
