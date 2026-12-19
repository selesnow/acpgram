// Ядро движков: реестр, доступность, режимы доступа, каталог моделей, создание ACP-клиента и проверка версий.
// Описания конкретных CLI — в src/engines/adapters; ядро не знает их id и не содержит веток по движку.
import { AcpAgent, checkCommand } from '../acp.mjs';
import { appIsolationEnv, stripIsolationEnv } from '../app/environment.mjs';
import { envMatcher } from './contract.mjs';

const GOOGLE_KEYS = ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY'];

/** Базовые ключи провайдеров плюс ключи всех установленных адаптеров: новый *_API_KEY не должен теряться. */
const BASE_PROVIDER_KEYS = Object.freeze([...GOOGLE_KEYS, 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'OPENROUTER_API_KEY', 'GROQ_API_KEY', 'DEEPSEEK_API_KEY', 'MISTRAL_API_KEY', 'XAI_API_KEY']);
export const PROVIDER_KEYS = new Set(BASE_PROVIDER_KEYS);

/** Полный набор ключей провайдеров для реестра: базовые (OpenCode) + apiKeys адаптеров в верхнем регистре. */
export function engineProviderKeys(adapters) {
  const keys = new Set(BASE_PROVIDER_KEYS);
  for (const adapter of adapters) for (const key of adapter.apiKeys ?? []) keys.add(key.toUpperCase());
  return keys;
}

/** Переменные самого бота: процессу агента не нужны, а токен даёт полный контроль над ботом. */
const BOT_ONLY_ENV = new Set(['TELEGRAM_BOT_TOKEN', 'ALLOWED_USER_ID', 'ALLOWED_USERNAME']);
const SECRET_ENV = /(?:^|_)(TOKEN|SECRET|PASSWORD|PWD|PAT|KEY)$/i;
const PROXY_ENABLED = new Set(['1', 'true', 'yes', 'on']);
const proxyMode = (env) => PROXY_ENABLED.has(String(env?.API_KEY_PROXY ?? '').trim().toLowerCase());
const envList = (value) => new Set(String(value ?? '').split(/[,\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean));

// ---- реестр ----
let ENGINES = Object.freeze(Object.create(null));
let DEFAULT_ENGINE_ID = null;

/**
 * Собирает и замораживает реестр из статического списка адаптеров.
 * @param {object[]} adapters
 * @returns {{engines: Record<string, object>, defaultEngine: string}}
 */
export function installEngines(adapters) {
  const registry = Object.create(null);
  for (const adapter of adapters) {
    if (Object.hasOwn(registry, adapter.id)) throw new Error(`ENGINES: повторяющийся id «${adapter.id}»`);
    registry[adapter.id] = adapter;
  }
  ENGINES = Object.freeze(registry);
  PROVIDER_KEYS.clear();
  for (const key of engineProviderKeys(adapters)) PROVIDER_KEYS.add(key);
  const configured = process.env.DEFAULT_ENGINE?.trim().toLowerCase();
  const explicit = configured && ENGINES[configured] && ENGINES[configured].defaultAllowed !== false ? configured : null;
  const fallback = adapters.find((adapter) => adapter.defaultAllowed !== false)?.id ?? adapters[0]?.id ?? null;
  DEFAULT_ENGINE_ID = explicit ?? fallback;
  return { engines: ENGINES, defaultEngine: DEFAULT_ENGINE_ID };
}

/** Движок по умолчанию обязателен: без него бот не запускается. Остальные — по возможности. */
export const isRequired = (engine) => engine.id === DEFAULT_ENGINE_ID;

/** Движок по id; неизвестный id — движок по умолчанию. */
export const getEngine = (id) => ENGINES[id] ?? ENGINES[DEFAULT_ENGINE_ID];

// ---- доступность движков (заполняется проверкой при старте и ленивыми проверками) ----
const unavailable = new Set();
const checkedEngines = new Set(); // движки, для которых проверка версии уже выполнялась
const versions = new Map(); // движок → версия из проверки
const versionStates = new Map(); // движок → предупреждение/блокировка по версии (versionState из checkEngines)

/**
 * Применяет результаты проверки движков к состоянию доступности. Прежние отметки других движков сохраняются.
 * @param {Array<{engine: object, ok?: boolean, timeout?: boolean, version?: string, versionState?: object}>} results
 * @param {string[]} [blockedIds]
 */
export function applyEngineChecks(results, blockedIds = []) {
  for (const r of results) {
    const id = r.engine.id;
    checkedEngines.add(id);
    if (!r.ok && !r.timeout) unavailable.add(id);
    else unavailable.delete(id);
    if (r.ok && r.version) versions.set(id, r.version);
    else versions.delete(id);
    if (r.versionState) versionStates.set(id, r.versionState);
    else versionStates.delete(id);
  }
  for (const id of blockedIds) {
    checkedEngines.add(id);
    unavailable.add(id);
  }
}

/** Отмечает движки, которые не запустились при старте (сбрасывает прежнее состояние); таймаут проверки считаем доступным. */
export function setAvailability(results, blockedIds = []) {
  unavailable.clear();
  checkedEngines.clear();
  versions.clear();
  versionStates.clear();
  applyEngineChecks(results, blockedIds);
}

/** Выполнялась ли проверка версии движка (нужна ленивая проверка движков вне стартового списка). */
export const isEngineChecked = (id) => checkedEngines.has(id);

/** Версия движка по проверке при старте (вывод `--version`) или null. */
export const engineVersion = (id) => versions.get(id) ?? null;

/**
 * Состояние версии движка из проверки при старте: { level: 'warn'|'blocked', kind: 'old'|'newer'|'unknown', ... }
 * или null. Нужно для /engine: показать причину недоступности и предупредить о непроверенной версии.
 */
export const engineVersionState = (id) => versionStates.get(id) ?? null;

export const isAvailable = (id) => Boolean(ENGINES[id]) && !unavailable.has(id);

// ---- песочница (AGENT_SANDBOX): движки, которые при проверке на старте не запустились внутри неё ----
const sandboxBroken = new Set();

/** Отмечает движки, не запустившиеся в песочнице: сотрудникам (их агенты работают в ней) они не предлагаются. */
export function setSandboxBroken(ids) {
  sandboxBroken.clear();
  for (const id of ids) sandboxBroken.add(id);
}

/** Движок не запускается в песочнице (администратору, работающему без неё, он доступен). */
export const brokenInSandbox = (id) => sandboxBroken.has(id);

// ---- вход и ключи API (определяется по ошибке запуска сессии при получении каталога моделей) ----
const loginNeeded = new Set();

/** Ошибка запуска агента из-за отсутствия входа или ключа API («Authentication required», «API key is missing», 401…). */
export const isAuthError = (err) => /auth(?!or\b)|api[ _-]?key|log ?in|sign ?in|unauthori[sz]ed|credential|\b401\b/i.test(String(err?.message ?? err ?? ''));

/**
 * Ошибка именно отказа по API-ключу, после которой есть смысл повторить запрос со входом по учётной записи.
 * Уже, чем isAuthError: слово «auth» или «login» в пути или в подсказке инструмента откат не запускает.
 */
export const isKeyAuthError = (err) =>
  /\b401\b|unauthori[sz]ed|authentication[_ ]error|authentication required|not authenticated|invalid[ _-]?(?:x-)?api[ _-]?key|api[ _-]?key\b[^\n]{0,40}\b(?:invalid|expired|revoked|missing|not valid|incorrect|disabled)/i.test(String(err?.message ?? err ?? ''));

/** Отмечает движок, которому нужен вход или ключ API (on = true), или снимает отметку. */
export function setNeedsLogin(id, on) {
  if (on) loginNeeded.add(id);
  else loginNeeded.delete(id);
}

/** Движок запускается, но не авторизован: выбор не блокируется, пользователю показывается предупреждение. */
export const needsLogin = (id) => loginNeeded.has(id);

// ---- откат с API-ключа на локальный вход (OAuth / подписка) при ошибке авторизации ----
/** Сколько действует откат: потом новые процессы снова получают ключ (его могли исправить в .env). */
export const LOGIN_FALLBACK_MS = 30 * 60_000;
const loginAuthPreferred = new Map(); // id движка → момент, до которого ключ не передаётся

/** Движок переведён в режим входа по учётной записи (API-ключи этого движка не передаются в процесс). */
export function preferLoginAuth(id, now = Date.now()) {
  const until = loginAuthPreferred.get(id);
  if (until === undefined) return false;
  if (now < until) return true;
  loginAuthPreferred.delete(id);
  return false;
}

/** Включает (на ttlMs) или сбрасывает откат движка на локальный вход. */
export function setPreferLoginAuth(id, on, { ttlMs = LOGIN_FALLBACK_MS, now = Date.now() } = {}) {
  if (on) loginAuthPreferred.set(id, now + ttlMs);
  else loginAuthPreferred.delete(id);
}

/**
 * Можно ли после ошибки авторизации по API-ключу переключить движок на локальный вход:
 * прокси ключей выключен, ключ движка реально задан в окружении, и адаптер подтверждает наличие входа.
 * agent — процесс, на котором случилась ошибка: откат нужен, только если он запущен с ключом (agent.keyAuth).
 * Так откатываются и процессы, запущенные с ключом до того, как откат включил другой диалог.
 * Без agent — проверка по движку: откат ещё не включён.
 */
/**
 * Есть ли в окружении собственный ключ движка: объявленный в apiKeys или, у движка со всеми ключами (OpenCode,
 * apiKeys: null), любая секретная переменная из его authEnv. Несекретные флаги (AWS_REGION, GOOGLE_APPLICATION_CREDENTIALS
 * как путь) ключом не считаются: откат нужен только когда есть что убирать.
 */
function ownKeyPresent(engine, env = process.env) {
  const own = engine?.apiKeys?.length ? new Set(engine.apiKeys.map((k) => k.toUpperCase())) : null;
  const authOwn = own ? null : envMatcher(engine?.authEnv);
  return Object.entries(env ?? {}).some(([name, value]) => {
    if (!String(value ?? '').trim()) return false;
    return own ? own.has(name.toUpperCase()) : SECRET_ENV.test(name) && authOwn(name);
  });
}

export function canAuthFallback(engine, env = process.env, agent = null) {
  if (!engine || typeof engine.canFallbackToLogin !== 'function') return false;
  if (proxyMode(env)) return false;
  if (agent ? !agent.keyAuth : preferLoginAuth(engine.id)) return false;
  if (!ownKeyPresent(engine, env)) return false;
  return Boolean(engine.canFallbackToLogin(env));
}

/**
 * Движок, в котором работает пользователь: его выбор, если такой движок есть и доступен, иначе движок по умолчанию.
 * @param {string|null|undefined} preferred
 */
export const resolveEngine = (preferred) => (preferred && isAvailable(preferred) ? ENGINES[preferred] : ENGINES[DEFAULT_ENGINE_ID]);

/** Команда запуска движка: из переменной окружения или по умолчанию. */
export const engineCommand = (engine) => process.env[engine.envVar] || engine.defaultCommand;

/**
 * Режим сессии для уровня доступа. Администратор — adminMode; неизвестный уровень — самый безопасный (чтение).
 * @param {EngineSpec} engine @param {{admin?: boolean, level?: string}} [opts]
 */
export function engineMode(engine, { admin = false, level } = {}) {
  if (admin) return engine.adminMode;
  return (Object.hasOwn(engine.modes, level ?? '') && engine.modes[level]) || engine.modes.read;
}

/**
 * Режим не выше разрешённого (по порядку modeRank движка). Неизвестный режим допустим только если совпадает с разрешённым.
 * @param {object} engine
 */
export function modeAllowed(engine, mode, allowed) {
  if (mode === allowed) return true;
  const r = engine.modeRank ?? [];
  const i = r.indexOf(mode);
  const max = r.indexOf(allowed);
  return i >= 0 && max >= 0 && i <= max;
}

/**
 * Какие варианты ответа на запрос разрешения показать пользователю. Убираем:
 * - постоянные правила (сохраняются в настройках агента или проекта для всех будущих сессий);
 * - варианты, которые переключают сессию в режим выше разрешённого уровнем доступа (выход из плана у Claude Code и Qwen Code).
 * @param {object} engine
 * @param {{optionId: string, kind: string, name: string}[]} options
 * @param {string} allowed режим, разрешённый пользователю (engineMode)
 */
export function permissionOptions(engine, options, allowed) {
  if (engine.denyPermissionsInModes?.includes(allowed)) return [];
  return options.filter((o) => {
    if (engine.permanentOption?.(o)) return false;
    const target = engine.optionMode?.(o);
    return !target || modeAllowed(engine, target, allowed);
  });
}

// ---- модели, уровень рассуждений, расход ----

/** Варианты настройки сессии (плоский список; группы вариантов разворачиваются). */
const configValues = (opt) =>
  (opt?.options ?? [])
    .flatMap((o) => (Array.isArray(o?.options) ? o.options : [o]))
    .filter((o) => o && o.value != null)
    .map((o) => ({ id: String(o.value), name: o.name || String(o.value) }));

/** Названия вендоров OpenRouter, которые не получаются из id простой заглавной буквой. */
const VENDOR_NAMES = {
  openai: 'OpenAI', 'z-ai': 'Z.ai', 'x-ai': 'xAI', mistralai: 'Mistral AI', deepseek: 'DeepSeek', nvidia: 'NVIDIA', meta: 'Meta',
  'meta-llama': 'Meta Llama', moonshotai: 'Moonshot AI', minimax: 'MiniMax', 'bytedance-seed': 'ByteDance Seed', stepfun: 'StepFun',
  'aion-labs': 'Aion Labs', inclusionai: 'inclusionAI', thinkingmachines: 'Thinking Machines', ai21: 'AI21', 'arcee-ai': 'Arcee AI',
  baidu: 'Baidu', ibm: 'IBM', microsoft: 'Microsoft', nousresearch: 'Nous Research',
};

/** Название вендора по id: известное или с заглавной буквы («qwen» → «Qwen»). */
export const vendorName = (id) => VENDOR_NAMES[id] ?? `${id.charAt(0).toUpperCase()}${id.slice(1)}`;

/**
 * Модель с группой (движки с modelGroups): id «провайдер/модель», название «Провайдер/Модель».
 * group — id провайдера, groupLabel — его название, short — название модели без провайдера (для кнопок внутри группы).
 * У агрегаторов (OpenRouter: «openrouter/anthropic/claude-…») ещё и вендор: sub — его id, subLabel — название
 * (из «Anthropic: Claude …» в названии модели, иначе id).
 * meta — сведения из modelMeta: free (бесплатная). Модели, которые не умеют вызывать инструменты (tools: false), отсеиваются.
 */
function groupModels(models, meta) {
  return models
    .filter((m) => meta?.get(m.id)?.tools !== false)
    .map((m) => {
      const slash = m.id.indexOf('/');
      if (slash < 1) return { ...m, ...(meta?.get(m.id)?.free ? { free: true } : {}) };
      const group = m.id.slice(0, slash);
      const nameSlash = m.name.indexOf('/');
      const short = nameSlash > 0 ? m.name.slice(nameSlash + 1) : m.name;
      const rest = m.id.slice(slash + 1);
      // «~openai/gpt-latest» — псевдоним OpenRouter «последняя версия»: тот же вендор
      const sub = rest.includes('/') ? rest.slice(0, rest.indexOf('/')).replace(/^~/, '') || null : null;
      return {
        ...m,
        group,
        groupLabel: nameSlash > 0 ? m.name.slice(0, nameSlash) : group,
        short,
        ...(sub ? { sub, subLabel: /^([^:/]{1,40}):\s/.exec(short)?.[1] ?? vendorName(sub) } : {}),
        ...(meta?.get(m.id)?.free ? { free: true } : {}),
      };
    });
}

/**
 * Каталог движка из ответа session/new: модели, уровни рассуждений и значения агента по умолчанию.
 * «Авто» агента (auto у Gemini, default у Claude Code) в списки не входит — это отдельная кнопка «Авто».
 * @param {object} engine
 * @param {Map<string,{free:boolean,tools:boolean}>} [meta] сведения о моделях (modelMeta движка), если удалось получить
 * @returns {{models: {id,name,group?,groupLabel?,short?,free?}[], efforts: {id,name}[], defaultModel: string|null, defaultEffort: string|null}}
 */
export function parseCatalog(engine, res, meta = null) {
  const cfg = (id) => res?.configOptions?.find((o) => o.id === id);
  let models;
  let defaultModel;
  if (engine.modelSource === 'models') {
    models = (res?.models?.availableModels ?? []).map((m) => ({ id: String(m.modelId), name: m.name || String(m.modelId), raw: m }));
    // Grok кладёт текущую модель в configOptions, currentModelId может отсутствовать.
    defaultModel = res?.models?.currentModelId ?? cfg('model')?.currentValue ?? null;
  } else {
    models = configValues(cfg('model'));
    // Агент может не отдавать опцию model на бесплатном тарифе (только Auto), хотя configOptions валиден (mode и т. п.).
    const hasConfig = Array.isArray(res?.configOptions) && res.configOptions.length > 0;
    defaultModel = cfg('model')?.currentValue ?? (engine.autoOnlyCatalog && hasConfig ? engine.autoModel : null);
  }
  const effort = engine.effortConfig ? cfg(engine.effortConfig) : null;
  models = models.filter((m) => m.id !== engine.autoModel);
  if (engine.modelFilter) models = models.filter(engine.modelFilter);
  models = models.map(({ raw: _raw, ...m }) => m);
  const efforts = configValues(effort).filter((e) => e.id !== engine.autoEffort);
  return {
    models: engine.modelGroups ? groupModels(models, meta) : models,
    efforts: efforts.length ? efforts : (engine.efforts ?? []),
    defaultModel: defaultModel == null ? null : String(defaultModel),
    defaultEffort: effort?.currentValue == null ? null : String(effort.currentValue),
  };
}

/** Значение «Авто» для возврата к настройке агента по умолчанию: auto/default движка или то, что агент выставил сам. */
export function autoValue(engine, catalog, kind) {
  if (kind === 'model') return engine.autoModel ?? catalog?.defaultModel ?? null;
  return engine.autoEffort ?? catalog?.defaultEffort ?? null;
}

/**
 * Запрос ACP для смены модели или уровня рассуждений: [метод, параметры].
 * @param {'model'|'effort'} kind
 */
export function selectionRequest(engine, sessionId, kind, value) {
  if (kind === 'model' && engine.modelSource === 'models') return ['session/set_model', { sessionId, modelId: value }];
  return ['session/set_config_option', { sessionId, configId: kind === 'model' ? 'model' : engine.effortConfig, value }];
}

export function actualModelFromUpdate(update) {
  const meta = update?._meta;
  return meta?.['_claude/model'] || (Array.isArray(meta?.quota?.model_usage) && meta.quota.model_usage[0]?.model) || null;
}

/**
 * Расход запроса из ответа session/prompt и последнего usage_update.
 * Реальная модель: _meta.quota.model_usage (Gemini CLI, Claude Code) или _meta._claude/model.
 */
export function parseUsage(res, usageUpdate) {
  const u = res?.usage ?? {};
  const num = (v) => (Number.isFinite(v) ? v : null);
  const usageModels = res?._meta?.quota?.model_usage;
  // у Claude Code в model_usage бывают и модели субагентов — основная модель сессии в _claude/model
  const model = actualModelFromUpdate(usageUpdate) || (Array.isArray(usageModels) && usageModels[0]?.model) || null;
  const used = num(usageUpdate?.used);
  const size = num(usageUpdate?.size);
  const contextPct = used !== null && used >= 0 && size > 0 ? Math.min(100, Math.round((used / size) * 100)) : null;
  return {
    model,
    input: num(u.inputTokens),
    output: num(u.outputTokens),
    cachedRead: num(u.cachedReadTokens),
    thought: num(u.thoughtTokens),
    total: num(u.totalTokens),
    contextPct,
  };
}

/**
 * Окружение процесса агента: окружение бота без переменных самого бота (BOT_ONLY_ENV) и без ключей API чужих
 * провайдеров. Агент выполняет команды пользователя, и раньше любой сотрудник мог попросить его показать
 * TELEGRAM_BOT_TOKEN или ключ провайдера, к движку которого у него нет доступа. Остальные переменные (PATH, прокси,
 * переменные скриптов проекта) передаются как есть. Имена сравниваются без учёта регистра (Windows).
 * Секретные переменные входа, которые объявил адаптер (authEnv: токен подписки, ключи облака), получает только свой
 * движок и только без прокси ключей (API_KEY_PROXY=1): в этом режиме настоящие секреты в процесс агента не попадают.
 * personal — личный вход сотрудника: ключи API, токены и облачные настройки администратора процессу не передаются
 * вовсе (ни свои, ни чужих провайдеров), вход идёт только из каталога сотрудника.
 * @param {{apiKeys?: string[]|null, authEnv?: readonly string[], hiddenEnv?: readonly string[], id?: string}} engine
 * @param {NodeJS.ProcessEnv} [env]
 * @param {{personal?: boolean}} [opts]
 */
export function agentEnv(engine, env = process.env, { personal = false } = {}) {
  const own = engine.apiKeys ? new Set(engine.apiKeys.map((k) => k.toUpperCase())) : null;
  const hidden = new Set((engine.hiddenEnv ?? []).map((k) => k.toUpperCase()));
  const authOwn = envMatcher(engine.authEnv);
  const hide = envList(env.AGENT_ENV_HIDE);
  const pass = envList(env.AGENT_ENV_PASS);
  const proxy = proxyMode(env);
  const dropOwn = !proxy && preferLoginAuth(engine.id);
  const out = {};
  for (const [name, value] of Object.entries(env)) {
    const key = name.toUpperCase();
    if (BOT_ONLY_ENV.has(key) || hidden.has(key) || hide.has(key) || key === 'AGENT_ENV_HIDE' || key === 'AGENT_ENV_PASS') continue;
    const provider = PROVIDER_KEYS.has(key);
    if (personal && (provider || authOwn(key) || (own && own.has(key)))) continue;
    if (provider && (proxy || dropOwn || (own && !own.has(key)))) continue;
    if (!provider && !pass.has(key) && SECRET_ENV.test(key) && (proxy || !authOwn(key) || (!own && dropOwn))) continue;
    out[name] = value;
  }
  return out;
}

export function stripProviderKeys(env) {
  const out = {};
  for (const [name, value] of Object.entries(env ?? {})) {
    if (!PROVIDER_KEYS.has(name.toUpperCase())) out[name] = value;
  }
  return out;
}

/**
 * Настройки входа администратора, которые не похожи на секрет по имени, но ведут к его учётной записи или шлюзу:
 * адреса API (личный ключ сотрудника не должен уходить на шлюз администратора), файлы и профили облачных учётных
 * записей (сервисный аккаунт Google, профиль AWS), конфигурация провайдеров Copilot (BYOK-ключи администратора).
 */
const PERSONAL_DROP_ENV = /(?:^|_)BASE_URL$|_API_BASE$|^GOOGLE_APPLICATION_CREDENTIALS$|^GOOGLE_CLOUD_|^GOOGLE_GENAI_|^CLOUDSDK_|^AWS_|^AZURE_|^COPILOT_PROVIDER|^ANTHROPIC_|^OPENAI_|^OPENROUTER_|^DASHSCOPE_|^XAI_|^QWEN_(?:MODELS|SETTINGS_FILE|AUTH_TYPE)$/;

/**
 * Убирает из окружения всё, что даёт вход «от имени администратора»: ключи провайдеров, apiKeys и authEnv всех
 * движков (а не только своего — переменные входа соседнего движка тоже принадлежат администратору) и настройки входа
 * по PERSONAL_DROP_ENV. Нужное сотруднику движок возвращает следом через personal.env и его личные ключи.
 */
export function stripSharedAuth(engine, env) {
  const adapters = [engine, ...Object.values(ENGINES)];
  const authAny = envMatcher(adapters.flatMap((e) => e.authEnv ?? []));
  const own = new Set(adapters.flatMap((e) => e.apiKeys ?? []).map((k) => k.toUpperCase()));
  const out = {};
  for (const [name, value] of Object.entries(env ?? {})) {
    const key = name.toUpperCase();
    if (PROVIDER_KEYS.has(key) || own.has(key) || authAny(key) || PERSONAL_DROP_ENV.test(key)) continue;
    out[name] = value;
  }
  return out;
}

/**
 * Личные ключи сотрудника (who.auth.keys, их кладёт вызывающий из базы) → переменные окружения его процесса.
 * Передаются только имена, которые движок объявил в personal.keys: чужое имя из базы в процесс не попадёт.
 */
export function personalKeyEnv(engine, who) {
  const allowed = new Set((engine?.personal?.keys ?? []).map((key) => key.name));
  const out = {};
  for (const [name, value] of Object.entries(who?.auth?.keys ?? {})) {
    if (allowed.has(name) && String(value ?? '').trim()) out[name] = String(value);
  }
  return out;
}

/** Работает ли процесс сотрудника на его личном входе: режим выбран вызывающим (who.auth) и движок его поддерживает. */
export const isPersonalWho = (engine, who) => Boolean(engine?.personal) && who?.auth?.mode === 'personal';

/**
 * Вид общего входа администратора, который получили бы сотрудники в режиме «общий» (по статусу входа адаптера):
 * 'key' — ключ API или облако, 'subscription' — вход по учётной записи (подписка), null — не определён или бесплатный.
 * Подписку по условиям провайдеров нельзя передавать другим людям: администратор видит предупреждение.
 */
export function sharedKind(engine, env = process.env) {
  const status = engine?.authStatus?.({ userId: null }, env) ?? null;
  if (status === 'apiKey' || status === 'cloud') return 'key';
  if (status === 'token' || status === 'login' || status === 'local') return 'subscription';
  return null;
}

/**
 * Создаёт клиент агента (AgentClient) для движка.
 * @param {object} engine
 * @param {{cwd: string, who?: {admin?: boolean, level?: string, userId?: number|string}, wrap?: {command: string, args: string[], env: Function}|null, extraEnv?: object|null, proxy?: object|null, launch?: Function|false, onUpdate?: Function, onPermission?: Function, onQuestion?: Function, onPlan?: Function, onExit?: Function, [key: string]: unknown}} opts
 *   who — кто работает в сессии: от этого зависят переменные окружения движка (processEnv; у OpenCode — конфиг прав).
 *   Без who (запуск за списком моделей) — только общее окружение агента (agentEnv).
 *   wrap — запуск через программу-обёртку (песочница, sandbox.agentSandbox): {command, args, env}; её аргументы уже
 *   заканчиваются командой движка, аргументы движка добавляются следом, а окружение проходит через wrap.env.
 */
export function createAgent(engine, { who, wrap = null, extraEnv = null, proxy: proxyOpt = null, launch, ...opts }) {
  // Личный вход (who.auth.mode === 'personal'): процесс получает каталог входа сотрудника (engine.personal.env) и не
  // получает ничего «от администратора»: ни ключей, ни токенов, ни прокси ключей — даже если их задал адаптер в processEnv.
  const personal = isPersonalWho(engine, who);
  const proxy = personal ? null : proxyOpt;
  const inherited = agentEnv(engine, process.env, { personal });
  if (who?.envHome) stripIsolationEnv(inherited);
  const shared = { ...inherited, ...(who && engine.processEnv ? engine.processEnv(who, proxy) : {}) };
  const base = {
    ...(personal ? stripSharedAuth(engine, shared) : shared),
    // изолированная среда приложения: свой HOME/XDG/AppData — движки не читают глобальные настройки учётной записи бота
    ...(who?.envHome ? appIsolationEnv(who.envHome) : {}),
    ...(personal ? engine.personal.env(who) : {}),
    ...(personal ? personalKeyEnv(engine, who) : {}),
    ...(extraEnv ?? {}),
  };
  const withProxy = proxy ? { ...stripProviderKeys(base), ...(proxy?.env ?? {}) } : base;
  const env = wrap ? wrap.env(withProxy) : withProxy;
  let command = wrap ? wrap.command : engineCommand(engine);
  // processArgs видит только аргументы движка: аргументы обёртки (песочницы) идут впереди без изменений.
  const engineArgs = engine.processArgs ? (engine.processArgs(who ?? null, [...engine.args]) ?? [...engine.args]) : [...engine.args];
  let args = wrap ? [...wrap.args, ...engineArgs] : engineArgs;
  const direct = launch === false ? null : (launch ?? (engine.launch && !wrap ? engine.launch(command) : null));
  if (direct) {
    command = direct.command;
    args = [...direct.args, ...args];
  }
  const agent = new AcpAgent({ ...opts, who: who ?? null, env, command, args, noShell: Boolean(direct?.noShell), name: engine.label, quietStderr: engine.quietStderr ?? null, quietStderrBlock: engine.quietStderrBlock ?? null, reverseRequests: engine.reverseRequests ?? null });
  agent.engine = engine;
  // процесс получил собственный ключ движка: при отказе по ключу возможен откат на вход (canAuthFallback)
  agent.keyAuth = !proxy && !personal && ownKeyPresent(engine, base);
  agent.personalAuth = personal;
  return agent;
}

/** Номер версии x.y.z из вывода `--version` («1.5.5», «agy 1.0.13», «v24.1.0») или null. */
export function parseVersion(text) {
  const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(text ?? ''));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null;
}

/** a >= b для версий x.y.z (строки или массивы). Неизвестная версия подходит, кроме strict-движков. */
export function versionAtLeast(a, b, strict = false) {
  const x = Array.isArray(a) ? a : parseVersion(a);
  const y = Array.isArray(b) ? b : parseVersion(b);
  if (!x || !y) return !strict;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return true;
}

/** Нормализованная версия x.y.z из строки `--version` или null. */
const versionText = (value) => {
  const v = parseVersion(value);
  return v ? v.join('.') : null;
};

const VERSION_POLICY_WARN = new Set(['warn', 'soft', 'lenient']);

/**
 * Политика проверки версий: strict (по умолчанию) — слишком старая или неразбираемая версия strict-движка блокирует
 * движок; warn (ENGINE_VERSION_POLICY=warn) — движок остаётся доступным с предупреждением в /engine.
 */
export const versionPolicy = (env = process.env) =>
  VERSION_POLICY_WARN.has(String(env.ENGINE_VERSION_POLICY ?? '').trim().toLowerCase()) ? 'warn' : 'strict';

/** Минимальная версия движка с учётом переопределения <ID>_MIN_VERSION; неразбираемое значение игнорируется. */
export function engineMinVersion(engine, env = process.env) {
  const override = versionText(env[`${String(engine.id).toUpperCase()}_MIN_VERSION`]);
  return override ?? engine.minVersion ?? null;
}

/**
 * Проверяет при старте, какие движки запускаются (`<команда> --version`), параллельно.
 * Движок с версией ниже minVersion — недоступен (ok: false, tooOld: true): он запускается, но по ACP работать не может.
 * При strictVersion недоступен и ответ без разбираемой версии.
 * При ENGINE_VERSION_POLICY=warn такие движки остаются доступными, а причина кладётся в versionState.
 * Версия новее testedVersion доступна, но тоже получает versionState с предупреждением.
 * @returns {Promise<Array<{engine: object, command: string, tooOld?: boolean, versionState?: object} & Awaited<ReturnType<typeof checkCommand>>>>}
 */
export function checkEngines(engines = Object.values(ENGINES), timeoutMs, env = process.env) {
  const policy = versionPolicy(env);
  return Promise.all(
    engines.map(async (engine) => {
      const command = engineCommand(engine);
      const r = { engine, command, ...(await checkCommand(command, engine.versionArgs, timeoutMs, agentEnv(engine, env))) };
      if (!r.ok) return r;
      const min = engineMinVersion(engine, env);
      const tested = versionText(engine.testedVersion);
      const parsed = parseVersion(r.version);
      const normalized = parsed ? parsed.join('.') : null;
      const block = (kind) => {
        const errorI18n = engine.update
          ? { key: 'err.engineOld.update', vars: { version: r.version, min, update: engine.update } }
          : { key: 'err.engineOld.noUpdate', vars: { version: r.version, min } };
        return {
          ...r,
          ok: false,
          tooOld: true,
          versionState: { level: 'blocked', kind, version: kind === 'old' ? normalized : null, min, update: engine.update ?? null },
          error: `версия ${r.version}, нужна ${min}+${engine.update ? ` — обновите: ${engine.update}` : ''}`,
          errorI18n,
        };
      };
      if (min && !parsed) {
        // strict-движок без разбираемой версии блокируем, как раньше; иначе — только предупреждение
        return engine.strictVersion && policy !== 'warn' ? block('unknown') : { ...r, versionState: { level: 'warn', kind: 'unknown', version: null, min } };
      }
      if (min && parsed && !versionAtLeast(parsed, min)) {
        return policy === 'warn'
          ? { ...r, versionState: { level: 'warn', kind: 'old', version: normalized, min, update: engine.update ?? null } }
          : block('old');
      }
      if (tested && parsed && versionAtLeast(parsed, tested) && !versionAtLeast(tested, parsed)) {
        return { ...r, versionState: { level: 'warn', kind: 'newer', version: normalized, tested } };
      }
      return r;
    }),
  );
}
