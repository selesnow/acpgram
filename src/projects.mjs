// Выбор проекта (рабочей папки агента): пути, список подпапок, поиск.
// Режимы:
// - PROJECTS_ROOT задан (командный сервер): проект — только папка внутри корня пользователя, выход за него запрещён.
//   Корень сотрудника задаётся в его карточке (users.root_mode): весь корень (shared), личная папка <корень>/<Telegram ID>
//   (id) или своя папка внутри корня на любой глубине (custom); без настройки — по общей USER_WORKSPACES (1 — id,
//   иначе shared). Администратор всегда видит весь корень;
// - PROJECTS_ROOT не задан (личная установка): проект — любая существующая папка, по умолчанию домашняя.
import { mkdirSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DEFAULT_LANG, t } from './i18n.mjs';
import { logError } from './log.mjs';

/**
 * Корень проектов (PROJECTS_ROOT, необязательная): реальный путь к существующей папке или null, если не задан.
 * Бросает понятную ошибку, если переменная задана, но папки нет.
 */
export function resolveRoot(value = process.env.PROJECTS_ROOT) {
  if (!value?.trim()) return null;
  let real;
  try {
    real = realpathSync.native(expandHome(value.trim()));
  } catch {
    throw new Error(`PROJECTS_ROOT: папка не найдена: ${value}`);
  }
  if (!statSync(real).isDirectory()) throw new Error(`PROJECTS_ROOT: это не папка: ${value}`);
  return real;
}

/** «~», «~/x», «~\x» → домашняя папка пользователя, от имени которого запущен бот. */
export function expandHome(p) {
  if (p === '~') return homedir();
  if (/^~[\\/]/.test(p)) return join(homedir(), p.slice(2));
  return p;
}

/** Домашняя папка (реальный путь). */
export const HOME = (() => {
  try {
    return realpathSync.native(homedir());
  } catch {
    return homedir();
  }
})();

/** Корень проектов или null (режим без корня). */
export const ROOT = (() => {
  try {
    return resolveRoot();
  } catch (e) {
    logError(e.message);
    process.exit(1);
  }
})();

/**
 * Личные пространства (USER_WORKSPACES=1): корень каждого сотрудника — его папка внутри корня проектов.
 * Без PROJECTS_ROOT режим невозможен (папкам негде лежать) — бот не запускается.
 */
export const USER_WORKSPACES = (() => {
  if (process.env.USER_WORKSPACES?.trim() !== '1') return false;
  if (!ROOT) {
    logError('USER_WORKSPACES=1: задайте PROJECTS_ROOT — в этой папке создаются личные папки сотрудников');
    process.exit(1);
  }
  return true;
})();

/** Режимы папки сотрудника: shared — весь корень, id — <корень>/<Telegram ID>, custom — своя папка внутри корня. */
export const ROOT_MODES = Object.freeze(['shared', 'id', 'custom']);

/**
 * Относительный путь своей папки сотрудника → сегменты или null. Не подходят: абсолютные и «~»-пути, «..», «.», имена,
 * не прошедшие folderName (служебные, скрытые, с запрещёнными символами). Разделители «/» и «\» равнозначны,
 * повторные разделители схлопываются («a//b» → a, b).
 */
export function customSegments(rel) {
  if (typeof rel !== 'string') return null;
  const text = rel.trim();
  if (!text || isAbsolute(text) || /^[a-z]:/i.test(text) || /^[\\/]/.test(text)) return null;
  const parts = text.split(/[\\/]+/).filter(Boolean);
  if (!parts.length || parts.some((x) => x === '..' || x === '.' || x === '~')) return null;
  return parts.every((x) => folderName(x) === x) ? parts : null;
}

/** Режим папки сотрудника с учётом общей настройки: настройка сотрудника, иначе USER_WORKSPACES. */
export const rootModeOf = (pref, personal = USER_WORKSPACES) => (ROOT_MODES.includes(pref?.mode) ? pref.mode : personal ? 'id' : 'shared');

/** Настройка папки из строки сотрудника (users): {mode, path} или null, если своей настройки нет. */
export const prefOfUser = (u) => (u?.root_mode ? { mode: u.root_mode, path: u.root_path ?? null } : null);

/**
 * Корень сотрудника как путь от корня проектов («» — весь корень, «123», «team/anna») без создания папок;
 * null — настройка custom повреждена (доступ закрыт).
 */
export function rootRel(userId, pref = null, personal = USER_WORKSPACES) {
  const mode = rootModeOf(pref, personal);
  if (mode === 'shared') return '';
  if (mode === 'id') return String(userId);
  return customSegments(pref?.path)?.join('/') ?? null;
}

/**
 * Корень пользователя: внутри него он выбирает проекты. Администратору и в режиме shared — общий корень (null в режиме
 * без корня). Режим id — папка <корень>/<id>, создаётся при первом обращении; custom — своя папка (pref.path от корня),
 * её выбирает администратор, сама она не создаётся. Режим сотрудника — pref.mode, иначе общая настройка USER_WORKSPACES.
 * Путь не разрешается через ссылки намеренно: если на месте папки окажется ссылка наружу (её мог создать сам агент),
 * ни одна проверка insideRoot с таким корнем не пройдёт — доступ закрывается, а не расширяется. Битая настройка custom
 * тоже закрывает доступ (корень — несуществующая папка), а не открывает общий корень.
 * @param {number} userId Telegram ID
 * @param {{admin?: boolean, root?: string|null, personal?: boolean, pref?: {mode?: string|null, path?: string|null}|null}} [o]
 */
export function userRoot(userId, { admin = false, root = ROOT, personal = USER_WORKSPACES, pref = null } = {}) {
  if (!root || admin) return root;
  const mode = rootModeOf(pref, personal);
  if (mode === 'shared') return root;
  if (mode === 'custom') {
    const parts = customSegments(pref?.path);
    return parts ? join(root, ...parts) : join(root, '<invalid>');
  }
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error(`userRoot: некорректный id пользователя: ${userId}`);
  const dir = join(root, String(userId));
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    /* папку создать нельзя (на её месте файл, нет прав): проверки путей не пройдут, проект выбрать не удастся */
  }
  return dir;
}

/** Корень — папка сотрудника (личная или своя), а не общий корень проектов. */
export const isPersonalRoot = (root, base = ROOT) => Boolean(base && root && !samePath(root, base));

// служебные и тяжёлые папки в навигации и поиске не показываем
const EXCLUDE = new Set(['node_modules', 'renv', '.git', '__pycache__', '$recycle.bin', 'system volume information', '.venv', 'venv', 'packrat', 'site-packages']);

const lc = (s) => s.toLowerCase(); // для поиска и фильтров по имени: регистр не важен на любой ОС

/** Регистр в путях не важен на Windows и macOS (файловые системы по умолчанию), важен на Linux. */
export const CASE_INSENSITIVE_FS = process.platform === 'win32' || process.platform === 'darwin';
const norm = (p) => (CASE_INSENSITIVE_FS ? p.toLowerCase() : p);

/** Один и тот же путь с учётом правил регистра текущей ОС. */
export const samePath = (a, b) => norm(a) === norm(b);

/** Ключ пути для словарей с учётом правил регистра текущей ОС (как samePath). */
export const pathKey = (p) => norm(String(p));

/** Лежит ли путь `p` внутри `root` или совпадает с ним (оба пути уже реальные). */
export function isWithin(p, root) {
  const r = norm(p);
  const base = norm(root);
  return r === base || r.startsWith(base.endsWith(sep) ? base : base + sep);
}

/**
 * Возвращает реальный путь, если он существует, является папкой и (при заданном корне) лежит внутри него
 * после разрешения «..» и ссылок, иначе null. С корнем — защита от выхода за пределы корня проектов;
 * без корня (root = null) подходит любая существующая папка.
 */
export function insideRoot(p, root = ROOT) {
  if (typeof p !== 'string' || !p) return null;
  let real;
  try {
    real = realpathSync.native(p);
    if (!statSync(real).isDirectory()) return null;
  } catch {
    return null;
  }
  return !root || isWithin(real, root) ? real : null;
}

/**
 * Подпись корня-папки сотрудника: «Моё пространство»; у своей папки с понятным именем — «Моё пространство (имя)».
 * Папка по Telegram ID (только цифры прямо в корне проектов) имени не получает; своя папка «2024/2025» — получает.
 */
export function myRootLabel(root, lang = DEFAULT_LANG, base = ROOT) {
  const name = basename(root);
  const byId = /^\d+$/.test(name) && Boolean(base) && samePath(dirname(root), base);
  return byId ? t('proj.myRoot', lang) : `${t('proj.myRoot', lang)} (${name})`;
}

/**
 * Человекочитаемый путь. С корнем — относительно корня; без корня — полный путь, домашняя папка сокращается до «~».
 * personal — корень является личным пространством сотрудника: вместо пути на сервере показывается «Моё пространство».
 */
export function display(p, root = ROOT, home = HOME, lang = DEFAULT_LANG, personal = false) {
  if (root) return samePath(p, root) ? (personal ? myRootLabel(root, lang) : t('proj.root', lang, { root })) : relative(root, p);
  if (samePath(p, home)) return '~';
  return isWithin(p, home) ? `~${sep}${relative(home, p)}` : p;
}

/** Путь проекта для пользователя на его языке, относительно его корня (state.rootOf); без корня — общий. */
export const showPath = (p, lang = DEFAULT_LANG, root = ROOT) => display(p, root, HOME, lang, isPersonalRoot(root));

/**
 * Список недавних проектов после смены проекта prev → next: прежний проект — в начало, новый (текущий) из списка
 * убирается, повторы (с учётом регистра по правилам ОС) схлопываются, не больше limit.
 */
export function pushRecent(list, prev, next, limit = 6) {
  const out = [];
  for (const p of [prev, ...list]) {
    if (typeof p !== 'string' || !p || samePath(p, next) || out.some((q) => samePath(q, p))) continue;
    out.push(p);
  }
  return out.slice(0, limit);
}

/** Можно ли подняться из папки выше: с корнем — пока не дошли до корня, без корня — до корня диска. */
export const canGoUp = (dir, root = ROOT) => (root ? !samePath(dir, root) : dirname(dir) !== dir);

/** С какой папки начинать навигацию в /project: с родителя текущего проекта (или с корня). */
export const navStart = (project, root = ROOT) => (root && samePath(project, root) ? root : canGoUp(project, root) ? dirname(project) : project);

/** Подпапки (имена). Ссылки и junction не показываем — по ним можно выйти за пределы корня. */
export function listDirs(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.isSymbolicLink() && !d.name.startsWith('.') && !EXCLUDE.has(lc(d.name)))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b, 'ru'));
  } catch {
    return [];
  }
}

/**
 * Пытается трактовать запрос как путь: абсолютный, «~/…» или относительный — от корня, а без корня от домашней папки.
 */
export function resolveAsPath(query, root = ROOT, home = HOME) {
  const q = expandHome(query.trim().replace(/^["']|["']$/g, ''));
  return insideRoot(isAbsolute(q) ? q : resolve(root ?? home, q), root);
}

/** Наибольшая длина имени новой папки проекта. */
export const FOLDER_NAME_MAX = 64;

/**
 * Имя новой папки проекта из текста пользователя: без путей, управляющих и запрещённых в Windows символов,
 * зарезервированных и служебных имён, не скрытое. Подходит — возвращает имя (пробелы по краям убраны), иначе null.
 */
export function folderName(input) {
  const name = String(input ?? '').trim().replace(/\s+/g, ' ');
  if (!name || [...name].length > FOLDER_NAME_MAX) return null;
  // eslint-disable-next-line no-control-regex -- управляющие символы в имени папки недопустимы
  if (/[\u0000-\u001f<>:"/\\|?*]/.test(name)) return null;
  if (name.startsWith('.') || /[. ]$/.test(name)) return null;
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(name)) return null;
  return EXCLUDE.has(lc(name)) ? null : name;
}

/**
 * Создаёт папку проекта `name` в папке `parent` (обе проверяются: parent — внутри корня, name — folderName).
 * Уже есть — не ошибка. Возвращает настоящий путь папки или null, если имя или место не подходят.
 */
export function createDir(parent, name, root = ROOT) {
  const base = insideRoot(parent, root);
  const safe = folderName(name);
  if (!base || !safe) return null;
  const dir = join(base, safe);
  try {
    mkdirSync(dir);
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  return insideRoot(dir, root);
}

const YIELD_EVERY = 200; // через столько просмотренных папок поиск уступает циклу событий

/**
 * Поиск папок по частям названия (все слова должны встретиться в относительном пути). Обход большого дерева (до
 * maxVisited папок) занимает секунды, поэтому поиск регулярно уступает циклу событий: черновики и запросы других
 * пользователей на это время не замирают.
 * @returns {Promise<{results: string[], truncated: boolean}>}
 */
export async function findDirs(query, { maxDepth = 6, limit = 20, maxVisited = 30000, base = ROOT ?? HOME } = {}) {
  const tokens = lc(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) return { results: [], truncated: false };
  const found = [];
  let visited = 0;
  let sinceYield = 0;
  let queue = [{ dir: base, depth: 0 }];
  while (queue.length && visited < maxVisited) {
    const next = [];
    for (const { dir, depth } of queue) {
      if (depth >= maxDepth) continue;
      if (visited >= maxVisited) break;
      if (sinceYield >= YIELD_EVERY) {
        sinceYield = 0;
        await new Promise((r) => setImmediate(r));
      }
      for (const name of listDirs(dir)) {
        sinceYield++;
        visited++;
        const full = join(dir, name);
        const rel = lc(relative(base, full));
        if (tokens.every((t) => rel.includes(t))) {
          const leaf = lc(basename(full));
          const score = leaf === lc(query.trim()) ? 0 : tokens.every((t) => leaf.includes(t)) ? 1 : 2;
          found.push({ full, score, depth: depth + 1 });
        }
        next.push({ dir: full, depth: depth + 1 });
      }
    }
    queue = next;
  }
  found.sort((a, b) => a.score - b.score || a.depth - b.depth || a.full.localeCompare(b.full, 'ru'));
  return { results: found.slice(0, limit).map((f) => f.full), truncated: found.length > limit || visited >= maxVisited };
}
