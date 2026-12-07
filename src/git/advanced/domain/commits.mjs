// @ts-check
// Коммиты: выбор файлов, amend, история, undo/revert/cherry-pick и продолжение после конфликтов.
import { isAbsolute } from 'node:path';
import { assertPlainConfig, classifyStagedSecrets, runGit } from '../../../git.mjs';
import { hasCommits } from '../../../gitInspect.mjs';
import { at, checkHash, checkMessage, fail, headHash, HISTORY_RANGE, trim } from './validation.mjs';

export async function commitSelection(cwd, paths, message, opts = {}) {
  if (!Array.isArray(paths) || !paths.length) fail('нужен непустой список файлов', { key: 'err.gitNeedPaths' });
  for (const path of paths) {
    if (typeof path !== 'string' || !path || path.includes('\0') || isAbsolute(path) || /^[\\/]/.test(path) || path.split(/[\\/]/).includes('..')) fail('некорректный путь файла', { key: 'err.gitBadPath' });
  }
  checkMessage(message);
  await assertPlainConfig(cwd, opts);
  const where = at(cwd, opts);
  // Индекс не сбрасываем: пользователь или агент мог подготовить другие файлы — они остаются как были.
  // Коммитим только выбранные пути; смена самих файлов берётся из рабочей папки, как и раньше.
  await runGit(['add', '--', ...paths], where);
  const staged = (await runGit(['diff', '--cached', '--name-status', '--', ...paths], where))
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => ({ status: line[0], name: trim(line.split('\t').pop()).replace(/\\/g, '/') }));
  const { secrets, skipped, tracked } = classifyStagedSecrets(staged);
  if (secrets.length) await runGit(['reset', '-q', '--', ...secrets.map((file) => file.name)], where);
  const secretNames = new Set(secrets.map((file) => file.name));
  const safe = staged.filter((file) => !secretNames.has(file.name)).map((file) => file.name);
  if (!safe.length) return { committed: false, hash: null, skipped, tracked, ignoreWarning: false };
  await runGit(['commit', '-q', '-m', message, '--', ...safe], where);
  return { committed: true, hash: await headHash(cwd, opts), skipped, tracked, ignoreWarning: false };
}

export async function amendCommit(cwd, message, opts = {}) {
  checkMessage(message);
  await assertPlainConfig(cwd, opts);
  const where = at(cwd, opts);
  await runGit(['reset', '-q'], where); // amend меняет только сообщение: индекс не должен принести лишние (и секретные) файлы
  await runGit(['commit', '--amend', '-q', '-m', message], where);
  return headHash(cwd, opts);
}

export async function commitHistory(cwd, opts = {}, { limit = 20, range = 'HEAD' } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) fail('некорректное число коммитов', { key: 'err.gitBadLimit' });
  if (typeof range !== 'string' || range.startsWith('-') || !HISTORY_RANGE.test(range)) fail('некорректный диапазон коммитов', { key: 'err.gitBadRange' });
  if (!(await hasCommits(cwd, opts))) return [];
  await assertPlainConfig(cwd, opts);
  const out = await runGit(['log', `-n${limit}`, '--format=%H%x09%h%x09%an%x09%ae%x09%ad%x09%s', '--date=short', range], at(cwd, opts));
  return out.split(/\r?\n/).filter(Boolean).map((line) => {
    const [hash, short, author, email, date, ...rest] = line.split('\t');
    return { hash, short, author, email, date, subject: rest.join('\t') };
  });
}

export async function commitShow(cwd, hash, opts = {}) {
  checkHash(hash);
  await assertPlainConfig(cwd, opts);
  return runGit(['show', '--format=', '--no-color', '--no-ext-diff', '--no-textconv', hash], at(cwd, opts));
}

const UNDO_MODES = ['soft', 'mixed'];

/** Отменяет последний коммит, оставляя изменения: soft — в индексе, mixed — только в рабочей папке. */
export async function undoCommit(cwd, mode = 'mixed', opts = {}) {
  if (!UNDO_MODES.includes(mode)) fail('некорректный режим отмены коммита', { key: 'err.gitBadUndo' });
  await assertPlainConfig(cwd, opts);
  if (!(await hasCommits(cwd, opts))) fail('нет коммитов', { key: 'err.gitNoCommits' });
  const where = at(cwd, opts);
  const parent = await runGit(['rev-parse', '--verify', '-q', 'HEAD~1'], where).then(trim, () => '');
  if (!parent) fail('нельзя отменить первый коммит', { key: 'err.gitUndoRoot' });
  await runGit(['reset', `--${mode}`, 'HEAD~1'], where);
  return { hash: await headHash(cwd, opts) };
}

export async function revertCommit(cwd, hash, opts = {}) {
  checkHash(hash);
  await assertPlainConfig(cwd, opts);
  await runGit(['revert', '--no-edit', hash], at(cwd, opts));
  return { hash: await headHash(cwd, opts) };
}

export async function cherryPickCommit(cwd, hash, opts = {}) {
  checkHash(hash);
  await assertPlainConfig(cwd, opts);
  await runGit(['cherry-pick', hash], at(cwd, opts));
  return { hash: await headHash(cwd, opts) };
}

const HISTORY_OP = { revert: ['revert', 'revert'], 'cherry-pick': ['cherry-pick', 'cherry-pick'] };
const checkHistoryOp = (op) => {
  if (!HISTORY_OP[op]) fail('некорректная история операции', { key: 'err.gitBadHistoryOp' });
  return op;
};

/** Продолжает revert/cherry-pick после разрешения конфликтов (файлы должны быть добавлены в индекс). */
export async function continueHistory(cwd, op, opts = {}) {
  const [cmd] = HISTORY_OP[checkHistoryOp(op)];
  await assertPlainConfig(cwd, opts);
  const where = at(cwd, opts);
  await runGit(['add', '-u'], where);
  return trim(await runGit([cmd, '--continue'], where));
}

/** Прерывает revert/cherry-pick и возвращает рабочую папку в прежнее состояние. */
export async function abortHistory(cwd, op, opts = {}) {
  const [cmd] = HISTORY_OP[checkHistoryOp(op)];
  await assertPlainConfig(cwd, opts);
  return trim(await runGit([cmd, '--abort'], at(cwd, opts)));
}