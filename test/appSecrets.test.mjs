import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { MASK, collectSecrets, createMasker, createRegistry, looksLikePath, looksSecret, parseEnvText } from '../src/app/secrets.mjs';
import { validateAppConfig } from '../src/app/config.mjs';

const TOKEN = 'sk-test-ABCDEF1234567890';
const tmp = () => mkdtempSync(join(tmpdir(), 'acpsec-'));

test('parseEnvText: кавычки, export, комментарии', () => {
  const r = parseEnvText(`# c\nA=plainvalue1\nexport B="quoted value 2"\nC='single 3' # tail\nD=val4 # note\n\nbad line`);
  assert.deepEqual(r, [{ name: 'A', value: 'plainvalue1' }, { name: 'B', value: 'quoted value 2' }, { name: 'C', value: 'single 3' }, { name: 'D', value: 'val4' }]);
});

test('looksSecret: короткие, булевы, числа, пути и адреса отсеиваются', () => {
  for (const v of ['', 'short', 'true', 'false', '12345678', String.raw`C:\Users\x\data`, '/usr/local/my-bin', './rel/path', 'https://example.com/api']) assert.equal(looksSecret(v), false, v);
  for (const v of [TOKEN, 'abcdefgh12', 'https://user:pass1234@host.io/x']) assert.equal(looksSecret(v), true, v);
});

test('collectSecrets: .env и .Renviron приложения, свои файлы, окружение; отсев коротких', () => {
  const dir = tmp();
  try {
    writeFileSync(join(dir, '.env'), `API_KEY=${TOKEN}\nPORT=8080\nDEBUG=true\n`);
    writeFileSync(join(dir, '.Renviron'), 'DB_PASS=renviron-secret-1\n');
    writeFileSync(join(dir, 'extra.txt'), 'X=extra-file-secret-9\n');
    const entries = collectSecrets({ project: dir, files: ['extra.txt'], env: { BOT_TOKEN: 'env-bot-token-value', PATH: '/usr/bin' } });
    const names = entries.map((e) => e.name).sort();
    assert.deepEqual(names, ['API_KEY', 'BOT_TOKEN', 'DB_PASS', 'X']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('маскирование: исходный, URL- и JSON-вид; имена найденного без значений', () => {
  const v = 'p@ss"word/12345';
  const m = createMasker([{ name: 'DB_PASS', value: v }]);
  const text = `plain ${v}, url ${encodeURIComponent(v)}, json ${JSON.stringify(v)}`;
  const out = m.mask(text);
  assert.equal(out.includes('word/12345'), false);
  assert.equal(out.includes('word%2F12345'), false);
  assert.equal([...out.matchAll(new RegExp(MASK, 'g'))].length, 3);
  assert.deepEqual([...m.found], ['DB_PASS']);
  assert.equal(m.has(text), true);
  assert.equal(m.has('ничего'), false);
});

test('поток: хвост, совпадающий с началом секрета, скрывается; обычный текст и короткий хвост — нет', () => {
  const m = createMasker([{ name: 'K', value: TOKEN }]);
  assert.equal(m.maskStream(`ключ ${TOKEN.slice(0, 10)}`), 'ключ …');
  assert.equal(m.maskStream(`ключ ${TOKEN}`), `ключ ${MASK}`);
  assert.equal(m.maskStream('обычный текст'), 'обычный текст');
  assert.equal(m.maskStream('конец sk-'), 'конец sk-');
});

test('реестр перечитывается при смене файла', () => {
  const dir = tmp();
  try {
    const f = join(dir, '.env');
    writeFileSync(f, 'K1=first-secret-value\n');
    const reg = createRegistry(() => ({ project: dir, env: {} }), { ttlMs: 0 });
    assert.equal(reg.masker().has('first-secret-value'), true);
    writeFileSync(f, 'K2=second-secret-value\n');
    assert.equal(reg.masker().has('second-secret-value'), true);
    assert.equal(reg.masker().has('first-secret-value'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('app.json: secrets.files и minLength нормализуются, ошибки типов ловятся', () => {
  const dir = tmp();
  try {
    mkdirSync(join(dir, 'work'));
    const base = { name: 'A', engines: { mode: 'fixed', default: 'gemini', allowed: { gemini: {} } } };
    const ok = validateAppConfig({ ...base, secrets: { files: ['~/.Renviron', 'cfg/.env'], minLength: 10 } }, { engineIds: ['gemini'], projectDir: dir });
    assert.deepEqual(ok.config.secrets, { files: ['~/.Renviron', 'cfg/.env'], minLength: 10 });
    assert.deepEqual(validateAppConfig(base, { engineIds: ['gemini'], projectDir: dir }).config.secrets, { files: [], minLength: 8 });
    assert.equal(validateAppConfig({ ...base, secrets: { files: 'x' } }, { engineIds: ['gemini'], projectDir: dir }).ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('looksLikePath: base64-ключ с «/» в начале — не путь, существующий путь и путь с точкой — путь', () => {
  const aws = '/k3J9qXvB7mPz2Lw8RtYa0NcE5uHg4FdS1oKiVb6';
  assert.equal(looksLikePath(aws, () => false), false);
  assert.equal(looksSecret(aws, 8, () => false), true);
  assert.equal(looksLikePath('/usr/bin', () => true), true);
  assert.equal(looksLikePath('/opt/app/data.csv', () => false), true);
  assert.equal(looksLikePath(String.raw`C:\data`, () => false), true);
});

test('.env бота: только переменные с секретными именами; .env приложения — все значения', () => {
  const dir = mkdtempSync(join(tmpdir(), 'acpsec-'));
  try {
    const botEnv = join(dir, 'bot.env');
    writeFileSync(botEnv, ['CLAUDE_COMMAND=claude-agent-acp', 'CODEX_ADMIN_MODE=agent-full-access', 'TELEGRAM_BOT_TOKEN=123456:bot-token-value', ''].join('\n'));
    const app = join(dir, 'app');
    mkdirSync(app);
    writeFileSync(join(app, '.env'), 'DB_HOST_NAME=internal-db-host-01\n');
    const names = collectSecrets({ project: app, envPath: botEnv, env: {} }).map((e) => e.name).sort();
    assert.deepEqual(names, ['DB_HOST_NAME', 'TELEGRAM_BOT_TOKEN']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('метка замены задаётся (язык пользователя), по умолчанию — нейтральная', () => {
  const m = createMasker([{ name: 'K', value: TOKEN }], { mask: '‹секрет скрыт›' });
  assert.equal(m.mask(`x ${TOKEN}`), 'x ‹секрет скрыт›');
  assert.equal(createMasker([{ name: 'K', value: TOKEN }]).mask(TOKEN), MASK);
});

test('реестр: без изменений файлов не перечитывает их; reload перечитывает сразу', () => {
  const dir = mkdtempSync(join(tmpdir(), 'acpsec-'));
  try {
    const f = join(dir, '.env');
    writeFileSync(f, 'K1=first-secret-value\n');
    const reg = createRegistry(() => ({ project: dir, env: {} }), { ttlMs: 60_000 });
    const a = reg.entries();
    assert.equal(reg.entries(), a, 'в пределах TTL — тот же список');
    writeFileSync(f, 'K1=first-secret-value\nK2=second-secret-value\n');
    assert.equal(reg.entries().length, 1, 'до истечения TTL изменения не видны');
    assert.equal(reg.reload().length, 2, 'reload — сразу');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('isPlainUrl: обычный адрес — настройка; вебхук и адрес с токеном — секрет', async () => {
  const { isPlainUrl } = await import('../src/app/secrets.mjs');
  assert.equal(isPlainUrl('https://api.example.com/v1/reports?limit=10'), true);
  assert.equal(isPlainUrl('https://hooks.slack.com/services/T0AB12CD/B0XY34ZW/abcdEFGHijklMNOPqrstUVWX'), false);
  assert.equal(isPlainUrl('https://api.telegram.org/bot123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw/sendMessage'), false);
  assert.equal(isPlainUrl('https://user:pass@db.example.com'), false);
  assert.equal(looksSecret('https://hooks.slack.com/services/T0AB12CD/B0XY34ZW/abcdEFGHijklMNOPqrstUVWX'), true);
  assert.equal(looksSecret('https://api.example.com/v1'), false);
});
