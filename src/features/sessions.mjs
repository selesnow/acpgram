/** /sessions: возврат к прошлой сессии. */
export const sessionsFeature = (d) => ({
  name: 'sessions',
  commands: [{ name: 'sessions', menu: true, button: true, run: (st) => d.handleSessions(st) }],
  callbacks: {
    ses: { command: null, run: (st, cb) => d.onSessionCallback(st, cb) },
    'wid:sessions': {
      command: null,
      async run(st, cb) {
        await d.tg('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
        return d.handleSessions(st, { classic: true });
      },
    },
  },
});
