// Частые запросы приложения (этап 4.1): разбор конфига, языки, шаблоны {поле}, версия списка;
// кнопки в /start и в новой теме, нажатие → сообщение агенту, ввод полей, устаревшая кнопка.
import { release } from '../src/dialogTurn.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fillPrompt, normalizeQuickPrompts, parsePromptData, pickLocalized, promptFields, promptLabel, promptRows, promptsVersion } from '../src/app/quickPrompts.mjs';

const parse = (raw) => {
  const errors = [];
  const list = normalizeQuickPrompts(raw, errors);
  return { list, errors };
};

test('quickPrompts: строки и объекты, пустое значение — отдельная ошибка', () => {
  const { list, errors } = parse(['Отчёт за вчера', { text: 'Сводка по {проект}', label: 'Сводка' }, { text: { ru: 'Привет', en: 'Hello' } }]);
  assert.deepEqual(errors, []);
  assert.equal(list.length, 3);
  assert.equal(list[0].text, 'Отчёт за вчера');
  assert.equal(list[1].label, 'Сводка');
  assert.deepEqual(list[2].text, { ru: 'Привет', en: 'Hello' });
  assert.deepEqual(parse(undefined), { list: [], errors: [] });
});

test('quickPrompts: структурированные ошибки с путём к полю', () => {
  const codes = (raw) => parse(raw).errors.map((e) => `${e.field}:${e.code}`);
  assert.deepEqual(codes('x'), ['quickPrompts:notArray']);
  assert.deepEqual(codes([1]), ['quickPrompts[0]:notPrompt']);
  assert.deepEqual(codes(['ok', '  ']), ['quickPrompts[1].text:textRequired']);
  assert.deepEqual(codes([{ text: 5 }]), ['quickPrompts[0].text:notString']);
  assert.deepEqual(codes([{ text: 'a'.repeat(2001) }]), ['quickPrompts[0].text:tooLong']);
  assert.deepEqual(codes([{ text: 'a', label: 'b'.repeat(41) }]), ['quickPrompts[0].label:tooLong']);
  assert.deepEqual(codes([{ text: { de: 'Hallo' } }]), ['quickPrompts[0].text.de:unknownLang']);
  assert.deepEqual(codes(Array.from({ length: 13 }, (_, i) => `q${i}`)), ['quickPrompts:tooMany']);
  assert.deepEqual(codes([{ text: '{a} {b} {c} {d} {e} {f}' }]), ['quickPrompts[0].text:tooManyFields']);
});

test('quickPrompts: язык → английский → первый доступный, подпись и обрезка', () => {
  const v = { ru: 'Привет', en: 'Hello' };
  assert.equal(pickLocalized(v, 'ru'), 'Привет');
  assert.equal(pickLocalized(v, 'uk'), 'Hello');
  assert.equal(pickLocalized({ uk: 'Вітаю' }, 'ru'), 'Вітаю');
  assert.equal(pickLocalized('как есть', 'uk'), 'как есть');
  assert.equal(promptLabel({ text: 'Текст', label: 'Метка' }, 'ru'), 'Метка');
  const long = promptLabel({ text: 'очень длинный текст запроса, который не помещается в кнопку целиком', label: null }, 'ru');
  assert.equal([...long].length, 40);
  assert.ok(long.endsWith('…'));
});

test('quickPrompts: поля {поле} находятся по порядку и подставляются', () => {
  assert.deepEqual(promptFields('Отчёт по {проект} за {период}, ещё раз {проект}'), ['проект', 'период']);
  assert.deepEqual(promptFields('без полей'), []);
  assert.equal(fillPrompt('Отчёт по {проект} за {период}', { проект: 'A', период: 'май' }), 'Отчёт по A за май');
  assert.equal(fillPrompt('Отчёт по {проект}', {}), 'Отчёт по {проект}', 'поле без значения остаётся');
});

test('quickPrompts: версия списка меняется вместе со списком, кнопки по две в ряд', () => {
  const a = parse(['a', 'b', 'c']).list;
  const b = parse(['a', 'b']).list;
  assert.notEqual(promptsVersion(a), promptsVersion(b));
  assert.equal(promptsVersion(a), promptsVersion(parse(['a', 'b', 'c']).list));
  const rows = promptRows(a, 'ru');
  assert.deepEqual(rows.map((r) => r.length), [2, 1]);
  const p = parsePromptData(rows[1][0].data);
  assert.equal(p.index, 2);
  assert.equal(p.version, promptsVersion(a));
  assert.equal(parsePromptData('qp:zzzzzz:1'), null);
  assert.equal(parsePromptData('ask:1:1'), null);
});

// ---------- сквозная проверка: настоящие обработчики, поддельные Telegram и агент ----------

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-qp-')));
const appDir = join(home, 'app');
mkdirSync(join(appDir, '.acpgram'), { recursive: true });
mkdirSync(join(home, 'root'), { recursive: true });
const ADMIN = 96100;
const APP = 96101;
const DEV = 96102;
const prompts = ['Отчёт за вчера', { text: 'Сводка по {проект} за {период}', label: 'Сводка' }];
const writeApp = (quickPrompts) =>
  writeFileSync(join(appDir, '.acpgram', 'app.json'), JSON.stringify({ name: 'QP', welcome: 'welcome.md', engines: { mode: 'fixed', default: 'claude', allowed: { claude: {} } }, writable: ['work/'], quickPrompts }));
writeApp(prompts);
writeFileSync(join(appDir, 'welcome.md'), 'Добро пожаловать в QP');
process.env.ACPGRAM_HOME = home;
process.env.PROJECTS_ROOT = join(home, 'root');
process.env.ALLOWED_USER_ID = String(ADMIN);
process.env.TELEGRAM_BOT_TOKEN = 'test';
delete process.env.USER_WORKSPACES;
delete process.env.AGENT_SANDBOX;

const calls = [];
const realFetch = globalThis.fetch;
let messageId = 100;
globalThis.fetch = async (url, init) => {
  const method = String(url).split('/').pop().split('?')[0];
  const body = init.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : '[file]'])) : JSON.parse(init.body);
  calls.push({ method, body });
  return { json: async () => ({ ok: true, result: /^send/.test(method) ? { message_id: messageId++ } : {} }) };
};

const { db } = await import('../src/ctx.mjs');
const cfg = await import('../src/app/config.mjs');
const { getEngine } = await import('../src/engines.mjs');
const { getState } = await import('../src/state.mjs');
const ui = await import('../src/quickPromptsUi.mjs');
const view = await import('../src/quickPromptsView.mjs');
const { startView } = await import('../src/ui.mjs');
const { appStartOf } = await import('../src/appMask.mjs');

db.upsertUser({ user_id: APP, username: 'app', first_name: 'App', level: 'app', added_by: ADMIN });
db.upsertUser({ user_id: DEV, username: 'dev', first_name: 'Dev', level: 'normal', added_by: ADMIN });
for (const id of [APP, DEV, ADMIN]) db.setSetting(`lang:${id}`, 'ru');
db.setSetting('catalog:claude', JSON.stringify({ models: [{ id: 'm', name: 'M' }], efforts: [], defaultModel: 'm', defaultEffort: null, at: new Date().toISOString(), version: null, envSig: null }));
cfg.initApp(appDir, { engineIds: ['claude'] });

after(() => {
  cfg.initApp('', { engineIds: [] });
  globalThis.fetch = realFetch;
  db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const cb = (userId, data) => ({ id: 'cb1', data, from: { id: userId }, message: { chat: { id: userId }, message_id: 55 } });
const sent = (from) => calls.slice(from).filter((c) => /^send/.test(c.method)).map((c) => String(c.body.text ?? JSON.stringify(c.body.rich_message ?? '')));
/** Подменяет запуск агента: ответ записывается, какие запросы дошли — в seen. */
const stub = (st, seen) => {
  release(st);
  st.agent = {
    engine: getEngine('claude'), cwd: cfg.appRoot(), sessionId: 's', mode: 'default', caps: {}, applied: {}, promptCount: 0, closed: false,
    request: () => Promise.resolve({}), cancel() {}, close() {}, onPermission: () => ({ outcome: 'cancelled' }),
    async prompt(blocks) {
      seen.push(blocks.map((b) => b.text ?? '').join('\n'));
      st.onUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ок' } });
      return { stopReason: 'end_turn', usage: {} };
    },
  };
  st.agent.dbSessionId = db.startSession('s', st.userId, st.chatId, 'default', cfg.appRoot(), 'claude');
  st.engine = 'claude';
  st.project = cfg.appRoot();
};

test('/start пользователя приложения: приветствие и кнопки подсказок по две в ряд; у разработчика кнопок нет', () => {
  const app = appStartOf(APP, 'ru');
  assert.equal(app.quick.length, 1, 'две подсказки — один ряд');
  const html = startView({ level: 'app', project: '', engine: 'Claude', isAdmin: false, lang: 'ru', app });
  assert.match(html, /Добро пожаловать в QP/);
  assert.match(html, /data="qp:[0-9a-f]{6}:0"[^>]*>Отчёт за вчера</);
  assert.match(html, />Сводка</, 'label вместо текста');
  assert.ok(html.indexOf('qp:') > html.indexOf('Добро пожаловать'), 'кнопки идут после приветствия');
  assert.equal(appStartOf(DEV, 'ru'), null);
  assert.equal(view.quickPromptsOf(DEV).length, 0);
  assert.equal(view.quickPromptMarkup(ADMIN, 'ru'), null);
});

test('нажатие простой подсказки: эхо и сообщение агенту', async () => {
  const st = getState(APP, APP, null);
  const seen = [];
  stub(st, seen);
  const data = view.quickPromptMarkup(APP, 'ru').inline_keyboard[0][0].callback_data;
  const from = calls.length;
  await ui.onQuickPromptCallback(st, cb(APP, data));
  assert.ok(sent(from).some((s) => s.includes('▶️ Отчёт за вчера')));
  assert.match(seen[0], /Отчёт за вчера/);
});

test('шаблон с {поле}: значения спрашиваются по очереди, потом запрос уходит агенту', async () => {
  const st = getState(APP, APP, null);
  const seen = [];
  stub(st, seen);
  const data = view.quickPromptMarkup(APP, 'ru').inline_keyboard[0][1].callback_data;
  let from = calls.length;
  await ui.onQuickPromptCallback(st, cb(APP, data));
  assert.match(sent(from).join('\n'), /проект \(1\/2\)/);
  assert.equal(st.pendingInput.kind, 'quickPrompt');
  assert.equal(seen.length, 0, 'до ввода полей агенту ничего не уходит');
  from = calls.length;
  assert.equal(await ui.onQuickPromptInput(st, 'Альфа'), true);
  assert.match(sent(from).join('\n'), /период \(2\/2\)/);
  assert.equal(await ui.onQuickPromptInput(st, 'май'), true);
  assert.equal(st.pendingInput, null);
  assert.match(seen[0], /Сводка по Альфа за май/);
  assert.equal(await ui.onQuickPromptInput(st, 'обычный текст'), false, 'без ожидания текст идёт обычным путём');
});

test('конфиг изменился: старая кнопка → «обновились» и новые кнопки; ожидание поля сбрасывается', async () => {
  const st = getState(APP, APP, null);
  const seen = [];
  stub(st, seen);
  const old = view.quickPromptMarkup(APP, 'ru').inline_keyboard[0][1].callback_data;
  await ui.onQuickPromptCallback(st, cb(APP, old)); // ждём значение поля
  writeApp(['Новая подсказка']);
  cfg.reloadApp({ engineIds: ['claude'] });
  let from = calls.length;
  assert.equal(await ui.onQuickPromptInput(st, 'Альфа'), true);
  assert.match(sent(from).join('\n'), /обновились/);
  assert.equal(seen.length, 0, 'устаревший шаблон агенту не уходит');
  from = calls.length;
  await ui.onQuickPromptCallback(st, cb(APP, old));
  assert.ok(calls.slice(from).some((c) => c.method === 'answerCallbackQuery' && /обновились/.test(c.body.text ?? '')));
  const fresh = calls.slice(from).find((c) => c.method === 'sendMessage' && c.body.reply_markup);
  assert.match(JSON.stringify(fresh.body.reply_markup), /Новая подсказка/);
  // разработчик нажать не может: список для него пуст
  const dev = getState(DEV, DEV, null);
  from = calls.length;
  await ui.onQuickPromptCallback(dev, cb(DEV, old));
  assert.equal(sent(from).length, 0);
  writeApp(prompts);
  cfg.reloadApp({ engineIds: ['claude'] });
});

test('новая тема пользователя приложения: приветствие приложения и кнопки; у разработчика ничего', async () => {
  let from = calls.length;
  await view.sendTopicQuickPrompts({ chat_id: APP, message_thread_id: 9 }, APP, 'ru');
  const text = sent(from).join('\n');
  assert.match(text, /Добро пожаловать в QP/);
  assert.match(text, /qp:[0-9a-f]{6}:0/);
  from = calls.length;
  await view.sendTopicQuickPrompts({ chat_id: DEV, message_thread_id: 9 }, DEV, 'ru');
  assert.equal(sent(from).length, 0);
});

test('appHelpOf: справка приложения из help-файла только пользователю приложения; ошибка файла — text null', async () => {
  const { appHelpOf } = await import('../src/appMask.mjs');
  const baseCfg = { name: 'QP', welcome: 'welcome.md', help: 'HELP.md', engines: { mode: 'fixed', default: 'claude', allowed: { claude: {} } }, writable: ['work/'], quickPrompts: prompts };
  writeFileSync(join(appDir, 'HELP.md'), '# Help QP\n\nТекст справки', 'utf8');
  writeFileSync(join(appDir, '.acpgram', 'app.json'), JSON.stringify(baseCfg));
  cfg.reloadApp({ engineIds: ['claude'] });
  assert.deepEqual(appHelpOf(APP), { text: '# Help QP\n\nТекст справки' });
  assert.equal(appHelpOf(DEV), null, 'разработчику справка приложения не подменяет общую');
  writeFileSync(join(appDir, '.acpgram', 'app.json'), JSON.stringify({ ...baseCfg, help: 'missing.md' }));
  cfg.reloadApp({ engineIds: ['claude'] });
  assert.deepEqual(appHelpOf(APP), { text: null });
  writeApp(prompts);
  cfg.reloadApp({ engineIds: ['claude'] });
});
