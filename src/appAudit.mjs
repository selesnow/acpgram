// Журнал аудита пользователей приложения: короткая запись о событиях, значимых для администратора. Секретных значений
// в detail нет и быть не должно — только имена переменных, имена файлов и причины. Пишутся события только пользователей
// приложения (остальные работают как среда разработки).
import { db, isAppUser } from './ctx.mjs';

/** Виды событий журнала. */
export const AUDIT_KINDS = Object.freeze(['file_sent', 'file_blocked', 'guard_revert', 'secret_masked', 'budget_denied', 'turn_timeout', 'permit_rejected', 'schedule_created', 'schedule_run', 'schedule_paused', 'schedule_deleted', 'profile_updated', 'feedback', 'escalated']);

/**
 * @param {number} userId @param {(typeof AUDIT_KINDS)[number]} kind
 * @param {Record<string, unknown>} [detail] @param {number|null} [requestId]
 */
export function audit(userId, kind, detail = {}, requestId = null) {
  if (!isAppUser(userId)) return;
  db.addEvent(userId, requestId, kind, detail);
}
