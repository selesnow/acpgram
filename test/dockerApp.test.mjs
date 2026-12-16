import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const compose = readFileSync(new URL('../docker/app/docker-compose.yml', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');

test('docker/app: проект на чтение, запись — только папка writable, данные бота отдельным томом', () => {
  assert.match(compose, /^services:\n {2}acpgram:/m);
  assert.match(compose, /:\/app-project:ro$/m);
  assert.match(compose, /:\/app-project\/work:rw$/m);
  assert.match(compose, /- \.\/data:\/home\/node\/\.acpgram$/m);
  assert.match(compose, /APP_PROJECT: \/app-project/);
  assert.match(compose, /ACPGRAM_HOME:/);
  assert.match(compose, /ACPGRAM_INSTANCE:/);
  assert.ok(!/\t/.test(compose), 'в YAML нет табуляций');
});
