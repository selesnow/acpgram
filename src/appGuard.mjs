// Git-страж проекта приложения в ходе пользователя: снимок до хода, проверка и откат после, уведомления.
// Сама логика — в app/guard.mjs; здесь очередь операций (git не любит параллельные команды в одном репозитории),
// общий снимок для одновременных ходов, сообщения пользователю и администратору.
//
// Общий снимок: пока идёт хотя бы один ход, снимок один — тот, что сделан перед первым из них. Иначе откат одного хода
// затёрся бы снимком другого, сделанным после нарушения: второй ход «восстановил» бы уже откаченное изменение.
import { ADMIN_ID, db, isAppUser, langOf, log, say } from './ctx.mjs';
import { appConfig, appProject, appReady } from './app/config.mjs';
import { beginGuard, finishGuard, guardActed, guardNotable, reportLines } from './app/guard.mjs';
import { problemSignature } from './app/access.mjs';
import { t } from './i18n.mjs';
import { escHtml } from './telegram.mjs';

const OFF_KEY = 'appGuardOff';
let queue = Promise.resolve();
let active = 0;
/** @type {Awaited<ReturnType<typeof beginGuard>>|null} */
let shared = null;

/** Операции стража выполняются по одной: параллельные git-команды в одном репозитории спорят за index.lock. */
const serial = (fn) => {
  const run = queue.then(fn, fn);
  queue = run.then(() => undefined, () => undefined);
  return run;
};

const userName = (u) => (u?.username ? `@${u.username}` : u?.first_name || '');
const trunc = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));

/**
 * Предупреждение администратору: страж не работает (нет git-репозитория, подменены настройки). Приходит один раз на причину;
 * когда страж снова работает (пустая причина), запоминание сбрасывается.
 */
function noteOff(reason, tampered) {
  if (!reason) {
    if (db.getSetting(OFF_KEY)) db.deleteSetting(OFF_KEY);
    return;
  }
  const sig = problemSignature({ kind: tampered ? 'tampered' : 'off', errors: [reason], users: 0 });
  if (db.getSetting(OFF_KEY) === sig) return;
  db.setSetting(OFF_KEY, sig);
  say(ADMIN_ID, t(tampered ? 'app.guard.tampered' : 'app.guard.off', langOf(ADMIN_ID), { reason: escHtml(trunc(reason, 300)) }), { parse_mode: 'HTML' });
}

/**
 * Снимок перед ходом. Не пользователю приложения (или приложение не готово) — null, ничего не делается.
 * Пока идёт другой ход, берётся уже сделанный общий снимок.
 * @returns {Promise<{before: Awaited<ReturnType<typeof beginGuard>>, overlapped: boolean}|null>}
 */
export async function guardBegin(st) {
  if (!isAppUser(st.userId) || !appReady()) return null;
  const project = appProject();
  if (!project) return null;
  return serial(async () => {
    const reuse = active > 0 && shared && (!shared.ok || shared.project === project);
    if (!reuse) {
      shared = await beginGuard(project, { writable: appConfig()?.writable ?? [] });
      if (!shared.ok) {
        log('git-страж: защиты нет —', shared.reason, '| пользователь', st.userId);
        noteOff(shared.reason, shared.tampered);
      }
    }
    active++;
    return { before: /** @type {NonNullable<typeof shared>} */ (shared), overlapped: active > 1 };
  });
}

/**
 * Проверка после хода: откат изменений вне writable, сообщение пользователю и администратору.
 * @param {*} st @param {Awaited<ReturnType<typeof guardBegin>>} ticket @param {{request?: string}} [o]
 */
export async function guardEnd(st, ticket, { request = '' } = {}) {
  if (!ticket) return null;
  try {
    const report = await serial(() => finishGuard(ticket.before, { writable: appConfig()?.writable ?? [], tag: String(st.userId) }));
    const overlapped = ticket.overlapped || active > 1;
    if (!report.ok) {
      if (ticket.before.ok) {
        log('git-страж: проверка после хода не выполнена —', report.reason, '| пользователь', st.userId);
        noteOff(report.reason, report.tampered);
      }
      return report;
    }
    if (ticket.before.ok) noteOff('', false);
    if (report.headMoved) log('⚠️ git-страж: HEAD проекта приложения изменился во время хода | пользователь', st.userId);
    if (!guardNotable(report)) return report;
    log(
      `git-страж: откат ${report.restored.length}, удалено ${report.removed.length + report.ignoredRemoved.length}, .git ${report.gitRestored.length}, флаги ${report.flagsCleared.length} | пользователь`,
      st.userId,
      '| карантин',
      report.quarantine ?? '—',
    );
    if (guardActed(report)) say(st.to, t('app.guard.user', langOf(st.userId)));
    const al = langOf(ADMIN_ID);
    say(
      ADMIN_ID,
      t('app.guard.admin', al, {
        who: escHtml(`${userName(db.getUser(st.userId))} (${st.userId})`.trim()),
        files: escHtml(reportLines(report).join('\n')) || '—',
        request: escHtml(trunc(request.replace(/\s+/g, ' '), 300)) || '—',
        quarantine: report.quarantine ? escHtml(report.quarantine) : '—',
        notes: [
          report.headMoved ? t('app.guard.headMoved', al) : '',
          report.notSaved.length ? t('app.guard.notSaved', al, { n: report.notSaved.length }) : '',
          report.gitRestored.length || report.flagsCleared.length ? t('app.guard.gitTouched', al) : '',
          overlapped ? t('app.guard.overlap', al) : '',
        ]
          .filter(Boolean)
          .join(''),
      }),
      { parse_mode: 'HTML' },
    );
    return report;
  } finally {
    // последний завершившийся ход сбрасывает общий снимок: следующий ход сделает свежий
    await serial(() => {
      active = Math.max(0, active - 1);
      if (active === 0) shared = null;
    });
  }
}

/**
 * Работает ли страж. При запуске бота — с предупреждением администратору (notify), на экране /settings — только статус.
 * @param {{notify?: boolean}} [o]
 */
export async function guardStatus({ notify = true } = {}) {
  const project = appProject();
  if (!project || !appReady()) return null;
  const before = await serial(() => beginGuard(project, { writable: appConfig()?.writable ?? [] }));
  if (notify) noteOff(before.ok ? '' : before.reason, before.ok ? false : before.tampered);
  return before.ok ? { ok: true } : { ok: false, reason: before.reason };
}
