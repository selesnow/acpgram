/** Агент и его настройки: вход, движок, модель, навыки. */
export const engineFeature = (d) => ({
  name: 'engine',
  commands: [
    { name: 'login', menu: true, button: true, run: (st) => d.handleLogin(st) },
    { name: 'engine', menu: true, button: true, run: (st, arg) => d.handleEngine(st, arg) },
    { name: 'model', menu: true, button: true, run: (st, arg) => d.handleModel(st, arg) },
    { name: 'skills', menu: true, button: true, run: (st, arg) => d.handleSkills(st, arg) },
  ],
  callbacks: {
    lg: { command: 'login', run: (st, cb) => d.onLoginCallback(st, cb) },
    eng: { command: 'engine', run: (st, cb) => d.onEngineCallback(st, cb) },
    mdl: { command: 'model', run: (st, cb) => d.onModelCallback(st, cb) },
    'wid:model': {
      command: 'model',
      async run(st, cb) {
        await d.tg('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
        return d.handleModel(st, '', { classic: true });
      },
    },
    sk: { command: 'skills', run: (st, cb) => d.onSkillsCallback(st, cb) },
  },
  inputs: {
    skillSearch: { text: (st, text) => d.onSkillSearchInput(st, text) },
    // не ввод для бота: текст уходит агенту вместе с выбранным навыком
    skillTask: { request: (...args) => d.takeSkillTask(...args) },
  },
});
