/** Кнопки хода агента: разрешения, вопросы, очередь, оценка ответа. */
export const turnFeature = (d) => ({
  name: 'turn',
  callbacks: {
    perm: { command: null, run: (st, cb) => d.onPermissionCallback(st, cb) },
    xq: { command: null, run: (st, cb) => d.onGrokRequestCallback(st, cb) },
    xp: { command: null, run: (st, cb) => d.onGrokRequestCallback(st, cb) },
    ask: { command: null, group: true, run: (st, cb) => d.onAskCallback(st, cb) },
    q: { command: null, group: true, run: (st, cb) => d.onQueueCallback(st, cb) },
    fb: { command: null, group: true, run: (st, cb) => d.onFeedbackCallback(st, cb) },
    hy: { command: null, run: (st, cb) => d.onHygieneCallback(st, cb) },
  },
  inputs: {
    feedbackComment: { text: (st, text) => d.onFeedbackInput(st, text) },
  },
});
