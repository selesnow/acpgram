// Что бот умеет ждать от пользователя: срок, секретность, получатель. Изменение строки здесь — изменение поведения.
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-inputs-')));
process.env.ACPGRAM_HOME = home;
process.env.TELEGRAM_BOT_TOKEN ??= 'test';
process.env.ALLOWED_USER_ID ??= '1';

const { db } = await import('../src/ctx.mjs');
const { PENDING_INPUTS } = await import('../src/pendingInput.mjs');
const { INPUT_CONSUMERS } = await import('../src/inputRouter.mjs');

after(() => {
  db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const describe = (kind) => {
  const { ttl, secret, group = '-' } = PENDING_INPUTS[kind];
  const consumer = INPUT_CONSUMERS[kind];
  const how = ['text', 'file', 'request', 'viaSettings', 'viaAgent'].filter((key) => consumer?.[key]);
  return [kind, ttl / 60_000, secret ? 'секрет' : 'обычный', group, how.join('+'), consumer?.devOnly ? 'разработчик' : 'все'].join(' ');
};

const EXPECTED = `
escalation 10 обычный - text все
feedbackComment 10 обычный - text все
fileContent 10 обычный - text разработчик
fileName 10 обычный - text разработчик
fileUpload 10 обычный - file разработчик
gitBranch 10 обычный git text разработчик
gitBranchNew 10 обычный advanced text разработчик
gitBranchRename 10 обычный advanced text разработчик
gitCommitMessage 10 обычный advanced text разработчик
gitHostName 10 обычный git text разработчик
gitHostUrl 10 обычный git text разработчик
gitIssueBody 10 обычный advanced text разработчик
gitIssueComment 10 обычный advanced text разработчик
gitIssueTitle 10 обычный advanced text разработчик
gitLfsPattern 10 обычный advanced text разработчик
gitMessage 10 обычный git text разработчик
gitMrTitle 10 обычный publish text разработчик
gitNsSearch 10 обычный publish text разработчик
gitRemoteName 10 обычный advanced text разработчик
gitRemoteUrl 10 обычный advanced text разработчик
gitRepoName 10 обычный publish text разработчик
gitSearch 10 обычный git text разработчик
gitStashBranch 10 обычный advanced text разработчик
gitStashMessage 10 обычный advanced text разработчик
gitSubmodulePath 10 обычный advanced text разработчик
gitSubmoduleUrl 10 обычный advanced text разработчик
gitTagMessage 10 обычный advanced text разработчик
gitTagName 10 обычный advanced text разработчик
gitToken 10 секрет git text разработчик
newProject 10 обычный - text разработчик
profileEmail 10 обычный - text все
profileTz 10 обычный - text все
quickPrompt 10 обычный - text все
scheduleEdit 10 обычный - viaAgent все
skillSearch 10 обычный - text все
skillTask 10 обычный - request все
templateLabel 10 обычный - text все
templateRename 10 обычный - text все
templateRun 10 обычный - text все
templateText 10 обычный - text все
userRootNew 10 обычный - viaSettings все
userRootPath 10 обычный - viaSettings все
`;

test('виды ожидаемого ввода: срок, секретность, получатель', () => {
  const lines = EXPECTED.trim().split(/\r?\n/);
  assert.deepEqual(Object.keys(PENDING_INPUTS).sort().map(describe), lines);
  assert.deepEqual(Object.keys(INPUT_CONSUMERS).sort(), Object.keys(PENDING_INPUTS).sort());
});
