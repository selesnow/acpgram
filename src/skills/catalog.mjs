// @ts-check
// Навыки (SKILL.md). Список доступного присылает сам движок (ACP available_commands_update), но навыки в нём
// перемешаны со служебными командами агента. Навыком считается команда, для которой на диске найден SKILL.md:
// в проекте, в домашней папке или в установленном плагине. Модуль не зависит от бота.
import { closeSync, existsSync, openSync, readSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** @typedef {{dir: string, project: boolean, deep?: boolean}} SkillRoot */
/** @typedef {{description: string, project: boolean}} FoundSkill */
/** @typedef {{name: string, title: string, description: string, project: boolean}} Skill */

// каталоги, которые читают несколько движков, — сверх собственных configDirs адаптеров
const SHARED_DIRS = ['.agents', '.claude', '.github'];
const PLUGIN_DEPTH = 7;
const HEAD_BYTES = 64 * 1024;

const uniq = (/** @type {string[]} */ list) => [...new Set(list)];

/** Папка проекта и родительские до корня git-репозитория: агенты читают навыки и оттуда. Вне репозитория — только проект. */
function projectDirs(/** @type {string} */ project) {
  const dirs = [project];
  for (let dir = project; !existsSync(join(dir, '.git')); ) {
    const parent = dirname(dir);
    if (parent === dir) return [project];
    dirs.push((dir = parent));
  }
  return dirs;
}

/**
 * Домашние папки, навыки из которых видит агент диалога. В песочнице HOME сотрудника свой — домашняя папка сервера
 * агенту не видна.
 * @param {{userId: number, dataDir: string, home: string, appHome?: string|null, sandboxed: boolean}} opts
 */
export function skillHomes({ userId, dataDir, home, appHome = null, sandboxed }) {
  return [join(dataDir, 'homes', String(userId)), appHome, sandboxed ? null : home].filter((x) => typeof x === 'string');
}

/**
 * Где искать SKILL.md. Порядок важен: навык проекта перекрывает одноимённый домашний. appOnly — пользователь
 * приложения: только навыки самого приложения (проект и его общий шаблон .acpgram/home).
 * configDirs и skillDirs — каталоги движка из его адаптера (skillDirs — пути к навыкам от домашней папки);
 * envDirs — каталоги настроек, заданные переменными окружения движка.
 * @param {{project: string, homes?: string[], configDirs?: string[], skillDirs?: string[], envDirs?: string[], appOnly?: boolean}} opts
 * @returns {SkillRoot[]}
 */
export function skillRoots({ project, homes = [], configDirs = [], skillDirs = [], envDirs = [], appOnly = false }) {
  const dirs = uniq([...SHARED_DIRS, ...configDirs]);
  const under = (/** @type {string} */ base, /** @type {boolean} */ isProject) => dirs.map((d) => ({ dir: join(base, d, 'skills'), project: isProject }));
  const home = (/** @type {string} */ base, /** @type {boolean} */ isProject) => [...under(base, isProject), ...skillDirs.map((d) => ({ dir: join(base, d), project: isProject }))];
  if (appOnly) return [...under(project, true), ...home(join(project, '.acpgram', 'home'), true)];
  const roots = projectDirs(project).flatMap((dir) => under(dir, true));
  for (const base of uniq(homes)) {
    roots.push(...home(base, false));
    // только установленные плагины: в каталогах маркетплейсов лежат и не установленные
    roots.push(...dirs.map((d) => ({ dir: join(base, d, 'plugins', 'cache'), project: false, deep: true })));
  }
  roots.push(...envDirs.map((d) => ({ dir: join(d, 'skills'), project: false })));
  return roots;
}

/** Начало файла: от SKILL.md нужны только метаданные. null — файла нет. */
function readHead(/** @type {string} */ path) {
  let fd;
  try {
    fd = openSync(path, 'r');
    const buf = Buffer.alloc(HEAD_BYTES);
    return buf.toString('utf8', 0, readSync(fd, buf, 0, HEAD_BYTES, 0));
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

const unquote = (/** @type {string} */ s) => {
  if (s.length > 1 && s.startsWith('"') && s.endsWith('"')) return s.slice(1, -1).replace(/\\(["\\])/g, '$1');
  if (s.length > 1 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replaceAll("''", "'");
  return s;
};

/** Поле YAML-заголовка: в строке, блоком (> или |) или с переносами с отступом. */
function field(/** @type {string[]} */ lines, /** @type {string} */ key) {
  const i = lines.findIndex((l) => l.startsWith(`${key}:`));
  if (i < 0) return '';
  const first = lines[i].slice(key.length + 1).trim();
  const block = /^[>|][+-]?$/.test(first);
  const parts = block ? [] : [first];
  for (const line of lines.slice(i + 1)) {
    // пустая строка внутри блока — граница абзаца, а не конец поля
    if (!/^\s+\S/.test(line) && !(block && !line.trim())) break;
    parts.push(line.trim());
  }
  return unquote(parts.filter(Boolean).join(' ').trim());
}

/** Метаданные SKILL.md или null. */
function readSkill(/** @type {string} */ dir) {
  const text = readHead(join(dir, 'SKILL.md'));
  if (text === null) return null;
  const header = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1]?.split(/\r?\n/) ?? [];
  return { name: field(header, 'name'), description: field(header, 'description') };
}

function entriesOf(/** @type {string} */ dir) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/**
 * Навыки из каталогов: имя (и из заголовка, и по имени папки) → описание. Первый найденный побеждает.
 * @param {SkillRoot[]} roots @returns {Map<string, FoundSkill>}
 */
export function scanSkills(roots) {
  /** @type {Map<string, FoundSkill>} */
  const found = new Map();
  const add = (/** @type {string} */ dir, /** @type {string} */ folder, /** @type {boolean} */ project) => {
    const skill = readSkill(dir);
    if (!skill) return false;
    for (const name of [skill.name, folder]) {
      if (name && !found.has(name.toLowerCase())) found.set(name.toLowerCase(), { description: skill.description, project });
    }
    return true;
  };
  const walk = (/** @type {string} */ dir, /** @type {boolean} */ project, /** @type {number} */ depth) => {
    for (const entry of entriesOf(dir)) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const path = join(dir, entry.name);
      // по ссылкам вглубь не идём: только сам навык, на который она ведёт
      if (!add(path, entry.name, project) && depth > 1 && entry.isDirectory()) walk(path, project, depth - 1);
    }
  };
  for (const { dir, project, deep } of roots) {
    if (deep) walk(dir, project, PLUGIN_DEPTH);
    else {
      for (const entry of entriesOf(dir)) {
        // «.system» — встроенные навыки самого CLI
        if (!entry.name.startsWith('.')) add(join(dir, entry.name), entry.name, project);
      }
    }
  }
  return found;
}

/** Имя навыка без «$», которым Codex помечает навыки. */
const titleOf = (/** @type {string} */ name) => name.replace(/^\$/, '');

/**
 * Команды агента, которые являются навыками (для них найден SKILL.md), по алфавиту.
 * @param {{name: string}[]} commands @param {Map<string, FoundSkill>} found @returns {Skill[]}
 */
export function matchSkills(commands, found) {
  /** @type {Skill[]} */
  const out = [];
  for (const { name } of commands) {
    const title = titleOf(name);
    const key = title.toLowerCase();
    // «плагин:навык» — на диске у навыка только своё имя
    const skill = found.get(key) ?? found.get(key.slice(key.lastIndexOf(':') + 1));
    if (skill && !out.some((s) => s.title === title)) out.push({ name, title, ...skill });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

/** Первое предложение описания, не длиннее max символов. */
export function shortDescription(/** @type {string} */ text, max = 120) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  const sentence = /^.*?[.!?](?=\s|$)/.exec(flat)?.[0] ?? flat;
  const chars = [...sentence];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : sentence;
}

/** @template {{title: string, description: string}} T @param {T[]} list @param {string} query @returns {T[]} */
export function searchSkills(list, query) {
  const q = query.trim().toLowerCase();
  const byName = list.filter((s) => s.title.toLowerCase().includes(q));
  return [...byName, ...list.filter((s) => !byName.includes(s) && s.description.toLowerCase().includes(q))];
}

/** Запрос агенту, запускающий навык: «/имя задача», а объявленные с «$» — как есть. */
export function skillPrompt(/** @type {string} */ name, task = '') {
  const call = name.startsWith('$') ? name : `/${name}`;
  return task.trim() ? `${call} ${task.trim()}` : call;
}
