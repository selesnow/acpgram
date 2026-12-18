// @ts-check
// Закреплённые скрипты подписок (этап 5B): проверка манифеста pin.json, копия скрипта в данные бота, сверка хеша.
// Чистая логика: система приходит аргументами (поиск программ, проверка секретов), поэтому тесты не запускают процессы.
//
// Правило безопасности: запускается только копия из DATA_DIR/pinned/<id> и только после сверки sha256. Файл в папке
// проекта или в личной папке пользователя напрямую не выполняется: следующий ход агента подменил бы его.
import { createHash } from 'node:crypto';
import { closeSync, copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { openRegular } from './safeFs.mjs';
import { basename, isAbsolute, join, normalize, sep } from 'node:path';
import { scanFile } from './app/fileScan.mjs';

export const PIN_RUNTIMES = Object.freeze(['node', 'rscript', 'python']);
export const MAX_ENTRY_BYTES = 256 * 1024;
export const MAX_COPY_BYTES = 1024 * 1024;
export const MAX_OUTPUTS = 5;
export const PIN_FAILS_LIMIT = 2; // сбоев скрипта подряд до автоматического открепления

/** Расширения точки входа по среде выполнения. */
const ENTRY_EXT = Object.freeze({ node: ['.mjs', '.js', '.cjs'], rscript: ['.r'], python: ['.py'] });

/** Текст служебного хода «напиши скрипт» (для агента, на английском). */
export const pinNote = (/** @type {number} */ id, /** @type {string} */ dir) =>
  `Write a self-contained script that reproduces the result of the last run without you: save it to ${dir} ` +
  `(subscription ${id}), entry file run.mjs, run.R or run.py, and a manifest pin.json ` +
  '{"runtime": "node|rscript|python", "entry": "<file name>", "outputs": ["<relative file>"]}. ' +
  'Later the bot runs a protected copy of the entry file with that folder as the working directory (its path is also in ACPGRAM_PIN_OUT), ' +
  'so read inputs and write outputs by paths relative to the working directory, not to the script file. ' +
  'The script must print the message for the user to stdout and write files only to the listed outputs (relative paths inside that folder; at most 5). ' +
  'Read all credentials from the environment, never write them into the script. Then run it once to check.';

/** Текст служебного хода для шаблона-кнопки: скрипт воспроизводит запрос шаблона (для агента, на английском). */
export const templatePinNote = (/** @type {number} */ id, /** @type {string} */ dir, /** @type {string} */ request) =>
  `Write a self-contained script that reproduces the result of this request without you: «${request}». Save it to ${dir} ` +
  `(template ${id}), entry file run.mjs, run.R or run.py, and a manifest pin.json ` +
  '{"runtime": "node|rscript|python", "entry": "<file name>", "outputs": ["<relative file>"]}. ' +
  'The script takes no input, prints the message for the user to stdout and writes files only to the listed outputs (relative paths inside that folder; at most 5). ' +
  'Read all credentials from the environment, never write them into the script. Then run it once to check.';

/** Папка копии скрипта в данных бота (по id скрипта). */
export const pinnedDir = (/** @type {string} */ dataDir, /** @type {number} */ id) => join(dataDir, 'pinned', String(id));

/** Хеш файла. */
const sha256Of = (/** @type {Buffer|string} */ b) => createHash('sha256').update(b).digest('hex');

/** Относительный путь без выхода из папки. */
export function safeRelative(/** @type {unknown} */ p) {
  if (typeof p !== 'string' || !p.trim() || /[\0\r\n]/.test(p) || isAbsolute(p) || /^[a-zA-Z]:/.test(p)) return null;
  const norm = normalize(p.trim());
  if (norm === '..' || norm.startsWith(`..${sep}`) || norm === '.' || norm.includes(`${sep}..${sep}`)) return null;
  return norm;
}

/**
 * Какую команду запускать для среды выполнения: программа и аргументы (только имя файла, без оболочки) или null.
 * @param {string} runtime @param {string} entry
 * @param {{find: (name: string) => string|null, execPath?: string, platform?: string}} o
 */
export function runtimeCommand(runtime, entry, { find, execPath = process.execPath, platform = process.platform }) {
  const win = platform === 'win32';
  const first = (/** @type {string[]} */ names) => {
    for (const n of names) {
      const hit = find(n) ?? (win ? find(`${n}.exe`) : null);
      if (hit) return hit;
    }
    return null;
  };
  if (runtime === 'node') return { command: execPath, args: [entry] };
  if (runtime === 'rscript') {
    const cmd = first(['Rscript']);
    return cmd ? { command: cmd, args: [entry] } : null;
  }
  if (runtime === 'python') {
    const cmd = first(win ? ['python', 'python3'] : ['python3', 'python']);
    return cmd ? { command: cmd, args: [entry] } : null;
  }
  return null;
}

/**
 * Проверка папки со скриптом после служебного хода.
 * @param {string} dir папка, куда агент сохранил скрипт
 * @param {{find: (name: string) => string|null, masker?: {names: (text: string) => string[]}|null}} o
 * @returns {{ok: true, manifest: {runtime: string, entry: string, outputs: string[]}} | {ok: false, error: 'noManifest'|'badManifest'|'runtime'|'entry'|'entryBig'|'outputs'|'noRuntime'|'secret', names?: string[]}}
 */
export function validatePin(dir, { find, masker = null }) {
  let raw;
  try {
    raw = JSON.parse(readFileSync(join(dir, 'pin.json'), 'utf8'));
  } catch (e) {
    return { ok: false, error: /** @type {any} */ (e)?.code === 'ENOENT' ? 'noManifest' : 'badManifest' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'badManifest' };
  const runtime = String(raw.runtime ?? '').toLowerCase();
  if (!PIN_RUNTIMES.includes(runtime)) return { ok: false, error: 'runtime' };
  const entry = raw.entry;
  if (typeof entry !== 'string' || !entry || entry !== basename(entry) || /[\\/\0]/.test(entry) || entry.includes('..')) return { ok: false, error: 'entry' };
  const ext = entry.slice(entry.lastIndexOf('.')).toLowerCase();
  if (!ENTRY_EXT[/** @type {'node'|'rscript'|'python'} */ (runtime)].includes(ext)) return { ok: false, error: 'entry' };
  const file = join(dir, entry);
  let opened;
  try {
    opened = openRegular(file); // ссылку не принимаем: она могла бы вести за пределы папки
  } catch {
    return { ok: false, error: 'entry' };
  }
  try {
    if (opened.stat.size > MAX_ENTRY_BYTES) return { ok: false, error: 'entryBig' };
    const outputsIn = raw.outputs ?? [];
    if (!Array.isArray(outputsIn) || outputsIn.length > MAX_OUTPUTS) return { ok: false, error: 'outputs' };
    const outputs = outputsIn.map(safeRelative);
    if (outputs.some((o) => o === null)) return { ok: false, error: 'outputs' };
    if (!runtimeCommand(runtime, entry, { find })) return { ok: false, error: 'noRuntime' };
    if (masker) {
      const found = scanFile(readFileSync(opened.fd), entry, masker);
      if (found.found.length) return { ok: false, error: 'secret', names: found.found };
    }
    return { ok: true, manifest: { runtime, entry, outputs: /** @type {string[]} */ (outputs) } };
  } finally {
    closeSync(opened.fd);
  }
}

/**
 * Копия скрипта в данные бота: entry и файлы рядом с ним (обычные, без вложенных папок, ≤ 1 МБ суммарно).
 * Прежняя копия заменяется. Возвращает sha256 копии entry.
 * @returns {{ok: true, sha256: string} | {ok: false, error: 'copyBig'|'copyFail'}}
 */
export function installPin(/** @type {string} */ srcDir, /** @type {string} */ destDir, /** @type {string} */ entry) {
  try {
    const files = readdirSync(srcDir, { withFileTypes: true }).filter((e) => e.isFile() && !lstatSync(join(srcDir, e.name)).isSymbolicLink());
    const total = files.reduce((n, f) => n + statSync(join(srcDir, f.name)).size, 0);
    if (total > MAX_COPY_BYTES) return { ok: false, error: 'copyBig' };
    rmSync(destDir, { recursive: true, force: true });
    mkdirSync(destDir, { recursive: true });
    for (const f of files) copyFileSync(join(srcDir, f.name), join(destDir, f.name));
    return { ok: true, sha256: sha256Of(readFileSync(join(destDir, entry))) };
  } catch {
    return { ok: false, error: 'copyFail' };
  }
}

/**
 * Можно ли запускать копию: файл на месте и хеш совпадает с записанным при закреплении.
 * @param {{entry: string, sha256: string}} pin @param {string} destDir
 */
export function verifyPin(pin, destDir) {
  let opened;
  try {
    opened = openRegular(join(destDir, pin.entry));
  } catch {
    return { ok: false, reason: 'missing' };
  }
  try {
    return sha256Of(readFileSync(opened.fd)) === pin.sha256 ? { ok: true } : { ok: false, reason: 'hash' };
  } catch {
    return { ok: false, reason: 'missing' };
  } finally {
    closeSync(opened.fd);
  }
}

/** Удаляет копию скрипта. */
export function removePinnedCopy(/** @type {string} */ destDir) {
  rmSync(destDir, { recursive: true, force: true });
}

/** Что делать после сбоя скрипта: число сбоев подряд и нужно ли открепить. */
export const pinFailureOutcome = (/** @type {number} */ failures) => ({ failures: failures + 1, unpin: failures + 1 >= PIN_FAILS_LIMIT });
