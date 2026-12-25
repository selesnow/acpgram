const templateInput = (d) => ({ text: (st, text) => d.onTemplateInput(st, text) });
const profileInput = (d) => ({ text: (st, text, { messageId }) => d.onProfileInput(st, text, { messageId }) });

/** Личное пользователя: расписание, профиль, шаблоны и быстрые запросы, поддержка. */
export const userFeature = (d) => ({
  name: 'user',
  commands: [
    { name: 'schedule', menu: (admin, app) => admin || Boolean(app) || Boolean(d.scheduleDevOpen?.()), run: (st) => d.handleSchedule(st) },
    { name: 'profile', menu: true, button: true, run: (st) => d.handleProfile(st) },
    { name: 'templates', menu: (_admin, app) => Boolean(app), button: true, run: (st) => d.handleTemplates(st) },
    { name: 'support', menu: (_admin, app) => Boolean(app), button: true, run: (st) => d.handleSupport(st) },
  ],
  callbacks: {
    sch: { command: 'schedule', run: (st, cb) => d.onScheduleCallback(st, cb) },
    pf: { command: null, run: (st, cb) => d.onProfileCallback(st, cb) },
    tm: { command: 'templates', run: (st, cb) => d.onTemplateCallback(st, cb) },
    tp: { command: 'templates', run: (st, cb) => d.onTemplateCallback(st, cb) },
    qp: { command: null, run: (st, cb) => d.onQuickPromptCallback(st, cb) },
    sp: { command: null, run: (st, cb) => d.onSupportCallback(st, cb) },
  },
  inputs: {
    // текст уходит агенту: вид читается, когда приходит его ответ
    scheduleEdit: { viaAgent: true },
    quickPrompt: { text: (st, text) => d.onQuickPromptInput(st, text) },
    templateLabel: templateInput(d),
    templateText: templateInput(d),
    templateRename: templateInput(d),
    templateRun: templateInput(d),
    profileEmail: profileInput(d),
    profileTz: profileInput(d),
    escalation: { text: (st, text) => d.onSupportInput(st, text) },
  },
});
