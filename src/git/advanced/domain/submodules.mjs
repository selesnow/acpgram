// @ts-check
// Подмодули: статус, обновление, добавление и синхронизация.
import { assertPlainConfig, runGit } from '../../../git.mjs';
import { at, checkHttpsUrl, checkSubmodulePath, trim } from './validation.mjs';

export async function submoduleStatus(cwd, opts = {}) {
  await assertPlainConfig(cwd, opts);
  const out = await runGit(['submodule', 'status'], at(cwd, opts));
  const items = [];
  for (const line of out.split(/\r?\n/).filter(Boolean)) {
    const m = /^([ +\-U])([0-9a-f]+)\s+(.+)$/.exec(line);
    if (!m) continue;
    const described = /^(.*?)\s+\((.*)\)$/.exec(m[3]);
    items.push({ status: m[1], hash: m[2], path: trim(described ? described[1] : m[3]), describe: described ? described[2] : '' });
  }
  return items;
}

export async function submoduleUpdate(cwd, opts = {}) {
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['submodule', 'update', '--init', '--recursive'], at(cwd, opts)));
}


export async function addSubmodule(cwd, url, path, opts = {}) {
  checkHttpsUrl(url);
  checkSubmodulePath(path);
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['submodule', 'add', '--', url, path], { ...at(cwd, opts), timeoutMs: 10 * 60_000 }));
}

export async function syncSubmodules(cwd, opts = {}) {
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['submodule', 'sync', '--recursive'], at(cwd, opts)));
}