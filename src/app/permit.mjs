// @ts-check
// Автоматическое решение запросов разрешений у пользователя приложения. Заказчик не может оценить команду
// («Rscript -e …»), поэтому вопросов ему не задают: всё, что делает навык приложения, разрешено, а запись файлов
// ограничена папками writable. Это страховка поверх настроек движка: даже если движок всё же спросит, решает бот.

/** Виды действий ACP, которые меняют файлы. */
const WRITE_KINDS = new Set(['edit', 'delete', 'move']);

/**
 * Решение по запросу разрешения.
 * @param {{
 *   options: {optionId: string, kind: string}[],
 *   kind: string|null|undefined,
 *   paths: string[],
 *   isWritable: (path: string) => boolean,
 * }} o options — варианты ответа, уже отфильтрованные (без постоянных правил); paths — файлы, которых касается действие
 * @returns {{optionId: string|null, outcome: 'allowed'|'rejected'|'cancelled', reason: string}}
 */
export function appPermissionDecision({ options, kind, paths, isWritable }) {
  const allow = options.find((o) => o.kind === 'allow_once');
  const reject = options.find((o) => o.kind === 'reject_once') ?? options.find((o) => o.kind.startsWith('reject'));
  const deny = (/** @type {string} */ reason) =>
    reject ? { optionId: reject.optionId, outcome: /** @type {const} */ ('rejected'), reason } : { optionId: null, outcome: /** @type {const} */ ('cancelled'), reason };
  if (WRITE_KINDS.has(kind ?? '')) {
    // правка без известного пути или вне writable — отказ (fail-closed)
    if (!paths.length) return deny('путь правки неизвестен');
    const outside = paths.find((p) => !isWritable(p));
    if (outside !== undefined) return deny(`запись вне writable: ${outside}`);
  }
  if (!allow) return deny('нет варианта «разрешить один раз»');
  return { optionId: allow.optionId, outcome: 'allowed', reason: 'разрешено автоматически' };
}

/**
 * Пути из запроса разрешения ACP: locations и diff-блоки содержимого.
 * @param {{locations?: {path?: string}[], content?: {path?: string}[]}|null|undefined} toolCall
 */
export function pathsOf(toolCall) {
  const found = [...(toolCall?.locations ?? []), ...(toolCall?.content ?? [])].map((x) => x?.path).filter((p) => typeof p === 'string' && p !== '');
  return [...new Set(found)];
}
