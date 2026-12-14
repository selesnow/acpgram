// @ts-check
// Реестр секретов и маскирование их значений в тексте. Модуль чистый: не знает ни Telegram, ни базы, ни ролей.
// Что именно считать секретом, решают источники:
// - .env и .Renviron приложения и файлы из app.json → secrets.files — хранилища секретов приложения: берутся все значения;
// - .env бота и переменные окружения бота — в них и обычные настройки (команды движков, режимы), поэтому берутся только
//   переменные с «секретными» именами (как у AGENT_ENV_HIDE).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

/** Метка по умолчанию (без языка): в боте используется перевод secret.mark на языке пользователя. */
export const MASK = '‹secret hidden›';
export const DEFAULT_MIN_LENGTH = 8;
/** Имена переменных, которые считаются секретными (как у AGENT_ENV_HIDE). */
export const SECRET_NAME = /(?:^|_)(TOKEN|SECRET|PASSWORD|PWD|PAT|KEY)$/i;
const MAX_FILE_BYTES = 256 * 1024;
const MIN_PARTIAL = 4;

/** @typedef {{name: string, value: string}} SecretEntry */

/**
 * Разбор .env / .Renviron: «ИМЯ=значение», «export ИМЯ=значение», значения в кавычках, комментарии.
 * @param {string} text @returns {SecretEntry[]}
 */
export function parseEnvText(text) {
  /** @type {SecretEntry[]} */
  const out = [];
  for (const raw of (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*(.*)$/.exec(raw);
    if (!m) continue;
    let v = m[2].trim();
    const q = v[0];
    if ((q === '"' || q === "'") && v.lastIndexOf(q) > 0) v = v.slice(1, v.lastIndexOf(q));
    else v = v.replace(/\s+#.*$/, '');
    out.push({ name: m[1], value: v });
  }
  return out;
}

/**
 * Значение похоже на путь. Однозначно путь: диск Windows, UNC, «./», «../», «~/» (таких символов нет в base64).
 * Начало с «/» неоднозначно: так начинаются и пути Unix, и base64-ключи (секрет AWS). Путём считается, только если
 * он есть на диске или содержит символы, которых нет в base64 (точка, дефис, подчёркивание, пробел).
 */
export function looksLikePath(/** @type {string} */ v, exists = existsSync) {
  if (/^[a-z]:[\\/]/i.test(v) || /^(\\\\|\.{1,2}[\\/]|~[\\/])/.test(v)) return true;
  if (!v.startsWith('/')) return false;
  if (/[.\-_ ]/.test(v)) return true;
  try {
    return exists(v);
  } catch {
    return false;
  }
}

/**
 * Обычный адрес (настройка, а не секрет): без учётных данных («user:pass@») и без похожего на токен куска в пути или
 * параметрах (16+ символов подряд из букв, цифр, «_», «-», «:»). Вебхуки и адреса с токеном в пути
 * (`https://hooks.slack.com/services/…`, `https://api.telegram.org/bot<токен>/…`) обычными не считаются.
 */
export function isPlainUrl(/** @type {string} */ v) {
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#\s]*)(\S*)$/i.exec(v);
  return Boolean(m) && !m[1].includes('@') && !/[A-Za-z0-9_:-]{16,}/.test(m[2]);
}

/** Значение похоже на секрет: достаточно длинное, не булево, не число, не путь и не адрес без учётных данных. */
export function looksSecret(/** @type {string} */ value, minLength = DEFAULT_MIN_LENGTH, exists = existsSync) {
  const v = value.trim();
  if (v.length < minLength) return false;
  if (/^(true|false|null|none|na|nan|yes|no)$/i.test(v)) return false;
  if (/^[\d.,\s:+-]+$/.test(v) && v.length < 16) return false;
  if (looksLikePath(v, exists)) return false;
  if (isPlainUrl(v)) return false;
  return true;
}

/** Все формы записи значения, которые стоит искать в тексте. */
export function variantsOf(/** @type {string} */ value) {
  const set = new Set([value]);
  const url = encodeURIComponent(value);
  if (url !== value) set.add(url);
  const json = JSON.stringify(value).slice(1, -1);
  if (json !== value) set.add(json);
  return [...set];
}

/** Путь из secrets.files: «~» — домашняя папка учётной записи бота, относительный — от папки приложения. */
function resolveSource(/** @type {string} */ p, /** @type {string|null} */ project) {
  const s = p.trim();
  if (s === '~' || s.startsWith('~/') || s.startsWith('~\\')) return join(homedir(), s.slice(1));
  return isAbsolute(s) ? s : resolve(project || '.', s);
}

/**
 * Файлы-источники: {path, all}. all — брать все значения (хранилище секретов приложения), иначе только секретные имена.
 * @param {{project?: string|null, files?: string[], envPath?: string|null}} o
 */
export function sourceFiles({ project = null, files = [], envPath = null }) {
  /** @type {Map<string, boolean>} */
  const map = new Map();
  const add = (/** @type {string} */ p, /** @type {boolean} */ all) => map.set(p, Boolean(map.get(p)) || all);
  if (project) {
    add(join(project, '.env'), true);
    add(join(project, '.Renviron'), true);
  }
  for (const f of files) add(resolveSource(f, project), true);
  if (envPath) add(envPath, false);
  return [...map].map(([path, all]) => ({ path, all }));
}

/** Отпечаток источников (пути, размер, время изменения) и окружения: меняется — реестр перечитывается. */
export function signatureOf(/** @type {{path: string}[]} */ sources, /** @type {NodeJS.ProcessEnv} */ env) {
  const parts = sources.map(({ path }) => {
    try {
      const info = statSync(path);
      return `${path}:${info.size}:${info.mtimeMs}`;
    } catch {
      return `${path}:-`;
    }
  });
  const secretEnv = Object.keys(env).filter((k) => SECRET_NAME.test(k)).sort().map((k) => `${k}=${String(env[k] ?? '').length}`);
  return [...parts, ...secretEnv].join('|');
}

/**
 * Собирает значения секретов.
 * @param {{project?: string|null, files?: string[], minLength?: number, envPath?: string|null, env?: NodeJS.ProcessEnv}} opts
 * @returns {SecretEntry[]}
 */
export function collectSecrets({ project = null, files = [], minLength = DEFAULT_MIN_LENGTH, envPath = null, env = process.env }) {
  /** @type {SecretEntry[]} */
  const found = [];
  for (const { path, all } of sourceFiles({ project, files, envPath })) {
    try {
      const info = statSync(path);
      if (!info.isFile() || info.size > MAX_FILE_BYTES) continue;
      const entries = parseEnvText(readFileSync(path, 'utf8'));
      found.push(...(all ? entries : entries.filter((e) => SECRET_NAME.test(e.name))));
    } catch {
      /* файла нет или он недоступен: источник пропускается */
    }
  }
  for (const [name, value] of Object.entries(env)) if (value && SECRET_NAME.test(name)) found.push({ name, value });
  const seen = new Set();
  return found.filter((e) => {
    if (!looksSecret(e.value, minLength) || seen.has(e.value)) return false;
    seen.add(e.value);
    return true;
  });
}

/**
 * Маскировщик по списку секретов.
 * @param {SecretEntry[]} entries @param {{mask?: string}} [o] mask — чем заменять (на языке пользователя)
 */
export function createMasker(entries, { mask: label = MASK } = {}) {
  const pairs = entries
    .flatMap((e) => variantsOf(e.value).map((v) => ({ name: e.name, v })))
    .sort((a, b) => b.v.length - a.v.length);
  const longest = pairs.reduce((m, p) => Math.max(m, p.v.length), 0);
  /** Имена переменных, чьи значения встретились в тексте (без самих значений). */
  const found = new Set();

  /** @param {string} text */
  const mask = (text) => {
    if (!text || !pairs.length) return text;
    let out = String(text);
    for (const { name, v } of pairs) {
      if (!out.includes(v)) continue;
      found.add(name);
      out = out.split(v).join(label);
    }
    return out;
  };

  /**
   * Для потока: сначала полная замена, затем хвост, совпадающий с началом секрета (≥ 4 символов), скрывается, чтобы
   * половина токена не мелькнула в черновике, пока остальное не пришло.
   * @param {string} text
   */
  const maskStream = (text) => {
    const out = mask(text);
    if (!pairs.length || !out) return out;
    for (let n = Math.min(out.length, longest - 1); n >= MIN_PARTIAL; n--) {
      const tail = out.slice(-n);
      if (pairs.some((p) => p.v.length > n && p.v.startsWith(tail))) return `${out.slice(0, -n)}…`;
    }
    return out;
  };

  /** Есть ли секрет в тексте (для файлов): без замены и без записи в found. */
  const has = (/** @type {string} */ text) => pairs.some((p) => text.includes(p.v));
  /** Список имён найденных секретов (без значений). */
  const names = (/** @type {string} */ text) => [...new Set(pairs.filter((p) => text.includes(p.v)).map((p) => p.name))];

  return { mask, maskStream, has, names, found, size: pairs.length, entries };
}

/**
 * Реестр с кэшем. Раз в ttlMs снимается отпечаток источников (только stat файлов); файлы перечитываются, лишь когда
 * отпечаток изменился, или принудительно (reload — кнопка «Перечитать конфиг»).
 * @param {() => {project?: string|null, files?: string[], minLength?: number, envPath?: string|null, env?: NodeJS.ProcessEnv}} getOpts
 */
export function createRegistry(getOpts, { ttlMs = 5000 } = {}) {
  /** @type {{key: string, signature: string, entries: SecretEntry[], at: number}|null} */
  let cache = null;
  const refresh = (force = false) => {
    const opts = getOpts();
    const env = opts.env ?? process.env;
    const key = JSON.stringify([opts.project ?? null, opts.files ?? [], opts.minLength ?? DEFAULT_MIN_LENGTH, opts.envPath ?? null]);
    const fresh = cache && cache.key === key;
    if (!force && fresh && Date.now() - cache.at < ttlMs) return cache.entries;
    const signature = signatureOf(sourceFiles(opts), env);
    if (!force && fresh && cache.signature === signature) {
      cache.at = Date.now();
      return cache.entries;
    }
    cache = { key, signature, entries: collectSecrets({ ...opts, env }), at: Date.now() };
    return cache.entries;
  };
  return {
    entries: () => refresh(),
    reload: () => refresh(true),
    /** Маскировщик на один ход: свой набор найденных имён (found) у каждого. */
    masker: (/** @type {{mask?: string}} */ o = {}) => createMasker(refresh(), o),
  };
}
