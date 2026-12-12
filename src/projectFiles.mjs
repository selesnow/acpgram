// Файлы проекта, которыми пользователь управляет сам, в обход агента (/files): список, создание, загрузка, удаление.
// Так в проект попадают секреты (.env, ключи): содержимое не проходит через запрос к модели.
//
// Все операции работают только внутри папки проекта и не ходят по ссылкам: агент пишет в ту же папку и мог бы подложить
// ссылку «.env → файл вне проекта», чтобы бот (он работает без песочницы) перезаписал чужой файл.
import { randomBytes } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, openSync, realpathSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { lstat as lstatAsync, readdir as readdirAsync } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { AgentFileError, openVerified, verifyStable } from './agentFiles.mjs';
import { ENGINES } from './engines.mjs';
import { isWithin } from './projects.mjs';

/** Наибольшая длина одного имени в пути и наибольшая вложенность. */
export const NAME_MAX = 100;
export const DEPTH_MAX = 8;

// В эти папки бот не пишет и их не показывает: служебные данные git и тяжёлые каталоги зависимостей
const SKIP_DIRS = new Set(['.git', 'node_modules', '__pycache__', '.venv', 'venv', 'renv', 'packrat', 'site-packages']);
// Служебные каталоги и файлы движков — из метаданных адаптеров (configDirs/configFiles), без списка id.
const CONFIG_DIRS = new Set(Object.values(ENGINES).flatMap((engine) => engine.configDirs ?? []));
const CONFIG_FILES = new Set(Object.values(ENGINES).flatMap((engine) => engine.configFiles ?? []));

/** Имя (в нижнем регистре) закрыто для /files: служебная папка, а при hideConfig — ещё и настройки движков. */
const blockedName = (lower, hideConfig) => SKIP_DIRS.has(lower) || (hideConfig && (CONFIG_DIRS.has(lower) || CONFIG_FILES.has(lower)));

/**
 * Не ведёт ли существующий путь в закрытое место под другим именем. На Windows у «.git» есть короткое имя «GIT~1»,
 * а у «.claude» — «CLAUDE~1»: по тексту они проходят проверку имени, а lstat открывает ту же папку. Настоящее имя
 * (realpathSync.native отдаёт длинное) проверяется тем же правилом. Пути, которого нет, проверять нечего.
 */
function assertNotReserved(path, hideConfig) {
  let name;
  try {
    name = basename(realpathSync.native(path));
  } catch {
    return;
  }
  if (blockedName(name.toLowerCase(), hideConfig)) throw new FileError('reserved');
}

/** Ошибка операции с файлом проекта: code — причина для сообщения пользователю (ключ files.err.<code>). */
export class FileError extends Error {
  constructor(code, message = code) {
    super(message);
    this.code = code;
  }
}

/**
 * Относительный путь файла из текста пользователя: «.env», «config/.env», «docs\notes.txt».
 * Возвращает части пути или null, если путь не подходит: абсолютный, с «..», с запрещёнными символами, в служебной папке.
 * Имена с точки (.env, .Renviron) разрешены — ради них это и сделано.
 */
export function relPath(input, { hideConfig = false } = {}) {
  const raw = String(input ?? '').trim().replace(/\\/g, '/');
  if (!raw || raw.startsWith('/') || /^[A-Za-z]:/.test(raw) || raw.startsWith('~')) return null;
  const parts = raw.split('/').map((s) => s.trim());
  if (parts.length > DEPTH_MAX) return null;
  for (const p of parts) {
    if (!p || p === '.' || p === '..' || [...p].length > NAME_MAX) return null;
    // eslint-disable-next-line no-control-regex -- управляющие символы в имени файла недопустимы
    if (/[\u0000-\u001f<>:"|?*]/.test(p) || /[. ]$/.test(p)) return null;
    if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(p)) return null;
    if (blockedName(p.toLowerCase(), hideConfig)) return null;
  }
  return parts;
}

const lstat = (p) => {
  try {
    return lstatSync(p);
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
};

/** Настоящий путь папки проекта; папка dir должна лежать в нём (иначе FileError 'outside'). */
function inProject(project, dir) {
  let root;
  let real;
  try {
    root = realpathSync.native(project);
    real = realpathSync.native(dir);
  } catch {
    throw new FileError('outside');
  }
  if (!isWithin(real, root) || !lstatSync(real).isDirectory()) throw new FileError('outside');
  return { root, real };
}

/**
 * Куда ляжет файл: проходит по частям пути от папки dir, не заходя в ссылки. create — создавать недостающие папки.
 * hideConfig — как в relPath: настройки движков закрыты; проверка идёт и по настоящим именам существующих частей пути
 * (короткие имена Windows вида «GIT~1» ведут в ту же папку, но проходят проверку по тексту).
 * @returns {{path: string, dir: string, exists: boolean}} path — полный путь файла; exists — такой файл уже есть
 */
export function resolveTarget(project, dir, parts, { create = false, hideConfig = false } = {}) {
  const { real } = inProject(project, dir);
  let cur = real;
  for (const name of parts.slice(0, -1)) {
    cur = join(cur, name);
    const st = lstat(cur);
    if (!st) {
      if (!create) return { path: join(real, ...parts), dir: null, exists: false };
      mkdirSync(cur);
    } else if (!st.isDirectory()) throw new FileError(st.isSymbolicLink() ? 'link' : 'notdir'); // ссылка или файл на месте папки
    else assertNotReserved(cur, hideConfig);
  }
  const path = join(cur, parts.at(-1));
  const st = lstat(path);
  if (st && !st.isFile()) throw new FileError(st.isSymbolicLink() ? 'link' : 'isdir');
  if (st) assertNotReserved(path, hideConfig);
  return { path, dir: cur, exists: Boolean(st) };
}

/**
 * Записывает файл проекта. Содержимое пишется во временный файл рядом и переименованием встаёт на место: так ссылка,
 * подложенная на месте файла, заменяется самим файлом, а не ведёт запись наружу. Существующий файл без replace не трогается.
 * @param {string} project папка проекта
 * @param {string} dir     папка внутри проекта, от которой задан путь
 * @param {string[]} parts части пути (relPath)
 * @param {Buffer|string} data
 * @param {{replace?: boolean, hideConfig?: boolean}} [opts] replace — заменить существующий файл; hideConfig — настройки движков закрыты
 * @returns {{path: string, size: number, replaced: boolean}}
 */
export function writeProjectFile(project, dir, parts, data, { replace = false, hideConfig = false } = {}) {
  const { root } = inProject(project, dir);
  const target = resolveTarget(project, dir, parts, { create: true, hideConfig });
  if (target.exists && !replace) throw new FileError('exists');
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
  const tmp = join(target.dir, `.acpgram-${randomBytes(6).toString('hex')}.tmp`);
  const fd = openSync(tmp, 'wx', 0o600); // 'wx' не идёт по ссылке и не затирает существующее
  try {
    // папку могли подменить ссылкой между проверкой и открытием: файл должен лежать в проекте, иначе ничего не пишем
    if (!isWithin(realpathSync.native(tmp), root)) throw new FileError('outside');
    writeSync(fd, buf);
  } catch (e) {
    closeSync(fd);
    try {
      unlinkSync(tmp);
    } catch {
      /* временный файл уже исчез */
    }
    throw e;
  }
  closeSync(fd);
  renameSync(tmp, target.path);
  return { path: target.path, size: buf.length, replaced: target.exists };
}

/** Удаляет файл проекта (только обычный файл, не папку и не ссылку). */
export function deleteProjectFile(project, path) {
  const { root } = inProject(project, join(path, '..'));
  let handle;
  try {
    handle = openVerified(path, { allowed: (file) => isWithin(file, root), allowEmpty: true, noFollow: true });
    verifyStable(handle.fd, path);
    unlinkSync(path);
  } catch (e) {
    if (e instanceof AgentFileError) {
      if (e.code === 'missing') throw new FileError('missing');
      if (e.code === 'link' || e.code === 'notfile') throw new FileError(e.code === 'link' ? 'link' : 'isdir');
      throw new FileError('outside');
    }
    throw e;
  } finally {
    if (handle) closeSync(handle.fd);
  }
}

/**
 * Содержимое папки проекта: папки и файлы по алфавиту, со скрытыми файлами (.env), без ссылок и служебных папок.
 * @returns {{dirs: string[], files: {name: string, size: number, mtime: number}[]}}
 */
export async function listProjectDir(project, dir, { hideConfig = false } = {}) {
  const { real } = inProject(project, dir);
  const entries = await readdirAsync(real, { withFileTypes: true });
  const listed = await Promise.all(entries.map(async (d) => {
    if (d.isSymbolicLink() || d.name.endsWith('.tmp') && d.name.startsWith('.acpgram-')) return null;
    const lower = d.name.toLowerCase();
    if (d.isDirectory()) {
      return !SKIP_DIRS.has(lower) && !(hideConfig && CONFIG_DIRS.has(lower)) ? { dir: d.name } : null;
    }
    if (!d.isFile() || hideConfig && CONFIG_FILES.has(lower)) return null;
    try {
      const st = await lstatAsync(join(real, d.name));
      return { file: { name: d.name, size: st.size, mtime: st.mtimeMs } };
    } catch {
      return null; // файл исчез или занят — не срываем список папки
    }
  }));
  const dirs = listed.filter((x) => x?.dir).map((x) => x.dir);
  const files = listed.filter((x) => x?.file).map((x) => x.file);
  const byName = (a, b) => a.localeCompare(b, 'ru');
  return { dirs: dirs.sort(byName), files: files.sort((a, b) => byName(a.name, b.name)) };
}

/** Сведения о файле проекта для его карточки или null, если это не обычный файл внутри проекта. */
export function projectFileInfo(project, path) {
  try {
    const { root } = inProject(project, join(path, '..'));
    const st = lstat(path);
    if (!st?.isFile() || !isWithin(realpathSync.native(path), root)) return null;
    return { size: st.size, mtime: st.mtimeMs };
  } catch {
    return null;
  }
}

/** Размер для человека: «812 B», «3.4 KB», «1.2 MB». */
export const fmtSize = (n) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
