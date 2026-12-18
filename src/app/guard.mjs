// @ts-check
// Git-страж проекта приложения. Ход пользователя приложения не должен менять само приложение (AGENTS.md, навыки,
// библиотеки): движки умеют ограничить запись не все, а скрипт (`Rscript`, `python`) пишет мимо любых правил.
// Поэтому до и после хода бот сравнивает состояние проекта и откатывает всё, что изменилось вне папок writable.
//
// Откат идёт к состоянию ДО хода, а не к HEAD: незакоммиченные правки разработчика, сделанные до хода, сохраняются.
// Ничего не пропадает молча: перед откатом изменённое содержимое копируется в карантин (data/app-guard/…) прямо с диска,
// путь сообщается администратору. Правка разработчика ровно во время хода тоже попадёт в карантин, а не потеряется.
//
// Страж защищает от ошибок агента и от типовых обходов через состояние самого git: подмена .git/config, .git/info/exclude,
// .git/info/attributes и хуков (возвращаются к прежнему), флаги индекса assume-unchanged / skip-worktree (снимаются),
// новые игнорируемые файлы вне writable (удаляются). Правки неотслеживаемых файлов разработчика, лежавших до хода,
// только сообщаются администратору (их содержимое страж не хранит).
// Не охватывает: что агент делает вне проекта (песочница / права ОС), фоновые процессы, пережившие ход, файлы
// и каталоги больше лимитов (они не попадут в карантин, но откат выполняется).
import { createHash } from 'node:crypto';
import { closeSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DATA_DIR } from '../app.mjs';
import { FileSafetyError, openRegular } from '../safeFs.mjs';
import { GitError, assertPlainConfig, gitEnv, runGit } from '../git.mjs';

const TIMEOUT_MS = 60_000;
const MAX_QUARANTINE_BYTES = 5 * 1024 * 1024;
const MAX_QUARANTINE_FILES = 200;
const MAX_STATE_BYTES = 64 * 1024;
const MAX_HASHED = 3000;
const MAX_HASH_BYTES = 1024 * 1024;
const MAX_REPORTED = 20;
const IDENTITY = { name: 'AcpGram guard', email: 'guard@acpgram.invalid' };
/** Служебные файлы .git, подмена которых меняет поведение git у разработчика (хуки — отдельно, по каталогу hooks). */
const GIT_STATE_FILES = ['config', 'info/exclude', 'info/attributes'];

/** Путь p (от папки приложения, с «/») лежит вне папок writable — то есть защищён. */
export function isProtectedPath(p, writable = []) {
  const norm = String(p).replaceAll('\\', '/').replace(/^\.\//, '');
  return !writable.some((w) => norm === w.replace(/\/$/, '') || norm.startsWith(w));
}

/**
 * Разбор `git diff --name-status -z --no-renames`: статус и путь через NUL.
 * @returns {{status: string, path: string}[]}
 */
export function parseNameStatusZ(text) {
  const t = String(text ?? '').split('\0');
  /** @type {{status: string, path: string}[]} */
  const out = [];
  for (let i = 0; i + 1 < t.length; i += 2) {
    if (t[i]) out.push({ status: t[i][0], path: t[i + 1] });
  }
  return out;
}

/** Список файлов из вывода `-z` (разделитель NUL). */
export const parseListZ = (text) => String(text ?? '').split('\0').filter(Boolean);

/**
 * Путь внутри проекта: отката и удаления вне проекта быть не может (имя пришло от git, но проверяем всё равно).
 * @returns {string|null} абсолютный путь или null
 */
function safeInside(project, rel) {
  const clean = String(rel ?? '').replace(/\/$/, '');
  if (!clean || isAbsolute(clean) || clean.split(/[\\/]/).includes('..')) return null;
  const full = resolve(project, clean);
  const back = relative(project, full);
  return back && !back.startsWith('..') && !isAbsolute(back) ? full : null;
}

/**
 * Коммит-снимок рабочего дерева (отслеживаемые файлы) или пусто, если изменений нет. Индекс обновляется заранее: после
 * отката (git restore) записи индекса «устаревшие», и stash create без обновления отвечает кодом 1 и пустым выводом.
 * Код 1 допустим и по другим причинам (нечего сохранять), поэтому ошибкой считаются только прочие коды.
 */
async function snapshotTree(run, opts) {
  await run(['update-index', '-q', '--refresh'], { ...opts, okCodes: [0, 1] });
  return (await run(['stash', 'create'], { ...opts, okCodes: [0, 1] })).trim();
}

const gitOpts = (project) => ({ cwd: project, env: gitEnv({ identity: IDENTITY }), timeoutMs: TIMEOUT_MS });

/** Файлы в индексе с флагами assume-unchanged / skip-worktree: git не замечает их правок, и страж тоже не увидел бы. */
async function flaggedPaths(run, opts) {
  const out = await run(['ls-files', '-v', '-z', '--', '.'], opts);
  return new Set(parseListZ(out).filter((r) => /^[a-zS] /.test(r)).map((r) => r.slice(2)));
}

/** Игнорируемые (.gitignore, .git/info/exclude) объекты проекта: каталоги — с «/» на конце, как их печатает git. */
async function ignoredEntries(run, opts) {
  const out = await run(['status', '--porcelain=v1', '-z', '--ignored=traditional', '--', '.'], opts);
  return new Set(parseListZ(out).filter((r) => r.startsWith('!! ')).map((r) => r.slice(3)));
}

/**
 * Служебное состояние .git, подмена которого опасна: имя → содержимое (null — файла нет, undefined — не читается или
 * слишком большой: такой файл не сравнивается). Читается как latin1, чтобы вернуть байты без искажений.
 * @returns {Map<string, string|null|undefined>}
 */
function readGitState(gitDir) {
  /** @type {Map<string, string|null|undefined>} */
  const state = new Map();
  const read = (name) => {
    const p = join(gitDir, ...name.split('/'));
    let opened;
    try {
      opened = openRegular(p);
    } catch (e) {
      return e instanceof FileSafetyError ? undefined : null;
    }
    try {
      if (opened.stat.size > MAX_STATE_BYTES) return undefined;
      return readFileSync(opened.fd, 'latin1');
    } catch {
      return null;
    } finally {
      closeSync(opened.fd);
    }
  };
  for (const name of GIT_STATE_FILES) state.set(name, read(name));
  try {
    for (const f of readdirSync(join(gitDir, 'hooks'))) if (!f.endsWith('.sample')) state.set(`hooks/${f}`, read(`hooks/${f}`));
  } catch {
    /* каталога hooks нет */
  }
  return state;
}

/** Возвращает служебное состояние .git к прежнему. @returns {string[]} что было изменено (имена от .git) */
function restoreGitState(gitDir, before) {
  const now = readGitState(gitDir);
  const touched = [];
  for (const name of new Set([...before.keys(), ...now.keys()])) {
    const was = before.has(name) ? before.get(name) : null; // новый хук: раньше его не было
    const is = now.has(name) ? now.get(name) : null;
    if (was === undefined || is === undefined || was === is) continue;
    const p = join(gitDir, ...name.split('/'));
    try {
      if (was === null) rmSync(p, { force: true });
      else {
        mkdirSync(dirname(p), { recursive: true });
        writeFileSync(p, was, 'latin1');
      }
      touched.push(`.git/${name}`);
    } catch {
      /* вернуть не удалось — об этом скажет assertPlainConfig или следующая проверка */
    }
  }
  return touched;
}

/** Хэши неотслеживаемых файлов (малых и не слишком многих): по ним замечаются правки после хода. */
function hashFiles(project, files) {
  /** @type {Map<string, string>} */
  const map = new Map();
  for (const rel of files) {
    if (map.size >= MAX_HASHED) break;
    const full = safeInside(project, rel);
    if (!full) continue;
    let opened;
    try {
      opened = openRegular(full);
      if (opened.stat.size <= MAX_HASH_BYTES) map.set(rel, createHash('sha1').update(readFileSync(opened.fd)).digest('hex'));
    } catch {
      /* пропал, ссылка или не читается — не сравниваем */
    } finally {
      if (opened) closeSync(opened.fd);
    }
  }
  return map;
}

/**
 * Состояние проекта перед ходом.
 * @param {string} project папка приложения
 * @param {{run?: typeof runGit, writable?: string[]}} [o]
 * @returns {Promise<BeginResult>}
 *
 * @typedef {{
 *   ok: true, project: string, pre: string, head: string, gitDir: string, gitState: Map<string, string|null|undefined>,
 *   flagged: Set<string>, untracked: Set<string>, ignored: Set<string>, hashes: Map<string, string>,
 * }} GuardSnapshot
 * @typedef {GuardSnapshot | {ok: false, reason: string, tampered?: boolean}} BeginResult
 */
export async function beginGuard(project, { run = runGit, writable = [] } = {}) {
  const opts = gitOpts(project);
  try {
    // репозиторий: проект без git или без коммитов защитить нельзя
    const head = (await run(['rev-parse', '--verify', 'HEAD'], opts)).trim();
    await assertPlainConfig(project, { env: opts.env, timeoutMs: TIMEOUT_MS });
    const gitDir = (await run(['rev-parse', '--absolute-git-dir'], opts)).trim();
    const flagged = await flaggedPaths(run, opts);
    // «stash create» собирает коммит из рабочего дерева (отслеживаемые файлы) и не трогает ни дерево, ни ссылки;
    // пусто — изменений нет, состояние равно HEAD
    const stash = await snapshotTree(run, opts);
    const untracked = new Set(parseListZ(await run(['ls-files', '--others', '--exclude-standard', '-z', '--', '.'], opts)));
    const ignored = await ignoredEntries(run, opts);
    const hashes = hashFiles(project, [...untracked].filter((p) => isProtectedPath(p, writable)));
    return { ok: true, project, pre: stash || head, head, gitDir, gitState: readGitState(gitDir), flagged, untracked, ignored, hashes };
  } catch (e) {
    const err = /** @type {Error & {keys?: string[]}} */ (e);
    return { ok: false, reason: err.message, tampered: Array.isArray(err.keys) };
  }
}

/**
 * @typedef {{
 *   ok: boolean, reason?: string, tampered?: boolean, headMoved?: boolean,
 *   restored: {status: string, path: string}[], removed: string[], skipped: string[], quarantine: string|null,
 *   gitRestored: string[], flagsCleared: string[], ignoredRemoved: string[], modifiedUntracked: string[], notSaved: string[],
 * }} GuardReport
 */

/** Сколько файлов и байт в каталоге (с ранним выходом): чтобы не копировать в карантин огромные каталоги. */
function dirStats(dir, acc = { files: 0, bytes: 0 }) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (acc.files > MAX_QUARANTINE_FILES || acc.bytes > MAX_QUARANTINE_BYTES) return acc;
    const p = join(dir, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) dirStats(p, acc);
    else {
      acc.files++;
      acc.bytes += statSync(p).size;
    }
  }
  return acc;
}

/** Копирует файл или небольшой каталог в карантин (до отката) прямо с диска. @returns {boolean} скопировано ли */
function quarantineEntry(dir, project, rel) {
  const src = safeInside(project, rel);
  if (!src) return false;
  try {
    const st = lstatSync(src);
    const dest = join(dir, ...rel.replace(/\/$/, '').split('/'));
    if (st.isFile()) {
      if (st.size > MAX_QUARANTINE_BYTES) return false;
    } else if (st.isDirectory()) {
      const s = dirStats(src);
      if (s.files > MAX_QUARANTINE_FILES || s.bytes > MAX_QUARANTINE_BYTES) return false;
    } else return false;
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(src, dest, { recursive: true, dereference: false });
    return true;
  } catch {
    return false;
  }
}

/** Убирает пустые папки от файла вверх до корня проекта (после удаления лишнего файла). */
function pruneEmpty(project, file) {
  let dir = dirname(file);
  while (dir !== project && dir.startsWith(project + sep)) {
    try {
      if (readdirSync(dir).length) return;
      rmdirSync(dir);
    } catch {
      return;
    }
    dir = dirname(dir);
  }
}

/** Удаляет файл, ссылку или каталог внутри проекта (ссылки не разыменовываются). */
function removeEntry(project, rel) {
  const full = safeInside(project, rel);
  if (!full) return false;
  try {
    if (!existsSync(full) && !lstatSync(full, { throwIfNoEntry: false })) return true;
    rmSync(full, { recursive: true, force: true });
    pruneEmpty(project, full);
    return true;
  } catch {
    return false;
  }
}

/**
 * Проверка после хода: всё, что изменилось вне writable, откатывается. Изменённое содержимое копируется в карантин.
 * @param {BeginResult} before результат beginGuard
 * @param {{writable?: string[], tag?: string, run?: typeof runGit, quarantineRoot?: string, now?: number}} [o]
 * @returns {Promise<GuardReport>}
 */
export async function finishGuard(before, { writable = [], tag = 'turn', run = runGit, quarantineRoot = join(DATA_DIR, 'app-guard'), now = Date.now() } = {}) {
  /** @type {GuardReport} */
  const report = { ok: true, restored: [], removed: [], skipped: [], quarantine: null, gitRestored: [], flagsCleared: [], ignoredRemoved: [], modifiedUntracked: [], notSaved: [] };
  if (!before.ok) {
    const off = /** @type {{reason: string, tampered?: boolean}} */ (before);
    return { ...report, ok: false, reason: off.reason, tampered: off.tampered };
  }
  const snap = /** @type {GuardSnapshot} */ (before);
  const { project, pre } = snap;
  const opts = gitOpts(project);
  try {
    // 0. служебное состояние .git (настройки, исключения, хуки) возвращается к прежнему до любых команд git
    report.gitRestored = restoreGitState(snap.gitDir, snap.gitState);
    // репозиторий могли испортить во время хода (настройки, запускающие программы): дальше с ним не работаем
    await assertPlainConfig(project, { env: opts.env, timeoutMs: TIMEOUT_MS });
    const head = (await run(['rev-parse', '--verify', 'HEAD'], opts)).trim();
    report.headMoved = head !== snap.head;
    // 1. флаги, прячущие файлы от git, снимаются: иначе правки этих файлов остались бы незамеченными
    const newFlags = [...(await flaggedPaths(run, opts))].filter((p) => !snap.flagged.has(p));
    if (newFlags.length) {
      // двумя командами: git 2.47 в одной команде снимает только один из флагов
      await run(['update-index', '-q', '--no-skip-worktree', '--', ...newFlags], { ...opts, okCodes: [0, 1] });
      await run(['update-index', '-q', '--no-assume-unchanged', '--', ...newFlags], { ...opts, okCodes: [0, 1] });
      report.flagsCleared = newFlags;
    }
    const post = (await snapshotTree(run, opts)) || head;

    // 2. изменённые, удалённые и добавленные в индекс отслеживаемые файлы вне writable
    const changed = parseNameStatusZ(await run(['diff', '--no-renames', '--name-status', '-z', '--relative', pre, post, '--', '.'], opts)).filter((c) => isProtectedPath(c.path, writable));
    // 3. новые неотслеживаемые файлы вне writable и новые игнорируемые объекты вне writable
    const fresh = parseListZ(await run(['ls-files', '--others', '--exclude-standard', '-z', '--', '.'], opts)).filter((p) => !snap.untracked.has(p) && isProtectedPath(p, writable));
    const freshIgnored = [...(await ignoredEntries(run, opts))].filter((p) => !snap.ignored.has(p) && isProtectedPath(p, writable));
    // 4. правки неотслеживаемых файлов, которые были до хода (разработчика): только сообщаем
    for (const [rel, h] of snap.hashes) {
      const now1 = hashFiles(project, [rel]).get(rel);
      if (now1 !== h) report.modifiedUntracked.push(rel);
    }
    if (!changed.length && !fresh.length && !freshIgnored.length) return report;

    const dir = join(quarantineRoot, `${new Date(now).toISOString().replace(/[:.]/g, '-')}-${tag}`);
    let saved = false;
    // карантин: что лежало на диске ПОСЛЕ хода (откат это затрёт); удалённые файлы копировать нечего
    for (const rel of [...changed.filter((c) => c.status !== 'D').map((c) => c.path), ...fresh, ...freshIgnored]) {
      if (quarantineEntry(dir, project, rel)) saved = true;
      else report.notSaved.push(rel);
    }
    report.quarantine = saved ? dir : null;

    // откат отслеживаемых: рабочее дерево к состоянию до хода (индекс не трогаем); добавленные в индекс — убираем из него
    const toRestore = changed.filter((c) => c.status !== 'A').map((c) => c.path);
    const added = changed.filter((c) => c.status === 'A').map((c) => c.path);
    if (toRestore.length) await run(['restore', `--source=${pre}`, '--worktree', '--', ...toRestore], opts);
    if (added.length) await run(['rm', '-f', '--cached', '--quiet', '--', ...added], opts);
    for (const c of changed) if (c.status !== 'A') report.restored.push(c);
    for (const p of [...added, ...fresh]) (removeEntry(project, p) ? report.removed : report.skipped).push(p);
    for (const p of freshIgnored) (removeEntry(project, p) ? report.ignoredRemoved : report.skipped).push(p);
    return report;
  } catch (e) {
    const err = /** @type {Error & {keys?: string[]}} */ (e);
    return { ...report, ok: false, reason: err instanceof GitError || err.message ? err.message : String(e), tampered: Array.isArray(err.keys) };
  }
}

/** Кратко о том, что откатил страж: для уведомления администратора (до MAX_REPORTED строк). */
export function reportLines(report) {
  const names = [
    ...report.restored.map((r) => `${r.status} ${r.path}`),
    ...report.removed.map((p) => `+ ${p}`),
    ...report.ignoredRemoved.map((p) => `ignored: ${p}`),
    ...report.gitRestored.map((p) => `git: ${p}`),
    ...report.flagsCleared.map((p) => `flag: ${p}`),
    ...report.modifiedUntracked.map((p) => `untracked changed: ${p}`),
  ];
  const shown = names.slice(0, MAX_REPORTED);
  return [...shown, ...(names.length > shown.length ? [`… +${names.length - shown.length}`] : [])];
}

/** Страж что-то откатил (пользователю сообщается об этом). */
export const guardActed = (/** @type {GuardReport} */ r) => r.restored.length + r.removed.length + r.gitRestored.length + r.flagsCleared.length + r.ignoredRemoved.length > 0;

/** Есть что сообщить администратору: откат, правка неотслеживаемых файлов разработчика или сдвиг HEAD. */
export const guardNotable = (/** @type {GuardReport} */ r) => guardActed(r) || r.modifiedUntracked.length > 0 || Boolean(r.headMoved);
