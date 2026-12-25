// Подключается в npm test через --import в каждом процессе тестов: настройки боевого бота не наследуются,
// а обращение fetch в сеть не проходит и роняет файл тестов, даже если код проглотил ошибку.
// Запросы git, node:http(s) и запущенных программ эта защита не перехватывает.
import { readFileSync } from 'node:fs';
import { inheritedNames } from './env.mjs';

const example = readFileSync(new URL('../../.env.example', import.meta.url), 'utf8');
for (const name of inheritedNames(process.env, example)) delete process.env[name];

const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]']);
const realFetch = globalThis.fetch;
const blocked = new Set();

globalThis.fetch = async function guardedFetch(input, init) {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (LOCAL.has(url.hostname)) return realFetch(input, init);
  blocked.add(url.hostname); // только узел: в пути бывает токен
  throw new TypeError(`сеть в тестах запрещена: ${url.hostname}`);
};

process.on('exit', () => {
  if (!blocked.size) return;
  process.stderr.write(`сеть в тестах запрещена, были обращения: ${[...blocked].join(', ')} — замените globalThis.fetch в тесте\n`);
  process.exitCode = 1;
});
