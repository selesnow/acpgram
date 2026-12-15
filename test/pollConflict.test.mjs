import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { CONFLICT_NOTICE_EVERY_MS, conflictBackoff, conflictKind, createConflictTracker, isConflict } from '../src/pollConflict.mjs';
import { t } from '../src/i18n.mjs';

test('conflictBackoff: 30 → 60 → 120 → 300 с, дальше 300', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 20].map(conflictBackoff), [30_000, 60_000, 120_000, 300_000, 300_000, 300_000]);
  assert.equal(conflictBackoff(0), 30_000);
});

test('isConflict: только код 409', () => {
  assert.equal(isConflict({ code: 409 }), true);
  assert.equal(isConflict({ code: 429 }), false);
  assert.equal(isConflict(new Error('x')), false);
  assert.equal(isConflict(null), false);
});

test('createConflictTracker: сообщение администратору — одно, лог — не чаще раза в час, успех сбрасывает паузы', () => {
  let now = 1_000_000;
  const tr = createConflictTracker({ now: () => now });
  const first = tr.onConflict();
  assert.deepEqual([first.log, first.notify, first.waitMs], [true, true, 30_000]);
  const second = tr.onConflict();
  assert.deepEqual([second.log, second.notify, second.waitMs], [false, false, 60_000]);
  tr.onSuccess();
  assert.equal(tr.count, 0);
  const again = tr.onConflict();
  assert.equal(again.waitMs, 30_000, 'после успеха паузы начинаются заново');
  assert.equal(again.notify, false, 'мерцающий конфликт не шлёт сообщение чаще раза в час');
  now += CONFLICT_NOTICE_EVERY_MS;
  const later = tr.onConflict();
  assert.deepEqual([later.log, later.notify], [true, false], 'через час — снова запись в лог, но сообщение админу только в начале серии');
  now += CONFLICT_NOTICE_EVERY_MS;
  tr.onSuccess();
  assert.equal(tr.onConflict().notify, true);
});

const root = fileURLToPath(new URL('../', import.meta.url));
const target = (name) => pathToFileURL(join(root, 'src', name)).href;

test('bot.mjs: 409 на getUpdates — одно сообщение администратору, повторы, бот не падает', () => {
  const home = mkdtempSync(join(tmpdir(), 'acpgram-bot-409-'));
  const callsFile = join(home, 'calls.json');
  const code = `
    import { spawnSync } from 'node:child_process';
    import { writeFileSync } from 'node:fs';
    const { db } = await import(${JSON.stringify(target('ctx.mjs'))});
    const { envSignature } = await import(${JSON.stringify(target('access.mjs'))});
    const { ENGINES } = await import(${JSON.stringify(target('engines.mjs'))});
    const version = spawnSync(process.execPath, ['--version'], { encoding: 'utf8' }).stdout.trim();
    for (const id of Object.keys(ENGINES)) db.setSetting('catalog:' + id, JSON.stringify({
      models: [{ id: 'm', name: 'M' }], efforts: [], defaultModel: 'm', defaultEffort: null,
      at: new Date().toISOString(), version, envSig: envSignature(),
    }));
    const realExit = process.exit.bind(process);
    const realTimeout = globalThis.setTimeout;
    // паузы 30–300 с (конфликт) сводим к нулю, остальные таймеры не трогаем
    globalThis.setTimeout = (fn, ms, ...a) => realTimeout(fn, ms >= 30000 && ms <= 300000 ? 0 : ms, ...a);
    const calls = [];
    let conflicts = 0;
    globalThis.fetch = async (url, init) => {
      const method = String(url).split('/').pop().split('?')[0];
      const body = init.body ? JSON.parse(init.body) : {};
      calls.push({ method, body });
      if (method === 'getMe') return { json: async () => ({ ok: true, result: { username: 'smoke_bot', has_topics_enabled: false, allows_users_to_create_topics: false } }) };
      if (method === 'getUpdates' && conflicts < 3) {
        conflicts++;
        return { status: 409, json: async () => ({ ok: false, error_code: 409, description: 'Conflict: terminated by other getUpdates request' }) };
      }
      if (method === 'getUpdates' && body.timeout === 30) {
        writeFileSync(${JSON.stringify(callsFile)}, JSON.stringify(calls));
        realExit(0);
      }
      return { json: async () => ({ ok: true, result: [] }) };
    };
    await import(${JSON.stringify(target('bot.mjs'))});
    realTimeout(() => { writeFileSync(${JSON.stringify(callsFile)}, JSON.stringify(calls)); realExit(2); }, 25000);
  `;
  const env = {
    ...process.env, ACPGRAM_HOME: home, TELEGRAM_BOT_TOKEN: 'test', ALLOWED_USER_ID: '1', DEFAULT_ENGINE: 'gemini', DEFAULT_LANG: 'en', PROJECTS_ROOT: home,
    GEMINI_COMMAND: process.execPath, CLAUDE_COMMAND: process.execPath, AGY_COMMAND: process.execPath, CODEX_COMMAND: process.execPath,
    QWEN_COMMAND: process.execPath, OPENCODE_COMMAND: process.execPath,
  };
  for (const key of ['AGENT_SANDBOX', 'ADMIN_SANDBOX', 'USER_WORKSPACES', 'GIT_AGENT_AUTH', 'WIDGETS']) delete env[key];
  try {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: root, encoding: 'utf8', timeout: 40_000, env });
    assert.equal(r.status, 0, `${r.stderr}\n${r.stdout}`);
    const calls = JSON.parse(readFileSync(callsFile, 'utf8'));
    assert.equal(calls.filter((c) => c.method === 'getUpdates').length >= 4, true, 'после трёх 409 опрос продолжается');
    const text = t('bot.tokenConflict', 'en');
    const sent = calls.filter((c) => c.method === 'sendMessage' && String(c.body.text).includes(text.slice(0, 40)));
    assert.equal(sent.length, 1, 'администратору — одно сообщение');
    assert.equal(sent[0].body.chat_id, 1);
    assert.match(r.stdout + r.stderr, /409 Conflict/);
    assert.equal((r.stdout + r.stderr).match(/токен бота уже используется/g)?.length, 1, 'в лог — один раз');
  } finally {
    if (existsSync(home)) {
      try {
        rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
      } catch {
        /* EPERM/EBUSY на Windows */
      }
    }
  }
});

test('conflictKind: webhook отличается от второго опрашивающего процесса', () => {
  assert.equal(conflictKind({ code: 409, message: "Telegram getUpdates: 409 Conflict: can't use getUpdates method while webhook is active; use deleteWebhook to delete the webhook first" }), 'webhook');
  assert.equal(conflictKind({ code: 409, message: 'Telegram getUpdates: 409 Conflict: terminated by other getUpdates request; make sure that only one bot instance is running' }), 'polling');
  assert.equal(conflictKind(null), 'polling');
});
