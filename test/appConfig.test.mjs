import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { appConfig, appEnabled, appReady, appStatus, inWritable, initApp, loadAppConfig, reloadApp, validateAppConfig } from '../src/app/config.mjs';

const engineIds = ['gemini', 'claude', 'opencode'];
const good = () => ({
  name: 'Аналитика',
  engines: { mode: 'choice', default: 'opencode', allowed: { opencode: { auth: 'shared', models: { mode: 'fixed', value: 'm1' } }, claude: { auth: 'personal', models: { mode: 'any' } } } },
  writable: ['work/', 'output'],
});
const tmp = () => mkdtempSync(join(tmpdir(), 'acpapp-'));
const writeConfig = (dir, obj) => {
  mkdirSync(join(dir, '.acpgram'), { recursive: true });
  writeFileSync(join(dir, '.acpgram', 'app.json'), typeof obj === 'string' ? obj : JSON.stringify(obj));
};

test('validateAppConfig: корректный конфиг нормализуется, умолчания ui безопасные', () => {
  const dir = tmp();
  try {
    const r = validateAppConfig(good(), { engineIds, projectDir: dir });
    assert.equal(r.ok, true);
    assert.deepEqual(r.config.writable, ['work/', 'output/']);
    assert.deepEqual(r.config.ui, { showSteps: true, showTokens: false, showModel: false });
    assert.equal(r.config.engines.allowed.opencode.models.values[0], 'm1');
    assert.equal(r.config.schedule.enabled, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('validateAppConfig: ошибки собираются все сразу', () => {
  const r = validateAppConfig({ engines: { mode: 'x', allowed: { nope: {} } } }, { engineIds, projectDir: tmp() });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.field === 'name' && e.code === 'nameRequired'));
  assert.ok(r.errors.some((e) => e.field === 'engines.mode' && e.code === 'badEnum'));
  assert.ok(r.errors.some((e) => e.field === 'engines.allowed.nope' && e.code === 'unknownEngine'));
});

test('validateAppConfig: fixed допускает один движок, default обязан быть в allowed', () => {
  const dir = tmp();
  const two = { ...good(), engines: { ...good().engines, mode: 'fixed' } };
  assert.equal(validateAppConfig(two, { engineIds, projectDir: dir }).ok, false);
  const bad = { ...good(), engines: { ...good().engines, default: 'gemini' } };
  assert.ok(validateAppConfig(bad, { engineIds, projectDir: dir }).errors.some((e) => e.field === 'engines.default' && e.code === 'defaultNotAllowed' && e.vars.id === 'gemini'));
  const one = { name: 'x', engines: { mode: 'fixed', allowed: { claude: {} } } };
  const r = validateAppConfig(one, { engineIds, projectDir: dir });
  assert.equal(r.ok, true);
  assert.equal(r.config.engines.default, 'claude');
  assert.equal(r.config.engines.allowed.claude.auth, 'shared');
  rmSync(dir, { recursive: true, force: true });
});

test('validateAppConfig: политики моделей и входа проверяются', () => {
  const dir = tmp();
  const mk = (models, auth = 'shared') => ({ name: 'x', engines: { mode: 'fixed', allowed: { claude: { auth, models } } } });
  assert.equal(validateAppConfig(mk({ mode: 'list', values: ['a', 'b'] }), { engineIds, projectDir: dir }).ok, true);
  assert.equal(validateAppConfig(mk({ mode: 'list', values: [] }), { engineIds, projectDir: dir }).ok, false);
  assert.equal(validateAppConfig(mk({ mode: 'fixed' }), { engineIds, projectDir: dir }).ok, false);
  assert.equal(validateAppConfig(mk({ mode: 'weird' }), { engineIds, projectDir: dir }).ok, false);
  assert.equal(validateAppConfig(mk({ mode: 'any' }, 'both'), { engineIds, projectDir: dir }).ok, true);
  assert.equal(validateAppConfig(mk({ mode: 'any' }, 'nobody'), { engineIds, projectDir: dir }).ok, false);
  rmSync(dir, { recursive: true, force: true });
});

test('validateAppConfig: writable — только относительные пути внутри проекта', () => {
  const dir = tmp();
  for (const p of ['..', '../x', 'a/../../x', '/abs', 'C:\\x', '\\\\srv\\share', '.', '', '.git', '.acpgram/x']) {
    const r = validateAppConfig({ ...good(), writable: [p] }, { engineIds, projectDir: dir });
    assert.equal(r.ok, false, `«${p}» должен быть отклонён`);
  }
  rmSync(dir, { recursive: true, force: true });
});

test('validateAppConfig: ссылка внутри writable отклоняется', (t) => {
  const dir = tmp();
  const outside = tmp();
  try {
    symlinkSync(outside, join(dir, 'link'), 'junction');
  } catch {
    t.skip('ссылки недоступны');
    return;
  }
  assert.equal(validateAppConfig({ ...good(), writable: ['link/sub'] }, { engineIds, projectDir: dir }).ok, false);
  rmSync(dir, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

test('loadAppConfig: нет файла, битый JSON, корректный файл', () => {
  const dir = tmp();
  try {
    assert.equal(loadAppConfig(dir, { engineIds }).ok, false);
    writeConfig(dir, '{ не json');
    assert.equal(loadAppConfig(dir, { engineIds }).errors[0].code, 'badJson');
    writeConfig(dir, '\uFEFF' + JSON.stringify(good()));
    assert.equal(loadAppConfig(dir, { engineIds }).ok, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('состояние: без APP_PROJECT режим выключен; ошибка конфига — включено, но не готово', () => {
  const dir = tmp();
  try {
    initApp('', { engineIds });
    assert.equal(appEnabled(), false);
    assert.equal(appReady(), false);
    assert.equal(appConfig(), null);
    assert.deepEqual(appStatus().errors, []);

    initApp(dir, { engineIds });
    assert.equal(appEnabled(), true);
    assert.equal(appReady(), false);
    assert.ok(appStatus().errors.length > 0);

    writeConfig(dir, good());
    reloadApp({ engineIds });
    assert.equal(appReady(), true);
    assert.equal(appConfig().name, 'Аналитика');
    assert.equal(inWritable(join(dir, 'work', 'a', 'b.txt')), true);
    assert.equal(inWritable(join(dir, 'AGENTS.md')), false);
    assert.equal(inWritable(resolve(dir, '..', 'x')), false);
    assert.equal(inWritable(join(dir, 'work')), true);
    assert.equal(inWritable(join(dir, 'workshop', 'x')), false);
  } finally {
    initApp('', { engineIds });
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ошибки конфига: у каждого кода есть перевод на en, ru, uk и подстановки не остаются пустыми', async () => {
  const { MESSAGES, t } = await import('../src/i18n.mjs');
  const { errorLine, errorPlain } = await import('../src/app/errorText.mjs');
  const src = (await import('node:fs')).readFileSync(new URL('../src/app/config.mjs', import.meta.url), 'utf8');
  const codes = new Set([...src.matchAll(/fail\([^,]+,\s*'(\w+)'/g)].map((m) => m[1]).concat([...src.matchAll(/bad\('(\w+)'\)/g)].map((m) => m[1])));
  assert.ok(codes.size >= 20, `найдены коды ошибок: ${codes.size}`);
  for (const code of codes) {
    const entry = MESSAGES[`app.err.${code}`];
    assert.ok(entry, `нет перевода app.err.${code}`);
    for (const lang of ['en', 'ru', 'uk']) assert.ok(entry[lang]?.trim(), `app.err.${code}: пусто на ${lang}`);
  }
  const e = { field: 'writable', code: 'pathDotDot', vars: { path: '../x' } };
  assert.equal(errorLine(e, t, 'en'), 'writable: «../x»: «..» is not allowed');
  assert.equal(errorLine(e, t, 'ru'), 'writable: «../x»: «..» запрещено');
  assert.equal(errorPlain(e), 'writable: pathDotDot {"path":"../x"}');
  // структурированная ошибка не зависит от языка интерфейса
  const r = validateAppConfig({ name: 'x', engines: { mode: 'fixed', allowed: { nope: {} } } }, { engineIds, projectDir: tmp() });
  assert.deepEqual(r.errors.find((x) => x.code === 'unknownEngine'), { field: 'engines.allowed.nope', code: 'unknownEngine' });
});

test('schedule: умолчания и новые поля timezone, minIntervalMinutes, catchUpHours', () => {
  const dir = tmp();
  try {
    const def = validateAppConfig(good(), { engineIds, projectDir: dir });
    assert.deepEqual(def.config.schedule, { enabled: false, maxPerUser: 5, timezone: null, minIntervalMinutes: 60, catchUpHours: 12, pinScripts: false });
    const r = validateAppConfig({ ...good(), schedule: { enabled: true, maxPerUser: 3, timezone: 'Europe/Kyiv', minIntervalMinutes: 30, catchUpHours: 0 } }, { engineIds, projectDir: dir });
    assert.equal(r.ok, true);
    assert.deepEqual(r.config.schedule, { enabled: true, maxPerUser: 3, timezone: 'Europe/Kyiv', minIntervalMinutes: 30, catchUpHours: 0, pinScripts: false });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('schedule: неверный пояс, диапазоны и тип раздела — структурированные ошибки', () => {
  const dir = tmp();
  try {
    const r = validateAppConfig({ ...good(), schedule: { timezone: 'Mars/Base', minIntervalMinutes: 0, catchUpHours: 1000 } }, { engineIds, projectDir: dir });
    assert.equal(r.ok, false);
    assert.deepEqual(r.errors.find((e) => e.field === 'schedule.timezone'), { field: 'schedule.timezone', code: 'badTimezone', vars: { value: 'Mars/Base' } });
    assert.equal(r.errors.find((e) => e.field === 'schedule.minIntervalMinutes').code, 'badRange');
    assert.equal(r.errors.find((e) => e.field === 'schedule.catchUpHours').code, 'badRange');
    const bad = validateAppConfig({ ...good(), schedule: 5 }, { engineIds, projectDir: dir });
    assert.ok(bad.errors.some((e) => e.field === 'schedule' && e.code === 'notObject'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('schedule.pinScripts: булево значение принимается, иначе ошибка', () => {
  const dir = tmp();
  try {
    const ok = validateAppConfig({ ...good(), schedule: { enabled: true, pinScripts: true } }, { engineIds, projectDir: dir });
    assert.equal(ok.ok, true);
    assert.equal(ok.config.schedule.pinScripts, true);
    const bad = validateAppConfig({ ...good(), schedule: { enabled: true, pinScripts: 'yes' } }, { engineIds, projectDir: dir });
    assert.equal(bad.ok, false);
    assert.ok(bad.errors.some((e) => e.field === 'schedule.pinScripts'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
