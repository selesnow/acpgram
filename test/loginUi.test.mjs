import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { release } from '../src/dialogTurn.mjs';

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-login-')));
process.env.ACPGRAM_HOME = home;
process.env.TELEGRAM_BOT_TOKEN = 'test';
process.env.ALLOWED_USER_ID = '1';
process.env.DEFAULT_ENGINE = 'gemini';
delete process.env.PROJECTS_ROOT;
delete process.env.USER_WORKSPACES;

const realFetch = globalThis.fetch;
const calls = [];
globalThis.fetch = async (url, init) => {
  const method = String(url).split('/').pop().split('?')[0];
  calls.push({ method, body: init.body ? JSON.parse(init.body) : {} });
  return { json: async () => ({ ok: true, result: { message_id: 1 } }) };
};

const { db } = await import('../src/ctx.mjs');
const { setEngineGrant } = await import('../src/access.mjs');
const { ENGINES, setAvailability } = await import('../src/engines.mjs');
const { loginCode } = await import('../src/engineLogin.mjs');
const { getState } = await import('../src/state.mjs');
const { cancelLoginWait, handleLogin, onLoginCallback, onLoginInput, startLogin } = await import('../src/loginUi.mjs');
const { loginSlot } = await import('../src/loginState.mjs');

const ADMIN = Number(process.env.ALLOWED_USER_ID);
const STRANGER = 4242;
const sent = (method) => calls.filter((c) => c.method === method);

async function waitFor(fn, ms = 3000) {
  const startedAt = Date.now();
  for (;;) {
    if (fn()) return;
    if (Date.now() - startedAt > ms) throw new Error('условие не выполнено');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Поддельный запуск входа: вместо CLI отдаёт ссылку с кодом и ждёт решения пользователя. */
function fakeRun() {
  const state = { closed: false, decision: null, finish: null };
  const agent = {
    close() {
      state.closed = true;
    },
  };
  const done = new Promise((resolve, reject) => {
    state.finish = { resolve, reject };
  });
  const run = (_engine, { onElicitation }) => {
    onElicitation({ url: 'https://example.test/device', message: 'Sign in to ChatGPT and enter this code: ABCD-EFGH', elicitationId: 'e1' })
      .then((decision) => {
        state.decision = decision;
      });
    return { agent, done };
  };
  return { run, state };
}

function freshState(userId = ADMIN) {
  const st = getState(userId, userId, null);
  st.engine = 'gemini';
  release(st);
  loginSlot.set(st, null);
  return st;
}

after(() => {
  setAvailability([]);
  globalThis.fetch = realFetch;
  db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('loginCode: код из сообщения агента, незнакомый формат — null', () => {
  assert.equal(loginCode('Sign in to ChatGPT and enter this code: ABCD-EFGH'), 'ABCD-EFGH');
  assert.equal(loginCode('enter this code 1234-5678'), '1234-5678');
  assert.equal(loginCode('Open the link and sign in'), null);
  assert.equal(loginCode(null), null);
});

test('/login: администратор видит все движки, сотрудник — только общий вход без admin', async () => {
  setAvailability([
    { engine: ENGINES.codex, ok: true },
    { engine: ENGINES.grok, ok: true },
    { engine: ENGINES.copilot, ok: true },
  ]);
  calls.length = 0;
  await handleLogin(freshState());
  const menu = sent('sendMessage')[0];
  const adminButtons = menu.body.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.deepEqual(adminButtons.sort(), ['lg:agy', 'lg:claude', 'lg:codex', 'lg:copilot', 'lg:grok', 'lg:opencode']);

  // сотруднику предлагается личный вход в выданных ему движках; общий вход администратора (Copilot) — нет
  db.upsertUser({ user_id: STRANGER, username: 'stranger', first_name: 'Stranger', level: 'normal', added_by: ADMIN });
  setEngineGrant(STRANGER, 'grok', true);
  setEngineGrant(STRANGER, 'agy', true);
  calls.length = 0;
  await handleLogin(freshState(STRANGER));
  const employeeButtons = sent('sendMessage')[0].body.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  // Gemini (движок по умолчанию, выдан всем) принимает личный ключ API; общий вход сервера (Copilot) не предлагается
  assert.deepEqual(employeeButtons.sort(), ['lg:agy', 'lg:gemini', 'lg:grok'], 'общий вход сервера сотруднику не предлагается');

  calls.length = 0;
  await startLogin(freshState(STRANGER), 'copilot'); // не выдан сотруднику, а общий вход сервера — только администратору
  assert.match(sent('sendMessage')[0].body.text, /No engine can sign in/);
  setAvailability([]);
});

test('startLogin: ссылка и код, кнопка «я вошёл» завершает вход', async () => {
  const st = freshState();
  const { run, state } = fakeRun();
  calls.length = 0;
  await startLogin(st, 'codex', { run });
  await waitFor(() => sent('sendMessage').some((c) => /ABCD-EFGH/.test(c.body.text)));
  const ask = sent('sendMessage').at(-1);
  assert.match(ask.body.text, /example\.test\/device/);
  const buttons = ask.body.reply_markup.inline_keyboard.flat();
  const id = loginSlot.get(st).id;
  assert.ok(buttons.some((b) => b.callback_data === `lg:y:${id}`), 'кнопка привязана к своему входу');
  assert.ok(buttons.some((b) => b.callback_data === `lg:c:${id}`));
  assert.ok(buttons.some((b) => b.url === 'https://example.test/device'));

  calls.length = 0;
  await onLoginCallback(st, { id: 'cb', data: `lg:y:${id}` });
  await waitFor(() => state.decision?.action === 'accept');
  assert.match(sent('sendMessage')[0].body.text, /Checking/);

  calls.length = 0;
  state.finish.resolve(true);
  await waitFor(() => sent('sendMessage').some((c) => /Signed in to .*Codex/.test(c.body.text)));
  assert.equal(state.closed, true, 'процесс входа закрыт');
  assert.equal(loginSlot.get(st), null, 'состояние входа очищено');
});

test('startLogin: вход командой CLI — ссылка и код без «я вошёл», успех по завершению', async () => {
  const st = freshState();
  let finish;
  const runCommand = (_engine, { onNotice }) => {
    onNotice({ url: 'https://accounts.x.ai/oauth2/device?user_code=WXYZ-1234', code: 'WXYZ-1234' });
    return {
      cancel: () => {},
      done: new Promise((resolve, reject) => {
        finish = { resolve, reject };
      }),
    };
  };
  calls.length = 0;
  await startLogin(st, 'grok', { runCommand });
  await waitFor(() => sent('sendMessage').length > 0);
  const ask = sent('sendMessage').at(-1);
  assert.match(ask.body.text, /WXYZ-1234/);
  const targets = ask.body.reply_markup.inline_keyboard.flat().map((b) => b.callback_data ?? b.url);
  assert.ok(!targets.some((data) => String(data).startsWith('lg:y')), 'в режиме команды подтверждать нечего');
  assert.ok(targets.includes(`lg:c:${loginSlot.get(st).id}`));

  calls.length = 0;
  finish.resolve(true);
  await waitFor(() => sent('sendMessage').some((c) => /Signed in to .*Grok/.test(c.body.text)));
  assert.equal(loginSlot.get(st), null);
});

test('startLogin: отмена закрывает процесс и снимает состояние', async () => {
  const st = freshState();
  const { run, state } = fakeRun();
  calls.length = 0;
  await startLogin(st, 'codex', { run });
  await waitFor(() => loginSlot.get(st)?.decide);
  await onLoginCallback(st, { id: 'cb', data: 'lg:c' });
  await waitFor(() => state.decision?.action === 'cancel');
  await waitFor(() => sent('sendMessage').some((c) => /cancelled/i.test(c.body.text)));
  assert.equal(state.closed, true);
  assert.equal(loginSlot.get(st), null);
});

test('startLogin: завершение отменённого входа и кнопки старого сообщения не трогают следующий вход', async () => {
  const st = freshState();
  const first = fakeRun();
  calls.length = 0;
  await startLogin(st, 'codex', { run: first.run });
  await waitFor(() => loginSlot.get(st)?.decide);
  const oldId = loginSlot.get(st).id;
  await onLoginCallback(st, { id: 'cb', data: `lg:c:${oldId}` });
  assert.equal(loginSlot.get(st), null);

  const second = fakeRun();
  await startLogin(st, 'codex', { run: second.run });
  await waitFor(() => loginSlot.get(st)?.decide);
  const current = loginSlot.get(st);
  assert.notEqual(current.id, oldId);

  // процесс первого входа завершился с опозданием: второй вход продолжается
  first.state.finish.reject(Object.assign(new Error('cancelled'), { code: 'cancelled' }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(loginSlot.get(st), current, 'поздний close старого процесса не отменяет новый вход');

  // «Я вошёл» и «Отменить» из старого сообщения относятся к старому входу
  calls.length = 0;
  await onLoginCallback(st, { id: 'cb', data: `lg:y:${oldId}` });
  await onLoginCallback(st, { id: 'cb', data: `lg:c:${oldId}` });
  assert.equal(loginSlot.get(st), current, 'старые кнопки не подтверждают и не отменяют новый вход');
  assert.equal(second.state.decision, null);

  // «вход уже идёт» — с кнопкой отмены текущего входа
  calls.length = 0;
  await handleLogin(st);
  const busy = sent('sendMessage').at(-1);
  assert.deepEqual(busy.body.reply_markup.inline_keyboard.flat().map((b) => b.callback_data), [`lg:c:${current.id}`]);
  await onLoginCallback(st, { id: 'cb', data: `lg:c:${current.id}` });
  assert.equal(loginSlot.get(st), null);
});

test('cancelLoginWait: команда снимает только ожидание ключа, а не идущий вход в учётную запись', async () => {
  const st = freshState();
  loginSlot.set(st, { id: 'k1', engineId: 'gemini', keyEntry: true, timer: null });
  cancelLoginWait(st);
  assert.equal(loginSlot.get(st), null, 'ожидание ключа снято');
  const running = { id: 'p1', engineId: 'codex', timer: null };
  loginSlot.set(st, running);
  cancelLoginWait(st);
  assert.equal(loginSlot.get(st), running, 'процесс входа команда не прерывает');
  loginSlot.set(st, null);
});

test('startLogin: Antigravity просит код сообщением и передаёт его CLI', async () => {
  const st = freshState();
  let finish;
  let sentCode = null;
  const runCommand = (_engine, { onNotice }) => {
    onNotice({ url: 'https://accounts.google.com/o/oauth2/auth?state=x', code: null });
    return {
      cancel: () => {},
      send: (code) => {
        sentCode = code;
        return true;
      },
      done: new Promise((resolve, reject) => {
        finish = { resolve, reject };
      }),
    };
  };
  calls.length = 0;
  await startLogin(st, 'agy', { runCommand });
  await waitFor(() => sent('sendMessage').some((c) => /final page URL or the code|финальный URL|фінальний URL/i.test(c.body.text)));
  assert.ok(loginSlot.get(st)?.prompt, 'вход ждёт код');

  calls.length = 0;
  const handled = await onLoginInput(st, '4/0GOOD-CODE-1234', { messageId: 77 });
  assert.equal(handled, true);
  assert.equal(sentCode, '4/0GOOD-CODE-1234');
  assert.ok(sent('deleteMessage').some((c) => c.body.message_id === 77), 'сообщение с кодом удалено');

  calls.length = 0;
  finish.resolve(true);
  await waitFor(() => sent('sendMessage').some((c) => /Signed in to .*Antigravity/.test(c.body.text)));
  assert.equal(loginSlot.get(st), null);
});

test('startLogin: токен Claude сохраняется в .env и применяется сразу', async () => {
  const st = freshState();
  const saved = process.env.CLAUDE_CODE_OAUTH_TOKEN;
  const runCommand = (_engine, { onToken }) => {
    onToken('sk-ant-oat01-TEST');
    return { cancel: () => {}, done: Promise.resolve(true) };
  };
  calls.length = 0;
  try {
    await startLogin(st, 'claude', { runCommand });
    await waitFor(() => sent('sendMessage').some((c) => /The token is saved|Токен сохранён/i.test(c.body.text)));
    assert.equal(process.env.CLAUDE_CODE_OAUTH_TOKEN, 'sk-ant-oat01-TEST');
    assert.match(readFileSync(join(home, '.env'), 'utf8'), /CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-TEST/);
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
    else process.env.CLAUDE_CODE_OAUTH_TOKEN = saved;
  }
});

test('startLogin: ошибка входа показывается пользователю, повторный вход не блокируется', async () => {
  const st = freshState();
  const { run, state } = fakeRun();
  calls.length = 0;
  await startLogin(st, 'codex', { run });
  await waitFor(() => loginSlot.get(st)?.decide);
  state.finish.reject(new Error('boom'));
  await waitFor(() => sent('sendMessage').some((c) => /Could not sign in|boom/.test(c.body.text)));
  assert.equal(loginSlot.get(st), null);
});
