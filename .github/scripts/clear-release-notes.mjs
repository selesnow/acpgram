import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LOCALES, clearLocalNotes, notesRoot, notesTemplate } from './release-notes.mjs';

export async function githubApi(path, token, repo, options = {}) {
  const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
    ...options,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'user-agent': 'acpgram-release-notes',
      ...(options.headers || {})
    }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`GitHub API ${response.status}: ${body.message || 'unknown error'}`);
  return body;
}

export async function clearRemote(token, repo, branch, version) {
  const template = notesTemplate();
  const updates = [];
  for (const locale of LOCALES) {
    const path = `.github/release-notes/${locale}.md`;
    const current = await githubApi(`contents/${path}?ref=${encodeURIComponent(branch)}`, token, repo);
    const content = current.content ? Buffer.from(current.content, 'base64').toString('utf8') : '';
    if (content.trim() === template.trim()) {
      console.log(`${locale}: already clean`);
      continue;
    }
    updates.push({ locale, path, sha: current.sha });
  }
  if (!updates.length) return;

  const base = await githubApi(`git/ref/heads/${encodeURIComponent(branch)}`, token, repo);
  const head = `release-notes-reset-${Date.now()}`;
  await githubApi('git/refs', token, repo, {
    method: 'POST',
    body: JSON.stringify({ ref: `refs/heads/${head}`, sha: base.object.sha })
  });
  for (const { locale, path, sha } of updates) {
    await githubApi(`contents/${path}`, token, repo, {
      method: 'PUT',
      body: JSON.stringify({
        message: `chore(release-notes): reset after ${version}`,
        content: Buffer.from(template, 'utf8').toString('base64'),
        sha,
        branch: head
      })
    });
    console.log(`${locale}: cleared`);
  }
  const title = `chore(release-notes): reset after ${version}`;
  const pr = await githubApi('pulls', token, repo, {
    method: 'POST',
    body: JSON.stringify({ title, head, base: branch, body: title })
  });
  await githubApi(`pulls/${pr.number}/merge`, token, repo, {
    method: 'PUT',
    body: JSON.stringify({ merge_method: 'squash' })
  });
  console.log(`release notes: merged ${head} into ${branch}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const remote = process.argv.includes('--remote');
  if (remote) {
    const token = process.env.GH_TOKEN;
    const repo = process.env.GITHUB_REPOSITORY;
    if (!token || !repo) throw new Error('GH_TOKEN and GITHUB_REPOSITORY are required');
    await clearRemote(token, repo, process.env.NOTES_BRANCH || 'main', process.env.RELEASE_VERSION || 'release');
  } else {
    await clearLocalNotes(notesRoot);
    console.log('Release notes cleared locally');
  }
}
