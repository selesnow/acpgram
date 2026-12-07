// @ts-check
// Слияние и rebase: конфликты, отметка разрешённых, продолжение и отмена.
import { assertPlainConfig, runGit } from '../../../git.mjs';
import { at, checkBranch, checkMode, fail, trim } from './validation.mjs';

export async function conflictFiles(cwd, opts = {}) {
  const out = await runGit(['diff', '--name-only', '--diff-filter=U', '-z'], at(cwd, opts));
  return out.split('\0').filter(Boolean);
}

/** Добавляет в индекс уже разрешённые вручную файлы и возвращает, что осталось конфликтным. */
export async function markResolved(cwd, opts = {}) {
  await assertPlainConfig(cwd, opts);
  const where = at(cwd, opts);
  const before = await conflictFiles(cwd, opts);
  await runGit(['add', '-u'], where);
  const remaining = await conflictFiles(cwd, opts);
  return { files: before.filter((file) => !remaining.includes(file)), remaining };
}

export async function mergeChanges(cwd, branch, mode = 'merge', opts = {}) {
  checkMode(mode);
  await checkBranch(cwd, branch, opts);
  await assertPlainConfig(cwd, opts);
  const where = at(cwd, opts);
  if (await runGit(['status', '--porcelain'], where)) fail('есть несохранённые изменения', { key: 'err.gitDirty' });
  const args = mode === 'merge' ? ['merge', '--no-ff', '--no-edit', branch] : ['rebase', branch];
  try {
    await runGit(args, where);
  } catch (e) {
    const conflicts = await conflictFiles(cwd, opts);
    if (!conflicts.length) throw e;
    return { conflicts, status: trim(await runGit(['status', '--porcelain'], where)) };
  }
  return { conflicts: [], status: trim(await runGit(['status', '--porcelain'], where)) };
}

export async function continueMerge(cwd, mode = 'merge', opts = {}) {
  checkMode(mode);
  await assertPlainConfig(cwd, opts);
  const where = at(cwd, opts);
  // разрешённые вручную файлы пользователь мог не добавить в индекс — без этого commit/rebase continue падают
  await runGit(['add', '-u'], where);
  return trim(await runGit(mode === 'merge' ? ['commit', '--no-edit'] : ['rebase', '--continue'], where));
}

export async function abortMerge(cwd, mode = 'merge', opts = {}) {
  checkMode(mode);
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(mode === 'merge' ? ['merge', '--abort'] : ['rebase', '--abort'], at(cwd, opts)));
}