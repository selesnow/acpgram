// @ts-check
// Запуск закреплённого скрипта подписки (этап 5B) без модели. Чистое ядро: процесс, маскирование и всё остальное
// передаётся аргументами, поэтому тесты подменяют spawn. Настоящая сборка зависимостей — в pinnedWire.mjs.
//
// Без оболочки: spawn(program, [entry], {shell: false}) — имя файла не может превратиться в команду.
import { spawn as nodeSpawn } from 'node:child_process';
import { existsSync, lstatSync, realpathSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { killTree } from './acp.mjs';
import { isWithin } from './projects.mjs';

export const MAX_STDOUT_BYTES = 64 * 1024;
export const MAX_STDERR_BYTES = 64 * 1024;
export const DEFAULT_TIMEOUT_MS = 10 * 60_000;

/**
 * Запуск процесса: {code, stdout, stderr, timedOut}. Вывод ограничен по размеру; по таймауту дерево процессов убивается.
 * @param {string} command @param {string[]} args
 * @param {{cwd: string, env: Record<string, string|undefined>, timeoutMs: number, spawn?: typeof nodeSpawn}} o
 * @returns {Promise<{code: number|null, stdout: string, stderr: string, timedOut: boolean, error?: string}>}
 */
export function spawnAsync(command, args, { cwd, env, timeoutMs, spawn = nodeSpawn }) {
  return new Promise((resolveRun) => {
    let proc;
    try {
      proc = spawn(command, args, { cwd, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    } catch (e) {
      resolveRun({ code: null, stdout: '', stderr: '', timedOut: false, error: /** @type {Error} */ (e).message });
      return;
    }
    /** @type {Buffer[]} */
    const out = [];
    /** @type {Buffer[]} */
    const err = [];
    let outSize = 0;
    let errSize = 0;
    let timedOut = false;
    let done = false;
    const take = (/** @type {Buffer[]} */ list, /** @type {Buffer} */ chunk, /** @type {number} */ size, /** @type {number} */ max) => {
      if (size >= max) return size;
      const piece = chunk.subarray(0, max - size);
      list.push(piece);
      return size + piece.length;
    };
    proc.stdout?.on('data', (c) => (outSize = take(out, c, outSize, MAX_STDOUT_BYTES)));
    proc.stderr?.on('data', (c) => (errSize = take(err, c, errSize, MAX_STDERR_BYTES)));
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(proc);
    }, timeoutMs);
    const finish = (/** @type {number|null} */ code, /** @type {string} */ error = '') => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolveRun({ code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'), timedOut, ...(error ? { error } : {}) });
    };
    proc.on('error', (e) => finish(null, e.message));
    proc.on('close', (code) => finish(code));
  });
}

/**
 * Файлы результата: относительные пути из manifest.outputs внутри папки вывода (ссылки наружу отбрасываются).
 * Несуществующие пропускаются: скрипт мог не создать необязательный файл.
 * @param {string} srcDir @param {string[]} outputs
 */
export function outputFiles(srcDir, outputs) {
  /** @type {string[]} */
  const files = [];
  let base;
  try {
    base = realpathSync.native(srcDir);
  } catch {
    return files;
  }
  for (const rel of outputs) {
    const p = resolve(join(srcDir, rel));
    try {
      if (!existsSync(p) || !lstatSync(p).isFile()) continue;
      const real = realpathSync.native(p);
      if (isWithin(real, base)) files.push(real);
    } catch {
      /* файл недоступен: пропускаем */
    }
  }
  return files;
}

/**
 * Удаляет прежние файлы-результаты перед запуском: иначе скрипт, который не смог их создать, «отправил» бы устаревшие
 * (например, оставшиеся от проверочного запуска при закреплении). Только обычные файлы внутри папки вывода.
 * @param {string} srcDir @param {string[]} outputs
 */
export function clearOutputs(srcDir, outputs) {
  for (const p of outputFiles(srcDir, outputs)) {
    try {
      rmSync(p, { force: true });
    } catch {
      /* занят или нет прав: файл останется, outputFiles его снова найдёт — редкий случай */
    }
  }
}

/**
 * @typedef {{
 *   command: string, args: string[], cwd: string, srcDir: string, outputs: string[],
 *   env: Record<string, string|undefined>, timeoutMs?: number,
 *   spawn?: typeof spawnAsync, mask?: (text: string) => string,
 *   clear?: (srcDir: string, outputs: string[]) => void,
 *   wrap?: ((o: {command: string, args: string[], env: Record<string, string|undefined>}) => {command: string, args: string[], env: Record<string, string|undefined>}) | null,
 * }} PinnedRunOptions
 */

/**
 * Выполняет скрипт и собирает результат. Не бросает ошибок: сбой — {status: 'error', error}.
 * @param {PinnedRunOptions} o
 * @returns {Promise<{status: 'ok'|'error', text: string, files: string[], error?: string}>}
 */
export async function runPinned({ command, args, cwd, srcDir, outputs, env, timeoutMs = DEFAULT_TIMEOUT_MS, spawn = spawnAsync, mask = (t) => t, wrap = null, clear = clearOutputs }) {
  let run = { command, args, env };
  clear(srcDir, outputs);
  try {
    if (wrap) run = wrap(run);
  } catch (e) {
    return { status: 'error', text: '', files: [], error: mask(String(/** @type {Error} */ (e).message ?? e)).slice(0, 500) };
  }
  const r = await spawn(run.command, run.args, { cwd, env: run.env, timeoutMs });
  if (r.timedOut) return { status: 'error', text: '', files: [], error: 'timeout' };
  if (r.error) return { status: 'error', text: '', files: [], error: mask(r.error).slice(0, 500) };
  if (r.code !== 0) {
    const tail = r.stderr.trim().split(/\r?\n/).slice(-6).join('\n') || r.stdout.trim().slice(-300);
    return { status: 'error', text: '', files: [], error: mask(`exit ${r.code}${tail ? `: ${tail}` : ''}`).slice(0, 500) };
  }
  return { status: 'ok', text: mask(r.stdout.trim()), files: outputFiles(srcDir, outputs) };
}
