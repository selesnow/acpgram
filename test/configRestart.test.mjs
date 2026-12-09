import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { beginRestartWatch, envBackupPath, finishRestartWatch, readRestartMarker, writeRestartMarker } from '../src/configRestart.mjs';
import { restartNotice } from '../src/settingsUi.mjs';

const setup = () => {
  const dir = mkdtempSync(join(tmpdir(), 'acpgram-cfg-'));
  const envPath = join(dir, '.env');
  return { dir, envPath };
};

test('без маркера запуск не меняет .env', () => {
  const { dir, envPath } = setup();
  writeFileSync(envPath, 'MAX_AGENTS=5\n');
  assert.deepEqual(beginRestartWatch({ dataDir: dir, envPath }), { rolledBack: false });
  assert.equal(readFileSync(envPath, 'utf8'), 'MAX_AGENTS=5\n');
  assert.equal(readRestartMarker(dir), null);
});

test('после перезапуска считаются попытки старта; после двух неудачных — откат к бэкапу', () => {
  const { dir, envPath } = setup();
  writeFileSync(envPath, 'MAX_AGENTS=99999\n'); // «сломанный» новый конфиг
  writeFileSync(envBackupPath(dir), 'MAX_AGENTS=3\n');
  writeRestartMarker(dir, { keys: ['MAX_AGENTS'], attempts: 0 });

  assert.equal(beginRestartWatch({ dataDir: dir, envPath }).rolledBack, false, 'первая попытка');
  assert.equal(readRestartMarker(dir).attempts, 1);
  assert.equal(beginRestartWatch({ dataDir: dir, envPath }).rolledBack, false, 'вторая попытка');
  assert.equal(readFileSync(envPath, 'utf8'), 'MAX_AGENTS=99999\n', 'пока не откатываем');

  const third = beginRestartWatch({ dataDir: dir, envPath });
  assert.equal(third.rolledBack, true);
  assert.equal(readFileSync(envPath, 'utf8'), 'MAX_AGENTS=3\n');
  const marker = readRestartMarker(dir);
  assert.equal(marker.rolledBack, true);
  assert.deepEqual(marker.keys, ['MAX_AGENTS']);
});

test('успешный старт: finishRestartWatch возвращает маркер и убирает маркер и бэкап', () => {
  const { dir, envPath } = setup();
  writeFileSync(envPath, 'MAX_AGENTS=4\n');
  writeFileSync(envBackupPath(dir), 'MAX_AGENTS=3\n');
  writeRestartMarker(dir, { keys: ['MAX_AGENTS'], attempts: 1 });
  const marker = finishRestartWatch({ dataDir: dir });
  assert.deepEqual(marker.keys, ['MAX_AGENTS']);
  assert.equal(readRestartMarker(dir), null);
  assert.equal(existsSync(envBackupPath(dir)), false);
  assert.equal(readFileSync(envPath, 'utf8'), 'MAX_AGENTS=4\n', 'новый конфиг остаётся');
});

test('finishRestartWatch без маркера не трогает бэкап несохранённых изменений', () => {
  const { dir } = setup();
  writeFileSync(envBackupPath(dir), 'MAX_AGENTS=3\n');
  assert.equal(finishRestartWatch({ dataDir: dir }), null);
  assert.equal(existsSync(envBackupPath(dir)), true);
});

test('restartNotice: текст о перезапуске и об откате, без маркера — ничего', () => {
  assert.equal(restartNotice(null, 'ru'), null);
  assert.match(restartNotice({ keys: ['MAX_AGENTS', 'DEFAULT_LANG'] }, 'ru'), /MAX_AGENTS, DEFAULT_LANG/);
  assert.match(restartNotice({ keys: ['ADMIN_SANDBOX'], rolledBack: true }, 'en'), /previous \.env was restored/);
});
