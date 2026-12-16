// Рабочие группы (этап 5D), чистые правила: раздел app.json, адресовано ли сообщение боту, кэш членства.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GROUP_COMMANDS, MEMBER_TTL_MS, addressing, createMembershipCache, isMemberStatus, normalizeGroups } from '../src/app/groups.mjs';

const BOT = { id: 777, username: 'AcmeBot' };
const mention = (text, at = text.indexOf('@AcmeBot')) => ({ type: 'mention', offset: at, length: '@AcmeBot'.length });
const cmd = (text) => ({ type: 'bot_command', offset: 0, length: text.split(/\s/)[0].length });

test('groups: раздел app.json — умолчания и типы', () => {
  const run = (raw) => {
    const errors = [];
    const value = normalizeGroups(raw, errors);
    return { value, codes: errors.map((e) => `${e.field}:${e.code}`) };
  };
  assert.deepEqual(run(undefined), { value: { enabled: false, filesInPrivate: false }, codes: [] });
  assert.deepEqual(run({ enabled: true, filesInPrivate: true }).value, { enabled: true, filesInPrivate: true });
  assert.deepEqual(run(5).codes, ['groups:notObject']);
  assert.deepEqual(run({ enabled: 1, filesInPrivate: 'да' }).codes, ['groups.enabled:notBoolean', 'groups.filesInPrivate:notBoolean']);
});

test('addressing: упоминание бота — адресовано, упоминание вырезается из текста', () => {
  const text = '@AcmeBot  отчёт по продажам за май';
  const r = addressing({ text, entities: [mention(text)] }, BOT);
  assert.deepEqual([r.addressed, r.reason, r.text, r.command], [true, 'mention', 'отчёт по продажам за май', null]);
  const mid = 'Привет, @AcmeBot, дай отчёт';
  assert.equal(addressing({ text: mid, entities: [mention(mid)] }, BOT).text, 'Привет, , дай отчёт');
});

test('addressing: упоминание в другом регистре, чужой бот и обычный текст', () => {
  const lower = '@acmebot помоги';
  assert.equal(addressing({ text: lower, entities: [{ type: 'mention', offset: 0, length: 8 }] }, BOT).addressed, true);
  const other = '@OtherBot помоги';
  assert.equal(addressing({ text: other, entities: [{ type: 'mention', offset: 0, length: 9 }] }, BOT).addressed, false);
  assert.equal(addressing({ text: 'просто сообщение' }, BOT).addressed, false);
  assert.equal(addressing({ text: 'пишу @AcmeBot в тексте, но без entity' }, BOT).addressed, false, 'без entities упоминание не считается');
});

test('addressing: реплай на сообщение бота адресован; реплай на чужое — нет', () => {
  assert.deepEqual(
    [addressing({ text: 'а за июнь?', reply_to_message: { from: { id: 777 } } }, BOT).addressed, addressing({ text: 'а за июнь?', reply_to_message: { from: { id: 5 } } }, BOT).addressed],
    [true, false],
  );
  assert.equal(addressing({ text: 'а за июнь?', reply_to_message: { from: { id: 777 } } }, BOT).reason, 'reply');
});

test('addressing: команда с именем бота адресована и разбирается; без имени — только реплаем на бота; чужая — нет', () => {
  const t1 = '/new@AcmeBot';
  assert.deepEqual(addressing({ text: t1, entities: [cmd(t1)] }, BOT).command, { name: 'new', arg: '' });
  assert.equal(addressing({ text: t1, entities: [cmd(t1)] }, BOT).text, '/new');
  const t2 = '/support@acmebot не работает выгрузка';
  const r2 = addressing({ text: t2, entities: [cmd(t2)] }, BOT);
  assert.deepEqual([r2.addressed, r2.command], [true, { name: 'support', arg: 'не работает выгрузка' }]);
  const t3 = '/new';
  assert.equal(addressing({ text: t3, entities: [cmd(t3)] }, BOT).addressed, false, 'команда без имени в группе — не нам');
  assert.equal(addressing({ text: t3, entities: [cmd(t3)], reply_to_message: { from: { id: 777 } } }, BOT).addressed, true);
  const t4 = '/new@OtherBot';
  assert.equal(addressing({ text: t4, entities: [cmd(t4)] }, BOT).addressed, false);
});

test('addressing: упоминание и команда после него; в группе доступны только четыре команды', () => {
  const t = '@AcmeBot /help';
  const r = addressing({ text: t, entities: [mention(t)] }, BOT);
  assert.deepEqual([r.addressed, r.text, r.command], [true, '/help', { name: 'help', arg: '' }]);
  assert.deepEqual([...GROUP_COMMANDS], ['new', 'stop', 'help', 'support']);
});

test('addressing: смещения entities в UTF-16 — эмодзи перед упоминанием не сдвигают вырезание', () => {
  const t = '😀 @AcmeBot привет';
  const at = t.indexOf('@AcmeBot');
  const r = addressing({ text: t, entities: [{ type: 'mention', offset: at, length: 8 }] }, BOT);
  assert.equal(r.text, '😀 привет');
});

test('кэш членства: живёт ttl, потом запись устаревает; delete и sweep', () => {
  let now = 1000;
  const cache = createMembershipCache({ now: () => now });
  assert.equal(cache.get(-1, 5), null);
  cache.set(-1, 5, true);
  cache.set(-1, 6, false);
  assert.deepEqual([cache.get(-1, 5), cache.get(-1, 6), cache.get(-2, 5)], [true, false, null]);
  now += MEMBER_TTL_MS - 1;
  assert.equal(cache.get(-1, 5), true);
  now += 2;
  assert.equal(cache.get(-1, 5), null);
  cache.sweep();
  assert.equal(cache.size, 0);
  cache.set(-1, 5, true);
  cache.delete(-1, 5);
  assert.equal(cache.get(-1, 5), null);
});

test('isMemberStatus: участник, администратор, создатель — да; вышел, исключён, ограниченный не в группе — нет', () => {
  for (const status of ['member', 'administrator', 'creator']) assert.equal(isMemberStatus({ status }), true, status);
  for (const status of ['left', 'kicked']) assert.equal(isMemberStatus({ status }), false, status);
  assert.equal(isMemberStatus({ status: 'restricted', is_member: true }), true);
  assert.equal(isMemberStatus({ status: 'restricted', is_member: false }), false);
  assert.equal(isMemberStatus(null), false);
});

// ---------- 1.54.1: бюджетная проверка членства ----------

test('dueMembers: давние первыми, бюджет, активные раз в час, остальные раз в 12 часов', async () => {
  const { ACTIVE_RECHECK_MS, IDLE_RECHECK_MS, dueMembers, SWEEP_BUDGET } = await import('../src/app/groups.mjs');
  const members = [1, 2, 3, 4].map((userId) => ({ chatId: -1, userId }));
  const now = 100 * 3600_000;
  const seen = new Map([['-1:1', now - 1000]]); // активен
  const checked = new Map([['-1:1', now - ACTIVE_RECHECK_MS + 1], ['-1:2', now - 5000], ['-1:3', now - IDLE_RECHECK_MS - 10]]);
  // 1: активен, проверен менее часа назад — не нужен; 2: неактивен, проверен недавно — не нужен; 3: давний — нужен; 4: не проверялся — нужен и первым
  assert.deepEqual(dueMembers(members, { now, seen, checked }).map((m) => m.userId), [4, 3]);
  assert.deepEqual(dueMembers(members, { now, seen, checked, budget: 1 }).map((m) => m.userId), [4]);
  assert.deepEqual(dueMembers(members, { now, seen, checked, budget: 0 }), []);
  checked.set('-1:1', now - ACTIVE_RECHECK_MS);
  assert.ok(dueMembers(members, { now, seen, checked }).some((m) => m.userId === 1), 'активный через час снова в очереди');
  assert.ok(SWEEP_BUDGET > 0 && SWEEP_BUDGET <= 100);
  const big = Array.from({ length: 5000 }, (_, i) => ({ chatId: -1, userId: i }));
  assert.equal(dueMembers(big, { now, seen: new Map(), checked: new Map() }).length, SWEEP_BUDGET, 'в большой группе нагрузка ограничена бюджетом');
});

test('кэш членства: deleteChat забывает только одну группу', () => {
  const cache = createMembershipCache({ now: () => 1 });
  cache.set(-1, 5, true);
  cache.set(-1, 6, true);
  cache.set(-10, 5, true);
  cache.deleteChat(-1);
  assert.deepEqual([cache.get(-1, 5), cache.get(-1, 6), cache.get(-10, 5)], [null, null, true]);
});
