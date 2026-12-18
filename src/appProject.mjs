// Общие проверки проекта приложения для команд acpgram app init / app check:
// путь, классификация папки, состояние git, замок проекта и welcome-файл. Ничего не пишет.
import { accessSync, constants, existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse as parsePath, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolveHomeDir } from './app.mjs';
import { realizePath, WELCOME_MAX_BYTES, HELP_MAX_BYTES } from './app/config.mjs';
import { defaultIsAlive, OWNER_STALE_MS, readOwner } from './app/owner.mjs';
import { homeKey } from './instances.mjs';

export const SKELETON_MARKERS = Object.freeze(['.acpgram', 'AGENTS.md', 'welcome.md', '.mcp.json']);

const normKey = (p, platform = process.platform) => {
  const r = resolve(p);
  return platform === 'win32' ? r.toLowerCase() : r;
};

/** child лежит внутри parent (или совпадает с ним). */
const insideOrEqual = (parent, child, platform = process.platform) => {
  const rel = relative(normKey(parent, platform), normKey(child, platform));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

/** Раскрывает ~ и относительный путь от cwd; возвращает абсолютный путь. */
export function expandPath(input, { cwd = process.cwd(), home = homedir() } = {}) {
  const s = String(input ?? '').trim();
  if (!s) return resolve(cwd);
  if (s === '~') return resolve(home);
  if (s.startsWith('~/') || s.startsWith('~\\')) return resolve(home, s.slice(2));
  return resolve(cwd, s);
}

/** Корни системных папок, куда команды проекта приложения писать не должны. */
export function systemRoots(platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    return [env.SystemRoot || 'C:\\Windows', env.ProgramFiles || 'C:\\Program Files', env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', env.ProgramData || 'C:\\ProgramData'];
  }
  return ['/etc', '/usr', '/bin', '/sbin', '/lib', '/lib64', '/boot', '/dev', '/proc', '/sys', '/System', '/Applications'];
}

/**
 * Проверка пути до любых записей. Возвращает {ok:true, path} либо {ok:false, code, path}.
 * @returns {{ok: true, path: string} | {ok: false, code: string, path: string}}
 */
export function checkTarget(target, { platform = process.platform, env = process.env, homeDir = resolveHomeDir(env), requireWrite = true } = {}) {
  const path = resolve(target);
  const realPath = realizePath(path);
  const realHome = realizePath(homeDir);
  const candidates = normKey(realPath, platform) === normKey(path, platform) ? [path] : [path, realPath];
  const homes = normKey(realHome, platform) === normKey(homeDir, platform) ? [homeDir] : [homeDir, realHome];
  for (const p of candidates) {
    if (normKey(p, platform) === parsePath(p).root.toLowerCase()) return { ok: false, code: 'root', path };
    for (const root of systemRoots(platform, env)) {
      if (insideOrEqual(root, p, platform)) return { ok: false, code: 'system', path };
    }
    for (const h of homes) {
      const dataDir = join(h, 'data');
      if (normKey(p, platform) === normKey(h, platform) || insideOrEqual(dataDir, p, platform) || insideOrEqual(p, h, platform) || insideOrEqual(p, dataDir, platform)) {
        return { ok: false, code: 'botData', path };
      }
    }
  }
  let exists = false;
  try {
    const info = lstatSync(path);
    exists = true;
    if (info.isSymbolicLink()) return { ok: false, code: 'link', path };
    if (!info.isDirectory()) return { ok: false, code: 'notDir', path };
  } catch (e) {
    if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') return { ok: false, code: 'notDir', path };
  }
  if (exists) {
    try {
      accessSync(path, requireWrite ? constants.W_OK : constants.R_OK);
    } catch {
      return { ok: false, code: 'noAccess', path };
    }
    const cfgDir = join(path, '.acpgram');
    if (existsSync(cfgDir)) {
      try {
        const info = lstatSync(cfgDir);
        if (info.isSymbolicLink() || !info.isDirectory()) return { ok: false, code: 'notDir', path: cfgDir };
      } catch {
        return { ok: false, code: 'notDir', path: cfgDir };
      }
    }
    return { ok: true, path };
  }
  if (!requireWrite) return { ok: true, path };
  // папки ещё нет: проверяем ближайшего существующего предка
  let cur = dirname(path);
  while (!existsSync(cur) && dirname(cur) !== cur) cur = dirname(cur);
  try {
    const info = lstatSync(cur);
    if (!info.isDirectory()) return { ok: false, code: 'ancestorFile', path: cur };
    accessSync(cur, constants.W_OK);
  } catch (e) {
    return { ok: false, code: e.code === 'EACCES' || e.code === 'EPERM' ? 'noAccess' : 'notDir', path: cur };
  }
  return { ok: true, path };
}

/** Классификация папки: empty | skeleton | unrelated. */
export function classifyFolder(target) {
  if (!existsSync(target)) return { kind: 'empty', entries: [], markers: [], count: 0, sample: '' };
  const entries = readdirSync(target);
  const lower = new Set(SKELETON_MARKERS.map((m) => m.toLowerCase()));
  const markers = entries.filter((n) => lower.has(n.toLowerCase()));
  if (markers.length) return { kind: 'skeleton', entries, markers, count: entries.length, sample: entries.slice(0, 5).join(', ') };
  const kind = entries.length === 0 ? 'empty' : 'unrelated';
  return { kind, entries, markers, count: entries.length, sample: entries.slice(0, 5).join(', ') };
}

/** Состояние git: none | repo | parent | gitMissing. */
export function inspectGit(target, { spawn = spawnSync, platform = process.platform } = {}) {
  const opts = { encoding: 'utf8', windowsHide: true, timeout: 15_000 };
  if (existsSync(join(target, '.git'))) {
    const r = spawn('git', ['-C', target, 'rev-parse', '--verify', 'HEAD'], opts);
    if (r?.error?.code === 'ENOENT') return { state: 'gitMissing' };
    return { state: 'repo', hasCommits: r?.status === 0 };
  }
  let cur = resolve(target);
  while (!existsSync(cur) && dirname(cur) !== cur) cur = dirname(cur);
  if (existsSync(cur)) {
    const r = spawn('git', ['-C', cur, 'rev-parse', '--show-toplevel'], opts);
    if (r?.error?.code === 'ENOENT') return { state: 'gitMissing' };
    if (r?.status === 0) {
      const root = String(r.stdout ?? '').trim();
      if (root && normKey(root, platform) !== normKey(target, platform)) return { state: 'parent', root };
    }
  }
  return { state: 'none' };
}

/**
 * Замок проекта: free | own | other | stale | dead.
 * own — владелец совпадает с текущей папкой данных; other — живой другой экземпляр; stale/dead — можно перехватить.
 */
export function ownerStatus(target, { homeDir, now = Date.now(), isAlive = defaultIsAlive } = {}) {
  const owner = readOwner(target);
  if (!owner) return { state: 'free', owner: null };
  if (homeDir && homeKey(owner.home) === homeKey(homeDir)) return { state: 'own', owner };
  if (now - owner.at >= OWNER_STALE_MS) return { state: 'stale', owner };
  if (!isAlive(owner.pid)) return { state: 'dead', owner };
  return { state: 'other', owner };
}

/** Предупреждение о живом замке проекта другого экземпляра (для app init). */
export function ownerWarning(target, { homeDir, now = Date.now(), isAlive = defaultIsAlive } = {}) {
  const info = ownerStatus(target, { homeDir, now, isAlive });
  return info.state === 'other' ? { instance: info.owner.instance || 'default' } : null;
}

/** Есть ли предупреждение по существующему .gitignore (не игнорирует .env). */
export function gitignoreNeedsEnvNotice(target) {
  try {
    const text = readFileSync(join(target, '.gitignore'), 'utf8');
    return !/(^|\n)\s*\.env\s*(\r?$|\n)/.test(text);
  } catch {
    return false;
  }
}

/** Файл из конфига приложения: skip | ok | missing | notFile | big (ссылки и выход за проект — missing). */
function projectFileState(target, file, maxBytes) {
  if (!file) return { state: 'skip' };
  const parts = String(file).split(/[\\/]+/).filter((p) => p && p !== '.');
  if (!parts.length || parts.includes('..') || isAbsolute(file) || /^[a-z]:/i.test(file)) return { state: 'missing' };
  try {
    let cur = target;
    for (const p of parts) {
      cur = join(cur, p);
      if (lstatSync(cur).isSymbolicLink()) return { state: 'missing' };
    }
    const info = lstatSync(cur);
    if (!info.isFile()) return { state: 'notFile' };
    if (info.size > maxBytes) return { state: 'big', size: info.size };
    return { state: 'ok', size: info.size };
  } catch {
    return { state: 'missing' };
  }
}

/** Файл приветствия из конфига. */
export function welcomeFileState(target, file) {
  return projectFileState(target, file, WELCOME_MAX_BYTES);
}

/** Файл справки приложения из конфига. */
export function helpFileState(target, file) {
  return projectFileState(target, file, HELP_MAX_BYTES);
}

/** Предупреждения по welcome-файлу из конфига: отсутствует или больше 8 КБ. */
export function welcomeNotices(target, config) {
  const info = welcomeFileState(target, config.welcome);
  if (info.state === 'missing' || info.state === 'notFile') return [{ key: 'appInit.warn.welcomeMissing', vars: { file: config.welcome } }];
  if (info.state === 'big') return [{ key: 'appInit.warn.welcomeBig', vars: { file: config.welcome } }];
  return [];
}

/** Предупреждения по файлу справки приложения: отсутствует или больше 16 КБ. */
export function helpNotices(target, config) {
  const info = helpFileState(target, config.help);
  if (info.state === 'missing' || info.state === 'notFile') return [{ key: 'appInit.warn.helpMissing', vars: { file: config.help } }];
  if (info.state === 'big') return [{ key: 'appInit.warn.helpBig', vars: { file: config.help } }];
  return [];
}
