// Qwen Code в режиме ACP работает через OpenAI-совместимый API. Модели и адрес API задаются файлом настроек в каталоге
// QWEN_HOME: один каталог на сотрудника (внутри песочницы data/homes/<id>/.qwen), чтобы агент мог писать туда сессии.
//
// Ключ API в файл не пишется: Qwen берёт его из переменной, имя которой указано в настройках (envKey). Бот передаёт
// ключ процессу агента в OPENAI_API_KEY, а адрес API — в OPENAI_BASE_URL.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DATA_DIR } from './app.mjs';
import { homeDir } from './engines/helpers/personal.mjs';

/** Адрес OpenAI-совместимого API OpenRouter: бесплатные модели с поддержкой инструментов. */
export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

/**
 * Модели Qwen Code по умолчанию — бесплатные модели OpenRouter, которые умеют вызывать инструменты.
 * Список меняется: свой задаётся переменной QWEN_MODELS (id|Название;id|Название).
 */
export const DEFAULT_QWEN_MODELS = Object.freeze([
  { id: 'nvidia/nemotron-3.5-lightning:free', name: 'Nemotron 3.5 Lightning (free)' },
  { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', name: 'Nemotron 3 Ultra 550B (free)' },
  { id: 'baidu/ernie-5.5-flash-preview:free', name: 'ERNIE 5.5 Flash Preview (free)' },
]);

/** Модели Qwen Code по умолчанию при работе напрямую через OpenAI API (только OPENAI_API_KEY, без OPENROUTER_API_KEY). */
export const DEFAULT_QWEN_OPENAI_MODELS = Object.freeze([
  { id: 'gpt-4.1-mini', name: 'GPT-4.1 Mini' },
  { id: 'gpt-4.1', name: 'GPT-4.1' },
  { id: 'o4-mini', name: 'o4-mini' },
]);

/** Модели Qwen Code по умолчанию при входе через Anthropic API (примеры из справки Qwen Code). */
export const DEFAULT_QWEN_ANTHROPIC_MODELS = Object.freeze([
  { id: 'claude-sonnet-4-20250514', name: 'Claude Sonnet 4' },
  { id: 'claude-3-5-haiku-20241022', name: 'Claude 3.5 Haiku' },
]);

/** Модели Qwen Code по умолчанию при входе через Gemini API и Vertex AI. */
export const DEFAULT_QWEN_GEMINI_MODELS = Object.freeze([
  { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' },
  { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash' },
]);

/** Адрес OpenAI-совместимого API DashScope (Alibaba Cloud) для Qwen Code. */
export const DASHSCOPE_BASE_URL = 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1';

// Типы входа Qwen Code, которые поддерживает бот (значения --auth-type и security.auth.selectedType).
// qwen-oauth и qwen-subscription не входят: вход по подписке Qwen живёт в QWEN_HOME конкретного сотрудника.
export const QWEN_AUTH_TYPES = Object.freeze(['openai', 'openai-responses', 'anthropic', 'gemini', 'vertex-ai']);

const AUTH_PROVIDERS = {
  openai: { bucket: 'openai', envKey: 'OPENAI_API_KEY', baseUrlVar: 'OPENAI_BASE_URL', models: DEFAULT_QWEN_MODELS },
  'openai-responses': { bucket: 'openai-responses', envKey: 'OPENAI_API_KEY', baseUrlVar: 'OPENAI_BASE_URL', models: DEFAULT_QWEN_OPENAI_MODELS },
  anthropic: { bucket: 'anthropic', envKey: 'ANTHROPIC_API_KEY', baseUrlVar: 'ANTHROPIC_BASE_URL', defaultBaseUrl: 'https://api.anthropic.com/v1', models: DEFAULT_QWEN_ANTHROPIC_MODELS },
  gemini: { bucket: 'gemini', envKey: 'GEMINI_API_KEY', models: DEFAULT_QWEN_GEMINI_MODELS },
  'vertex-ai': { bucket: 'vertex-ai', envKey: 'GOOGLE_API_KEY', models: DEFAULT_QWEN_GEMINI_MODELS },
};

/** Тип входа Qwen Code из QWEN_AUTH_TYPE; неизвестное значение — openai, как было до настройки. */
export function qwenAuthType(env = process.env) {
  const value = String(env?.QWEN_AUTH_TYPE ?? '').trim().toLowerCase();
  return QWEN_AUTH_TYPES.includes(value) ? value : 'openai';
}

/** Провайдер Qwen для типа входа: секция modelProviders, переменная ключа и адрес API. */
export const qwenAuthProvider = (authType) => AUTH_PROVIDERS[authType] ?? AUTH_PROVIDERS.openai;

const sameModelIds = (list, preset) => list.length === preset.length && list.every((m, i) => m.id === preset[i].id);

/**
 * Список моделей из QWEN_MODELS: «id|Название» через точку с запятой или перевод строки. Без названия — id.
 * Пустое или некорректное значение — модели по умолчанию.
 * @returns {{id: string, name: string}[]}
 */
export function parseQwenModels(value) {
  const models = [];
  for (const part of String(value ?? '').split(/[;\n]+/)) {
    const item = part.trim();
    if (!item) continue;
    const bar = item.indexOf('|');
    const id = (bar < 0 ? item : item.slice(0, bar)).trim();
    const name = (bar < 0 ? id : item.slice(bar + 1).trim()) || id;
    if (id && !models.some((m) => m.id === id)) models.push({ id, name });
  }
  return models.length ? models : DEFAULT_QWEN_MODELS.map((m) => ({ ...m }));
}

/**
 * Адрес API для моделей: QWEN_BASE_URL, иначе OpenRouter, если есть OPENROUTER_API_KEY. Если есть только OPENAI_API_KEY,
 * адрес не задаётся: Qwen использует API OpenAI по умолчанию (нужны модели OpenAI в QWEN_MODELS).
 */
export function qwenBaseUrl(env = process.env) {
  const own = env.QWEN_BASE_URL?.trim();
  if (own) return own;
  if (env.OPENROUTER_API_KEY) return OPENROUTER_BASE_URL;
  return '';
}

/** Каталог Qwen для сотрудника: внутри его домашней папки в песочнице (она доступна агенту на запись). */
export const qwenHome = (userId, base = DATA_DIR) => homeDir(userId, '.qwen', base);

/** Путь к глобальному settings.json Qwen Code: явный QWEN_SETTINGS_FILE, иначе ~/.qwen/settings.json. */
export function globalQwenSettingsPath(env = process.env) {
  const explicit = env.QWEN_SETTINGS_FILE?.trim();
  if (explicit) return explicit;
  return join(homedir(), '.qwen', 'settings.json');
}

/** Безопасно читает JSON-объект из файла; при ошибке — null. */
export function readQwenSettingsFile(file) {
  if (!file || !existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const SAFE_GENERATION_KEYS = new Set(['timeout', 'streamIdleTimeoutMs', 'contextWindowSize', 'modalities', 'enableCacheControl', 'toolResultContentFormat', 'reasoning', 'samplingParams']);

function safeGenerationConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const config = {};
  for (const key of SAFE_GENERATION_KEYS) if (value[key] !== undefined) config[key] = value[key];
  return Object.keys(config).length ? config : null;
}

/**
 * Извлекает модели из указанной секции modelProviders настроек Qwen Code (по умолчанию openai).
 * Секреты и маршруты image/live не возвращаются.
 * @returns {{id: string, name: string, description?: string, generationConfig?: object}[]}
 */
export function extractQwenModels(settings, bucket = 'openai') {
  const list = settings?.modelProviders?.[bucket];
  if (!Array.isArray(list)) return [];
  const models = [];
  for (const item of list) {
    const id = String(item?.id ?? '').trim();
    if (!id || item?.imageOnly === true || item?.realtimeOnly === true) continue;
    if (models.some((m) => m.id === id)) continue;
    const name = String(item?.name ?? id).trim() || id;
    const model = { id, name };
    const description = String(item?.description ?? '').trim();
    if (description) model.description = description;
    const generationConfig = safeGenerationConfig(item?.generationConfig);
    if (generationConfig) model.generationConfig = generationConfig;
    models.push(model);
  }
  return models;
}

/**
 * Настройки Qwen Code: модели одного провайдера по типу входа, ключ API без интерактивного входа.
 * Ключа в файле нет — только имя переменной окружения (envKey); адрес задаёт бот, а не импорт.
 * @param {{models?: {id:string,name:string,description?:string,generationConfig?:object}[], baseUrl?: string, selectedModel?: string|null, authType?: string}} opts
 */
export function qwenSettings({ models = [], baseUrl = '', selectedModel = null, authType = 'openai' } = {}) {
  const provider = qwenAuthProvider(authType);
  const fallback = authType === 'openai' && !baseUrl ? DEFAULT_QWEN_OPENAI_MODELS : provider.models;
  const list = (models?.length ? models : fallback).map((m) => {
    const model = { id: m.id, name: m.name || m.id };
    if (m.description) model.description = m.description;
    const generationConfig = safeGenerationConfig(m.generationConfig);
    if (generationConfig) model.generationConfig = generationConfig;
    model.envKey = provider.envKey;
    if (baseUrl) model.baseUrl = baseUrl;
    return model;
  });
  const selected = selectedModel && list.some((m) => m.id === selectedModel) ? selectedModel : list[0]?.id;
  const settings = {
    general: { enableAutoUpdate: false },
    modelProviders: { [provider.bucket]: list },
    security: { auth: { selectedType: authType } },
  };
  if (selected) settings.model = { name: selected };
  return settings;
}

/**
 * Записывает settings.json в каталог Qwen (атомарно, права 0600). Возвращает путь к файлу.
 * Каталог создаётся, если его нет; существующие сессии Qwen в нём сохраняются.
 */
export function ensureQwenSettings(dir, settings) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, 'settings.json');
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
  return file;
}

function settingsEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Сохраняет поля шаблона приложения (MCP, навыки, прочие настройки) при обновлении модели/провайдера в settings.json.
 */
function mergeQwenSettings(existing, generated) {
  const out = { ...existing, ...generated };
  if (existing.general || generated.general) out.general = { ...(existing.general ?? {}), ...(generated.general ?? {}) };
  if (existing.modelProviders || generated.modelProviders) out.modelProviders = { ...(existing.modelProviders ?? {}), ...(generated.modelProviders ?? {}) };
  if (existing.security || generated.security) out.security = { ...(existing.security ?? {}), ...(generated.security ?? {}) };
  return out;
}

function qwenGlobalSettings(who, personal, explicitModels, existing, env) {
  if (personal || who?.envHome || explicitModels || existing) return null;
  return readQwenSettingsFile(globalQwenSettingsPath(env));
}

/**
 * Окружение процесса Qwen Code: каталог настроек сотрудника (с готовым settings.json), ключ API в переменной
 * своего типа входа и адрес API. При прокси ключей — всегда тип openai: бот подставляет адрес и токен прокси.
 *
 * Приоритет моделей: QWEN_MODELS > существующий per-user settings.json > глобальный ~/.qwen/settings.json > дефолт.
 * Это позволяет использовать уже настроенный на машине Qwen Code без ручной копии моделей. На личном входе сотрудника
 * и в изолированной среде приложения глобальные настройки администратора не читаются.
 * @param {{userId?: number|string, envHome?: string}} who
 * @param {object} [opts] personal — личный вход сотрудника (без настроек администратора)
 */
export function qwenProcessEnv(who = {}, env = process.env, base = DATA_DIR, proxy = null, { personal = false } = {}) {
  const home = qwenHome(who, base);
  const file = join(home, 'settings.json');
  const authType = proxy ? 'openai' : qwenAuthType(env);
  const provider = qwenAuthProvider(authType);
  const baseUrl = authType === 'openai' || authType === 'openai-responses'
    ? authType === 'openai'
      ? proxy?.baseUrl ?? qwenBaseUrl(env)
      : String(env.QWEN_BASE_URL ?? '').trim()
    : provider.baseUrlVar ? String(env[provider.baseUrlVar] ?? '').trim() || provider.defaultBaseUrl || '' : '';
  const key = authType === 'openai'
    ? proxy?.token ?? (baseUrl === OPENROUTER_BASE_URL && env.OPENROUTER_API_KEY ? env.OPENROUTER_API_KEY : env.OPENAI_API_KEY || env.OPENROUTER_API_KEY || env.DASHSCOPE_API_KEY)
    : String(env[provider.envKey] ?? '').trim();

  const explicitModels = env.QWEN_MODELS?.trim() ? parseQwenModels(env.QWEN_MODELS) : null;
  const existing = readQwenSettingsFile(file);
  const global = qwenGlobalSettings(who, personal, explicitModels, existing, env);

  const isOpenRouter = authType === 'openai' && (baseUrl === OPENROUTER_BASE_URL || proxy?.provider === 'openrouter');
  const existingModels = existing ? extractQwenModels(existing, provider.bucket) : [];
  const stalePreset = authType === 'openai' && ((!isOpenRouter && !baseUrl && sameModelIds(existingModels, DEFAULT_QWEN_MODELS))
    || (isOpenRouter && sameModelIds(existingModels, DEFAULT_QWEN_OPENAI_MODELS)));
  const models = explicitModels || (stalePreset ? [] : existingModels);
  const seeded = models.length ? models : extractQwenModels(global, provider.bucket);
  const defaultPreset = authType === 'openai'
    ? (isOpenRouter || baseUrl ? DEFAULT_QWEN_MODELS : DEFAULT_QWEN_OPENAI_MODELS)
    : provider.models;
  const finalModels = seeded.length ? seeded : defaultPreset.map((m) => ({ ...m }));
  const selectedModel = String(existing?.model?.name ?? '').trim() || null;

  const generated = qwenSettings({ models: finalModels, baseUrl, selectedModel, authType });
  const settings = who?.envHome && existing ? mergeQwenSettings(existing, generated) : generated;
  if (!existing || !settingsEqual(existing, settings)) ensureQwenSettings(home, settings);

  const baseUrlVar = authType === 'openai' ? 'OPENAI_BASE_URL' : provider.baseUrlVar;
  return {
    QWEN_HOME: home,
    ...(key ? { [provider.envKey]: key } : {}),
    ...(baseUrl && baseUrlVar ? { [baseUrlVar]: baseUrl } : {}),
  };
}
