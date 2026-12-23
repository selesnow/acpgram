// @ts-check
// Установка навыка AcpGram в папки код-агентов. Копия помечается файлом-маркером с версией и хешами: по нему видно,
// можно ли обновить или удалить папку, не потеряв правки пользователя. Модуль не зависит от бота и от i18n.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SKILL_NAME = 'acpgram-app';
export const SKILL_SOURCE = fileURLToPath(new URL(`../../skills/${SKILL_NAME}/`, import.meta.url));
const MARKER = '.acpgram-skill.json';
const DEFAULT_DIR = '.agents/skills';

/** @typedef {{id: string, label: string, skillInstallDir?: string, skillHomeEnv?: string}} SkillEngine */
/** @typedef {{dir: string, ids: string[]}} Target */
/** @typedef {'absent'|'current'|'outdated'|'newer'|'modified'|'foreign'|'copy'|'link'} SkillState */
/** @typedef {Map<string, Buffer>} Files */

const hash = (/** @type {Buffer} */ data) => createHash('sha256').update(data).digest('hex');

export const packageVersion = () => JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;

/** Папка навыков движка: общая для всех проектов (global) или внутри проекта. */
export function skillsRoot(/** @type {SkillEngine} */ engine, { scope = 'global', home = homedir(), project = process.cwd(), env = process.env } = {}) {
  const dir = engine.skillInstallDir ?? DEFAULT_DIR;
  if (scope === 'project') return join(project, dir);
  const custom = engine.skillHomeEnv ? env[engine.skillHomeEnv] : undefined;
  return custom ? join(custom, 'skills') : join(home, dir);
}

/**
 * Папки самого навыка для выбранных движков без повторов: у большинства движков папка общая.
 * @param {SkillEngine[]} engines @param {Parameters<typeof skillsRoot>[1]} where @returns {Target[]}
 */
export function skillTargets(engines, where) {
  /** @type {Map<string, string[]>} */
  const byDir = new Map();
  for (const engine of engines) {
    const dir = resolve(skillsRoot(engine, where), SKILL_NAME);
    byDir.set(dir, [...(byDir.get(dir) ?? []), engine.id]);
  }
  return [...byDir].map(([dir, ids]) => ({ dir, ids }));
}

/** Файлы навыка из поставки: путь внутри папки → содержимое. @returns {Files} */
export function sourceFiles(source = SKILL_SOURCE) {
  /** @type {Files} */
  const files = new Map();
  const walk = (/** @type {string} */ rel) => {
    for (const entry of readdirSync(join(source, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path);
      else files.set(path, readFileSync(join(source, path)));
    }
  };
  walk('');
  return files;
}

const readOrNull = (/** @type {string} */ path) => {
  try {
    return readFileSync(path);
  } catch {
    return null;
  }
};

/** @returns {{version: string, files: Record<string, string>} | null} */
function readMarker(/** @type {string} */ dir) {
  try {
    const marker = JSON.parse(readFileSync(join(dir, MARKER), 'utf8'));
    if (!marker || typeof marker.files !== 'object') return null;
    // пути маркера используются при удалении: за пределы папки навыка они вести не должны
    const files = Object.fromEntries(Object.entries(marker.files).filter(([rel]) => !rel.split(/[\\/]/).includes('..') && !/^([\\/]|[a-z]:)/i.test(rel)));
    return { version: String(marker.version ?? '0'), files: /** @type {Record<string, string>} */ (files) };
  } catch {
    return null;
  }
}

const newerThan = (/** @type {string} */ a, /** @type {string} */ b) => a.localeCompare(b, 'en', { numeric: true }) > 0;

/** Совпадают ли все файлы поставки с тем, что лежит в папке. */
export const sameAsSource = (/** @type {string} */ dir, /** @type {Files} */ files) => [...files].every(([rel, data]) => readOrNull(join(dir, rel))?.equals(data));

/** Можно ли перезаписать или удалить такую папку. По ссылке — никогда: изменился бы оригинал. */
export const isProtected = (/** @type {SkillState} */ state, force = false) => state === 'link' || (!force && (state === 'modified' || state === 'foreign' || state === 'copy'));

/**
 * Что сейчас лежит в папке навыка. link — ссылка (так ставит npx skills); copy — точная копия, поставленная не нами.
 * @param {string} dir @param {Files} files @param {string} version @returns {SkillState}
 */
export function inspectSkill(dir, files, version) {
  let stat;
  try {
    stat = lstatSync(dir);
  } catch {
    return 'absent';
  }
  if (stat.isSymbolicLink()) return 'link';
  const same = sameAsSource(dir, files);
  const marker = readMarker(dir);
  if (!marker) {
    if (same) return 'copy';
    return readdirSync(dir).length ? 'foreign' : 'absent';
  }
  const stale = Object.keys(marker.files).some((rel) => !files.has(rel) && existsSync(join(dir, rel)));
  if (same && !stale) return 'current';
  const untouched = Object.entries(marker.files).every(([rel, sum]) => {
    const data = readOrNull(join(dir, rel));
    return data !== null && hash(data) === sum;
  });
  // файл пользователя под именем, которое появилось в новой версии
  const taken = [...files].some(([rel, data]) => !(rel in marker.files) && readOrNull(join(dir, rel))?.equals(data) === false);
  if (!untouched || taken) return 'modified';
  return newerThan(marker.version, version) ? 'newer' : 'outdated';
}

/** Удаляет файлы по относительным путям и опустевшие после этого папки навыка. */
function removeFiles(/** @type {string} */ dir, /** @type {string[]} */ paths) {
  const folders = new Set(['']);
  for (const rel of paths) {
    rmSync(join(dir, rel), { force: true });
    for (let parent = dirname(rel); parent !== '.'; parent = dirname(parent)) folders.add(parent);
  }
  for (const rel of [...folders].sort((a, b) => b.length - a.length)) {
    try {
      rmdirSync(join(dir, rel));
    } catch {
      /* в папке остались чужие файлы */
    }
  }
}

/** @param {string} dir @param {Files} files @param {string} version */
export function writeSkill(dir, files, version) {
  const old = Object.keys(readMarker(dir)?.files ?? {}).filter((rel) => !files.has(rel));
  if (old.length) removeFiles(dir, old);
  for (const [rel, data] of files) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), data);
  }
  const marker = { version, files: Object.fromEntries([...files].map(([rel, data]) => [rel, hash(data)])) };
  writeFileSync(join(dir, MARKER), `${JSON.stringify(marker, null, 2)}\n`);
}

/** Удаляет файлы навыка и маркер; свои файлы пользователя остаются. @param {string} dir @param {Files} files */
export function removeSkill(dir, files) {
  removeFiles(dir, [...new Set([...files.keys(), ...Object.keys(readMarker(dir)?.files ?? {}), MARKER])]);
}

// ---------- где навык стоит ----------

/** Реестр мест установки — общий для учётной записи ОС, рядом с реестром экземпляров. */
export const skillsRegistry = (env = process.env) => env.ACPGRAM_SKILLS_REGISTRY || join(homedir(), '.acpgram', 'skills.json');

/** @returns {string[]} */
export function readInstalledDirs(registry = skillsRegistry()) {
  try {
    const list = JSON.parse(readFileSync(registry, 'utf8'))?.dirs;
    return Array.isArray(list) ? list.filter((dir) => typeof dir === 'string') : [];
  } catch {
    return [];
  }
}

/** @param {string[]} dirs */
export function writeInstalledDirs(dirs, registry = skillsRegistry()) {
  mkdirSync(dirname(registry), { recursive: true });
  writeFileSync(registry, `${JSON.stringify({ dirs: [...new Set(dirs)] }, null, 2)}\n`);
}

/**
 * Обновляет неизменённые копии во всех известных местах установки. Возвращает обновлённые папки.
 * @returns {string[]}
 */
export function refreshSkills({ registry = skillsRegistry(), source = SKILL_SOURCE, version = packageVersion() } = {}) {
  const dirs = readInstalledDirs(registry);
  if (!dirs.length) return [];
  const files = sourceFiles(source);
  const updated = dirs.filter((dir) => inspectSkill(dir, files, version) === 'outdated');
  for (const dir of updated) writeSkill(dir, files, version);
  return updated;
}
