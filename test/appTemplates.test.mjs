// Шаблоны из удачных запросов (этап 5C): чистые правила, раздел app.json, создание из 👍, лимиты, маскирование текста,
// кнопки в /start, запуск с полями, /templates (переименование, удаление, «сделать общим» только администратором).
import { release } from '../src/dialogTurn.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { DEFAULT_MAX_PER_USER, cleanLabel, labelFromText, normalizeTemplates, orderForUser, templateRows, templateVisibleTo, validateTemplateText } from '../src/app/templates.mjs';

// ---------- чистые правила ----------

/** Ждёт условия (фоновые служебные ходы и запуск скриптов), не дольше ms. */
const waitFor = async (cond, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
};

test('templates: раздел app.json — умолчания, типы и диапазон', () => {
  const run = (raw) => {
    const errors = [];
    const value = normalizeTemplates(raw, errors);
    return { value, codes: errors.map((e) => `${e.field}:${e.code}`) };
  };
  assert.deepEqual(run(undefined), { value: { enabled: false, maxPerUser: DEFAULT_MAX_PER_USER, scripts: false }, codes: [] });
  assert.deepEqual(run({ enabled: true, maxPerUser: 3, scripts: true }).value, { enabled: true, maxPerUser: 3, scripts: true });
  assert.deepEqual(run({ scripts: 1 }).codes, ['templates.scripts:notBoolean']);
  assert.deepEqual(run('x').codes, ['templates:notObject']);
  assert.deepEqual(run({ enabled: 'yes' }).codes, ['templates.enabled:notBoolean']);
  assert.deepEqual(run({ maxPerUser: 0 }).codes, ['templates.maxPerUser:badRange']);
  assert.deepEqual(run({ maxPerUser: 51 }).codes, ['templates.maxPerUser:badRange']);
});

test('templates: подпись из текста, ввод подписи, проверка текста', () => {
  assert.equal(labelFromText('  Продажи   за\nмай  '), 'Продажи за май');
  const long = labelFromText('очень длинный запрос про продажи по всем регионам за весь прошлый год');
  assert.equal([...long].length, 40);
  assert.ok(long.endsWith('…'));
  assert.equal(cleanLabel('   '), null);
  assert.equal(cleanLabel(' Моя  кнопка '), 'Моя кнопка');
  assert.deepEqual(validateTemplateText('  Отчёт по {проект}  '), { ok: true, text: 'Отчёт по {проект}' });
  assert.equal(validateTemplateText('   ').error, 'empty');
  assert.equal(validateTemplateText('a'.repeat(2001)).error, 'tooLong');
  assert.equal(validateTemplateText('{a} {b} {c} {d} {e} {f}').error, 'tooManyFields');
  assert.equal(validateTemplateText(`{${'x'.repeat(41)}}`).error, 'fieldTooLong');
});

test('templates: порядок (общие, потом личные), видимость и кнопки по две в ряд с ⭐ у личных', () => {
  const list = [{ id: 1, owner_id: 5, label: 'Личная' }, { id: 2, owner_id: null, label: 'Общая' }, { id: 3, owner_id: 6, label: 'Чужая' }, { id: 4, owner_id: 5, label: 'Ещё' }];
  assert.deepEqual(orderForUser(list, 5).map((x) => x.id), [2, 1, 4]);
  assert.equal(templateVisibleTo(list[0], 5), true);
  assert.equal(templateVisibleTo(list[0], 6), false);
  assert.equal(templateVisibleTo(list[1], 6), true);
  assert.equal(templateVisibleTo(null, 6), false);
  const rows = templateRows(orderForUser(list, 5));
  assert.deepEqual(rows.map((r) => r.length), [2, 1]);
  assert.deepEqual(rows[0].map((b) => [b.text, b.data]), [['Общая', 'tp:2'], ['⭐ Личная', 'tp:1']]);
});

// ---------- сквозная проверка: настоящие обработчики, поддельные Telegram и агент ----------

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-tpl-')));
const appDir = join(home, 'app');
mkdirSync(join(appDir, '.acpgram'), { recursive: true });
mkdirSync(join(home, 'root'), { recursive: true });
const ADMIN = 97100;
const APP = 97101;
const APP2 = 97102;
const DEV = 97103;
const TOKEN = 'sk-live-template-0123456789ABCDEF';
const writeApp = (templates) =>
  writeFileSync(join(appDir, '.acpgram', 'app.json'), JSON.stringify({ name: 'TPL', engines: { mode: 'fixed', default: 'claude', allowed: { claude: {} } }, writable: ['work/'], quickPrompts: ['Отчёт за вчера'], templates }));
writeApp({ enabled: true, maxPerUser: 2 });
writeFileSync(join(appDir, '.env'), `LIVE_TEST_TOKEN=${TOKEN}\n`);
process.env.ACPGRAM_HOME = home;
process.env.PROJECTS_ROOT = join(home, 'root');
process.env.ALLOWED_USER_ID = String(ADMIN);
process.env.TELEGRAM_BOT_TOKEN = 'test';
delete process.env.USER_WORKSPACES;
delete process.env.AGENT_SANDBOX;

const calls = [];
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
const ui = await import('../src/templatesUi.mjs');
const view = await import('../src/templatesView.mjs');
const fb = await import('../src/feedbackUi.mjs');
const qpView = await import('../src/quickPromptsView.mjs');
const { commandAllowed } = await import('../src/appMask.mjs');

for (const id of [APP, APP2]) db.upsertUser({ user_id: id, username: `u${id}`, first_name: `U${id}`, level: 'app', added_by: ADMIN });
db.upsertUser({ user_id: DEV, username: 'dev', first_name: 'Dev', level: 'normal', added_by: ADMIN });
for (const id of [APP, APP2, DEV, ADMIN]) db.setSetting(`lang:${id}`, 'ru');
db.setSetting('catalog:claude', JSON.stringify({ models: [{ id: 'm', name: 'M' }], efforts: [], defaultModel: 'm', defaultEffort: null, at: new Date().toISOString(), version: null, envSig: null }));
cfg.initApp(appDir, { engineIds: ['claude'] });

after(() => {
  cfg.initApp('', { engineIds: [] });
  db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const cb = (userId, data, markup) => ({ id: 'cb1', data, from: { id: userId }, message: { chat: { id: userId }, message_id: 55, ...(markup ? { reply_markup: markup } : {}) } });
const sent = (from) => calls.slice(from).filter((c) => /^(send|editMessageText)/.test(c.method)).map((c) => String(c.body.text ?? ''));
const acks = (from) => calls.slice(from).filter((c) => c.method === 'answerCallbackQuery').map((c) => String(c.body.text ?? ''));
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
/** Запрос в журнале: как после настоящего хода. */
const request = (userId, text) => {
  const session = db.startSession(`s${Math.random()}`, userId, userId, 'default', cfg.appRoot(), 'claude');
  return db.startRequest(session, text);
};

test('под 👍 появляется «⭐ В мои кнопки», под 👎 — нет; шаблоны выключены — кнопки нет', async () => {
  const st = getState(APP, APP, null);
  const rid = request(APP, 'Продажи за {месяц}');
  const from = calls.length;
  await fb.onFeedbackCallback(st, cb(APP, `fb:+:${rid}`, fb.ratingMarkup(rid)));
  const up = calls.slice(from).find((c) => c.method === 'editMessageReplyMarkup');
  const rows = up.body.reply_markup.inline_keyboard;
  assert.equal(rows.length, 2);
  assert.equal(rows[1][0].callback_data, `tm:n:${rid}`);
  // повторное 👍 не плодит ряды, 👎 убирает кнопку
  assert.equal(fb.extraRowsFor(APP, rid, 1, [rows[1]], 'ru').length, 1);
  assert.deepEqual(fb.extraRowsFor(APP, rid, -1, [rows[1]], 'ru'), []);
  writeApp({ enabled: false });
  cfg.reloadApp({ engineIds: ['claude'] });
  assert.deepEqual(fb.extraRowsFor(APP, rid, 1, [], 'ru'), []);
  assert.equal(commandAllowed(APP, 'templates'), false);
  writeApp({ enabled: true, maxPerUser: 2 });
  cfg.reloadApp({ engineIds: ['claude'] });
  assert.equal(commandAllowed(APP, 'templates'), true);
  assert.equal(commandAllowed(DEV, 'templates'), true, 'не пользователю приложения маска не мешает (команда сама проверяет доступ)');
});

test('сохранение: подтверждение, «Сохранить» создаёт личную кнопку, событие журнала', async () => {
  const st = getState(APP, APP, null);
  const rid = request(APP, 'Продажи за {месяц}');
  let from = calls.length;
  await ui.onTemplateCallback(st, cb(APP, `tm:n:${rid}`));
  const confirm = sent(from).join('\n');
  assert.match(confirm, /Подпись: Продажи за \{месяц\}/);
  const markup = calls.slice(from).find((c) => /sendMessage/.test(c.method)).body.reply_markup;
  assert.deepEqual(markup.inline_keyboard.flat().map((b) => b.callback_data), [`tm:ok:${rid}`, `tm:lb:${rid}`, `tm:tx:${rid}`, 'tm:no']);
  from = calls.length;
  await ui.onTemplateCallback(st, cb(APP, `tm:ok:${rid}`));
  assert.match(sent(from).join('\n'), /Сохранено: ⭐ Продажи за \{месяц\}/);
  const [tpl] = db.listTemplates(APP);
  assert.deepEqual([tpl.label, tpl.text, tpl.source_request, tpl.owner_id], ['Продажи за {месяц}', 'Продажи за {месяц}', rid, APP]);
  assert.ok(db.requestEvents(rid).some((e) => e.kind === 'template_created'), 'событие журнала с запросом-источником');
});

test('чужой запрос и несуществующий запрос сохранить нельзя', async () => {
  const st = getState(APP, APP, null);
  const foreign = request(APP2, 'чужой запрос');
  let from = calls.length;
  await ui.onTemplateCallback(st, cb(APP, `tm:n:${foreign}`));
  assert.match(acks(from).join(), /нельзя сохранить/);
  assert.equal(db.listTemplates(APP).length, 1);
  from = calls.length;
  await ui.onTemplateCallback(st, cb(APP, 'tm:ok:999999'));
  assert.match(acks(from).join(), /нельзя сохранить/);
  assert.equal(ui.createFromRequest(DEV, foreign).error, 'off', 'не пользователь приложения');
});

test('«Изменить подпись» и «Изменить текст»: ввод текстом, текст проходит маскирование секретов', async () => {
  const st = getState(APP, APP, null);
  const rid = request(APP, 'Сводка по продажам');
  await ui.onTemplateCallback(st, cb(APP, `tm:lb:${rid}`));
  assert.equal(st.pendingInput.kind, 'templateLabel');
  let from = calls.length;
  assert.equal(await ui.onTemplateInput(st, 'Продажи'), true);
  assert.match(sent(from).join('\n'), /Сохранено: ⭐ Продажи/);
  assert.equal(st.pendingInput, null);
  assert.equal(db.listTemplates(APP).length, 2);

  // лимит из app.json (2): третью кнопку сохранить нельзя
  const rid2 = request(APP, 'ещё один запрос');
  from = calls.length;
  await ui.onTemplateCallback(st, cb(APP, `tm:n:${rid2}`));
  assert.match(acks(from).join(), /уже 2 сохранённых/);
  await ui.onTemplateCallback(st, cb(APP, `tm:ok:${rid2}`));
  assert.equal(db.listTemplates(APP).length, 2);

  // освободили место: текст с секретом сохраняется замаскированным
  db.deleteTemplate(db.listTemplates(APP)[1].id);
  await ui.onTemplateCallback(st, cb(APP, `tm:tx:${rid2}`));
  assert.equal(st.pendingInput.kind, 'templateText');
  await ui.onTemplateInput(st, `Отчёт с ключом ${TOKEN} по {проекту}`);
  const saved = db.listTemplates(APP).at(-1);
  assert.ok(!saved.text.includes(TOKEN), 'секрет не попал в шаблон');
  assert.ok(!saved.label.includes(TOKEN));
  assert.match(saved.text, /по \{проекту\}/);
});

test('секрет в тексте исходного запроса маскируется при сохранении', () => {
  const rid = request(APP2, `Выгрузи через ${TOKEN}`);
  const r = ui.createFromRequest(APP2, rid);
  assert.equal(r.ok, true);
  const tpl = db.getTemplate(r.id);
  assert.ok(!tpl.text.includes(TOKEN) && !tpl.label.includes(TOKEN));
});

test('та же кнопка второй раз (двойное нажатие «Сохранить») не создаётся', () => {
  const rid = request(APP2, 'Остатки на складе за сегодня');
  const first = ui.createFromRequest(APP2, rid);
  assert.equal(first.ok, true);
  assert.equal(ui.createFromRequest(APP2, rid).error, 'dupOwn');
  db.deleteTemplate(first.id); // не занимать место в лимите личных кнопок для следующих тестов
});

test('слишком длинный текст и слишком много полей — понятный отказ', () => {
  assert.equal(ui.createFromRequest(APP2, request(APP2, 'x'.repeat(2500))).error, 'tooLong');
  assert.equal(ui.createFromRequest(APP2, request(APP2, '{a}{b}{c}{d}{e}{f}')).error, 'tooManyFields');
});

test('кнопки шаблонов в /start и новой теме: после частых запросов, общие раньше личных; чужие личные не видны', () => {
  const adminShared = db.createTemplate({ ownerId: null, label: 'Общий отчёт', text: 'Общий отчёт за вчера', createdBy: ADMIN });
  const markup = qpView.quickPromptMarkup(APP, 'ru');
  const flat = markup.inline_keyboard.flat();
  assert.equal(flat[0].text, 'Отчёт за вчера', 'частые запросы из app.json первыми');
  assert.equal(flat[1].callback_data, `tp:${adminShared}`);
  assert.ok(flat.slice(2).every((b) => b.text.startsWith('⭐ ')));
  const own = db.listTemplates(APP).map((x) => `tp:${x.id}`);
  assert.ok(own.every((d) => flat.some((b) => b.callback_data === d)));
  const other = view.templatesOf(APP2).map((x) => x.id);
  assert.ok(!other.some((id) => own.includes(`tp:${id}`)), 'личные шаблоны других не видны');
  assert.equal(view.templatesOf(DEV).length, 0);
  assert.ok(qpView.quickPromptRichRows(APP, 'ru').join('').includes(`tp:${adminShared}`));
});

test('запуск шаблона: простой — сразу агенту; с полями — значения по очереди; чужой и удалённый — «удалён»', async () => {
  const st = getState(APP, APP, null);
  const seen = [];
  stub(st, seen);
  const withFields = db.listTemplates(APP).find((x) => x.text.includes('{'));
  const plain = db.createTemplate({ ownerId: APP, label: 'Простой', text: 'Сводка за вчера', createdBy: APP });
  db.deleteTemplate(db.listTemplates(APP).find((x) => x.id !== plain && !x.text.includes('{'))?.id ?? -1);
  await ui.onTemplateCallback(st, cb(APP, `tp:${plain}`));
  assert.match(seen[0], /Сводка за вчера/);

  let from = calls.length;
  await ui.onTemplateCallback(st, cb(APP, `tp:${withFields.id}`));
  assert.match(sent(from).join('\n'), /месяц \(1\/1\)/);
  assert.equal(st.pendingInput.kind, 'templateRun');
  assert.equal(await ui.onTemplateInput(st, 'май'), true);
  assert.match(seen[1], /Продажи за май/);
  assert.equal(st.pendingInput, null);
  assert.equal(await ui.onTemplateInput(st, 'обычный текст'), false, 'без ожидания текст идёт обычным путём');

  const st2 = getState(APP2, APP2, null);
  from = calls.length;
  await ui.onTemplateCallback(st2, cb(APP2, `tp:${plain}`));
  assert.match(acks(from).join(), /шаблон удалён/i, 'чужой личный шаблон недоступен');
  db.deleteTemplate(plain);
  from = calls.length;
  await ui.onTemplateCallback(st, cb(APP, `tp:${plain}`));
  assert.match(acks(from).join(), /шаблон удалён/i, 'удалённый шаблон');
});

test('/templates: список, переименование, удаление своего; чужим управлять нельзя; не-приложение — недоступно', async () => {
  const st = getState(APP, APP, null);
  let from = calls.length;
  await ui.handleTemplates(st);
  assert.match(sent(from).join('\n'), /Сохранённые кнопки: \d/);
  assert.match(sent(from).join('\n'), /Общий отчёт/, 'общие перечислены');
  const [tpl] = db.listTemplates(APP);
  await ui.onTemplateCallback(st, cb(APP, `tm:rn:${tpl.id}`));
  assert.equal(st.pendingInput.kind, 'templateRename');
  from = calls.length;
  assert.equal(await ui.onTemplateInput(st, 'Новое имя'), true);
  assert.equal(db.getTemplate(tpl.id).label, 'Новое имя');
  assert.match(sent(from).join('\n'), /Переименовано: Новое имя/);

  const st2 = getState(APP2, APP2, null);
  from = calls.length;
  await ui.onTemplateCallback(st2, cb(APP2, `tm:d:${tpl.id}`));
  assert.match(acks(from).join(), /шаблон удалён/i, 'чужой шаблон не открывается');
  assert.ok(db.getTemplate(tpl.id));
  const shared = db.listSharedTemplates()[0];
  await ui.onTemplateCallback(st, cb(APP, `tm:d:${shared.id}`));
  assert.ok(db.getTemplate(shared.id), 'общий шаблон пользователь удалить не может');

  await ui.onTemplateCallback(st, cb(APP, `tm:y:${tpl.id}`));
  assert.equal(db.getTemplate(tpl.id), null);

  const dev = getState(DEV, DEV, null);
  from = calls.length;
  await ui.handleTemplates(dev);
  assert.match(sent(from).join('\n'), /недоступны/);
});

test('администратор: видит все шаблоны, «сделать общим» копирует; пользователю недоступно; дубликат и лимит общих', async () => {
  const own = db.createTemplate({ ownerId: APP2, label: 'Личный APP2', text: 'Уникальный текст APP2', createdBy: APP2 });
  const admin = getState(ADMIN, ADMIN, null);
  let from = calls.length;
  await ui.handleTemplates(admin);
  assert.match(sent(from).join('\n'), /Все сохранённые кнопки/);
  const listed = calls.slice(from).find((c) => /sendMessage/.test(c.method)).body.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.ok(listed.includes(`tm:v:${own}`));

  assert.equal(ui.shareTemplate(APP2, own).error, 'denied', 'пользователь делает общим — нельзя');
  from = calls.length;
  await ui.onTemplateCallback(admin, cb(ADMIN, `tm:sh:${own}`));
  assert.match(sent(from).join('\n'), /Теперь общая для всех: Личный APP2/);
  const copy = db.listSharedTemplates().find((x) => x.text === 'Уникальный текст APP2');
  assert.equal(copy.owner_id, null);
  assert.ok(db.getTemplate(own), 'личный шаблон остался');
  assert.equal(ui.shareTemplate(ADMIN, own).error, 'dup');
  assert.equal(ui.shareTemplate(ADMIN, copy.id).error, 'gone', 'общий уже общий');
  assert.ok(view.templatesOf(APP).some((x) => x.id === copy.id), 'общий виден всем пользователям приложения');

  for (let i = db.countTemplates(null); i < 20; i++) db.createTemplate({ ownerId: null, label: `s${i}`, text: `s${i}`, createdBy: ADMIN });
  const more = db.createTemplate({ ownerId: APP2, label: 'Ещё', text: 'ещё один', createdBy: APP2 });
  assert.equal(ui.shareTemplate(ADMIN, more).error, 'sharedLimit');
});

// ---------- скрипты шаблонов (этап 5E) ----------

/** Агент, который по просьбе «напиши скрипт» сохраняет его в указанную папку; остальные запросы только записывает в seen. */
const scriptAgent = (st, seen, { body = 'console.log("итог скрипта")', outputs = [] } = {}) => {
  stub(st, seen);
  st.agent.prompt = async (blocks) => {
    const text = blocks.map((b) => b.text ?? '').join('\n');
    seen.push(text);
    const dir = /save it to (\S+)/i.exec(text)?.[1];
    if (dir) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'run.mjs'), body);
      writeFileSync(join(dir, 'pin.json'), JSON.stringify({ runtime: 'node', entry: 'run.mjs', outputs }));
    }
    st.onUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: dir ? 'скрипт готов' : 'ок' } });
    return { stopReason: 'end_turn', usage: {} };
  };
};

test('скрипты шаблонов выключены по умолчанию: кнопки «Сохранить скриптом» нет, tm:sc отказывает', async () => {
  const st = getState(APP, APP, null);
  const rid = request(APP, 'Сводка за вчера');
  let from = calls.length;
  await ui.onTemplateCallback(st, cb(APP, `tm:n:${rid}`));
  const markup = calls.slice(from).find((c) => /sendMessage/.test(c.method)).body.reply_markup;
  assert.ok(!markup.inline_keyboard.flat().some((b) => b.callback_data.startsWith('tm:sc:')));
  from = calls.length;
  await ui.onTemplateCallback(st, cb(APP, `tm:sc:${rid}`));
  assert.match(acks(from).join(), /выключены/);
});

test('шаблон-скрипт: «Сохранить скриптом» создаёт кнопку и просит агента написать скрипт; кнопка ⚙️ выполняется без модели; карточка, проверка, удаление', async () => {
  writeApp({ enabled: true, maxPerUser: 5, scripts: true });
  cfg.reloadApp({ engineIds: ['claude'] });
  db.setSetting(`lang:${APP2}`, 'ru');
  const st = getState(APP2, APP2, null);
  const seen = [];
  scriptAgent(st, seen, { body: 'import { writeFileSync } from "node:fs"; writeFileSync("out.csv", "a,b"); console.log("итог", process.env.ACPGRAM_USER_ID);', outputs: ['out.csv'] });
  const rid = request(APP2, 'Выгрузи продажи за вчера');
  let from = calls.length;
  await ui.onTemplateCallback(st, cb(APP2, `tm:n:${rid}`));
  const markup = calls.slice(from).find((c) => /sendMessage/.test(c.method)).body.reply_markup;
  assert.ok(markup.inline_keyboard.flat().some((b) => b.callback_data === `tm:sc:${rid}`), 'кнопка «Сохранить скриптом» есть');

  from = calls.length;
  await ui.onTemplateCallback(st, cb(APP2, `tm:sc:${rid}`));
  // служебный ход и установка скрипта идут фоном: ждём результата, а не фиксированное время (под нагрузкой процесс стартует медленнее)
  await waitFor(() => /теперь выполняется скриптом/.test(sent(from).join('\n')));
  const tpl = db.listTemplates(APP2).find((x) => x.text === 'Выгрузи продажи за вчера');
  assert.ok(tpl, 'шаблон-запрос создан');
  assert.match(seen.at(-1) ?? seen[0], /Выгрузи продажи за вчера/, 'агенту передан текст запроса');
  const script = db.getScript('template', tpl.id);
  assert.ok(script, 'скрипт закреплён');
  assert.match(sent(from).join('\n'), /теперь выполняется скриптом/);
  assert.equal(view.templatesOf(APP2).find((x) => x.id === tpl.id).scripted, true);
  assert.match(qpView.quickPromptMarkup(APP2, 'ru').inline_keyboard.flat().find((b) => b.callback_data === `tp:${tpl.id}`).text, /^⚙️ /);

  // кнопка: скрипт без модели (в agent.prompt ничего нового), вывод и файл результата в личный чат
  const turnsBefore = seen.length;
  from = calls.length;
  await ui.onTemplateCallback(st, cb(APP2, `tp:${tpl.id}`));
  assert.equal(seen.length, turnsBefore, 'модель не вызывалась');
  assert.match(sent(from).join('\n'), /итог 97102/);
  assert.ok(calls.slice(from).some((c) => c.method === 'sendDocument'), 'файл результата отправлен');

  // карточка: строка про скрипт, кнопки «Убрать скрипт» и «Проверить скрипт»
  from = calls.length;
  await ui.onTemplateCallback(st, cb(APP2, `tm:v:${tpl.id}`));
  const card = calls.slice(from).find((c) => c.method === 'editMessageText').body;
  assert.match(card.text, /Работает скриптом \(Node\.js\)/);
  assert.deepEqual(card.reply_markup.inline_keyboard.flat().map((b) => b.callback_data).filter((d) => /tm:(us|ts):/.test(d)), [`tm:us:${tpl.id}`, `tm:ts:${tpl.id}`]);
  from = calls.length;
  await ui.onTemplateCallback(st, cb(APP2, `tm:ts:${tpl.id}`));
  // файл результата уходит после текста: без ожидания отправка продолжалась бы уже после теста
  await waitFor(() => /итог 97102/.test(sent(from).join('\n')) && calls.slice(from).some((c) => c.method === 'sendDocument'));
  assert.match(sent(from).join('\n'), /итог 97102/, 'проверка скрипта выполняет только скрипт');
  assert.equal(seen.length, turnsBefore);

  // «Убрать скрипт»: шаблон остаётся запросом; снова «Сделать скриптом» доступно
  await ui.onTemplateCallback(st, cb(APP2, `tm:us:${tpl.id}`));
  assert.equal(db.getScript('template', tpl.id), null);
  assert.ok(db.getTemplate(tpl.id));
  from = calls.length;
  await ui.onTemplateCallback(st, cb(APP2, `tm:v:${tpl.id}`));
  assert.ok(calls.slice(from).find((c) => c.method === 'editMessageText').body.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === `tm:ps:${tpl.id}`));

  // удаление шаблона удаляет и скрипт
  await ui.onTemplateCallback(st, cb(APP2, `tm:ps:${tpl.id}`));
  await waitFor(() => Boolean(db.getScript('template', tpl.id)) && !st.busy); // служебный ход закончен целиком
  const again = db.getScript('template', tpl.id);
  assert.ok(again);
  await ui.onTemplateCallback(st, cb(APP2, `tm:y:${tpl.id}`));
  assert.equal(db.getScript('template', tpl.id), null);
  assert.equal(db.getScriptById(again.id), null);
});

test('шаблон-скрипт: сбой скрипта — запрос уходит агенту с ошибкой; поля {…} и общие шаблоны скриптом не делаются', async () => {
  const st = getState(APP2, APP2, null);
  const seen = [];
  scriptAgent(st, seen, { body: 'process.exit(5)' });
  const rid = request(APP2, 'Сводка по оплатам');
  await ui.onTemplateCallback(st, cb(APP2, `tm:sc:${rid}`));
  await waitFor(() => {
    const x = db.listTemplates(APP2).find((y) => y.text === 'Сводка по оплатам');
    return Boolean(x && db.getScript('template', x.id));
  });
  const tpl = db.listTemplates(APP2).find((x) => x.text === 'Сводка по оплатам');
  assert.ok(db.getScript('template', tpl.id));
  const before = seen.length;
  await ui.onTemplateCallback(st, cb(APP2, `tp:${tpl.id}`));
  assert.equal(seen.length, before + 1, 'агент выполнил запрос сам');
  assert.match(seen.at(-1), /Сводка по оплатам/);
  assert.match(seen.at(-1), /pinned script failed: exit 5/);
  assert.equal(db.getScript('template', tpl.id).failures, 1);

  const withField = request(APP2, 'Продажи за {месяц}');
  const from = calls.length;
  await ui.onTemplateCallback(st, cb(APP2, `tm:n:${withField}`));
  const markup = calls.slice(from).find((c) => /sendMessage/.test(c.method)).body.reply_markup;
  assert.ok(!markup.inline_keyboard.flat().some((b) => b.callback_data.startsWith('tm:sc:')), 'для шаблона с полем кнопки нет');
  const f2 = calls.length;
  await ui.onTemplateCallback(st, cb(APP2, `tm:sc:${withField}`));
  assert.match(acks(f2).join(), /не может быть скриптом/);

  const shared = db.createTemplate({ ownerId: null, label: 'Общий', text: 'Общий текст', createdBy: ADMIN });
  const f3 = calls.length;
  await ui.onTemplateCallback(st, cb(APP2, `tm:ps:${shared}`));
  assert.match(acks(f3).join(), /шаблон удалён/i, 'общий шаблон пользователь не меняет');
  assert.equal(db.getScript('template', shared), null);
});
