import { isAbsolute } from 'node:path';
import { assertPlainConfig, GitError, runGit } from './git.mjs';
import { hasCommits, isRepoRoot } from './gitInspect.mjs';
import { isSecretName } from './files.mjs';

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
  if (typeof hash !== 'string' || !HASH.test(hash)) fail('некорректный hash коммита');
  return hash;
};

const checkMessage = (message) => {
  if (typeof message !== 'string' || !message.trim()) fail('нужно описание коммита');
  return message;
};

const checkMode = (mode) => {
  if (mode !== 'merge' && mode !== 'rebase') fail('некорректный режим слияния');
  return mode;
};

async function checkBranch(cwd, name, opts) {
  if (typeof name !== 'string' || !name || name !== name.trim() || name.startsWith('-') || name.includes('@{') || name.includes('\0')) fail('некорректное название ветки');
  await runGit(['check-ref-format', '--branch', name], at(cwd, opts));
  return name;
}

const checkRemoteName = (name) => {
  if (typeof name !== 'string' || !REMOTE_NAME.test(name) || name.startsWith('-')) fail('некорректное название remote');
  return name;
};

const checkRef = (ref) => {
  if (typeof ref !== 'string' || !ref || ref.startsWith('-') || !REF.test(ref)) fail('некорректная ссылка git');
  return ref;
};

const checkHttpsUrl = (url) => {
  if (typeof url !== 'string' || url !== url.trim() || !/^https:\/\//i.test(url)) fail('адрес remote должен быть HTTPS без учётных данных');
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    fail('адрес remote должен быть HTTPS без учётных данных');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) fail('адрес remote должен быть HTTPS без учётных данных');
  return url;
};

const checkStash = (id) => {
  if (typeof id !== 'string' || !STASH.test(id)) fail('некорректный идентификатор stash');
  return id;
};

export async function commitSelection(cwd, paths, message, opts = {}) {
  if (!Array.isArray(paths) || !paths.length) fail('нужен непустой список файлов');
  for (const path of paths) {
    if (typeof path !== 'string' || !path || path.includes('\0') || isAbsolute(path) || /^[\\/]/.test(path) || path.split(/[\\/]/).includes('..')) fail('некорректный путь файла');
  }
  checkMessage(message);
  await assertPlainConfig(cwd, opts);
  const where = at(cwd, opts);
  await runGit((await isRepoRoot(cwd, opts)) ? ['reset', '-q'] : ['reset', '-q', '--', '.'], where);
  await runGit(['add', '--', ...paths], where);
  const staged = (await runGit(['diff', '--cached', '--name-status'], where))
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => ({ status: line[0], name: trim(line.split('\t').pop()).replace(/\\/g, '/') }));
  const secrets = staged.filter((file) => file.status !== 'D' && isSecretName(`/${file.name}`));
  const skipped = secrets.filter((file) => file.status === 'A').map((file) => file.name);
  const tracked = secrets.filter((file) => file.status !== 'A').map((file) => file.name);
  if (secrets.length) await runGit(['reset', '-q', '--', ...secrets.map((file) => file.name)], where);
  const left = await runGit(['diff', '--cached', '--name-only'], where);
  if (!left.trim()) return { committed: false, hash: null, skipped, tracked, ignoreWarning: false };
  await runGit(['commit', '-q', '-m', message], where);
  return { committed: true, hash: await headHash(cwd, opts), skipped, tracked, ignoreWarning: false };
}

export async function amendCommit(cwd, message, opts = {}) {
  checkMessage(message);
  await assertPlainConfig(cwd, opts);
  await runGit(['commit', '--amend', '-q', '-m', message], at(cwd, opts));
  return headHash(cwd, opts);
}

export async function commitHistory(cwd, opts = {}, { limit = 20, range = 'HEAD' } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) fail('некорректное число коммитов');
  if (typeof range !== 'string' || range.startsWith('-') || !HISTORY_RANGE.test(range)) fail('некорректный диапазон коммитов');
  if (!(await hasCommits(cwd, opts))) return [];
  const out = await runGit(['log', `-n${limit}`, '--format=%H%x09%h%x09%an%x09%ae%x09%ad%x09%s', '--date=short', range], at(cwd, opts));
  return out.split(/\r?\n/).filter(Boolean).map((line) => {
    const [hash, short, author, email, date, ...rest] = line.split('\t');
    return { hash, short, author, email, date, subject: rest.join('\t') };
  });
}

export async function commitShow(cwd, hash, opts = {}) {
  return runGit(['show', '--format=', '--no-color', '--no-ext-diff', checkHash(hash)], at(cwd, opts));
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

export async function deleteBranch(cwd, name, opts = {}) {
  await checkBranch(cwd, name, opts);
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['branch', '-d', name], at(cwd, opts)));
}

export async function deleteRemoteBranch(cwd, name, opts = {}) {
  await checkBranch(cwd, name, opts);
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['push', 'origin', '--delete', name], at(cwd, opts)));
}

export async function stashSave(cwd, message, opts = {}) {
  checkMessage(message);
  await assertPlainConfig(cwd, opts);
  const where = at(cwd, opts);
  await runGit(['stash', 'push', '-u', '-m', message], where);
  const list = await runGit(['stash', 'list', '--format=%gd', '-n1'], where);
  return { id: trim(list).split(/\r?\n/)[0] ?? '', message };
}

export async function stashList(cwd, opts = {}) {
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

export async function conflictFiles(cwd, opts = {}) {
  const out = await runGit(['diff', '--name-only', '--diff-filter=U', '-z'], at(cwd, opts));
  return out.split('\0').filter(Boolean);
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
  return trim(await runGit(mode === 'merge' ? ['commit', '--no-edit'] : ['rebase', '--continue'], at(cwd, opts)));
}

export async function abortMerge(cwd, mode = 'merge', opts = {}) {
  checkMode(mode);
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(mode === 'merge' ? ['merge', '--abort'] : ['rebase', '--abort'], at(cwd, opts)));
}

export async function listTags(cwd, opts = {}) {
  const out = await runGit(['tag', '--sort=-creatordate'], at(cwd, opts));
  return out.split(/\r?\n/).map(trim).filter(Boolean);
}

export async function tagName(input, opts = {}) {
  const name = String(input ?? '').trim();
  if (!name || name.length > 100 || name.startsWith('-') || name.includes('\0')) return null;
  const where = { ...opts, cwd: opts.cwd ?? process.cwd() };
  try {
    await runGit(['check-ref-format', '--tag', name], where);
    return name;
  } catch (e) {
    if (e?.code !== 129) return null;
  }
  try {
    await runGit(['check-ref-format', `refs/tags/${name}`], where);
    return name;
  } catch {
    return null;
  }
}

export async function createTag(cwd, name, message, opts = {}) {
  const tag = await tagName(name, { ...opts, cwd });
  if (!tag) fail('некорректное название тега');
  checkMessage(message);
  await assertPlainConfig(cwd, opts);
  await runGit(['tag', '-a', tag, '-m', message], at(cwd, opts));
  return tag;
}

export async function deleteTag(cwd, name, opts = {}) {
  const tag = await tagName(name, { ...opts, cwd });
  if (!tag) fail('некорректное название тега');
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['tag', '-d', tag], at(cwd, opts)));
}

export async function pushTag(cwd, name, opts = {}) {
  const tag = await tagName(name, { ...opts, cwd });
  if (!tag) fail('некорректное название тега');
  await assertPlainConfig(cwd, opts);
  return trim(await runGit(['push', 'origin', tag], at(cwd, opts)));
}

export async function listRemotes(cwd, opts = {}) {
  const out = await runGit(['remote', '-v'], at(cwd, opts));
  const remotes = new Map();
  for (const line of out.split(/\r?\n/).filter(Boolean)) {
    const [name, url, kind] = line.trim().split(/\s+/);
    if (!name || !url) continue;
    const https = /^https:\/\//i.test(url);
    const item = https
      ? { name, url: url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, '$1***@'), fetch: kind === '(fetch)' }
      : { name, url: '(non-https)', fetch: false };
    if (!remotes.has(name) || kind === '(fetch)') remotes.set(name, item);
  }
  return [...remotes.values()];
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

export async function compareBranches(cwd, left, right, opts = {}) {
  const l = checkRef(left);
  const r = checkRef(right);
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

export async function lfsStatus(cwd, opts = {}) {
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

const configValue = async (cwd, key, opts) => {
  try {
    return trim(await runGit(['config', '--get', key], at(cwd, opts))) || null;
  } catch (e) {
    if (e?.code === 1) return null;
    throw e;
  }
};

export async function repoSecurityInfo(cwd, opts = {}) {
  return {
    signingKey: await configValue(cwd, 'user.signingkey', opts),
    gpgSign: await configValue(cwd, 'commit.gpgsign', opts),
    sshCommand: await configValue(cwd, 'core.sshCommand', opts),
  };
}
