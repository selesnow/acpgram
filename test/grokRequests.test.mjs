import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onGrokRequestCallback, planResponse, questionResponse } from '../src/grokRequests.mjs';

const apiOf = () => {
  const calls = [];
  const api = async (method, payload) => {
    calls.push({ method, payload });
    return { message_id: 42 };
  };
  return { api, calls };
};

const stateOf = (record) => {
  const answer = { value: null };
  const st = { userId: 999999, chatId: -100, to: -100, xreqs: new Map([[record.seq, { ...record, resolve: (result) => (answer.value = result) }]]) };
  return { st, answer };
};

test('questionResponse:Answers — ключ по тексту вопроса, метки через запятую', () => {
  const questions = [
    { question: 'Continue?', options: [{ label: 'Yes' }, { label: 'No' }] },
    { question: 'Pick', multiSelect: true, options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }] },
  ];
  assert.deepEqual(questionResponse(questions, [new Set([1]), new Set([2, 0])]), {
    outcome: 'accepted',
    answers: { 'Continue?': 'No', Pick: 'C, A' },
    annotations: {},
  });
  assert.deepEqual(questionResponse(questions, []), { outcome: 'cancelled' });
});

test('planResponse: неизвестный исход — cancelled', () => {
  assert.deepEqual(planResponse('approved'), { outcome: 'approved' });
  assert.deepEqual(planResponse('abandoned'), { outcome: 'abandoned' });
  assert.deepEqual(planResponse('what'), { outcome: 'cancelled' });
});

test('onGrokRequestCallback: один вопрос закрывается по нажатию варианта', async () => {
  const { api, calls } = apiOf();
  const record = {
    seq: 101,
    kind: 'question',
    questions: [{ question: 'Continue?', options: [{ label: 'Yes' }, { label: 'No' }] }],
    selected: [new Set()],
    immediate: true,
    messageId: 7,
    chatId: -100,
    title: 'Continue?',
    timer: null,
  };
  const { st, answer } = stateOf(record);
  await onGrokRequestCallback(st, { id: 'cb1', data: 'xq:101:0:1', message: { chat: { id: -100 }, message_id: 7 } }, { api });
  assert.deepEqual(answer.value, { outcome: 'accepted', answers: { 'Continue?': 'No' }, annotations: {} });
  assert.equal(st.xreqs.has(101), false);
  assert.ok(calls.some((c) => c.method === 'answerCallbackQuery'));
  assert.ok(calls.some((c) => c.method === 'editMessageReplyMarkup'));
});

test('onGrokRequestCallback: several questions toggle selection until Submit', async () => {
  const { api, calls } = apiOf();
  const record = {
    seq: 102,
    kind: 'question',
    questions: [
      { question: 'One', options: [{ label: 'A' }, { label: 'B' }] },
      { question: 'Two', multiSelect: true, options: [{ label: 'C' }, { label: 'D' }] },
    ],
    selected: [new Set(), new Set()],
    immediate: false,
    messageId: 8,
    chatId: -100,
    title: 'One',
    timer: null,
  };
  const { st, answer } = stateOf(record);
  const cb = { id: 'cb2', data: 'xq:102:1:0', message: { chat: { id: -100 }, message_id: 8 } };
  await onGrokRequestCallback(st, cb, { api });
  assert.equal(answer.value, null, 'переключение не завершает вопрос');
  assert.equal(st.xreqs.get(102).selected[1].has(0), true);
  assert.ok(calls.some((c) => c.method === 'editMessageReplyMarkup'));
  await onGrokRequestCallback(st, { ...cb, id: 'cb3', data: 'xq:102:s' }, { api });
  assert.deepEqual(answer.value, { outcome: 'accepted', answers: { Two: 'C' }, annotations: {} });
  assert.equal(st.xreqs.has(102), false);
});

test('onGrokRequestCallback: план оценивается кнопкой Approve', async () => {
  const { api } = apiOf();
  const record = { seq: 103, kind: 'plan', messageId: 9, chatId: -100, title: 'plan', timer: null };
  const { st, answer } = stateOf(record);
  await onGrokRequestCallback(st, { id: 'cb4', data: 'xp:103:a', message: { chat: { id: -100 }, message_id: 9 } }, { api });
  assert.deepEqual(answer.value, { outcome: 'approved' });
  assert.equal(st.xreqs.has(103), false);
});

test('onGrokRequestCallback: stale-нажатие ничего не меняет', async () => {
  const { api } = apiOf();
  const st = { userId: 999999, chatId: -100, to: -100, xreqs: new Map() };
  await onGrokRequestCallback(st, { id: 'cb5', data: 'xp:999:a', message: { chat: { id: -100 }, message_id: 9 } }, { api });
  assert.equal(st.xreqs.size, 0);
});
