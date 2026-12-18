// Отображение для пользователя приложения: подвал ответа (ui), экран /start, приветствие из файла.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { initApp, readHelp, readWelcome } from '../src/app/config.mjs';
import { finalExtras } from '../src/uiProgress.mjs';
import { startView } from '../src/uiStart.mjs';

const steps = [{ toolCallId: '1', kind: 'read', title: 'Читаю файл', status: 'completed' }];
const usage = { model: 'claude-x', effort: 'high', total: 12345, contextPct: 40, cost: 0.1234 };
const extras = (ui) => finalExtras({ steps, elapsedMs: 4000, project: 'proj', engine: 'Claude', usage, lang: 'en', ui });

test('подвал ответа: без ui — всё, как у разработчика', () => {
  const out = extras(undefined);
  assert.match(out, /claude-x/);
  assert.match(out, /12\.3k|12,3k|12345/);
  assert.match(out, /💲/);
  assert.match(out, /📁 proj/);
  assert.match(out, /<details>/);
});

test('подвал ответа: ui скрывает токены, стоимость, модель и ход работы, время остаётся', () => {
  const out = extras({ showSteps: false, showTokens: false, showModel: false });
  assert.ok(!out.includes('claude-x'));
  assert.ok(!out.includes('high'));
  assert.ok(!out.includes('💲'));
  assert.ok(!out.includes('<details>'));
  assert.match(out, /Claude/, 'название движка остаётся');
  assert.match(out, /⏱/);
});

test('подвал ответа: каждая настройка ui действует отдельно', () => {
  assert.ok(extras({ showTokens: false }).includes('claude-x'));
  assert.ok(!extras({ showTokens: false }).includes('💲'));
  assert.ok(!extras({ showModel: false }).includes('claude-x'));
  assert.ok(extras({ showModel: false }).includes('💲'));
  assert.ok(!extras({ showSteps: false }).includes('<details>'));
});

test('/start пользователя приложения: название, приветствие, без уровня и пути', () => {
  const view = startView({ level: 'App user', project: 'SECRET-PATH', engine: 'Claude', model: 'm', isAdmin: false, lang: 'en', app: { name: 'Аналитика', welcome: 'Привет! Спросите про данные.', showModel: false } });
  assert.match(view, /Аналитика/);
  assert.match(view, /Привет! Спросите про данные\./);
  assert.ok(!view.includes('SECRET-PATH'));
  assert.ok(!view.includes('App user'));
  assert.ok(!view.includes('Engine:'), 'движок и модель скрыты, пока showModel=false');
});

test('/start пользователя приложения: showModel показывает движок и модель, нет приветствия — текст по умолчанию', () => {
  const view = startView({ level: 'x', project: 'p', engine: 'Claude', model: 'sonnet', isAdmin: false, lang: 'en', app: { name: 'App', welcome: null, showModel: true } });
  assert.match(view, /Engine:\*\* Claude/);
  assert.match(view, /Model:\*\* sonnet/);
  assert.match(view, /Write your request/);
});

test('/start пользователя приложения: теги Telegram из приветствия обезвреживаются', () => {
  const view = startView({ level: 'x', project: 'p', engine: 'E', isAdmin: false, lang: 'en', app: { name: 'A', welcome: '<tg-button type="callback_data" data="ui:users">x</tg-button>', showModel: false } });
  assert.ok(!view.includes('<tg-button type="callback_data" data="ui:users"'));
  assert.ok(view.includes('&lt;tg-button'));
});

test('/start разработчика не изменился: уровень и путь на месте', () => {
  const view = startView({ level: 'Standard', project: 'my/proj', engine: 'Claude', model: 'm', isAdmin: false, lang: 'en' });
  assert.match(view, /Standard/);
  assert.match(view, /my\/proj/);
});

test('/start: маска скрывает кнопки и пункты закрытых команд', () => {
  const view = startView({ level: 'x', project: 'p', engine: 'E', isAdmin: false, lang: 'en', allow: (n) => !['files', 'git', 'project', 'engine', 'model'].includes(n) });
  for (const closed of ['ui:files', 'ui:git', 'ui:project', 'ui:engine', 'ui:model']) assert.ok(!view.includes(closed), closed);
  for (const open of ['ui:new', 'ui:sessions', 'ui:close', 'ui:language']) assert.ok(view.includes(open), open);
});

test('readWelcome: читает файл из проекта, остальное — null', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'acpwelcome-'));
  const outside = mkdtempSync(join(tmpdir(), 'acpwelcome-out-'));
  try {
    mkdirSync(join(dir, 'docs'));
    writeFileSync(join(dir, 'welcome.md'), '﻿  Привет  \n');
    writeFileSync(join(dir, 'docs', 'hi.md'), 'вложенный');
    writeFileSync(join(outside, 'secret.md'), 'секрет');
    writeFileSync(join(dir, 'big.md'), 'x'.repeat(9000));
    initApp(dir, { engineIds: [] });
    assert.equal(readWelcome('welcome.md'), 'Привет');
    assert.equal(readWelcome('docs/hi.md'), 'вложенный');
    assert.equal(readWelcome('docs\\hi.md'), 'вложенный');
    assert.equal(readWelcome('nope.md'), null);
    assert.equal(readWelcome('../secret.md'), null);
    assert.equal(readWelcome(join(outside, 'secret.md')), null);
    assert.equal(readWelcome('big.md'), null);
    assert.equal(readWelcome(null), null);
    assert.equal(readWelcome(''), null);
    try {
      symlinkSync(join(outside, 'secret.md'), join(dir, 'link.md'));
      assert.equal(readWelcome('link.md'), null, 'ссылка наружу не читается');
    } catch {
      t.diagnostic('ссылки недоступны — часть проверки пропущена');
    }
  } finally {
    initApp('', { engineIds: [] });
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test('readHelp: читает файл из проекта до 16 КБ, остальное — null', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'acphelp-'));
  const outside = mkdtempSync(join(tmpdir(), 'acphelp-out-'));
  try {
    mkdirSync(join(dir, 'docs'));
    writeFileSync(join(dir, 'HELP.md'), '\uFEFF  # Справка  \n', 'utf8');
    writeFileSync(join(dir, 'docs', 'help.md'), 'вложенная', 'utf8');
    writeFileSync(join(outside, 'secret.md'), 'секрет', 'utf8');
    writeFileSync(join(dir, 'big.md'), 'x'.repeat(17 * 1024), 'utf8');
    initApp(dir, { engineIds: [] });
    assert.equal(readHelp('HELP.md'), '# Справка');
    assert.equal(readHelp('docs/help.md'), 'вложенная');
    assert.equal(readHelp('nope.md'), null);
    assert.equal(readHelp('../secret.md'), null);
    assert.equal(readHelp(join(outside, 'secret.md')), null);
    assert.equal(readHelp('big.md'), null);
    assert.equal(readHelp(null), null);
    try {
      symlinkSync(join(outside, 'secret.md'), join(dir, 'link.md'));
      assert.equal(readHelp('link.md'), null, 'ссылка наружу не читается');
    } catch {
      t.diagnostic('ссылки недоступны — часть проверки пропущена');
    }
  } finally {
    initApp('', { engineIds: [] });
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test('экран «Защита сервера»: чек-лист и подсказка на трёх языках', async () => {
  const { hardeningView } = await import('../src/appUi.mjs');
  const checks = [{ id: 'admin', status: 'warn', key: 'hard.admin.warn', vars: { user: 'bot' } }, { id: 'sandbox', status: 'na', key: 'hard.sandbox.na' }];
  for (const lang of ['en', 'ru', 'uk']) {
    const v = hardeningView(lang, checks);
    assert.match(v.text, /⚠️/);
    assert.match(v.text, /➖/);
    assert.match(v.text, /bot/);
    assert.equal(v.markup.inline_keyboard[0][0].callback_data, 'cfg:a');
  }
});
