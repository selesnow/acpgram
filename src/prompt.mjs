// Диалог в терминале для мастера настройки и установки службы: вопросы, да/нет и скрытый ввод секретов.
import { stdin, stdout } from 'node:process';
import readline from 'node:readline/promises';
import { tc } from './cli-i18n.mjs';

/**
 * Секрет из терминала в raw-режиме: символы не отображаются (вместо них «*»), Backspace стирает, Ctrl+C прерывает.
 * Не через readline — у readline/promises нет способа скрыть эхо, а ещё он сохранил бы секрет в истории.
 */
function readSecretRaw(question) {
  return new Promise((resolve) => {
    stdout.write(question);
    let value = '';
    const onData = (buf) => {
      for (const ch of buf.toString('utf8')) {
        if (ch === '\r' || ch === '\n') return finish();
        if (ch === '\u0003') {
          cleanup();
          stdout.write('\n');
          process.exit(130); // Ctrl+C
        }
        if (ch === '\u007f' || ch === '\b') {
          if (value) {
            value = [...value].slice(0, -1).join('');
            stdout.write('\b \b');
          }
          continue;
        }
        if (ch < ' ') continue; // прочие управляющие символы (стрелки и т.п.) не принимаем
        value += ch;
        stdout.write('*');
      }
    };
    const cleanup = () => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
    };
    const finish = () => {
      cleanup();
      stdout.write('\n');
      resolve(value.trim());
    };
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}

/**
 * Выбор галочками: ↑/↓ (или k/j) — курсор, пробел — отметить, a — все, Enter — готово, Ctrl+C — прервать.
 * Возвращает номера отмеченных пунктов (с нуля); null — терминала нет, спрашивать нужно иначе.
 * @param {{input?: any, output?: any, title: string, hint: string, empty: string, items: string[], checked?: number[]}} o
 */
export function checkboxSelect({ input = stdin, output = stdout, title, hint, empty, items, checked = [] }) {
  if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== 'function') return Promise.resolve(null);
  return new Promise((resolve) => {
    const marked = new Set(checked);
    let cursor = 0;
    let warning = false;
    let drawn = 0;
    // строка не должна переноситься: иначе перерисовка поднимется не на то число строк
    const fit = (line) => {
      const width = Math.max((output.columns || 80) - 1, 10);
      return line.length > width ? `${line.slice(0, width - 1)}…` : line;
    };
    const draw = () => {
      const lines = [title, ...items.map((item, i) => `${i === cursor ? '>' : ' '} [${marked.has(i) ? 'x' : ' '}] ${item}`), warning ? empty : hint];
      output.write(`${drawn ? `\u001b[${drawn}A\r\u001b[J` : ''}${lines.map(fit).join('\n')}\n`);
      drawn = lines.length;
    };
    const finish = () => {
      input.off('data', onData);
      input.setRawMode(false);
      input.pause();
    };
    const onData = (buf) => {
      // eslint-disable-next-line no-control-regex
      for (const key of buf.toString('utf8').match(/\u001b[[O][A-D]|[\s\S]/g) ?? []) {
        if (key === '\u0003') {
          finish();
          process.exit(130);
        }
        warning = false;
        if (key === '\r' || key === '\n') {
          if (marked.size) {
            finish();
            return resolve([...marked].sort((a, b) => a - b));
          }
          warning = true;
        } else if (key.endsWith('[A') || key.endsWith('OA') || key === 'k') cursor = (cursor + items.length - 1) % items.length;
        else if (key.endsWith('[B') || key.endsWith('OB') || key === 'j') cursor = (cursor + 1) % items.length;
        else if (key === ' ') {
          if (!marked.delete(cursor)) marked.add(cursor);
        } else if (key === 'a' || key === 'ф') {
          const all = marked.size === items.length;
          for (let i = 0; i < items.length; i++) {
            if (all) marked.delete(i);
            else marked.add(i);
          }
        }
      }
      draw();
    };
    input.setRawMode(true);
    input.resume();
    input.on('data', onData);
    draw();
  });
}

/**
 * Диалог. readline создаётся на каждый обычный вопрос и закрывается перед вводом секрета —
 * так секрет не попадает ни в эхо, ни в историю.
 */
export function prompter() {
  let rl = null;
  let ended = false; // ввод закончился (конвейер исчерпан, терминала нет)
  const open = () => {
    if (rl) return rl;
    rl = readline.createInterface({ input: stdin, output: stdout, terminal: Boolean(stdin.isTTY), historySize: 0 });
    const mine = rl;
    // закрытие не нами (конец ввода): иначе ожидающий вопрос не завершится никогда, а Node упадёт
    // с «unsettled top-level await»
    mine.on('close', () => {
      if (rl === mine) {
        ended = true;
        rl = null;
        mine.abort?.abort();
      }
    });
    return mine;
  };
  const closeRl = () => {
    const r = rl;
    rl = null;
    r?.close();
  };
  /** Вопрос, который завершается ошибкой, если ввод закрылся, а не повисает. */
  const question = async (text) => {
    if (ended) throw new InputClosedError();
    const r = open();
    const ac = new AbortController();
    r.abort = ac;
    try {
      return await r.question(text, { signal: ac.signal });
    } catch (e) {
      if (ended || e?.name === 'AbortError') throw new InputClosedError();
      throw e;
    }
  };
  return {
    ask: async (q, def) => ((await question(def ? `${q} [${def}]: ` : `${q}: `)).trim() || def || ''),
    /** Секрет: в терминале ввод скрыт; без терминала (ответы подаются конвейером) — обычное чтение строки. */
    secret: async (q) => {
      if (!stdin.isTTY) return (await question(`${q}: `)).trim();
      closeRl();
      return readSecretRaw(`${q}: `);
    },
    yes: async (q, def = true) => {
      const a = (await question(`${q} [${def ? 'Y/n' : 'y/N'}]: `)).trim().toLowerCase();
      return a ? ['y', 'yes', 'д', 'да', 'т', 'так'].includes(a) : def;
    },
    multiselect: (question) => {
      closeRl();
      return checkboxSelect(question);
    },
    close: closeRl,
  };
}

/** Ввод закончился раньше, чем мастер получил ответы. */
class InputClosedError extends Error {
  constructor() {
    super(tc('prompt.inputClosed'));
  }
}
