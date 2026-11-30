// Qwen Code в режиме ACP работает через OpenAI-совместимый API. Модели и адрес API задаются файлом настроек в каталоге
// QWEN_HOME: один каталог на сотрудника (внутри песочницы data/homes/<id>/.qwen), чтобы агент мог писать туда сессии.
//
// Ключ API в файл не пишется: Qwen берёт его из переменной, имя которой указано в настройках (envKey). Бот передаёт
// ключ процессу агента в OPENAI_API_KEY, а адрес API — в OPENAI_BASE_URL.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DATA_DIR } from './app.mjs';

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
export const qwenHome = (userId, base = DATA_DIR) => join(base, 'homes', String(userId ?? 0), '.qwen');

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
 * Извлекает модели из modelProviders.openai настроек Qwen Code. Секреты и маршруты image/live не возвращаются.
 * @returns {{id: string, name: string, description?: string, generationConfig?: object}[]}
 */
export function extractQwenModels(settings) {
  const openai = settings?.modelProviders?.openai;
  if (!Array.isArray(openai)) return [];
  const models = [];
  for (const item of openai) {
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
 * Настройки Qwen Code: модели одного провайдера openai, вход по ключу API (без интерактивного входа).
 * Ключа в файле нет — только имя переменной окружения (OPENAI_API_KEY); адрес задаёт бот, а не импорт.
 * @param {{models?: {id:string,name:string,description?:string,generationConfig?:object}[], baseUrl?: string, selectedModel?: string|null}} opts
 */
export function qwenSettings({ models = DEFAULT_QWEN_MODELS, baseUrl = '', selectedModel = null } = {}) {
  const fallback = baseUrl ? DEFAULT_QWEN_MODELS : DEFAULT_QWEN_OPENAI_MODELS;
  const list = (models?.length ? models : fallback).map((m) => {
    const model = { id: m.id, name: m.name || m.id };
    if (m.description) model.description = m.description;
    const generationConfig = safeGenerationConfig(m.generationConfig);
    if (generationConfig) model.generationConfig = generationConfig;
    model.envKey = 'OPENAI_API_KEY';
    if (baseUrl) model.baseUrl = baseUrl;
    return model;
  });
  const selected = selectedModel && list.some((m) => m.id === selectedModel) ? selectedModel : list[0]?.id;
  const settings = {
    general: { enableAutoUpdate: false },
    modelProviders: { openai: list },
    security: { auth: { selectedType: 'openai' } },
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
 * Окружение процесса Qwen Code: каталог настроек сотрудника (с готовым settings.json), ключ API в OPENAI_API_KEY
 * и адрес API в OPENAI_BASE_URL.
 *
 * Приоритет моделей: QWEN_MODELS > существующий per-user settings.json > глобальный ~/.qwen/settings.json > дефолт.
 * Это позволяет использовать уже настроенный на машине Qwen Code без ручной копии моделей.
 * @param {{userId?: number|string}} who
 */
export function qwenProcessEnv(who = {}, env = process.env, base = DATA_DIR, proxy = null) {
  const home = qwenHome(who.userId, base);
  const file = join(home, 'settings.json');
  const baseUrl = proxy?.baseUrl ?? qwenBaseUrl(env);
  const key = proxy?.token
    ?? (baseUrl === OPENROUTER_BASE_URL && env.OPENROUTER_API_KEY ? env.OPENROUTER_API_KEY : env.OPENAI_API_KEY || env.OPENROUTER_API_KEY);

  const explicitModels = env.QWEN_MODELS?.trim() ? parseQwenModels(env.QWEN_MODELS) : null;
  const existing = readQwenSettingsFile(file);
  const global = explicitModels || existing ? null : readQwenSettingsFile(globalQwenSettingsPath(env));

  const isOpenRouter = baseUrl === OPENROUTER_BASE_URL || proxy?.provider === 'openrouter';
  const existingModels = existing ? extractQwenModels(existing) : [];
  const stalePreset = (!isOpenRouter && !baseUrl && sameModelIds(existingModels, DEFAULT_QWEN_MODELS))
    || (isOpenRouter && sameModelIds(existingModels, DEFAULT_QWEN_OPENAI_MODELS));
  const models = explicitModels || (stalePreset ? [] : existingModels);
  const seeded = models.length ? models : extractQwenModels(global);
  const defaultPreset = isOpenRouter ? DEFAULT_QWEN_MODELS : (!baseUrl ? DEFAULT_QWEN_OPENAI_MODELS : DEFAULT_QWEN_MODELS);
  const finalModels = seeded.length ? seeded : defaultPreset.map((m) => ({ ...m }));
  const selectedModel = String(existing?.model?.name ?? '').trim() || null;

  const settings = qwenSettings({ models: finalModels, baseUrl, selectedModel });
  if (!existing || !settingsEqual(existing, settings)) ensureQwenSettings(home, settings);

  return {
    QWEN_HOME: home,
    ...(key ? { OPENAI_API_KEY: key } : {}),
    ...(baseUrl ? { OPENAI_BASE_URL: baseUrl } : {}),
  };
}
