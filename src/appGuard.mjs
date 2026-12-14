// Git-страж проекта приложения в ходе пользователя: снимок до хода, проверка и откат после, уведомления.
// Сама логика — в app/guard.mjs; здесь очередь операций (git не любит параллельные команды в одном репозитории),
// общий снимок для одновременных ходов, сообщения пользователю и администратору.
//
// Общий снимок: пока идёт хотя бы один ход, снимок один — тот, что сделан перед первым из них. Иначе откат одного хода
// затёрся бы снимком другого, сделанным после нарушения: второй ход «восстановил» бы уже откаченное изменение.
import { audit } from './appAudit.mjs';
import { ADMIN_ID, db, isAppUser, langOf, log, say } from './ctx.mjs';
import { isKnownUserFolder } from './appFolders.mjs';
import { appConfig, appProject, appReady } from './app/config.mjs';
import { beginGuard, finishGuard, guardActed, guardNotable, reportLines } from './app/guard.mjs';
import { foreignChanges, removeForeign, snapshotFolders } from './app/folderGuard.mjs';
import { DATA_DIR } from './app.mjs';
import { join } from 'node:path';
import { problemSignature } from './app/access.mjs';
import { t } from './i18n.mjs';
import { escHtml } from './telegram.mjs';

const OFF_KEY = 'appGuardOff';
let queue = Promise.resolve();
let active = 0;
/** @type {Awaited<ReturnType<typeof beginGuard>>|null} */
let shared = null;
/** Открытые ходы: у каждого — кто работал одновременно с ним (их изменения в личных папках не приписать никому). */
const open = new Set();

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
    // личные папки: снимок файлов writable на диске — для этого хода, со своим набором «своих» папок
    const config = appConfig();
    const ticket = {
      before: /** @type {NonNullable<typeof shared>} */ (shared),
      overlapped: active > 1,
      userId: st.userId,
      // writable — как было до хода: перечитанный во время хода конфиг не должен сделать старые файлы «новыми»
      writable: config?.writable ?? [],
      folders: config?.userFolders ? await snapshotFolders(project, config.writable) : null,
      peers: new Set([String(st.userId), ...[...open].map((x) => String(x.userId))]),
    };
    for (const x of open) x.peers.add(String(st.userId));
    open.add(ticket);
    return ticket;
  });
}

/**
 * Проверка после хода: откат изменений вне writable, сообщение пользователю и администратору.
 * @param {*} st @param {Awaited<ReturnType<typeof guardBegin>>} ticket @param {{request?: string}} [o]
 */
export async function guardEnd(st, ticket, { request = '' } = {}) {
  if (!ticket) return null;
  try {
    if (ticket.folders) await serial(() => checkFolders(st, ticket)).catch((e) => log('страж личных папок:', e.message));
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
    if (guardActed(report)) {
      say(st.to, t('app.guard.user', langOf(st.userId)));
      audit(st.userId, 'guard_revert', { restored: report.restored.length, removed: report.removed.length + report.ignoredRemoved.length, git: report.gitRestored.length }, st.requestId);
    }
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
    open.delete(ticket);
    await serial(() => {
      active = Math.max(0, active - 1);
      if (active === 0) shared = null;
    });
  }
}

/**
 * Личные папки после хода: новые файлы вне своих папок (чужие личные папки, корень writable) удаляются с копией
 * в карантин, правки и удаления сообщаются администратору. Свои папки — пользователя и тех, кто работал одновременно.
 */
async function checkFolders(st, ticket) {
  const project = appProject();
  if (!project) return;
  const after = await snapshotFolders(project, ticket.writable);
  // личная папка — только папка известного пользователя бота: числовые папки данных («2024/») ею не считаются
  const isUserDir = isKnownUserFolder;
  const diff = foreignChanges(ticket.folders, after, { writable: ticket.writable, allowed: ticket.peers, isUserDir });
  if (diff.truncated) return void log('страж личных папок: файлов в writable больше лимита снимка — сравнение пропущено | пользователь', st.userId);
  if (!diff.removable.length && !diff.added.length && !diff.changed.length && !diff.deleted.length) return;
  const quarantineDir = join(DATA_DIR, 'app-guard', `${new Date().toISOString().replace(/[:.]/g, '-')}-${st.userId}-folders`);
  const res = removeForeign(project, diff.removable, quarantineDir);
  log(`страж личных папок: удалено ${res.removed.length}, не удалено ${res.skipped.length}, новых вне папок ${diff.added.length}, изменено ${diff.changed.length}, пропало ${diff.deleted.length} | пользователь`, st.userId);
  audit(st.userId, 'guard_revert', { foreignRemoved: res.removed.length, foreignKept: res.skipped.length + diff.added.length, foreignChanged: diff.changed.length, foreignDeleted: diff.deleted.length }, st.requestId);
  if (res.removed.length) say(st.to, t('app.guard.user', langOf(st.userId)));
  const lines = [
    ...res.removed.map((p) => `+ ${p}`),
    ...[...res.skipped, ...diff.added].map((p) => `? ${p}`),
    ...diff.changed.map((p) => `~ ${p}`),
    ...diff.deleted.map((p) => `- ${p}`),
  ];
  const al = langOf(ADMIN_ID);
  say(
    ADMIN_ID,
    t('app.guard.folders', al, {
      who: escHtml(`${userName(db.getUser(st.userId))} (${st.userId})`.trim()),
      files: escHtml([...lines.slice(0, 20), ...(lines.length > 20 ? [`… +${lines.length - 20}`] : [])].join('\n')),
      quarantine: res.quarantine ? escHtml(res.quarantine) : '—',
    }),
    { parse_mode: 'HTML' },
  );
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
