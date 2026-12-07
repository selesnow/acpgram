// @ts-check
// Ветки: удаление локальной и удалённой, переименование, upstream и push.
import { assertPlainConfig, runGit } from '../../../git.mjs';
import { branchRemote } from './refs.mjs';
import { at, checkBranch, checkRemoteName, trim } from './validation.mjs';

export async function deleteBranch(cwd, name, opts = {}) {
  await checkBranch(cwd, name, opts);
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['branch', '-d', name], at(cwd, opts)));
}

export async function deleteRemoteBranch(cwd, name, opts = {}, { remote } = /** @type {{remote?: string}} */ ({})) {
  await checkBranch(cwd, name, opts);
  await assertPlainConfig(cwd, opts);
  const target = remote ? checkRemoteName(remote) : await branchRemote(cwd, name, opts);
  return trim(await runGit(['push', target, '--delete', name], at(cwd, opts)));
}

export async function renameBranch(cwd, oldName, newName, opts = {}) {
  await checkBranch(cwd, oldName, opts);
  await checkBranch(cwd, newName, opts);
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['branch', '-m', oldName, newName], at(cwd, opts)));
}

/** Настраивает upstream локальной ветки на одноимённую ветку её remote. */
export async function setUpstream(cwd, name, opts = {}, { remote } = /** @type {{remote?: string}} */ ({})) {
  await checkBranch(cwd, name, opts);
  await assertPlainConfig(cwd, opts);
  const target = remote ? checkRemoteName(remote) : checkRemoteName(await branchRemote(cwd, name, opts));
  const upstream = `${target}/${name}`;
  await runGit(['branch', `--set-upstream-to=${upstream}`, name], at(cwd, opts));
  return upstream;
}

/** Отправляет конкретную локальную ветку в её remote; force — только с --force-with-lease. */
export async function pushBranch(cwd, name, opts = {}, { force = false, remote } = /** @type {{force?: boolean, remote?: string}} */ ({})) {
  await checkBranch(cwd, name, opts);
  await assertPlainConfig(cwd, opts);
  const target = remote ? checkRemoteName(remote) : await branchRemote(cwd, name, opts);
  const args = force ? ['push', '--force-with-lease', target, name] : ['push', target, name];
  return trim(await runGit(args, at(cwd, opts)));
}