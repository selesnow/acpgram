// Права сотрудников на движки и модели, каталоги моделей движков и выбор модели / уровня рассуждений пользователя.
//
// - Движки: сотруднику по умолчанию доступен только движок по умолчанию (DEFAULT_ENGINE), остальные выдаёт администратор.
// - Модели: по умолчанию все модели движка; администратор может оставить сотруднику только часть (отдельно по движкам).
// - Администратору доступно всё.
// - Каталог (список моделей и уровней рассуждений) присылает сам агент в ответе session/new; бот хранит его в settings.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ADMIN_ID, db, isAppUser, langOf, log } from './ctx.mjs';
import { appConfig } from './app/config.mjs';
import { appDefaultEngine, appGrantedEngines, appModelRestriction } from './app/policy.mjs';
import { checkCommand } from './acp.mjs';
import { invalidateProxyCatalog, proxySession, revokeProxyToken } from './apiKeyProxy.mjs';
import { DEFAULT_ENGINE, ENGINES, agentEnv, applyEngineChecks, autoValue, brokenInSandbox, checkEngines, createAgent, engineCommand, engineVersion, isAuthError, isAvailable, isEngineChecked, parseCatalog, selectionRequest, setNeedsLogin } from './engines.mjs';
import { appEnvHomeOf, authWho, clearPersonalKeys, clearUserAuthMode, isPersonal, migrateAuthModes } from './engineAuth.mjs';
import { t } from './i18n.mjs';

/** JSON из строки; пусто или не разобралось — fallback. */
export const parseJson = (s, fallback) => {
  try {
    return s ? JSON.parse(s) : fallback;
  } catch {
    return fallback;
  }
};
const isEngineId = (id) => typeof id === 'string' && Object.hasOwn(ENGINES, id);

// ---------- каталоги ----------

// Каталог читается часто (экран /start, подвал ответа, /model) — держим разобранным в памяти; меняет его только saveCatalog.
const catalogCache = new Map();
const probeFailedAt = new Map(); // слот каталога → время неудачи (пауза перед повтором)
const PROBE_RETRY_MS = 5 * 60_000;

/** Каталог по готовому ключу: из памяти, иначе из базы. */
function catalogByKey(key) {
  if (!catalogCache.has(key)) catalogCache.set(key, parseJson(db.getSetting(key), null));
  return catalogCache.get(key);
}

/**
 * Ключ каталога: общий на движок или, у сотрудника на личном входе, свой (набор моделей зависит от его подписки).
 * personal — режим, зафиксированный вызывающим: probe решает это на старте, и смена режима во время запуска не должна
 * перепутать ключи (личный каталог иначе записался бы в общий).
 * @param {string} engineId @param {number|null|undefined} [userId] @param {boolean|null} [personal]
 */
export function catalogKey(engineId, userId = null, personal = null) {
  const own = personal ?? (userId != null && isEngineId(engineId) && isPersonal(userId, ENGINES[engineId]));
  return userId != null && own ? `catalog:${engineId}:u${userId}` : `catalog:${engineId}`;
}

/**
 * Каталог движка: общий или, если передан сотрудник на личном входе, его собственный (пока не получен — null).
 * @returns {{models: {id,name}[], efforts: {id,name}[], defaultModel: string|null, defaultEffort: string|null, at: string, version?: string|null}|null}
 */
export function getCatalog(engineId, userId = null, personal = null) {
  if (!isEngineId(engineId)) return null;
  return catalogByKey(catalogKey(engineId, userId, personal));
}

/**
 * Каталог для ограничений моделей: личный каталог сотрудника, а пока он не получен (сотрудник ещё не входил) — общий
 * каталог движка. Так администратор может выбрать разрешённые модели заранее, а сотрудник не остаётся без моделей.
 */
export const catalogOrShared = (engineId, userId = null) => getCatalog(engineId, userId) ?? getCatalog(engineId);

/** Забывает личный каталог сотрудника (выход из учётной записи, смена режима входа). */
export function dropPersonalCatalog(engineId, userId) {
  const key = `catalog:${engineId}:u${userId}`;
  db.deleteSetting(key);
  catalogCache.delete(key);
  // неудачный запрос каталога не должен блокировать повтор: после входа или нового ключа список нужен сразу
  probeFailedAt.delete(`${engineId}:u${userId}`);
}

/** Каталог считается свежим сутки, если движок с тех пор не обновлялся. */
export const CATALOG_TTL_MS = 24 * 3600_000;

/**
 * Отпечаток окружения агента: хэш отсортированных имён заданных переменных *_API_KEY (значения не читаются и не хранятся)
 * и, для OpenCode, хэш имён подключённых провайдеров из его auth-файла. Модели OpenCode зависят и от env-ключей, и от
 * `opencode auth login` (OpenCode Go/Zen и др.), а auth в env не виден — без него свежий кэш мог скрывать новые модели.
 */
export function envSignature(env = process.env) {
  const names = Object.keys(env).filter((k) => /_API_KEY$/.test(k) && env[k]).sort();
  const engineSigs = Object.values(ENGINES).map((engine) => engine.catalogEnvSig?.(env)).filter(Boolean);
  const parts = [invalidateProxyCatalog(env), ...names, ...engineSigs];
  return createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 12);
}

/** Почему каталог придётся запросить заново (текст для лога); null — каталог свежий. */
export function catalogStaleReason(catalog, version, now = Date.now(), sig = envSignature()) {
  if (!catalog || !(catalog.models?.length || catalog.efforts?.length || catalog.defaultModel)) return 'каталога нет';
  const age = now - Date.parse(catalog.at);
  if (!(age >= 0 && age < CATALOG_TTL_MS)) return 'каталог старше суток';
  if ((catalog.version ?? null) !== (version ?? null)) return 'версия движка изменилась';
  if ((catalog.envSig ?? null) !== sig) return 'изменилось окружение ключей/авторизаций';
  return null;
}

/** Можно ли не запускать агента за списком моделей: каталог моложе CATALOG_TTL_MS, версия движка и набор ключей API те же. */
export const catalogFresh = (catalog, version, now = Date.now(), sig = envSignature()) => catalogStaleReason(catalog, version, now, sig) === null;

/** Отпечаток окружения для каталога: у личного входа ключей администратора нет, каталог живёт сутки и до смены версии. */
export const catalogSig = (engine, userId = null, personal = null) =>
  ((personal ?? (userId != null && isPersonal(userId, engine))) ? 'personal' : envSignature());

/**
 * Сохраняет каталог из ответа session/new чистой сессии (probeCatalog). Пустой список не затирает ранее полученный:
 * агент мог ответить урезанно (сбой, другая модель с другим набором уровней рассуждений). Каталог только с «Авто»
 * (например, Copilot Free) сохраняется по defaultModel — иначе /model каждый раз запускал бы probe.
 */
export function saveCatalog(engine, res, meta = null, userId = null, personal = null) {
  const c = parseCatalog(engine, res, meta);
  const key = catalogKey(engine.id, userId, personal);
  const old = catalogByKey(key);
  if (!c.models.length && !c.efforts.length && !c.defaultModel) return old;
  // Только «Авто» (Copilot Free): configOptions явно перечислил модели без конкретных — прежний список не подставляем.
  const onlyAuto = !c.models.length && engine.modelSource === 'config' && Boolean(c.defaultModel);
  const catalog = {
    models: c.models.length || onlyAuto ? c.models : old?.models ?? [],
    efforts: c.efforts.length || onlyAuto ? c.efforts : old?.efforts ?? [],
    defaultModel: c.defaultModel ?? old?.defaultModel ?? null,
    defaultEffort: c.defaultEffort ?? old?.defaultEffort ?? null,
    at: new Date().toISOString(),
    version: engineVersion(engine.id), // обновился движок — каталог запрашивается заново (catalogFresh)
    envSig: catalogSig(engine, userId, personal), // сменился набор ключей API — тоже
  };
  db.setSetting(key, JSON.stringify(catalog));
  catalogCache.set(key, catalog);
  return catalog;
}

const probes = new Map(); // движок → идущий запрос каталога (не запускаем агента повторно)
const probeAgents = new Set(); // запущенные для этого агенты — при остановке бота завершаются вместе с ним

/** Завершает агентов, запущенных за списком моделей (при остановке бота: зависший движок не должен держать службу). */
export function killProbes() {
  for (const a of probeAgents) a.close();
  probeAgents.clear();
}

// Поколение входа сотрудника в движке: растёт при смене режима, входе, выходе и отзыве. Запрос списка моделей под
// личным входом сверяет его после каждого ожидания: устаревший запрос не сохраняет список и не создаёт каталог заново.
const authEpochs = new Map();
const probeOwners = new Map(); // агент запроса моделей под личным входом → {userId, engineId}
const epochKey = (userId, engineId) => `${userId}:${engineId}`;

/** Текущее поколение входа сотрудника в движке. */
export const authEpoch = (userId, engineId) => authEpochs.get(epochKey(userId, engineId)) ?? 0;

/**
 * Вход сотрудника изменился (engineId) или доступ отозван целиком (без engineId): поколение растёт, а идущие запросы
 * списка моделей под его личным входом завершаются сразу, до удаления данных входа.
 */
export function bumpAuthEpoch(userId, engineId = null) {
  for (const id of engineId ? [engineId] : Object.keys(ENGINES)) authEpochs.set(epochKey(userId, id), authEpoch(userId, id) + 1);
  for (const [a, owner] of probeOwners) {
    if (String(owner.userId) === String(userId) && (!engineId || owner.engineId === engineId)) a.close();
  }
}

/** Запрос списка моделей отменён: вход сотрудника изменился, пока агент запускался. */
class ProbeStale extends Error {
  constructor() {
    super('вход сотрудника изменился во время запроса списка моделей');
    this.name = 'ProbeStale';
  }
}
/**
 * Сведения о моделях движка (цена, умеет ли вызывать инструменты): отдельной командой (args) или из файла (file).
 * У OpenCode с 2.x — из кэша models.json, потому что команду `opencode models --verbose` убрали.
 * Не получилось — null: каталог сохраняется без пометок, как раньше.
 */
async function modelMeta(engine, env = process.env) {
  const mm = engine.modelMeta;
  if (!mm) return null;
  let text;
  if ((mm.args?.length ?? 0) > 0) {
    const r = await checkCommand(engineCommand(engine), mm.args, 60_000, agentEnv(engine));
    if (!r.ok) {
      log(`${engine.label}: сведения о моделях не получены — ${r.error}`);
      return null;
    }
    text = r.version; // checkCommand возвращает весь вывод команды в version
  } else if (typeof mm.file === 'function') {
    try {
      text = readFileSync(mm.file(env), 'utf8');
    } catch (e) {
      log(`${engine.label}: файл сведений о моделях не прочитан — ${e.message}`);
      return null;
    }
  } else {
    return null;
  }
  const parse = (mm.args?.length ?? 0) > 0 ? mm.parse : mm.fileParse;
  const meta = parse(text);
  return meta.size ? meta : null;
}

/**
 * Короткий запуск агента без запроса (в tmpdir, с настройками по умолчанию) — только чтобы узнать его модели и уровни
 * рассуждений. Одновременно не больше одного запуска на движок; после неудачи — пауза PROBE_RETRY_MS.
 */
export function probeCatalog(engine, timeoutMs = 120_000, { userId = null } = {}) {
  // сотрудник на личном входе: запуск идёт под его входом (его каталог входа, без ключей администратора) и сохраняется отдельно
  const personal = userId != null && isPersonal(userId, engine);
  const slot = personal ? `${engine.id}:u${userId}` : engine.id;
  if (probes.has(slot)) return probes.get(slot);
  if (Date.now() - (probeFailedAt.get(slot) ?? 0) < PROBE_RETRY_MS) return Promise.reject(new Error('недавняя попытка не удалась, повтор позже'));
  const epoch = personal ? authEpoch(userId, engine.id) : 0;
  const stale = () => personal && authEpoch(userId, engine.id) !== epoch;
  const run = (async () => {
    const probeWho = { ...(engine.probe?.who ?? {}), ...(personal ? { userId, ...authWho(userId, engine) } : {}) };
    // временный домашний каталог нужен общему запуску; у личного входа каталог настоящий — иначе входа в нём нет
    const tempHomeEnv = personal ? null : engine.probe?.tempHomeEnv ?? null;
    const probeHome = tempHomeEnv ? mkdtempSync(join(tmpdir(), `acpgram-${engine.id}-probe-`)) : null;
    let proxy = null;
    let a = null;
    try {
      proxy = personal ? null : proxySession(engine);
      a = createAgent(engine, {
        cwd: tmpdir(),
        who: probeWho,
        extraEnv: probeHome ? { [tempHomeEnv]: probeHome } : null,
        proxy,
        onPermission: async () => ({ outcome: 'cancelled' }),
      });
      probeAgents.add(a);
      if (personal) probeOwners.set(a, { userId, engineId: engine.id });
      const res = await a.init(null, { timeoutMs });
      // вход сменился или отозван: personal.env заново создал бы удалённый каталог, а список был бы чужим
      if (stale()) throw new ProbeStale();
      probeFailedAt.delete(slot);
      if (!personal) setNeedsLogin(engine.id, false);
      const metaEnv = personal ? { ...process.env, ...engine.personal.env(probeWho) } : process.env;
      const meta = await modelMeta(engine, metaEnv);
      if (stale()) throw new ProbeStale();
      return saveCatalog(engine, res, meta, personal ? userId : null, personal);
    } catch (e) {
      // отменённый запрос — не неудача движка: паузы перед повтором нет, следующий вход запросит список сразу
      if (stale()) throw e instanceof ProbeStale ? e : new ProbeStale();
      probeFailedAt.set(slot, Date.now());
      if (!personal) setNeedsLogin(engine.id, isAuthError(e));
      throw e;
    } finally {
      revokeProxyToken(proxy?.token);
      a?.close();
      if (a) probeOwners.delete(a);
      if (probeHome) rmSync(probeHome, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
      if (a) probeAgents.delete(a);
      probes.delete(slot);
    }
  })();
  probes.set(slot, run);
  return run;
}

// ---------- ленивая проверка движков ----------

/** Строка журнала о результате проверки версии движка. */
function logEngineCheck(r) {
  const e = r.engine;
  if (r.ok) log(`${e.label} ${r.version} | ${r.command}`);
  else if (r.timeout) log(`⚠️ ${e.label} не ответил на ${e.versionArgs.join(' ')}: ${r.error} — продолжаем запуск`);
  else log(`ℹ️ ${e.label} недоступен (${r.command}): ${r.error}. Установка: ${e.install}; путь — ${e.envVar}`);
}

const engineChecking = new Map(); // id движка → идущая ленивая проверка
let engineCheckHook = null; // дополнительная проверка после ленивой проверки (в боте — песочница)

/** Назначает обработчик, вызываемый после ленивой проверки движков (например, проверка запуска в песочнице). */
export function setEngineCheckHook(fn) {
  engineCheckHook = typeof fn === 'function' ? fn : null;
}

/**
 * Проверяет движки, для которых проверка ещё не выполнялась (версия + в фоне каталог моделей).
 * Нужна в режиме приложения: на старте проверяются только разрешённые движки, остальные (например, админ выбирает
 * движок вне рамки приложения) проверяются лениво при первом обращении. Повторные параллельные вызовы ждут одну проверку.
 * @param {string[]|string} ids
 * @param {{probe?: boolean, timeoutMs?: number, onChecked?: (r: any) => void|Promise<void>}} [opts]
 * @returns {Promise<any[]>} результаты проверки версии для реально проверенных сейчас движков
 */
export function ensureEnginesChecked(ids, { probe = true, timeoutMs, onChecked = null } = {}) {
  const list = [...new Set((Array.isArray(ids) ? ids : [ids]).filter((id) => Object.hasOwn(ENGINES, id)))];
  const tasks = [];
  for (const id of list) {
    if (isEngineChecked(id)) continue;
    if (!engineChecking.has(id)) {
      const run = (async () => {
        const [r] = await checkEngines([ENGINES[id]], timeoutMs);
        applyEngineChecks([r]);
        logEngineCheck(r);
        if (engineCheckHook) {
          try {
            await engineCheckHook([r]);
          } catch (err) {
            log(`⚠️ ${ENGINES[id].label}: дополнительная проверка движка не удалась — ${err.message}`);
          }
        }
        if (typeof onChecked === 'function') await onChecked(r);
        if (probe && (r.ok || r.timeout)) {
          probeCatalog(ENGINES[id]).catch((err) => log(`⚠️ ${ENGINES[id].label}: не удалось получить список моделей — ${err.message}`));
        }
        return r;
      })().finally(() => engineChecking.delete(id));
      engineChecking.set(id, run);
    }
    tasks.push(
      engineChecking.get(id).then((r) => {
        // результат получил вызывающий, если движок был проверен именно его вызовом; ждать чужую проверку тоже можно
        return r;
      }),
    );
  }
  return Promise.all(tasks);
}

/** Ленивая проверка одного движка (обёртка для удобства). */
export async function ensureEngineChecked(id, opts) {
  const [r] = await ensureEnginesChecked([id], opts);
  return r ?? null;
}

/**
 * Обновляет каталоги доступных движков по очереди (в фоне: при старте бота и раз в сутки). Свежий каталог
 * (catalogFresh) не запрашивается: раньше каждый перезапуск поднимал по процессу на каждый движок (~25 с).
 * В режиме приложения обновляются только движки, разрешённые в app.json (остальные проверяются лениво при выборе админом).
 */
export async function refreshCatalogs({ force = false, engines = null } = {}) {
  const allowed = appConfig()?.engines.allowed ?? null;
  const list = engines ?? Object.values(ENGINES).filter((x) => (!allowed || Object.hasOwn(allowed, x.id)) && isAvailable(x.id));
  for (const e of list) {
    if (!isAvailable(e.id) || engineChecking.has(e.id)) continue;
    const reason = catalogStaleReason(getCatalog(e.id), engineVersion(e.id));
    if (!force && reason === null) {
      log(`${e.label}: список моделей свежий (${getCatalog(e.id).at}), агент не запускается`);
      continue;
    }
    log(`${e.label}: список моделей запрашивается заново — ${force ? 'принудительно' : reason}`);
    try {
      const c = await probeCatalog(e);
      log(`${e.label}: моделей ${c?.models.length ?? 0}, уровней рассуждений ${c?.efforts.length ?? 0}`);
    } catch (err) {
      log(`⚠️ ${e.label}: не удалось получить список моделей — ${err.message}`);
    }
  }
}

// ---------- права ----------

/** Движки, выданные сотруднику (всегда с движком по умолчанию); администратору — все. Без учёта доступности на сервере. */
export function grantedEngines(userId) {
  if (userId === ADMIN_ID) return Object.keys(ENGINES);
  const parsed = parseJson(db.getUser(userId)?.engines, []);
  const extra = Array.isArray(parsed) ? parsed : [];
  // пользователь приложения: рамка приложения ∩ выданное в карточке (app/policy.mjs)
  if (isAppUser(userId)) return appGrantedEngines(appConfig(), extra).filter(isEngineId);
  return [DEFAULT_ENGINE, ...Object.keys(ENGINES).filter((id) => id !== DEFAULT_ENGINE && extra.includes(id))];
}

/** Движок по умолчанию пользователя, который нельзя отключить: у пользователя приложения — движок приложения. */
export const defaultEngineOf = (userId) => (isAppUser(userId) ? (appDefaultEngine(appConfig()) ?? DEFAULT_ENGINE) : DEFAULT_ENGINE);

/** Движки, выданные в карточке сотрудника (без учёта рамки приложения и движка по умолчанию). */
const cardEngines = (userId) => {
  const parsed = parseJson(db.getUser(userId)?.engines, []);
  return Array.isArray(parsed) ? parsed.filter(isEngineId) : [];
};

/** Запускается ли движок для этого пользователя: есть на сервере, а сотруднику — ещё и работает в песочнице, если она включена. */
const runsFor = (userId, id) => isAvailable(id) && (userId === ADMIN_ID || !brokenInSandbox(id));

/** Можно ли пользователю работать в движке сейчас: выдан и запускается на сервере. */
export const canUseEngine = (userId, id) => isEngineId(id) && runsFor(userId, id) && grantedEngines(userId).includes(id);

/** Движки, которые пользователь может выбрать в /engine. */
export const userEngines = (userId) => grantedEngines(userId).filter((id) => runsFor(userId, id)).map((id) => ENGINES[id]);

/** Входит ли движок в рамку приложения; не-пользователя приложения она не ограничивает. Без конфигурации — нет. */
export const withinAppFrame = (userId, engineId) => !isAppUser(userId) || Boolean(appConfig()?.engines.allowed[engineId]);

/** Выдаёт или забирает у сотрудника движок (кроме движка по умолчанию). Возвращает новый список выданных. */
export function setEngineGrant(userId, engineId, on) {
  const def = defaultEngineOf(userId);
  if (!isEngineId(engineId) || engineId === def) return grantedEngines(userId);
  if (!withinAppFrame(userId, engineId)) return grantedEngines(userId); // вне рамки приложения не выдаётся
  const extra = new Set(cardEngines(userId).filter((id) => id !== def));
  if (on) extra.add(engineId);
  else {
    extra.delete(engineId);
    clearUserAuthMode(userId, engineId); // при повторной выдаче снова действует настройка движка
    forgetPersonalAuth(userId, engineId);
  }
  db.setUserEngines(userId, [...extra]);
  return grantedEngines(userId);
}

/** Удаляет личный вход сотрудника в движке и его личный каталог моделей (движок отозван, пользователь вышел). */
export function forgetPersonalAuth(userId, engineId) {
  const engine = ENGINES[engineId];
  if (!engine?.personal) return;
  try {
    const envHome = appEnvHomeOf(userId);
    engine.personal.logout({ userId, ...(envHome ? { envHome } : {}) });
  } catch (e) {
    log(`⚠️ ${engine.label}: личный вход сотрудника не удалён — ${e.message} | пользователь`, userId);
  }
  clearPersonalKeys(userId, engine);
  dropPersonalCatalog(engineId, userId);
}

/**
 * Удаляет личные входы сотрудника во всех движках (доступ отозван). Если адаптер умеет `wipe`, убирается весь личный
 * каталог движка (история и настройки): сотрудник в бота больше не вернётся, а в обычном «Выйти» история сохраняется.
 */
export function forgetAllPersonalAuth(userId) {
  bumpAuthEpoch(userId); // запросы моделей под личным входом закрываются до удаления данных
  // режимы входа сотрудника забываются: при повторном приглашении он начинает с настроек движков, как новый
  db.setUserAuthModes(userId, null);
  for (const [id, engine] of Object.entries(ENGINES)) {
    if (!engine?.personal) continue;
    try {
      const envHome = appEnvHomeOf(userId);
      (engine.personal.wipe ?? engine.personal.logout)({ userId, ...(envHome ? { envHome } : {}) });
    } catch (e) {
      log(`⚠️ ${engine.label}: личные данные сотрудника не удалены — ${e.message} | пользователь`, userId);
    }
    clearPersonalKeys(userId, engine);
    dropPersonalCatalog(id, userId);
  }
}

/**
 * Единовременный перенос при выходе версии с режимами входа: уже работающие сотрудники остаются на общем входе.
 * @returns {number} сколько сотрудников получили явный общий режим
 */
export const migrateEngineAuth = () => migrateAuthModes(grantedEngines);

/** Ограничение моделей сотрудника в движке: список разрешённых id или null (разрешены все). */
export function modelRestriction(userId, engineId) {
  if (userId === ADMIN_ID) return null;
  const list = parseJson(db.getUser(userId)?.models, {})?.[engineId];
  const card = Array.isArray(list) ? list : null;
  return isAppUser(userId) ? appModelRestriction(appConfig(), engineId, card) : card;
}

/** Сколько моделей каталога разрешено сотруднику (модели, исчезнувшие из каталога, не считаются); null — все. */
export const allowedCount = (userId, engineId) => (modelRestriction(userId, engineId) ? allowedModels(userId, engineId).length : null);

/**
 * Модели движка, доступные пользователю (из каталога: у сотрудника на личном входе — из его личного каталога).
 * Ограничение администратора может не совпасть с личным каталогом сотрудника (другая подписка): тогда список пуст, и
 * об этом говорят и сотруднику (`/model`), и администратору (экран «Модели сотрудника»). Общий каталог подставляется
 * только пока личный ещё не получен (`catalogOrShared`); когда личный каталог есть, модели берутся только из него:
 * показанные модели, которых нет у учётной записи сотрудника, запрос всё равно не выполнит.
 */
export function allowedModels(userId, engineId) {
  const models = catalogOrShared(engineId, userId)?.models ?? [];
  const r = modelRestriction(userId, engineId);
  return r ? models.filter((m) => r.includes(m.id)) : models;
}

export function modelAllowed(userId, engineId, actualId) {
  const restriction = modelRestriction(userId, engineId);
  if (!restriction || !actualId) return true;
  const actual = String(actualId).toLowerCase();
  const models = allowedModels(userId, engineId);
  const ids = models.length ? models.flatMap((m) => [m.id, m.name, m.short]) : restriction;
  return ids.some((id) => id != null && String(id).toLowerCase() === actual);
}

/**
 * Включает или выключает модель в ограничении сотрудника. Если включены все — ограничение снимается.
 * Последнюю разрешённую модель выключить нельзя. Возвращает {ok, restriction}.
 */
export function toggleModel(userId, engineId, modelId) {
  const all = (catalogOrShared(engineId, userId)?.models ?? []).map((m) => m.id);
  if (!all.includes(modelId)) return { ok: false, restriction: modelRestriction(userId, engineId) };
  // считаем только модели из каталога: исчезнувшие id не должны мешать проверке «последней модели»
  const set = new Set((modelRestriction(userId, engineId) ?? all).filter((id) => all.includes(id)));
  if (set.has(modelId)) {
    if (set.size === 1) return { ok: false, restriction: [...set] };
    set.delete(modelId);
  } else set.add(modelId);
  const map = parseJson(db.getUser(userId)?.models, {}) || {};
  const list = all.filter((id) => set.has(id));
  if (list.length === all.length) delete map[engineId];
  else map[engineId] = list;
  db.setUserModels(userId, map);
  return { ok: true, restriction: modelRestriction(userId, engineId) };
}

/** Снимает ограничение моделей сотрудника в движке. */
export function allowAllModels(userId, engineId) {
  const map = parseJson(db.getUser(userId)?.models, {}) || {};
  delete map[engineId];
  db.setUserModels(userId, map);
}

// ---------- выбор пользователя ----------

const choiceKey = (userId, engineId, kind) => `${kind}:${userId}:${engineId}`;

/** Запоминает выбор модели или уровня рассуждений; null — «Авто» (как у агента по умолчанию). */
export const saveChoice = (userId, engineId, kind, value) => db.setSetting(choiceKey(userId, engineId, kind), value ?? null);

/** Сколько недавних моделей показывать кнопками «🕘» на экране /model. */
const RECENT_MODELS = 4;
const recentKey = (userId, engineId) => `recentModels:${userId}:${engineId}`;

/** Недавно выбранные модели пользователя в движке (свежие первыми). Модели, ставшие недоступными, отсеивает экран /model. */
export function recentModels(userId, engineId) {
  const list = parseJson(db.getSetting(recentKey(userId, engineId)), []);
  return Array.isArray(list) ? list.filter((x) => typeof x === 'string').slice(0, RECENT_MODELS) : [];
}

/** Запоминает выбранную модель в начале списка недавних (без повторов, не больше RECENT_MODELS). */
export function pushRecentModel(userId, engineId, modelId) {
  const list = [modelId, ...recentModels(userId, engineId).filter((x) => x !== modelId)].slice(0, RECENT_MODELS);
  db.setSetting(recentKey(userId, engineId), JSON.stringify(list));
  return list;
}

/**
 * Модель и уровень рассуждений, с которыми пользователь должен работать в движке.
 * null — настройка агента по умолчанию. Недоступный (запрещённый, исчезнувший из каталога) выбор не применяется;
 * при ограничении моделей «Авто» недоступно — берётся первая разрешённая модель.
 */
export function effectiveSelection(userId, engine) {
  const catalog = getCatalog(engine.id, userId);
  const models = allowedModels(userId, engine.id);
  let model = db.getSetting(choiceKey(userId, engine.id, 'model'));
  if (model && !models.some((m) => m.id === model)) model = null;
  if (!model && modelRestriction(userId, engine.id)) model = models[0]?.id ?? null;
  let effort = db.getSetting(choiceKey(userId, engine.id, 'effort'));
  if (effort && !(catalog?.efforts ?? []).some((e) => e.id === effort)) effort = null;
  return { model, effort };
}

/** Название модели / уровня по каталогу. */
export function choiceName(engine, kind, value, userId = null) {
  const catalog = getCatalog(engine.id, userId);
  const list = kind === 'model' ? catalog?.models : catalog?.efforts;
  return list?.find((x) => x.id === value)?.name ?? value;
}

/** Запрос нельзя выполнить в разрешённой модели — его не отправляем (ограничение моделей не должно «протекать»). */
export class ModelAccessError extends Error {
  code = 'MODEL_ACCESS';
}

/**
 * Приводит модель и уровень рассуждений живой сессии к выбору пользователя (перед каждым запросом).
 * a.applied — что бот уже выставил в этой сессии (undefined — ничего, у агента его значение по умолчанию; '?' — неизвестно).
 * При ограничении моделей сбой не прощается: бросает ModelAccessError, и запрос не отправляется.
 */
export async function syncSelection(userId, a) {
  const engine = a.engine;
  const restricted = Boolean(modelRestriction(userId, engine.id));
  const want = effectiveSelection(userId, engine);
  if (restricted && !want.model) {
    throw new ModelAccessError(t('access.noModels', langOf(userId), { engine: engine.label }));
  }
  a.applied ??= {};
  for (const kind of ['model', 'effort']) {
    if (kind === 'effort' && !engine.effortConfig) continue;
    const target = want[kind];
    const current = a.applied[kind];
    if (target === (current ?? null)) continue;
    // вернуться к «Авто» нужно, только если бот раньше выставлял своё значение
    const value = target ?? (current != null ? autoValue(engine, getCatalog(engine.id, userId), kind) : null);
    if (value == null) continue;
    try {
      await a.request(...selectionRequest(engine, a.sessionId, kind, value));
      a.applied[kind] = target;
      // у новой модели может быть свой уровень рассуждений по умолчанию — выставляем его заново в этом же проходе
      if (kind === 'model' && engine.effortConfig) a.applied.effort = '?';
    } catch (e) {
      log(`⚠️ ${engine.label}: не удалось выставить ${kind} = ${value}: ${e.message}`);
      a.applied[kind] = '?'; // что сейчас в сессии — неизвестно, в следующий раз выставим снова
      if (kind === 'model' && restricted) {
        throw new ModelAccessError(t('access.switchFail', langOf(userId), { engine: engine.label, model: choiceName(engine, 'model', value, userId) }));
      }
    }
  }
}
