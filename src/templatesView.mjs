// Вид шаблонов (этап 5C) без зависимости от хода агента: включены ли кнопки, список для пользователя, кнопка «⭐ В мои кнопки».
import { appConfig } from './app/config.mjs';
import { orderForUser, templateRows } from './app/templates.mjs';
import { db, isAppUser } from './ctx.mjs';
import { t } from './i18n.mjs';

/** Сохранённые кнопки включены для пользователя (app.json → templates.enabled). */
export const templatesEnabled = (/** @type {number} */ userId) => isAppUser(userId) && Boolean(appConfig()?.templates?.enabled);

/** Шаблоны можно превращать в скрипты без модели (app.json → templates.scripts). */
export const templateScriptsEnabled = (/** @type {number} */ userId) => templatesEnabled(userId) && appConfig()?.templates?.scripts === true;

/** Шаблоны, доступные пользователю как кнопки: сначала общие, затем личные; у личных отмечено, есть ли скрипт. */
export function templatesOf(/** @type {number} */ userId) {
  if (!templatesEnabled(userId)) return [];
  const scripted = db.scriptOwners('template');
  return orderForUser([...db.listSharedTemplates(), ...db.listTemplates(userId)], userId).map((x) => ({ ...x, scripted: x.owner_id !== null && scripted.has(x.id) }));
}

/** Ряды кнопок шаблонов для Bot API ({text, callback_data}). */
export const templateMarkupRows = (/** @type {number} */ userId) => templateRows(templatesOf(userId)).map((r) => r.map((b) => ({ text: b.text, callback_data: b.data })));

/** Ряд «⭐ В мои кнопки» под оценкой 👍. */
export const saveTemplateRow = (/** @type {number} */ requestId, /** @type {string} */ lang) => [{ text: t('tpl.btn.save', lang), callback_data: `tm:n:${requestId}` }];

/** Это ряд кнопки «⭐ В мои кнопки» (его убирают при смене оценки на 👎). */
export const isSaveTemplateRow = (/** @type {{callback_data?: string}[]} */ row) => row.some((b) => String(b.callback_data ?? '').startsWith('tm:n:'));
