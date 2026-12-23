// @ts-check
// Подтверждение записи во внешний сервис: превью → «Отправить» → выполнение. Пока пользователь не нажал «Отправить»,
// ничего не уходит. Ключ одноразовый и случайный: повторное нажатие или кнопка из старого превью ничего не выполняют.
// Действие привязано к цели (сервис и репозиторий): после смены проекта старое превью не отправится в другой репозиторий.
import { randomBytes } from 'node:crypto';
import { t } from '../../../i18n.mjs';
import { advOf } from './shared.mjs';

/** Цель записи: сервис и адрес репозитория проекта. */
export const targetOf = (repo) => `${repo?.host?.id ?? ''}|${repo?.state?.remote ?? ''}`;

/**
 * Запоминает действие для цели и возвращает ключ для кнопки «Отправить». Новое превью заменяет прежнее. Служебные поля
 * (ключ и цель) лежат отдельно от действия: поле действия не может их затереть.
 */
export function armWrite(st, target, action) {
  const key = randomBytes(4).toString('hex');
  advOf(st).write = { key, target, action };
  return key;
}

/** Достаёт действие (то, что передали в armWrite) по ключу и сразу забывает его; null — кнопка устарела, уже нажата или цель сменилась. */
export function takeWrite(st, key, target) {
  const adv = advOf(st);
  const write = adv.write;
  if (!write || write.key !== key) return null;
  adv.write = null;
  return write.target === target ? write.action : null;
}

/** Забывает отложенное действие (отмена). */
export function dropWrite(st) {
  advOf(st).write = null;
}

/** Кнопки превью: подтверждение (okText — подпись, okData — callback_data с одноразовым ключом) и «Отмена». */
export const confirmRows = (lang, okText, okData, cancelData) => [[
  { text: okText, callback_data: okData, style: 'success' },
  { text: t('btn.cancel', lang), callback_data: cancelData },
]];
