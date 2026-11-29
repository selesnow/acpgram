import { langOf } from './ctx.mjs';
import { t } from './i18n.mjs';
import { dest, escHtml, tg } from './telegram.mjs';
import { cbCtx } from './uiActions.mjs';
import { trunc } from './uiShared.mjs';
import { setPlanHandler, setQuestionHandler } from './state.mjs';

const XREQ_TIMEOUT_MS = 5 * 60 * 1000;
let xreqSeq = 0;

const optionsOf = (q) =>
  (Array.isArray(q?.options) ? q.options : [])
    .map((o) => (typeof o === 'string' ? { label: o } : o))
    .filter((o) => o && o.label != null)
    .slice(0, 20);

export function questionResponse(questions, selected = []) {
  const answers = {};
  questions.forEach((q, i) => {
    const opts = optionsOf(q);
    const labels = [...new Set(Array.from(selected[i] ?? []))]
      .filter((n) => Number.isInteger(n) && n >= 0 && n < opts.length)
      .map((n) => String(opts[n].label));
    if (labels.length) answers[String(q.question ?? '')] = labels.join(', ');
  });
  return Object.keys(answers).length ? { outcome: 'accepted', answers, annotations: {} } : { outcome: 'cancelled' };
}

export function planResponse(outcome) {
  const allowed = new Set(['approved', 'cancelled', 'abandoned']);
  return { outcome: allowed.has(outcome) ? outcome : 'cancelled' };
}

const planTextOf = (params) => {
  const raw = params?.planContent ?? params?.plan ?? params?.planText ?? params?.content ?? '';
  return typeof raw === 'string' ? raw : JSON.stringify(raw);
};

function questionMarkup(lang, seq, questions, selected) {
  const rows = questions.map((q, qi) => {
    const opts = optionsOf(q);
    const perRow = opts.every((o) => String(o.label).length <= 20) ? 2 : 1;
    const buttons = [];
    for (let i = 0; i < opts.length; i += perRow) {
      buttons.push(
        opts.slice(i, i + perRow).map((o, k) => {
          const index = i + k;
          const mark = selected[qi]?.has(index) ? '✓ ' : '';
          return { text: `${mark}${trunc(String(o.label), 50)}`, callback_data: `xq:${seq}:${qi}:${index}` };
        }),
      );
    }
    return buttons;
  });
  rows.push([{ text: t('xreq.submit', lang), callback_data: `xq:${seq}:s` }, { text: t('xreq.skip', lang), callback_data: `xq:${seq}:x` }]);
  return { inline_keyboard: rows.flat() };
}

function settle(st, messageId, label, fallbackText, api = tg) {
  const payload = { chat_id: st.chatId, message_id: messageId, reply_markup: { inline_keyboard: [[{ text: label, disabled: {} }]] } };
  return api('editMessageReplyMarkup', payload).catch(() =>
    api('editMessageText', { ...dest(st.to), message_id: messageId, text: trunc(fallbackText, 4000), parse_mode: 'HTML' }).catch(() => {}),
  );
}

async function askQuestion(st, params) {
  const lang = langOf(st.userId);
  const questions = (Array.isArray(params?.questions) ? params.questions : []).slice(0, 5);
  if (!questions.length) return { outcome: 'cancelled' };
  const selected = questions.map(() => new Set());
  const immediate = questions.length === 1 && !questions[0]?.multiSelect;
  const body = questions
    .map((q) => {
      const lines = optionsOf(q).map((o) => `• <code>${escHtml(trunc(String(o.label), 80))}</code>${o.description ? ` — ${escHtml(trunc(String(o.description), 160))}` : ''}`);
      return `<b>${escHtml(trunc(String(q?.question ?? ''), 300))}</b>${lines.length ? `\n${lines.join('\n')}` : ''}`;
    })
    .join('\n\n');
  const text = t('xreq.question', lang, { question: body });
  const seq = ++xreqSeq;
  const msg = await tg('sendMessage', { ...dest(st.to), text, parse_mode: 'HTML', reply_markup: questionMarkup(lang, seq, questions, selected) });
  const title = trunc(String(questions[0]?.question ?? ''), 120);
  return new Promise((resolve) => {
    const done = (result) => {
      clearTimeout(timer);
      st.xreqs.delete(seq);
      resolve(result);
    };
    const timer = setTimeout(() => {
      settle(st, msg.message_id, t('xreq.skipped', lang), `${t('xreq.timeout', lang)}\n${title}`);
      done({ outcome: 'cancelled' });
    }, XREQ_TIMEOUT_MS);
    st.xreqs.set(seq, {
      kind: 'question',
      questions,
      selected,
      immediate,
      seq,
      messageId: msg.message_id,
      chatId: st.chatId,
      title,
      timer,
      resolve: done,
      onDrop: () => settle(st, msg.message_id, t('xreq.skipped', lang), `${t('xreq.skipped', lang)}\n${title}`),
    });
  });
}

async function askPlan(st, params) {
  const lang = langOf(st.userId);
  const plan = trunc(planTextOf(params).trim() || t('xreq.plan.empty', lang), 3500);
  const seq = ++xreqSeq;
  const markup = {
    inline_keyboard: [
      [
        { text: t('xreq.plan.approve', lang), callback_data: `xp:${seq}:a` },
        { text: t('xreq.plan.revise', lang), callback_data: `xp:${seq}:r` },
      ],
      [{ text: t('xreq.plan.abandon', lang), callback_data: `xp:${seq}:x` }],
    ],
  };
  const text = t('xreq.plan', lang, { plan: `<pre><code class="language-text">${escHtml(plan)}</code></pre>` });
  const msg = await tg('sendMessage', { ...dest(st.to), text, parse_mode: 'HTML', reply_markup: markup });
  return new Promise((resolve) => {
    const done = (result) => {
      clearTimeout(timer);
      st.xreqs.delete(seq);
      resolve(result);
    };
    const timer = setTimeout(() => {
      settle(st, msg.message_id, t('xreq.res.revised', lang), t('xreq.timeout', lang));
      done(planResponse('cancelled'));
    }, XREQ_TIMEOUT_MS);
    st.xreqs.set(seq, {
      kind: 'plan',
      seq,
      messageId: msg.message_id,
      chatId: st.chatId,
      title: trunc(plan, 120),
      timer,
      resolve: done,
      onDrop: () => settle(st, msg.message_id, t('xreq.res.revised', lang), t('xreq.skipped', lang)),
    });
  });
}

setQuestionHandler(askQuestion);
setPlanHandler(askPlan);

export async function onGrokRequestCallback(st, cb, { api = tg } = {}) {
  const data = cb.data || '';
  const lang = langOf(st.userId);
  const { ack } = cbCtx(st, cb, { api });
  const qm = /^xq:(\d+):(s|x|(\d+):(\d+))$/.exec(data);
  const pm = /^xp:(\d+):(a|r|x)$/.exec(data);
  if (!qm && !pm) return ack();
  const seq = Number((qm ?? pm)[1]);
  const rec = st.xreqs?.get(seq);
  if (!rec) return ack(t('xreq.stale', lang));
  const finish = async (result, label) => {
    st.xreqs.delete(seq);
    clearTimeout(rec.timer);
    rec.resolve(result);
    await ack();
    return settle(st, rec.messageId, label, `${label}\n${rec.title}`, api);
  };
  if (rec.kind === 'question') {
    const action = qm[2];
    if (action !== 's' && action !== 'x' && !optionsOf(rec.questions[Number(qm[3])])[Number(qm[4])]) return ack(t('xreq.stale', lang));
    if (action !== 's' && action !== 'x' && !rec.immediate) {
      const qi = Number(qm[3]);
      const oi = Number(qm[4]);
      if (rec.selected[qi].has(oi)) rec.selected[qi].delete(oi);
      else if (!rec.questions[qi]?.multiSelect) rec.selected[qi] = new Set([oi]);
      else rec.selected[qi].add(oi);
      await ack();
      return api('editMessageReplyMarkup', {
        chat_id: rec.chatId,
        message_id: rec.messageId,
        reply_markup: questionMarkup(lang, seq, rec.questions, rec.selected),
      }).catch(() => {});
    }
    if (action === 'x') return finish({ outcome: 'cancelled' }, t('xreq.skipped', lang));
    if (action !== 's') rec.selected[0].add(Number(qm[4]));
    const result = questionResponse(rec.questions, rec.selected);
    return finish(result, result.outcome === 'accepted' ? t('xreq.answered', lang) : t('xreq.skipped', lang));
  }
  const result = planResponse({ a: 'approved', r: 'cancelled', x: 'abandoned' }[pm[2]]);
  const key = result.outcome === 'approved' ? 'approved' : result.outcome === 'abandoned' ? 'abandoned' : 'revised';
  return finish(result, t(`xreq.res.${key}`, lang));
}
