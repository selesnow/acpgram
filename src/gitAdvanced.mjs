import { isAbsolute } from 'node:path';
import { assertPlainConfig, classifyStagedSecrets, GitError, runGit } from './git.mjs';
import { hasCommits } from './gitInspect.mjs';

const HASH = /^[0-9a-f]{7,40}$/;
const STASH = /^stash@\{\d+\}$/;
const REMOTE_NAME = /^[A-Za-z0-9._-]+$/;
const REF = /^[A-Za-z0-9_./-]+$/;
const HISTORY_RANGE = /^[A-Za-z0-9_./^~-]+$/;

const fail = (message, i18n = null) => {
  throw new GitError(message, i18n ? { i18n } : {});
};
const trim = (text) => String(text ?? '').trim();
const at = (cwd, opts) => ({ cwd, ...opts });
const headHash = (cwd, opts) => runGit(['rev-parse', 'HEAD'], at(cwd, opts)).then(trim);

const checkHash = (hash) => {
  if (typeof hash !== 'string' || !HASH.test(hash)) fail('некорректный hash коммита', { key: 'err.gitBadHash' });
  return hash;
};

const checkMessage = (message) => {
  if (typeof message !== 'string' || !message.trim()) fail('нужно описание коммита', { key: 'err.gitNeedMessage' });
  return message;
};

const checkMode = (mode) => {
  if (mode !== 'merge' && mode !== 'rebase') fail('некорректный режим слияния', { key: 'err.gitBadMode' });
  return mode;
};

export async function checkBranch(cwd, name, opts) {
  if (typeof name !== 'string' || !name || name !== name.trim() || name.startsWith('-') || name.includes('@{') || name.includes('\0')) fail('некорректное название ветки', { key: 'err.gitBadBranch' });
  await runGit(['check-ref-format', '--branch', name], at(cwd, opts));
  return name;
}

const checkRemoteName = (name) => {
  if (typeof name !== 'string' || !REMOTE_NAME.test(name) || name.startsWith('-')) fail('некорректное название remote', { key: 'err.gitBadRemote' });
  return name;
};

const checkRef = (ref) => {
  if (typeof ref !== 'string' || !ref || ref.startsWith('-') || !REF.test(ref)) fail('некорректная ссылка git', { key: 'err.gitBadRef' });
  return ref;
};

const checkHttpsUrl = (url) => {
  if (typeof url !== 'string' || url !== url.trim() || !/^https:\/\//i.test(url)) fail('адрес remote должен быть HTTPS без учётных данных', { key: 'err.gitBadRemoteUrl' });
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    fail('адрес remote должен быть HTTPS без учётных данных', { key: 'err.gitBadRemoteUrl' });
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) fail('адрес remote должен быть HTTPS без учётных данных', { key: 'err.gitBadRemoteUrl' });
  return url;
};

const checkStash = (id) => {
  if (typeof id !== 'string' || !STASH.test(id)) fail('некорректный идентификатор stash', { key: 'err.gitBadStash' });
  return id;
};

const DEFAULT_PROTECTED = ['main', 'master', 'develop', 'release', 'HEAD'];

/** Ветки, которые UI не предлагает удалять: базовый список плюс GIT_PROTECTED_BRANCHES (через запятую). */
export const protectedBranches = () => new Set([
  ...DEFAULT_PROTECTED,
  ...String(process.env.GIT_PROTECTED_BRANCHES ?? '').split(',').map((s) => s.trim()).filter(Boolean),
]);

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

export async function deleteBranch(cwd, name, opts = {}) {
  await checkBranch(cwd, name, opts);
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['branch', '-d', name], at(cwd, opts)));
}

export async function deleteRemoteBranch(cwd, name, opts = {}, { remote } = {}) {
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
export async function setUpstream(cwd, name, opts = {}, { remote } = {}) {
  await checkBranch(cwd, name, opts);
  await assertPlainConfig(cwd, opts);
  const target = remote ? checkRemoteName(remote) : checkRemoteName(await branchRemote(cwd, name, opts));
  const upstream = `${target}/${name}`;
  await runGit(['branch', `--set-upstream-to=${upstream}`, name], at(cwd, opts));
  return upstream;
}

/** Отправляет конкретную локальную ветку в её remote; force — только с --force-with-lease. */
export async function pushBranch(cwd, name, opts = {}, { force = false, remote } = {}) {
  await checkBranch(cwd, name, opts);
  await assertPlainConfig(cwd, opts);
  const target = remote ? checkRemoteName(remote) : await branchRemote(cwd, name, opts);
  const args = force ? ['push', '--force-with-lease', target, name] : ['push', target, name];
  return trim(await runGit(args, at(cwd, opts)));
}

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

export async function listTags(cwd, opts = {}) {
  await assertPlainConfig(cwd, opts);
  const out = await runGit(['tag', '--sort=-creatordate'], at(cwd, opts));
  return out.split(/\r?\n/).map(trim).filter(Boolean);
}

export async function tagName(input, opts = {}) {
  const name = String(input ?? '').trim();
  if (!name || name.length > 100 || name.startsWith('-') || name.includes('\0')) return null;
  try {
    await runGit(['check-ref-format', `refs/tags/${name}`], { ...opts, cwd: opts.cwd ?? process.cwd() });
    return name;
  } catch {
    return null;
  }
}

export async function createTag(cwd, name, message, opts = {}) {
  const tag = await tagName(name, { ...opts, cwd });
  if (!tag) fail('некорректное название тега', { key: 'err.gitBadTag' });
  checkMessage(message);
  await assertPlainConfig(cwd, opts);
  await runGit(['tag', '-a', tag, '-m', message], at(cwd, opts));
  return tag;
}

export async function createLightweightTag(cwd, name, opts = {}) {
  const tag = await tagName(name, { ...opts, cwd });
  if (!tag) fail('некорректное название тега', { key: 'err.gitBadTag' });
  await assertPlainConfig(cwd, opts);
  await runGit(['tag', tag], at(cwd, opts));
  return tag;
}

export async function deleteTag(cwd, name, opts = {}) {
  const tag = await tagName(name, { ...opts, cwd });
  if (!tag) fail('некорректное название тега', { key: 'err.gitBadTag' });
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['tag', '-d', tag], at(cwd, opts)));
}

export async function pushTag(cwd, name, opts = {}) {
  const tag = await tagName(name, { ...opts, cwd });
  if (!tag) fail('некорректное название тега', { key: 'err.gitBadTag' });
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['push', await pushRemote(cwd, opts), tag], at(cwd, opts)));
}

export async function pushAllTags(cwd, opts = {}) {
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['push', await pushRemote(cwd, opts), '--tags'], at(cwd, opts)));
}

export async function deleteRemoteTag(cwd, name, opts = {}) {
  const tag = await tagName(name, { ...opts, cwd });
  if (!tag) fail('некорректное название тега', { key: 'err.gitBadTag' });
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['push', await pushRemote(cwd, opts), '--delete', `refs/tags/${tag}`], at(cwd, opts)));
}

export async function listRemotes(cwd, opts = {}) {
  const out = await runGit(['remote', '-v'], at(cwd, opts));
  const remotes = new Map();
  for (const line of out.split(/\r?\n/).filter(Boolean)) {
    const [name, url, kind] = line.trim().split(/\s+/);
    if (!name || !url) continue;
    const item = remotes.get(name) ?? { name, fetchUrl: '', pushUrl: '' };
    if (kind === '(fetch)') item.fetchUrl = url;
    else item.pushUrl = url;
    remotes.set(name, item);
  }
  const mask = (url) => (/^https:\/\//i.test(url) ? url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, '$1***@') : '(non-https)');
  return [...remotes.values()].map(({ name, fetchUrl, pushUrl }) => {
    const shown = fetchUrl || pushUrl;
    const item = { name, url: mask(shown), fetch: /^https:\/\//i.test(fetchUrl) };
    if (pushUrl && pushUrl !== fetchUrl) item.pushUrl = mask(pushUrl);
    return item;
  });
}

export async function addRemote(cwd, name, url, opts = {}) {
  checkRemoteName(name);
  checkHttpsUrl(url);
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['remote', 'add', name, url], at(cwd, opts)));
}

export async function removeRemote(cwd, name, opts = {}) {
  checkRemoteName(name);
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['remote', 'remove', name], at(cwd, opts)));
}

export async function setRemoteUrl(cwd, name, url, opts = {}) {
  checkRemoteName(name);
  checkHttpsUrl(url);
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['remote', 'set-url', name, url], at(cwd, opts)));
}

export async function setRemotePushUrl(cwd, name, url, opts = {}) {
  checkRemoteName(name);
  checkHttpsUrl(url);
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['remote', 'set-url', '--push', name, url], at(cwd, opts)));
}

export async function renameRemote(cwd, oldName, newName, opts = {}) {
  checkRemoteName(oldName);
  checkRemoteName(newName);
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['remote', 'rename', oldName, newName], at(cwd, opts)));
}

export async function fetchRemote(cwd, name, opts = {}) {
  checkRemoteName(name);
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['fetch', name], at(cwd, opts)));
}

export async function compareDiff(cwd, left, right, opts = {}) {
  const l = checkRef(left);
  const r = checkRef(right);
  await assertPlainConfig(cwd, opts);
  return runGit(['diff', '--no-color', '--no-ext-diff', '--no-textconv', `${l}...${r}`], at(cwd, opts));
}

export async function compareBranches(cwd, left, right, opts = {}) {
  const l = checkRef(left);
  const r = checkRef(right);
  await assertPlainConfig(cwd, opts);
  const where = at(cwd, opts);
  const range = `${l}...${r}`;
  const [ahead, behind] = trim(await runGit(['rev-list', '--left-right', '--count', range], where)).split(/\s+/).map(Number);
  const out = await runGit(['log', '--format=%m%x09%h%x09%s', '--left-right', range], where);
  const commits = out.split(/\r?\n/).filter(Boolean).map((line) => {
    const [side, hash, ...subject] = line.split('\t');
    return { hash, subject: subject.join('\t'), side: side === '<' ? 'ahead' : 'behind' };
  });
  return { left: l, right: r, ahead: Number.isInteger(ahead) ? ahead : 0, behind: Number.isInteger(behind) ? behind : 0, commits };
}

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

const checkSubmodulePath = (path) => {
  const parts = typeof path === 'string' ? path.split('/') : [];
  if (typeof path !== 'string' || !path || path !== path.trim() || path.startsWith('-') || isAbsolute(path) || !/^[A-Za-z0-9._/-]+$/.test(path) || parts.some((p) => !p || p === '.' || p === '..' || p.toLowerCase() === '.git')) {
    fail('некорректный путь submodule', { key: 'err.gitBadSubmodulePath' });
  }
  return path;
};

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

export async function lfsStatus(cwd, opts = {}) {
  await assertPlainConfig(cwd, opts);
  let out;
  try {
    out = await runGit(['lfs', 'ls-files'], at(cwd, opts));
  } catch (e) {
    if (/not a git command|unknown command|command not found|ENOENT|is not a git command/i.test(`${e.message} ${e.stderr}`)) return { available: false, files: [] };
    throw e;
  }
  const files = out.split(/\r?\n/).map((line) => {
    const m = /^(\S+)\s+[*-]\s+(.+)$/.exec(line);
    return m ? { size: m[1], file: trim(m[2]) } : null;
  }).filter(Boolean);
  return { available: true, files };
}

export async function lfsInstall(cwd, opts = {}) {
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['lfs', 'install', '--local'], at(cwd, opts)));
}

export async function lfsTrack(cwd, pattern, opts = {}) {
  if (typeof pattern !== 'string' || !pattern.trim() || pattern !== pattern.trim() || pattern.startsWith('-') || /[\0\r\n]/.test(pattern)) {
    fail('некорректный шаблон LFS', { key: 'err.gitBadLfsPattern' });
  }
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['lfs', 'track', pattern], at(cwd, opts)));
}

export async function lfsPull(cwd, opts = {}) {
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['lfs', 'pull'], { ...at(cwd, opts), timeoutMs: 10 * 60_000 }));
}

const configValue = async (cwd, key, opts) => {
  try {
    return trim(await runGit(['config', '--get', key], at(cwd, opts))) || null;
  } catch (e) {
    if (e?.code === 1) return null;
    throw e;
  }
};

export async function repoSecurityInfo(cwd, opts = {}) {
  // Сам текст core.sshCommand не показываем: в нём бывают пути к ключам и другим чувствительным файлам.
  const sshCommand = await configValue(cwd, 'core.sshCommand', opts);
  return {
    signingKey: await configValue(cwd, 'user.signingkey', opts),
    gpgSign: await configValue(cwd, 'commit.gpgsign', opts),
    sshCommand: Boolean(sshCommand),
  };
}
