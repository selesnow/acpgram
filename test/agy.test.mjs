import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { after, test } from 'node:test';
import { agyAppDir, agyDirsArgs, agyGeminiDir, agyHasLogin, agyLoginMarker, ensureAgyDirs } from '../src/engines/helpers/agy.mjs';

const base = mkdtempSync(join(tmpdir(), 'acpgram-agy-'));
const globalHome = mkdtempSync(join(tmpdir(), 'acpgram-agy-global-'));

after(() => {
  for (const dir of [base, globalHome]) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('ensureAgyDirs: каталоги сотрудника и перенос только modelProvider', () => {
  const globalSettings = join(globalHome, '.gemini', 'antigravity-cli');
  mkdirSync(globalSettings, { recursive: true });
  writeFileSync(join(globalSettings, 'settings.json'), JSON.stringify({ modelProvider: 'gemini', apiKey: 'secret-key' }));

  const dirs = ensureAgyDirs({ userId: 5 }, base, globalHome);
  assert.equal(dirs.geminiDir, agyGeminiDir(5, base));
  assert.equal(dirs.appDir, agyAppDir(5, base));
  for (const dir of [agyGeminiDir(5, base), agyAppDir(5, base), join(agyGeminiDir(5, base), 'antigravity')]) {
    assert.equal(existsSync(dir), true, dir);
  }
  const settings = JSON.parse(readFileSync(join(agyAppDir(5, base), 'settings.json'), 'utf8'));
  assert.deepEqual(settings, { modelProvider: 'gemini' }, 'секреты чужих настроек не копируются');
});

test('agyDirsArgs: одинаковые флаги каталогов для входа и сессии', () => {
  // `--app-data-dir` не передаём: agy принимает только относительный путь, а по умолчанию берёт `antigravity-cli`
  // внутри `--gemini-dir` — это и есть каталог приложения сотрудника (`agyAppDir`).
  const args = agyDirsArgs({ userId: 6 }, base);
  assert.deepEqual(args, ['--gemini-dir', agyGeminiDir(6, base)]);
  assert.equal(args.includes('--app-data-dir'), false, 'абсолютный путь в --app-data-dir ломает языковой сервер agy');
  assert.equal(agyAppDir(6, base).startsWith(`${agyGeminiDir(6, base)}${sep}`), true);
});

test('agyHasLogin: отметка входа бота или state.json CLI', () => {
  assert.equal(agyHasLogin(7, base), false);
  mkdirSync(join(agyGeminiDir(7, base), 'antigravity'), { recursive: true });
  writeFileSync(agyLoginMarker(7, base), 'ok\n');
  assert.equal(agyHasLogin(7, base), true);

  mkdirSync(join(agyGeminiDir(8, base), 'antigravity'), { recursive: true });
  writeFileSync(join(agyGeminiDir(8, base), 'antigravity', 'state.json'), '{}\n');
  assert.equal(agyHasLogin(8, base), true);
  assert.equal(agyHasLogin(9, base), false, 'вход одного сотрудника не виден другому');
});

test('ensureAgyDirs: изолированная среда приложения — каталоги в envHome и без переноса глобальных настроек', () => {
  const globalSettings = join(globalHome, '.gemini', 'antigravity-cli');
  mkdirSync(globalSettings, { recursive: true });
  writeFileSync(join(globalSettings, 'settings.json'), JSON.stringify({ modelProvider: 'gemini' }));
  const root = join(base, 'app-user');
  const who = { userId: 15, envHome: root };
  const dirs = ensureAgyDirs(who, base, globalHome);
  assert.equal(dirs.geminiDir, join(root, '.gemini'));
  assert.equal(dirs.appDir, join(root, '.gemini', 'antigravity-cli'));
  assert.equal(existsSync(join(dirs.appDir, 'settings.json')), false, 'глобальный modelProvider не переносится');
});

test('ensureAgyDirs: на личном входе убирается перенесённый modelProvider, но свой выбор сотрудника сохраняется', () => {
  const globalSettings = join(globalHome, '.gemini', 'antigravity-cli');
  mkdirSync(globalSettings, { recursive: true });
  writeFileSync(join(globalSettings, 'settings.json'), JSON.stringify({ modelProvider: 'gemini' }));

  // 1) Был общий режим → перенесли modelProvider → перешли на личный вход: файл удаляется целиком
  ensureAgyDirs({ userId: 10 }, base, globalHome);
  const s10 = join(agyAppDir(10, base), 'settings.json');
  assert.equal(existsSync(s10), true);
  ensureAgyDirs({ userId: 10, auth: { mode: 'personal' } }, base, globalHome);
  assert.equal(existsSync(s10), false, 'пустой settings.json после удаления перенесённого modelProvider убран');

  // 2) Если в settings.json есть другие настройки сотрудника — убирается только перенесённый modelProvider
  ensureAgyDirs({ userId: 11 }, base, globalHome);
  const s11 = join(agyAppDir(11, base), 'settings.json');
  writeFileSync(s11, JSON.stringify({ modelProvider: 'gemini', theme: 'dark' }));
  ensureAgyDirs({ userId: 11, auth: { mode: 'personal' } }, base, globalHome);
  assert.deepEqual(JSON.parse(readFileSync(s11, 'utf8')), { theme: 'dark' });

  // 3) Если сотрудник сам поменял modelProvider — на личном входе его выбор не трогается
  ensureAgyDirs({ userId: 12 }, base, globalHome);
  const s12 = join(agyAppDir(12, base), 'settings.json');
  writeFileSync(s12, JSON.stringify({ modelProvider: 'custom' }));
  ensureAgyDirs({ userId: 12, auth: { mode: 'personal' } }, base, globalHome);
  assert.deepEqual(JSON.parse(readFileSync(s12, 'utf8')), { modelProvider: 'custom' });

  // 4) Если settings.json создан самим сотрудником (без переноса) — не трогается
  mkdirSync(agyAppDir(13, base), { recursive: true });
  const s13 = join(agyAppDir(13, base), 'settings.json');
  writeFileSync(s13, JSON.stringify({ modelProvider: 'gemini' }));
  ensureAgyDirs({ userId: 13, auth: { mode: 'personal' } }, base, globalHome);
  assert.deepEqual(JSON.parse(readFileSync(s13, 'utf8')), { modelProvider: 'gemini' });
});
