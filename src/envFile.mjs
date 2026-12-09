// Правка одной переменной в .env без потери комментариев и порядка строк. Значение null — убрать действующую строку
// (переменная вернётся к значению по умолчанию), она остаётся закомментированной.

/**
 * @param {string} text содержимое .env
 * @param {string} key имя переменной (A-Z, 0-9, _)
 * @param {string|null} value новое значение без кавычек (только безопасные символы) или null
 * @returns {string} новый текст; если строки не было и value null — текст без изменений
 */
export function setEnvValue(text, key, value) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const active = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`);
  const lines = text === '' ? [] : text.split(/\r?\n/);
  let found = false;
  const out = [];
  for (const line of lines) {
    if (!active.test(line)) {
      out.push(line);
      continue;
    }
    if (value === null) {
      out.push(`# ${line.trim()}`);
    } else if (!found) {
      out.push(`${key}=${value}`);
    }
    found = true;
  }
  if (!found && value !== null) {
    if (out.length && out[out.length - 1] !== '') out.push('');
    out.push(`${key}=${value}`);
  }
  if (!found && value === null) return text;
  const result = out.join(eol);
  return result.endsWith(eol) ? result : `${result}${eol}`;
}
