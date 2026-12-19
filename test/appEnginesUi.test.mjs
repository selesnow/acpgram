import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'acpgram-app-engines-ui-'));
process.env.ACPGRAM_HOME = home;
mkdirSync(join(home, 'data'), { recursive: true });
const { db } = await import('../src/ctx.mjs');
const { initApp } = await import('../src/app/config.mjs');
const { appEnginesView, appView } = await import('../src/appUi.mjs');
const { ENGINES } = await import('../src/engines.mjs');

const project = join(home, 'project');
const engineIds = Object.keys(ENGINES);
const writeConfig = (config) => {
  mkdirSync(join(project, '.acpgram'), { recursive: true });
  writeFileSync(join(project, '.acpgram', 'app.json'), `${JSON.stringify(config, null, 2)}\n`, 'utf8');
};
const base = {
  name: 'Demo App',
  engines: { mode: 'fixed', default: 'opencode', allowed: { opencode: { auth: 'shared', models: { mode: 'any' } } } },
  ui: { showSteps: true, showTokens: false, showModel: false },
  writable: ['work/'],
};

after(() => {
  initApp('', { engineIds });
  db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('экран «Движки приложения»: список, отметки и кнопки, в настройках приложения есть вход', () => {
  writeConfig(base);
  initApp(project, { engineIds });
  const view = appEnginesView('ru');
  assert.match(view.text, /Движки приложения/);
  assert.match(view.text, /По умолчанию: opencode · режим: fixed/);
  assert.match(view.text, /✅ OpenCode \(opencode\) — по умолчанию/);
  assert.match(view.text, /⬜ Claude Code \(claude\)/);
  assert.match(view.text, /коммитятся в \.acpgram\/app\.json/);
  const buttons = view.markup.inline_keyboard.flat();
  assert.ok(buttons.some((b) => b.callback_data === 'cfg:aet:claude'), 'кнопка включения движка');
  assert.ok(buttons.some((b) => b.callback_data === 'cfg:aet:opencode'), 'кнопка выключения движка');
  assert.ok(!buttons.some((b) => b.callback_data === 'cfg:aed:claude'), 'у выключенного движка нет выбора основным');
  assert.ok(buttons.some((b) => b.callback_data === 'cfg:a'), 'кнопка «Назад»');
  for (const b of buttons) assert.ok(Buffer.byteLength(b.callback_data) <= 64, b.callback_data);

  const app = appView('ru');
  assert.ok(app.markup.inline_keyboard.flat().some((b) => b.callback_data === 'cfg:ae'), 'кнопка «Движки приложения» в экране приложения');
});

test('экран «Движки приложения»: у нескольких движков есть выбор основного', () => {
  writeConfig({
    ...base,
    engines: {
      mode: 'choice',
      default: 'opencode',
      allowed: {
        opencode: { auth: 'shared', models: { mode: 'any' } },
        claude: { auth: 'personal', models: { mode: 'any' } },
      },
    },
  });
  initApp('', { engineIds });
  initApp(project, { engineIds });
  const view = appEnginesView('ru');
  assert.match(view.text, /По умолчанию: opencode · режим: choice/);
  assert.match(view.text, /✅ Claude Code \(claude\)/);
  const buttons = view.markup.inline_keyboard.flat();
  assert.ok(buttons.some((b) => b.callback_data === 'cfg:aed:claude'), 'кнопка «сделать основным»');
  assert.ok(!buttons.some((b) => b.callback_data === 'cfg:aed:opencode'), 'у текущего основного кнопки нет');
  for (const b of buttons) assert.ok(Buffer.byteLength(b.callback_data) <= 64, b.callback_data);
});

test('экран «Движки приложения» без готового конфига: подсказка и возврат', () => {
  initApp('', { engineIds });
  const view = appEnginesView('en');
  assert.match(view.text, /not ready/);
  assert.ok(view.markup.inline_keyboard.flat().some((b) => b.callback_data === 'cfg:a'));
});
