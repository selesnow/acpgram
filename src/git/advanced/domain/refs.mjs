// @ts-check
// Remote по умолчанию и remote ветки: origin, branch.<name>.remote, remote.pushDefault.
import { runGit } from '../../../git.mjs';
import { at, configValue, trim } from './validation.mjs';

/** Remote по умолчанию: origin, если он есть, иначе первый настроенный (или origin для понятной ошибки git). */
async function defaultRemote(cwd, opts) {
  const list = (await runGit(['remote'], at(cwd, opts))).split(/\r?\n/).map(trim).filter(Boolean);
  return list.includes('origin') ? 'origin' : (list[0] ?? 'origin');
}

/** Remote ветки: branch.<name>.remote, иначе — remote по умолчанию. */
export async function branchRemote(cwd, name, opts = {}) {
  const remote = await configValue(cwd, `branch.${name}.remote`, opts);
  return remote && remote !== '.' ? remote : defaultRemote(cwd, opts);
}

/** Remote для push: remote.pushDefault, иначе remote текущей ветки, иначе remote по умолчанию. */
export async function pushRemote(cwd, opts = {}) {
  const configured = await configValue(cwd, 'remote.pushDefault', opts);
  if (configured) return configured;
  const current = trim(await runGit(['symbolic-ref', '--quiet', '--short', 'HEAD'], at(cwd, opts)).catch(() => ''));
  return current ? branchRemote(cwd, current, opts) : defaultRemote(cwd, opts);
}