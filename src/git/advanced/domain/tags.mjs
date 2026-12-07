// @ts-check
// Теги: создание, удаление, список и отправка на сервер.
import { assertPlainConfig, runGit } from '../../../git.mjs';
import { pushRemote } from './refs.mjs';
import { at, checkMessage, fail, trim } from './validation.mjs';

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