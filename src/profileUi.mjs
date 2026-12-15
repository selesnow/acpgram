// /profile: email, часовой пояс и язык пользователя. Email нужен агенту для доступа к документам (ACPGRAM_EMAIL),
// пояс — для подписок и подсказок агенту (ACPGRAM_TZ). Кнопки pf:*: h — экран; em — ввод email; emx — удалить email;
// tz — выбор пояса; tz:<n> — пояс из списка; tzx — сбросить личный пояс; tzm — ввести пояс текстом; lg — язык;
// sy / sn — перевести подписки на новый пояс или оставить.
import { appConfig } from './app/config.mjs';
import { audit } from './appAudit.mjs';
import { ADMIN_ID, db, isAppUser, langOf, log, say } from './ctx.mjs';
import { LANGS, LANG_CODES, LANG_PICK, t } from './i18n.mjs';
import { clearPendingInput, isPendingExpired, setPendingInput } from './pendingInput.mjs';
import { COMMON_TIMEZONES, checkEmail, checkTimezone } from './profile.mjs';
import { defaultTz, effectiveTz, personalTz } from './profileAccess.mjs';
import { releaseEmailWait } from './profileGate.mjs';
import { nextRun, serverTimezone } from './schedule/cron.mjs';
import { applyProfileChange, getState } from './state.mjs';
import { tg } from './telegram.mjs';
import { enqueue, runTurn } from './turn.mjs';
import { cbCtx } from './uiActions.mjs';

/** Сохраняет профиль и перезапускает свободных агентов пользователя: они получат новые ACPGRAM_EMAIL / ACPGRAM_TZ. */
function saveProfile(userId, patch, byId) {
  const p = db.setProfile(userId, patch, byId);
  applyProfileChange(userId);
  return p;
}

const domainsOf = (/** @type {number} */ userId) => (isAppUser(userId) ? (appConfig()?.profile.emailDomains ?? []) : []);
const domainsLine = (domains, lang) => (domains.length ? `\n${t('profile.askEmailDomains', lang, { domains: domains.map((d) => `@${d}`).join(', ') })}` : '');

/** «anna@company.com» → «a***@company.com»: адрес не повторяется в чате целиком. */
export const maskEmail = (/** @type {string} */ email) => {
  const at = email.lastIndexOf('@');
  return at < 1 ? email : `${email[0]}***${email.slice(at)}`;
};

/** Пояса на экране выбора: пояс сервера и частые, без повторов. */
export const timezoneChoices = () => [...new Set([serverTimezone(), ...COMMON_TIMEZONES])];

/** Экран профиля. */
export function profileView(userId, lang) {
  const p = db.getProfile(userId);
  const own = personalTz(userId);
  const tz = own ? t('profile.tzOwn', lang, { tz: own }) : t('profile.tzDefault', lang, { tz: defaultTz(userId) });
  const lines = [
    t('profile.title', lang),
    '',
    t('profile.emailLine', lang, { email: p?.email ?? t('profile.notSet', lang) }),
    t('profile.tzLine', lang, { tz }),
    t('profile.langLine', lang, { lang: LANGS[lang] ?? lang }),
    '',
    t('profile.hint', lang),
  ];
  const rows = [
    [{ text: t('profile.btn.email', lang), callback_data: 'pf:em' }, { text: t('profile.btn.tz', lang), callback_data: 'pf:tz' }, { text: t('btn.language', lang), callback_data: 'pf:lg' }],
    ...(p?.email ? [[{ text: t('profile.btn.delEmail', lang), callback_data: 'pf:emx' }]] : []),
  ];
  return { text: lines.join('\n'), markup: { inline_keyboard: rows } };
}

/** /profile. */
export function handleProfile(st) {
  const lang = langOf(st.userId);
  const v = profileView(st.userId, lang);
  return say(st.to, v.text, { reply_markup: v.markup });
}

const cancelRow = (lang) => [[{ text: t('btn.cancel', lang), callback_data: 'pf:h' }]];
const yesNo = (lang) => ({ inline_keyboard: [[{ text: t('profile.btn.yes', lang), callback_data: 'pf:sy' }, { text: t('profile.btn.no', lang), callback_data: 'pf:sn' }]] });

const sendLangPicker = (st) =>
  say(st.to, LANG_PICK, { reply_markup: { inline_keyboard: [LANG_CODES.map((code) => ({ text: LANGS[code], callback_data: `lang:${code}` }))] } });

/** Подписки пользователя, пояс которых отличается от действующего. */
const staleSchedules = (userId) => {
  const tz = effectiveTz(userId);
  return db.listSchedules(userId).filter((s) => s.tz !== tz);
};

/** После смены пояса: есть подписки со старым поясом — спрашиваем, переводить ли; иначе показываем профиль. */
async function afterTzChange(st, edit, lang) {
  const n = staleSchedules(st.userId).length;
  if (!n) {
    const v = profileView(st.userId, lang);
    return edit(v.text, v.markup);
  }
  return edit(t('profile.tzMigrate', lang, { n, tz: effectiveTz(st.userId) }), yesNo(lang));
}

/** Переводит подписки на действующий пояс владельца: пояс и следующий запуск пересчитываются. Возвращает число подписок. */
export function migrateSchedules(userId, now = Date.now()) {
  const tz = effectiveTz(userId);
  let n = 0;
  for (const s of staleSchedules(userId)) {
    const next = s.status === 'active' ? nextRun(s.cron, tz, now) : null;
    db.updateSchedule(s.id, { tz, next_run_at: next === null ? null : new Date(next).toISOString(), attempt: 0 });
    n++;
  }
  return n;
}

/** Кнопки pf:*. */
export async function onProfileCallback(st, cb) {
  const lang = langOf(st.userId);
  const { ack, edit } = cbCtx(st, cb, { notModified: true, label: 'profile edit:' });
  const [, action, arg] = (cb.data || '').split(':');
  if (st.pendingInput?.kind?.startsWith('profile')) clearPendingInput(st); // любая кнопка отменяет прежний ввод
  if (action === 'h') {
    await ack();
    const v = profileView(st.userId, lang);
    return edit(v.text, v.markup);
  }
  if (action === 'em') {
    await ack();
    setPendingInput(st, 'profileEmail', { target: st.userId });
    return edit(t('profile.askEmail', lang) + domainsLine(domainsOf(st.userId), lang), { inline_keyboard: cancelRow(lang) });
  }
  if (action === 'emx') {
    saveProfile(st.userId, { email: null }, st.userId);
    audit(st.userId, 'profile_updated', { field: 'email', cleared: true });
    await ack();
    const v = profileView(st.userId, lang);
    return edit(v.text, v.markup);
  }
  if (action === 'tz') {
    await ack();
    const list = timezoneChoices();
    if (arg !== undefined) {
      const tz = list[Number(arg)];
      if (!tz) return;
      saveProfile(st.userId, { tz }, st.userId);
      audit(st.userId, 'profile_updated', { field: 'tz', value: tz });
      return afterTzChange(st, edit, lang);
    }
    const buttons = list.map((tz, i) => ({ text: tz === serverTimezone() ? `${tz} ${t('profile.serverTag', lang)}` : tz, callback_data: `pf:tz:${i}` }));
    const grid = [];
    for (let i = 0; i < buttons.length; i += 2) grid.push(buttons.slice(i, i + 2));
    return edit(t('profile.pickTz', lang), {
      inline_keyboard: [...grid, [{ text: t('profile.btn.tzManual', lang), callback_data: 'pf:tzm' }, { text: t('profile.btn.tzReset', lang), callback_data: 'pf:tzx' }], ...cancelRow(lang)],
    });
  }
  if (action === 'tzx') {
    saveProfile(st.userId, { tz: null }, st.userId);
    audit(st.userId, 'profile_updated', { field: 'tz', cleared: true });
    await ack();
    return afterTzChange(st, edit, lang);
  }
  if (action === 'tzm') {
    await ack();
    setPendingInput(st, 'profileTz', { target: st.userId });
    return edit(t('profile.askTz', lang), { inline_keyboard: cancelRow(lang) });
  }
  if (action === 'lg') {
    await ack();
    return sendLangPicker(st);
  }
  if (action === 'sy' || action === 'sn') {
    await ack();
    const n = action === 'sy' ? migrateSchedules(st.userId) : 0;
    if (n) audit(st.userId, 'profile_updated', { field: 'schedules_tz', count: n });
    const head = action === 'sy' ? t('profile.migrated', lang, { n }) : t('profile.notMigrated', lang);
    const v = profileView(st.userId, lang);
    return edit(`${head}\n\n${v.text}`, v.markup);
  }
  return ack();
}

/** После сохранения email: ожидавший запрос (emailRequired) уходит агенту. */
async function resumeAfterEmail(userId) {
  const w = releaseEmailWait(userId);
  if (!w) return;
  await say(w.st.to, t('profile.resume', langOf(userId)));
  return w.st.busy ? enqueue(w.st, w.text, w.opts) : runTurn(w.st, w.text, w.opts);
}

/**
 * Ввод email или пояса, пока ждём (pendingInput profileEmail / profileTz). true — текст был ответом на вопрос.
 * Ошибка — объясняем и ждём снова. target — чей профиль меняется (сам пользователь или администратор из карточки /users).
 */
export async function onProfileInput(st, text, { messageId = null, now = Date.now() } = {}) {
  const wait = st.pendingInput;
  if (wait?.kind !== 'profileEmail' && wait?.kind !== 'profileTz') return false;
  if (isPendingExpired(wait, now)) {
    clearPendingInput(st);
    return false;
  }
  const lang = langOf(st.userId);
  const target = wait.target ?? st.userId;
  if (wait.kind === 'profileEmail') {
    const r = checkEmail(text, { domains: domainsOf(target) });
    if (!r.ok) {
      setPendingInput(st, wait.kind, wait, now);
      await say(st.to, t(r.key, lang, r.vars ?? {}), { reply_markup: { inline_keyboard: cancelRow(lang) } });
      return true;
    }
    saveProfile(target, { email: r.email }, st.userId);
    clearPendingInput(st);
    audit(target, 'profile_updated', { field: 'email', by: st.userId === target ? 'user' : 'admin' });
    log('email профиля сохранён | пользователь', target, st.userId === target ? '' : `| администратор ${st.userId}`);
    // адрес не должен висеть в чате: сообщение с ним удаляем (как ключи)
    if (messageId) tg('deleteMessage', { chat_id: st.chatId, message_id: messageId }).catch(() => {});
    await say(st.to, t(target === st.userId ? 'profile.emailSaved' : 'profile.emailSavedFor', lang, { email: maskEmail(r.email), user: target }));
    await resumeAfterEmail(target);
    return true;
  }
  const r = checkTimezone(text);
  if (!r.ok) {
    setPendingInput(st, wait.kind, wait, now);
    await say(st.to, t(r.key, lang), { reply_markup: { inline_keyboard: cancelRow(lang) } });
    return true;
  }
  clearPendingInput(st);
  saveProfile(target, { tz: r.tz }, st.userId);
  audit(target, 'profile_updated', { field: 'tz', value: r.tz });
  await say(st.to, t('profile.tzSaved', lang, { tz: r.tz }));
  if (target === st.userId) {
    const n = staleSchedules(target).length;
    if (n) await say(st.to, t('profile.tzMigrate', lang, { n, tz: effectiveTz(target) }), { reply_markup: yesNo(lang) });
  }
  return true;
}

// ---------- карточка сотрудника у администратора (/users) ----------

/** Строка «Email» в карточке сотрудника. */
export const emailCardLine = (userId, lang) => t('profile.cardEmail', lang, { email: db.getProfile(userId)?.email ?? t('profile.notSet', lang) });

/** Кнопки карточки: задать / очистить email за пользователя. */
export const emailCardButtons = (userId, lang) => [
  [
    { text: t('profile.btn.email', lang), callback_data: `adm:em:${userId}` },
    ...(db.getProfile(userId)?.email ? [{ text: t('profile.btn.delEmail', lang), callback_data: `adm:ex:${userId}` }] : []),
  ],
];

/** adm:em:<id> — администратор вводит email сотрудника; adm:ex:<id> — очищает. ctx.card — функция карточки сотрудника. */
export async function adminEmailAction(ctx) {
  const cb = ctx.cb;
  if (ctx.action === 'ex') {
    saveProfile(ctx.id, { email: null }, ADMIN_ID);
    audit(ctx.id, 'profile_updated', { field: 'email', cleared: true, by: 'admin' });
    await ctx.ack();
    return ctx.edit(ctx.card(db.getUser(ctx.id)));
  }
  const st = getState(ADMIN_ID, cb.message?.chat?.id, cb.message?.message_thread_id ?? null);
  setPendingInput(st, 'profileEmail', { target: ctx.id });
  await ctx.ack();
  return ctx.edit({
    text: t('profile.askEmailFor', ctx.al, { user: ctx.id }) + domainsLine(domainsOf(ctx.id), ctx.al),
    markup: { inline_keyboard: [[{ text: t('btn.cancel', ctx.al), callback_data: `adm:u:${ctx.id}` }]] },
  });
}
