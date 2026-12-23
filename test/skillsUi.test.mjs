import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { t } from '../src/i18n.mjs';
import { skillRoots } from '../src/skills/catalog.mjs';
import { createSkillsUi } from '../src/skillsUi.mjs';

const project = mkdtempSync(join(tmpdir(), 'skills-ui-'));
after(() => rmSync(project, { recursive: true, force: true }));
for (const [name, description] of [['deploy', 'Выкатка проекта.'], ['git-committer', 'Подпись коммита. Подробности.']]) {
  mkdirSync(join(project, '.claude', 'skills', name), { recursive: true });
  writeFileSync(join(project, '.claude', 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n`);
}

const COMMANDS = [{ name: 'compact' }, { name: 'deploy' }, { name: 'git-committer' }];

function setup({ commands = COMMANDS, rich = true } = {}) {
  const settings = new Map();
  const log = { said: [], rich: [], edits: [], turns: [], queued: [], started: 0, drained: 0, deleted: [] };
  const st = { userId: 1, chatId: 1, to: 1, project, busy: false, agent: null, pendingInput: null, queued: null };
  let engine = { id: 'claude', label: 'Claude Code' };
  const ui = createSkillsUi({
    db: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => settings.set(k, v) },
    say: async (_to, text, opts) => ({ message_id: log.said.push({ text, markup: opts?.reply_markup }) }),
    tg: async (method, params) => {
      if (method === 'deleteMessage') log.deleted.push(params.message_id);
      if (method === 'editMessageText') log.edits.push(params);
    },
    t,
    langOf: () => 'ru',
    log: () => {},
    errText: (e) => e.message,
    engineOf: () => engine,
    ensureAgent: async (s) => {
      log.started++;
      assert.equal(s.busy, true);
      s.agent = { engine, commandList: commands, closed: false };
      return s.agent;
    },
    runTurn: async (_s, text) => log.turns.push(text),
    enqueue: async (_s, text) => log.queued.push(text),
    drainQueue: () => log.drained++,
    rootsOf: () => skillRoots({ project, configDirs: ['.claude'] }),
    sendRichHtml: async (_to, html, markup) => {
      if (!rich) throw new Error('rich не поддерживается');
      log.rich.push({ html, markup });
    },
    waitMs: 0,
  });
  const tap = (data) => ui.onSkillsCallback(st, { id: 'c', data, message: { message_id: 5, chat: { id: 1 } } });
  const buttons = (markup) => markup.inline_keyboard.flat();
  const button = (markup, text) => buttons(markup).find((b) => b.text.includes(text));
  return { ui, st, log, settings, tap, buttons, button, setEngine: (e) => (engine = e) };
}

test('/skills без запущенного агента запускает его и показывает только навыки', async () => {
  const { ui, st, log } = setup();
  st.lastActive = 0;
  await ui.handleSkills(st);
  assert.equal(log.started, 1);
  assert.equal(st.busy, false);
  assert.ok(st.lastActive > 0, 'иначе агент сразу закрылся бы по неактивности');
  const { html } = log.rich[0];
  assert.match(html, /Навыки · Claude Code \(2\)/);
  assert.match(html, /<code>git-committer<\/code> — Подпись коммита\./);
  assert.doesNotMatch(html, /compact|Подробности/);
});

test('повторный /skills берёт сохранённый список и не запускает агента', async () => {
  const { ui, st, log } = setup();
  await ui.handleSkills(st);
  st.agent = null;
  await ui.handleSkills(st);
  assert.equal(log.started, 1);
  assert.equal(log.rich.length, 2);
});

test('движок без списка — сообщение об этом', async () => {
  const { ui, st, log } = setup({ commands: null });
  await ui.handleSkills(st);
  assert.match(log.said.at(-1).text, /не отправил список навыков/);
});

test('занятый диалог без списка не запускает агента', async () => {
  const { ui, st, log } = setup();
  st.busy = true;
  await ui.handleSkills(st);
  assert.equal(log.started, 0);
  assert.match(log.said.at(-1).text, /занят/);
});

test('rich-сообщение не отправилось — список приходит обычным с кнопками', async () => {
  const { ui, st, log, button } = setup({ rich: false });
  await ui.handleSkills(st);
  assert.match(log.said.at(-1).text, /deploy/);
  assert.ok(button(log.said.at(-1).markup, 'deploy'));
});

test('карточка: полное описание, копирование, запуск и недавние', async () => {
  const { ui, st, log, tap, button } = setup();
  await ui.handleSkills(st);
  await tap(button(log.rich[0].markup, 'git-committer').callback_data);
  const card = log.edits.at(-1);
  assert.match(card.rich_message.html, /Подпись коммита\. Подробности\./);
  assert.deepEqual(button(card.reply_markup, 'Копировать').copy_text, { text: '/git-committer ' });
  await tap(button(card.reply_markup, 'Запустить').callback_data);
  assert.deepEqual(log.turns, ['/git-committer']);
  await ui.handleSkills(st);
  assert.match(log.rich.at(-1).html, /Недавние/);
});

test('занятый агент: запуск встаёт в очередь', async () => {
  const { ui, st, log, tap, button } = setup();
  await ui.handleSkills(st);
  await tap(button(log.rich[0].markup, 'Выбрать из всех').callback_data);
  await tap(button(log.edits.at(-1).reply_markup, 'deploy').callback_data);
  st.busy = true;
  await tap(button(log.edits.at(-1).reply_markup, 'Запустить').callback_data);
  assert.deepEqual(log.queued, ['/deploy']);
});

test('«Дать задачу» действует на одно следующее сообщение', async () => {
  const { ui, st, log, tap, button } = setup();
  await ui.handleSkills(st);
  await tap('sk:l:0');
  await tap(button(log.edits.at(-1).reply_markup, 'deploy').callback_data);
  await tap(button(log.edits.at(-1).reply_markup, 'Дать задачу').callback_data);
  assert.equal(ui.takeSkillTask(st, 'на прод'), '/deploy на прод');
  assert.equal(ui.takeSkillTask(st, 'ещё раз'), null);
});

test('«Дать задачу» снимается сменой движка, командой и отменой', async () => {
  const { ui, st, log, tap, button, setEngine } = setup();
  await ui.handleSkills(st);
  const ask = async () => {
    await tap('sk:l:0');
    await tap(button(log.edits.at(-1).reply_markup, 'deploy').callback_data);
    await tap(button(log.edits.at(-1).reply_markup, 'Дать задачу').callback_data);
  };
  await ask();
  assert.equal(ui.takeSkillTask(st, '/compact'), null);
  await ask();
  await tap('sk:x');
  assert.equal(ui.takeSkillTask(st, 'текст'), null);
  await ask();
  setEngine({ id: 'codex', label: 'Codex' });
  assert.equal(ui.takeSkillTask(st, 'текст'), null);
});

test('поиск: аргументом команды и кнопкой «Найти»', async () => {
  const { ui, st, log, tap, button } = setup();
  await ui.handleSkills(st, 'коммит');
  assert.ok(button(log.rich[0].markup, 'git-committer'));
  assert.equal(button(log.rich[0].markup, 'deploy'), undefined);
  await tap('sk:s');
  assert.equal(await ui.onSkillSearchInput(st, 'нет такого'), true);
  assert.match(log.said.at(-1).text, /не найдено/);
  assert.equal(await ui.onSkillSearchInput(st, 'обычный текст'), false);
});

test('закреплённый навык — в своём разделе первого экрана; повторное нажатие открепляет', async () => {
  const { ui, st, log, tap, button } = setup();
  await ui.handleSkills(st);
  await tap('sk:l:0');
  await tap(button(log.edits.at(-1).reply_markup, 'deploy').callback_data);
  await tap(button(log.edits.at(-1).reply_markup, 'Закрепить').callback_data);
  await ui.handleSkills(st);
  assert.match(log.rich.at(-1).html, /Закреплённые<\/b><br><code>deploy/);
  await tap(button(log.edits.at(-1).reply_markup, 'Открепить').callback_data);
  await ui.handleSkills(st);
  assert.doesNotMatch(log.rich.at(-1).html, /Закреплённые/);
});

test('сообщение о запуске агента убирается, когда список получен или получить его не удалось', async () => {
  for (const commands of [COMMANDS, null]) {
    const { ui, st, log } = setup({ commands });
    await ui.handleSkills(st);
    assert.match(log.said[0].text, /Запускаю агента/);
    assert.deepEqual(log.deleted, [1]);
  }
});
