import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { lastSyncSha } from '../scripts/publish-public.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const script = join(root, 'scripts', 'sync-github.mjs');

test('lastSyncSha: отметка синхронизации находится в любой точке истории', () => {
  assert.equal(lastSyncSha('\n\nabc123\n\ndef456\n'), 'abc123');
  assert.equal(lastSyncSha('  abc123\r\n\r\ndef456'), 'abc123');
  assert.equal(lastSyncSha('\n\n'), null);
  assert.equal(lastSyncSha(), null);
});

test("SEC-31: проверка находит публичный коммит синхронизации, а не внутренний SHA из trailer'а", () => {
  const repo = mkdtempSync(join(tmpdir(), 'acpgram-sync-history-'));
  try {
    const env = {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    };
    const git = (...args) => {
      const result = spawnSync('git', args, { cwd: repo, env, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      return result.stdout.trim();
    };
    git('init', '-q');
    writeFileSync(join(repo, 'sync.txt'), 'sync\n');
    git('add', 'sync.txt');
    git('commit', '-q', '-m', "Sync\n\nAcpGram-Sync: internal-only-sha");
    const syncSha = git('rev-parse', 'HEAD');
    writeFileSync(join(repo, 'direct.txt'), 'direct\n');
    git('add', 'direct.txt');
    git('commit', '-q', '-m', 'Direct GitHub commit');
    assert.equal(lastSyncSha(git('log', '-1', '--format=%H', '--grep=AcpGram-Sync:', 'HEAD')), syncSha);
  } finally {
    rmSync(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('sync-github: без --co-author релиз не начинается', () => {
  const home = mkdtempSync(join(tmpdir(), 'acpgram-sync-'));
  try {
    const notes = join(home, 'notes.md');
    writeFileSync(notes, 'Test release notes\n');
    const result = spawnSync(process.execPath, [script, '--notes', notes], { cwd: root, encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /--co-author/);
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
