// Таблица маршрутов. Фича объявляет свои команды и кнопки:
//   { name, commands: [{ name, aliases?, admin?, menu?, button?, run(st, arg) }],
//     callbacks: { <префикс или callback_data целиком>: { command, admin?, group?, stateless?, run(st, cb) } } }
// command — команда, правом на которую закрывается кнопка (null — открыта всем с доступом к боту); admin — только
// главному администратору; group — работает в рабочей группе; stateless — не заводит диалог (run получает st = null).
//   inputs: { <вид>: { secret?, ttl?, group?, devOnly?, text | file | request | viaSettings | viaAgent } } — чего фича ждёт от
//   пользователя и кто это принимает; intercept(st, {messageId, appUser}) — забрать сообщение раньше всех получателей.

/**
 * @param {{name: string, commands?: any[], callbacks?: Record<string, any>}[]} features
 * @param {string[]|null} [order] порядок команд (он же порядок меню): должен перечислять ровно объявленные команды
 */
export function buildRoutes(features, order = null) {
  const callbacks = new Map();
  const commands = new Map();
  for (const f of features) {
    for (const [key, route] of Object.entries(f.callbacks ?? {})) {
      if (callbacks.has(key)) throw new Error(`кнопка ${key} объявлена дважды (${f.name})`);
      if (!(route.command === null || typeof route.command === 'string') && !route.admin) throw new Error(`у кнопки ${key} не объявлено право (${f.name})`);
      callbacks.set(key, route);
    }
    for (const command of f.commands ?? []) {
      if (commands.has(command.name)) throw new Error(`команда ${command.name} объявлена дважды (${f.name})`);
      commands.set(command.name, command);
    }
  }
  if (order) {
    // полная таблица: право кнопки должно быть настоящей командой, иначе маска команд её не закроет
    for (const [key, route] of callbacks) if (route.command && !commands.has(route.command)) throw new Error(`у кнопки ${key} неизвестное право: ${route.command}`);
    const missing = order.filter((name) => !commands.has(name));
    const extra = [...commands.keys()].filter((name) => !order.includes(name));
    if (missing.length || extra.length) throw new Error(`порядок команд расходится с объявленными: нет ${missing.join(', ')}; лишние ${extra.join(', ')}`);
  }
  return {
    commands: (order ?? [...commands.keys()]).map((name) => commands.get(name)),
    /**
     * route — что выполнить (null — кнопка не наша); gate — по чьему объявлению проверять право: оно проверяется и у
     * callback_data без аргумента.
     * @param {string} data
     */
    find(data) {
      // ключ с двоеточием — callback_data целиком, без двоеточия — префикс
      const exact = data.includes(':') ? callbacks.get(data) : undefined;
      const byPrefix = callbacks.get(data.split(':')[0]);
      const route = exact ?? (data.includes(':') ? byPrefix : null) ?? null;
      return { route, gate: exact ?? byPrefix ?? null };
    },
  };
}

const ROLES = ['text', 'file', 'request', 'viaSettings', 'viaAgent'];

/**
 * Ожидаемый ввод всех фич: вид → объявление. Повтор вида и вид без получателя — ошибка.
 * @param {{name: string, inputs?: Record<string, any>}[]} features
 */
export function buildInputs(features) {
  const inputs = {};
  for (const f of features) {
    for (const [kind, input] of Object.entries(f.inputs ?? {})) {
      if (Object.hasOwn(inputs, kind)) throw new Error(`вид ввода ${kind} объявлен дважды (${f.name})`);
      if (!ROLES.some((role) => input[role])) throw new Error(`у вида ввода ${kind} нет получателя (${f.name})`);
      inputs[kind] = input;
    }
  }
  return inputs;
}
