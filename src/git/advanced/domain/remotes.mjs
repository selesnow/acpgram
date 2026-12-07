// @ts-check
// Remote: список, добавление, удаление, адреса, fetch и сравнение веток.
import { assertPlainConfig, runGit } from '../../../git.mjs';
import { at, checkHttpsUrl, checkRef, checkRemoteName, trim } from './validation.mjs';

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