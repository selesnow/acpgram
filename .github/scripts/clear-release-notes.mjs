import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LOCALES, clearLocalNotes, notesRoot, notesTemplate } from './release-notes.mjs';

async function githubApi(path, token, repo, options = {}) {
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

async function clearRemote(token, repo, branch, version) {
  const template = notesTemplate();
  for (const locale of LOCALES) {
    const path = `.github/release-notes/${locale}.md`;
    const current = await githubApi(`contents/${path}?ref=${encodeURIComponent(branch)}`, token, repo);
    const content = current.content ? Buffer.from(current.content, 'base64').toString('utf8') : '';
    if (content.trim() === template.trim()) {
      console.log(`${locale}: already clean`);
      continue;
    }
    await githubApi(`contents/${path}`, token, repo, {
      method: 'PUT',
      body: JSON.stringify({
        message: `chore(release-notes): reset after ${version}`,
        content: Buffer.from(template, 'utf8').toString('base64'),
        sha: current.sha,
        branch
      })
    });
    console.log(`${locale}: cleared`);
  }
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
