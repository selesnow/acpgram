// Защита тестов: сеть и унаследованные настройки бота.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inheritedNames } from './setup/env.mjs';

const guard = new URL('./setup/guard.mjs', import.meta.url).href;
const run = (code, env = {}) =>
  spawnSync(process.execPath, ['--import', guard, '--input-type=module', '-e', code], { env: { ...process.env, ...env }, encoding: 'utf8', cwd: fileURLToPath(new URL('..', import.meta.url)) });

test('унаследованные имена: настройки из .env.example и git-вход, остальное остаётся', () => {
  const example = '# комментарий\nTELEGRAM_BOT_TOKEN=\n# PROJECTS_ROOT=C:/x\n';
  const env = { TELEGRAM_BOT_TOKEN: '1', PROJECTS_ROOT: '2', ACPGRAM_HOME: '3', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'a', GIT_CONFIG_VALUE_0: 'b', GIT_CONFIG_GLOBAL: 'keep', PATH: 'keep' };
  assert.deepEqual(inheritedNames(env, example).sort(), ['ACPGRAM_HOME', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0', 'PROJECTS_ROOT', 'TELEGRAM_BOT_TOKEN']);
});

test('процесс тестов не видит настроек запущенного бота', () => {
  const res = run('process.stdout.write(String(process.env.PROJECTS_ROOT ?? "нет"))', { PROJECTS_ROOT: 'C:/prod' });
  assert.equal(res.stdout, 'нет');
  assert.equal(res.status, 0);
});

test('обращение в сеть роняет процесс, даже если ошибку проглотили', () => {
  const res = run('await fetch("https://api.example.invalid/bot123/x").catch(() => {})');
  assert.equal(res.status, 1);
  assert.match(res.stderr, /api\.example\.invalid/);
  assert.doesNotMatch(res.stderr, /bot123/, 'путь с токеном не печатается');
});

test('локальные адреса разрешены', () => {
  const res = run('import http from "node:http"; const s = http.createServer((q, r) => r.end("ok")); await new Promise((d) => s.listen(0, "127.0.0.1", d)); process.stdout.write(await (await fetch(`http://127.0.0.1:${s.address().port}`)).text()); s.close();');
  assert.equal(res.stdout, 'ok');
  assert.equal(res.status, 0);
});
