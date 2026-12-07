// @ts-check
// Stash: сохранить, список, применить, удалить, pop, diff и ветка из stash.
import { assertPlainConfig, runGit } from '../../../git.mjs';
import { STASH, at, checkBranch, checkMessage, checkStash, trim } from './validation.mjs';

export async function stashSave(cwd, message, opts = {}) {
  checkMessage(message);
  await assertPlainConfig(cwd, opts);
  const where = at(cwd, opts);
  const out = await runGit(['stash', 'push', '-u', '-m', message], where);
  if (/No local changes to save/i.test(out)) return { saved: false, id: '', message };
  const list = await runGit(['stash', 'list', '--format=%gd', '-n1'], where);
  return { saved: true, id: trim(list).split(/\r?\n/)[0] ?? '', message };
}

export async function stashList(cwd, opts = {}) {
  await assertPlainConfig(cwd, opts);
  const out = await runGit(['stash', 'list', '--format=%gd%x09%ad%x09%s', '--date=short'], at(cwd, opts));
  return out.split(/\r?\n/).filter(Boolean).map((line, index) => {
    const [rawId, date, ...rest] = line.split('\t');
    return { id: STASH.test(rawId) ? rawId : `stash@{${index}}`, date, message: rest.join('\t') };
  });
}

export async function stashApply(cwd, id, opts = {}) {
  checkStash(id);
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['stash', 'apply', id], at(cwd, opts)));
}

export async function stashDrop(cwd, id, opts = {}) {
  checkStash(id);
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['stash', 'drop', id], at(cwd, opts)));
}

export async function stashPop(cwd, id, opts = {}) {
  checkStash(id);
  await assertPlainConfig(cwd, opts);
  const where = at(cwd, opts);
  await runGit(['stash', 'apply', id], where);
  await runGit(['stash', 'drop', id], where);
  return { id, applied: true, dropped: true };
}

export async function stashDiff(cwd, id, opts = {}) {
  checkStash(id);
  await assertPlainConfig(cwd, opts);
  return runGit(['stash', 'show', '-p', '--no-color', '--no-ext-diff', '--no-textconv', id], at(cwd, opts));
}

export async function stashBranch(cwd, branch, id, opts = {}) {
  await checkBranch(cwd, branch, opts);
  checkStash(id);
  await assertPlainConfig(cwd, opts);
  await runGit(['stash', 'branch', branch, id], at(cwd, opts));
  return branch;
}