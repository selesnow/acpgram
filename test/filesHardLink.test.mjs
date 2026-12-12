// Отправка файлов агента ([[send:путь]]): жёсткая ссылка на .env или файл каталога данных обходит проверку по пути.
// Модуль читает пути бота при загрузке, поэтому домашний каталог и корень проектов — временные.
import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-hardlink-')));
process.env.ACPGRAM_HOME = home;
process.env.TELEGRAM_BOT_TOKEN ??= 'test';
process.env.ALLOWED_USER_ID ??= '1';
mkdirSync(join(home, 'data'), { recursive: true });
writeFileSync(join(home, '.env'), 'TELEGRAM_BOT_TOKEN=secret-token\n');
writeFileSync(join(home, 'data', 'bot.db'), 'sqlite-secret');
writeFileSync(join(home, 'data', 'service.log'), 'log-secret');

const { resolveSendable } = await import('../src/files.mjs');

after(() => rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/** Жёсткая ссылка; null — файловая система их не поддерживает (тест тогда пропускается). */
function hardLink(target, linkPath) {
  try {
    linkSync(target, linkPath);
    return true;
  } catch (e) {
    if (['EPERM', 'ENOTSUP', 'EXDEV', 'EOPNOTSUPP'].includes(e.code)) return false;
    throw e;
  }
}

test('resolveSendable: жёсткая ссылка на .env и файлы каталога данных не отправляется', (t) => {
  const project = join(home, 'project');
  const outbox = join(home, 'data', 'outbox', '1');
  mkdirSync(project, { recursive: true });
  mkdirSync(outbox, { recursive: true });
  const ctx = { cwd: project, outbox };

  if (!hardLink(join(home, '.env'), join(project, 'notes.txt'))) return t.skip('жёсткие ссылки недоступны');
  assert.equal(resolveSendable(join(project, 'notes.txt'), ctx).reason, 'denied', '.env под именем notes.txt в проекте');

  assert.ok(hardLink(join(home, 'data', 'bot.db'), join(outbox, 'report.txt')));
  assert.equal(resolveSendable(join(outbox, 'report.txt'), ctx).reason, 'denied', 'база под именем report.txt в outbox');

  assert.ok(hardLink(join(home, 'data', 'service.log'), join(project, 'build.log')));
  assert.equal(resolveSendable(join(project, 'build.log'), ctx).reason, 'denied', 'журнал бота');
});

test('resolveSendable: обычные файлы, в том числе с несколькими ссылками, отправляются как раньше', (t) => {
  const project = join(home, 'project2');
  mkdirSync(project, { recursive: true });
  const ctx = { cwd: project, outbox: join(home, 'data', 'outbox', '2') };
  writeFileSync(join(project, 'a.txt'), 'data');
  assert.equal(resolveSendable(join(project, 'a.txt'), ctx).ok, true);

  // файл с двумя ссылками (так лежат пакеты pnpm), не связанный с секретами
  if (!hardLink(join(project, 'a.txt'), join(project, 'b.txt'))) return t.skip('жёсткие ссылки недоступны');
  const shared = resolveSendable(join(project, 'b.txt'), ctx);
  assert.equal(shared.ok, true);
  assert.equal(shared.buffer.toString(), 'data');
});
