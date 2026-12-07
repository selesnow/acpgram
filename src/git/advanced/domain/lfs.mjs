// @ts-check
// Git LFS: статус, установка, отслеживание шаблонов и получение файлов.
import { assertPlainConfig, runGit } from '../../../git.mjs';
import { at, fail, trim } from './validation.mjs';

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