// @ts-check
// Проверки значений git: хеши, ветки, ссылки, remote, stash, submodule и настройки репозитория.
import { isAbsolute } from 'node:path';
import { GitError, runGit } from '../../../git.mjs';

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

const checkSubmodulePath = (path) => {
  const parts = typeof path === 'string' ? path.split('/') : [];
  if (typeof path !== 'string' || !path || path !== path.trim() || path.startsWith('-') || isAbsolute(path) || !/^[A-Za-z0-9._/-]+$/.test(path) || parts.some((p) => !p || p === '.' || p === '..' || p.toLowerCase() === '.git')) {
    fail('некорректный путь submodule', { key: 'err.gitBadSubmodulePath' });
  }
  return path;
};

const configValue = async (cwd, key, opts) => {
  try {
    return trim(await runGit(['config', '--get', key], at(cwd, opts))) || null;
  } catch (e) {
    if (e?.code === 1) return null;
    throw e;
  }
};

export { fail, trim, at, headHash, checkHash, checkMessage, checkMode, checkRemoteName, checkRef, checkHttpsUrl, checkStash, checkSubmodulePath, configValue, HISTORY_RANGE, STASH };
