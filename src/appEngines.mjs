// @ts-check
// Редактирование списка движков приложения в <project>/.acpgram/app.json: общая логика для настроек в боте и CLI.
// Остальные поля файла сохраняются как есть; результат проверяется validateAppConfig и пишется атомарно.
import { existsSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { APP_CONFIG_PATH, readRawAppConfig, validateAppConfig } from './app/config.mjs';
import { gitEnv, runGit } from './git.mjs';
import { writeTextAtomic } from './safeFs.mjs';

/** Политика нового движка приложения: общий вход, любые модели. */
export const NEW_ENGINE_POLICY = Object.freeze({ auth: 'shared', models: { mode: 'any' } });
const APP_CONFIG_REL = '.acpgram/app.json';
const GIT_IDENTITY = { name: 'AcpGram', email: 'acpgram@acpgram.invalid' };

/**
 * Меняет набор движков в сыром объекте app.json. Поддерживает одну операцию за вызов:
 * add — включить движок (политика по умолчанию), remove — выключить, setDefault — сделать движком по умолчанию.
 * Режим engines.mode пересчитывается: один движок — fixed, несколько — choice.
 * @param {unknown} raw @param {{add?: string, remove?: string, setDefault?: string}} change
 * @param {{engineIds: string[], projectDir: string}} opts
 * @returns {{ok: true, changed: boolean, raw: Record<string, any>, config: import('./app/config.mjs').AppConfig} | {ok: false, code: string, errors?: import('./app/config.mjs').AppError[], vars?: Record<string, string>}}
 */
export function updateAppEngines(raw, change, { engineIds, projectDir }) {
  const current = validateAppConfig(raw, { engineIds, projectDir });
  if (!current.ok) return { ok: false, code: 'configInvalid', errors: current.errors };
  /** @type {Record<string, any>} */
  const next = structuredClone(raw);
  const engines = next.engines;
  const allowed = engines.allowed;
  const currentDefault = current.config.engines.default;
  let changed = false;
  const checkKnown = (/** @type {string} */ id) => {
    if (!engineIds.includes(id)) return { ok: /** @type {const} */ (false), code: 'unknownEngine', vars: { engine: id, list: engineIds.join(', ') } };
    return null;
  };
  if (change.add !== undefined) {
    const id = String(change.add);
    const bad = checkKnown(id);
    if (bad) return bad;
    if (Object.hasOwn(allowed, id)) return { ok: false, code: 'alreadyAdded', vars: { engine: id } };
    allowed[id] = structuredClone(NEW_ENGINE_POLICY);
    if (!engines.default) engines.default = currentDefault;
    changed = true;
  }
  if (change.remove !== undefined) {
    const id = String(change.remove);
    const bad = checkKnown(id);
    if (bad) return bad;
    if (!Object.hasOwn(allowed, id)) return { ok: false, code: 'notAllowed', vars: { engine: id } };
    if (currentDefault === id) return { ok: false, code: 'isDefault', vars: { engine: id } };
    delete allowed[id];
    changed = true;
  }
  if (change.setDefault !== undefined) {
    const id = String(change.setDefault);
    const bad = checkKnown(id);
    if (bad) return bad;
    if (!Object.hasOwn(allowed, id)) return { ok: false, code: 'notAllowed', vars: { engine: id } };
    if (currentDefault !== id || engines.default !== id) {
      engines.default = id;
      changed = true;
    }
  }
  if (!changed) return { ok: true, changed: false, raw: next, config: current.config };
  const ids = Object.keys(allowed);
  engines.mode = ids.length > 1 ? 'choice' : 'fixed';
  const checked = validateAppConfig(next, { engineIds, projectDir });
  if (!checked.ok) return { ok: false, code: 'configInvalid', errors: checked.errors };
  return { ok: true, changed: true, raw: next, config: checked.config };
}

/** Сообщение коммита для изменения движков. */
export function engineChangeMessage(change) {
  if (change.add) return `Update application engines: enable ${change.add}`;
  if (change.remove) return `Update application engines: disable ${change.remove}`;
  if (change.setDefault) return `Update application engines: default ${change.setDefault}`;
  return 'Update application engines';
}

/**
 * Коммитит только .acpgram/app.json, если проект — собственный git-репозиторий.
 * @param {string} projectDir @param {string} message
 * @returns {Promise<{committed: boolean, sha?: string, skipped?: string, error?: string}>}
 */
export async function commitAppConfig(projectDir, message) {
  if (!existsSync(join(projectDir, '.git'))) return { committed: false, skipped: 'no-git' };
  const cwd = resolve(projectDir);
  /** Канонический путь: на macOS /var — ссылка на /private/var, и git возвращает уже раскрытый путь. */
  const canonical = (/** @type {string} */ p) => {
    try {
      return realpathSync.native(p);
    } catch {
      return resolve(p);
    }
  };
  const env = gitEnv({ identity: GIT_IDENTITY });
  try {
    const top = (await runGit(['rev-parse', '--show-toplevel'], { cwd, env, timeoutMs: 15_000 })).trim();
    const same = process.platform === 'win32' ? canonical(top).toLowerCase() === canonical(cwd).toLowerCase() : canonical(top) === canonical(cwd);
    if (!same) return { committed: false, skipped: 'not-own-repo' };
    await runGit(['add', '--', APP_CONFIG_REL], { cwd, env, timeoutMs: 15_000 });
    const staged = (await runGit(['diff', '--cached', '--name-only', '--', APP_CONFIG_REL], { cwd, env, timeoutMs: 15_000 })).trim();
    if (!staged) return { committed: false, skipped: 'nochange' };
    await runGit(['commit', '-q', '-m', message, '--', APP_CONFIG_REL], { cwd, env, timeoutMs: 30_000 });
    const sha = (await runGit(['rev-parse', '--short', 'HEAD'], { cwd, env, timeoutMs: 15_000 })).trim();
    return { committed: true, sha };
  } catch (e) {
    return { committed: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Читает app.json, применяет изменение движков, атомарно записывает и (по умолчанию) коммитит файл.
 * @param {string} projectDir
 * @param {{add?: string, remove?: string, setDefault?: string}} change
 * @param {{engineIds: string[], commit?: boolean, message?: string}} opts
 * @returns {Promise<{ok: true, changed: boolean, raw: Record<string, any>, config: import('./app/config.mjs').AppConfig, commit: {committed: boolean, sha?: string, skipped?: string, error?: string}|null} | {ok: false, code: string, errors?: import('./app/config.mjs').AppError[], vars?: Record<string, string>, message?: string}>}
 */
export async function saveAppEngines(projectDir, change, { engineIds, commit = true, message = null }) {
  const read = readRawAppConfig(projectDir);
  if (!read.ok) return { ok: false, code: 'readFailed', errors: read.errors };
  const result = updateAppEngines(read.raw, change, { engineIds, projectDir });
  if (!result.ok) {
    const failed = /** @type {{code: string, errors?: import('./app/config.mjs').AppError[], vars?: Record<string, string>}} */ (result);
    return {
      ok: false,
      code: failed.code,
      ...(failed.errors ? { errors: failed.errors } : {}),
      ...(failed.vars ? { vars: failed.vars } : {}),
    };
  }
  if (!result.changed) return { ...result, commit: null };
  const file = join(projectDir, APP_CONFIG_PATH);
  try {
    writeTextAtomic(file, `${JSON.stringify(result.raw, null, 2)}\n`, { mode: 0o644 });
  } catch (e) {
    return { ok: false, code: 'writeFailed', message: e instanceof Error ? e.message : String(e) };
  }
  const commits = commit ? await commitAppConfig(projectDir, message ?? engineChangeMessage(change)) : null;
  return { ...result, commit: commits };
}
