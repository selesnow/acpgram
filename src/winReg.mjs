import { spawnSync } from 'node:child_process';

/**
 * Системная программа Windows по полному пути из папки Windows. Имя без пути Windows ищет сначала в текущей папке
 * процесса, а бот и CLI запускают откуда угодно — в том числе из папки проекта, куда пишет агент. Без SystemRoot
 * (не Windows, урезанное окружение) остаётся имя как есть.
 */
export const system32Exe = (name, env = process.env) => (env.SystemRoot ? `${env.SystemRoot}\\System32\\${name}.exe` : name);

/** @param {string[]} args @param {{exe?: string, encoding?: string|null, timeout?: number, spawn?: Function}} [opts] */
export function regQuery(args, { exe = system32Exe('reg'), encoding = 'latin1', timeout, spawn = spawnSync } = {}) {
  const options = { windowsHide: true };
  if (encoding != null) options.encoding = encoding;
  if (timeout != null) options.timeout = timeout;
  return spawn(exe, args, options);
}
