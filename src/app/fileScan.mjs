// @ts-check
// Проверка файла перед отправкой пользователю: нет ли в нём значений секретов. Тип определяется по содержимому
// (сигнатуре), а не по расширению: переименованный файл проверяется так же. Контейнеры zip (xlsx, docx, pptx), tar
// и gzip (в том числе .rds и .tgz) раскрываются; остальное ищется как текст в UTF-8 и UTF-16 (так по умолчанию пишет
// PowerShell). Сжатые форматы, которые бот раскрыть не умеет (7z, xz, bzip2, rar, zstd), — непроверенные.
// Всё, что проверить нельзя (вложенность глубже MAX_DEPTH, запись больше MAX_TEXT_BYTES, зашифрованная или
// неподдерживаемая запись, повреждённый или слишком большой архив), считается непроверенным (unchecked): такой файл
// не отправляется. Не ловятся сжатые потоки внутри PDF и перекодированные значения (ограничение задокументировано).
// Проверка распаковывает до 100 МБ, поэтому в боте она идёт в отдельном потоке (scanFileAsync).
import { createHash } from 'node:crypto';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import { ArchiveError, scanArchive } from '../archive.mjs';
import { createMasker } from './secrets.mjs';

export const MAX_DEPTH = 2;
export const MAX_TEXT_BYTES = 20 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 100 * 1024 * 1024;
/** Сколько ждать проверку одного файла в отдельном потоке. */
export const SCAN_TIMEOUT_MS = 30_000;

/** Сжатые форматы, которые бот раскрыть не может: сигнатура → название. */
/** @type {[Buffer, string][]} */
const OPAQUE = [
  [Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]), '7z'],
  [Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]), 'xz'],
  [Buffer.from('BZh'), 'bzip2'],
  [Buffer.from('Rar!'), 'rar'],
  [Buffer.from([0x28, 0xb5, 0x2f, 0xfd]), 'zstd'],
];

/**
 * Вид содержимого по сигнатуре: 'zip' | 'gzip' | 'tar' | 'opaque:<формат>' | 'text'.
 * @param {Buffer} b
 */
export function sniff(b) {
  if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5) && (b[3] === 4 || b[3] === 6)) return 'zip';
  if (b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b) return 'gzip';
  if (b.length >= 262 && b.subarray(257, 262).toString('latin1') === 'ustar') return 'tar';
  for (const [sig, kind] of OPAQUE) if (b.length >= sig.length && b.subarray(0, sig.length).equals(sig)) return `opaque:${kind}`;
  return 'text';
}

const unescapeXml = (/** @type {string} */ s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/**
 * @typedef {{names: (text: string) => string[]}} NameFinder
 * @typedef {{found: string[], unchecked: boolean, why?: string}} ScanResult
 * @param {Buffer} buffer @param {string} name @param {NameFinder} finder @param {number} [depth]
 * @returns {ScanResult} found — имена найденных секретов (без значений); unchecked — что-то проверить не удалось (why — что)
 */
export function scanFile(buffer, name, finder, depth = 0) {
  /** @type {Set<string>} */
  const found = new Set();
  /** @type {string|undefined} */
  let why;
  const unchecked = (/** @type {string} */ reason) => {
    why ??= reason;
  };
  const text = (/** @type {Buffer} */ data) => {
    const look = (/** @type {string} */ s) => {
      for (const n of finder.names(s)) found.add(n);
      if (s.includes('&')) for (const n of finder.names(unescapeXml(s))) found.add(n);
    };
    look(data.toString('utf8'));
    // UTF-16LE (PowerShell 5 «>»/Out-File, файлы Office старого формата): признак — нулевые байты
    if (data.includes(0)) look(data.toString('utf16le'));
  };
  /** Вложенный файл: контейнер — глубже на уровень, остальное — как текст. */
  const nested = (/** @type {string} */ entryName, /** @type {Buffer} */ data) => {
    if (data.length > MAX_TEXT_BYTES) return unchecked(`large:${entryName}`);
    if (sniff(data) === 'text') return text(data);
    if (depth >= MAX_DEPTH) return unchecked(`deep:${entryName}`);
    const inner = scanFile(data, entryName, finder, depth + 1);
    inner.found.forEach((n) => found.add(n));
    if (inner.unchecked) unchecked(inner.why ?? entryName);
  };
  const archive = (/** @type {Buffer} */ data, /** @type {'zip'|'tar'} */ kind) => {
    try {
      scanArchive(data, kind, (n, d) => void nested(n, d), { onUnreadable: (n) => unchecked(`unreadable:${n}`) });
    } catch (e) {
      if (!(e instanceof ArchiveError)) throw e;
      unchecked(`archive:${e.reason}`);
    }
  };
  const kind = sniff(buffer);
  if (buffer.length > MAX_TEXT_BYTES && kind === 'text') unchecked(`large:${name}`);
  else if (kind === 'zip' || kind === 'tar') archive(buffer, kind);
  else if (kind === 'gzip') {
    let plain = null;
    try {
      plain = gunzipSync(buffer, { maxOutputLength: MAX_UNPACKED_BYTES });
    } catch {
      unchecked(`gzip:${name}`);
    }
    if (plain) {
      if (sniff(plain) === 'tar') archive(plain, 'tar');
      else nested(name.replace(/\.gz$/i, ''), plain);
    }
  } else if (kind.startsWith('opaque:')) unchecked(`${kind}:${name}`);
  else text(buffer);
  return { found: [...found], unchecked: why !== undefined, ...(why !== undefined ? { why } : {}) };
}

/** Итог проверки → причина отказа для attachFiles: null — можно отправлять, иначе 'secret' или 'unchecked'. */
export const verdictOf = (/** @type {ScanResult} */ r) => (r.found.length ? 'secret' : r.unchecked ? 'unchecked' : null);

/** Отпечаток содержимого: проверка и отправка должны касаться одних и тех же байт. */
export const digestOf = (/** @type {Buffer} */ buffer) => createHash('sha256').update(buffer).digest('hex');

/**
 * Проверка в отдельном потоке: распаковка и поиск не останавливают бота. Секреты передаются в поток списком.
 * Поток, который не ответил за timeoutMs, останавливается, а файл считается непроверенным (не отправляется): иначе
 * зависшая проверка задержала бы доставку ответа навсегда.
 * @param {Buffer} buffer @param {string} name @param {{name: string, value: string}[]} entries
 * @param {{timeoutMs?: number}} [o]
 * @returns {Promise<ScanResult>}
 */
export function scanFileAsync(buffer, name, entries, { timeoutMs = SCAN_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { acpgramScan: true, buffer, name, entries } });
    let done = false;
    const timer = setTimeout(() => {
      finish({ found: [], unchecked: true, why: `timeout:${name}` });
      w.terminate().catch(() => {});
    }, timeoutMs);
    const finish = (/** @type {ScanResult} */ r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(r);
    };
    w.once('message', (m) => finish(m.ok ? m.result : { found: [], unchecked: true, why: `error:${m.message}` }));
    w.once('error', (/** @type {Error} */ e) => finish({ found: [], unchecked: true, why: `error:${e.message}` }));
    w.once('exit', (code) => finish({ found: [], unchecked: true, why: `exit:${code}` }));
  });
}

/**
 * Предварительная проверка файлов к отправке: path → {digest, verdict, names}. Сама отправка (attachFiles) затем
 * сверяет отпечаток прочитанного файла: изменился после проверки — файл считается непроверенным.
 * @param {{path: string, name: string, buffer: Buffer}[]} files @param {{name: string, value: string}[]} entries
 */
export async function prescanFiles(files, entries) {
  /** @type {Map<string, {digest: string, verdict: string|null, names: string[]}>} */
  const out = new Map();
  for (const f of files) {
    const r = await scanFileAsync(f.buffer, f.name, entries);
    out.set(f.path, { digest: digestOf(f.buffer), verdict: verdictOf(r), names: r.found });
  }
  return out;
}

/**
 * Проверка для attachFiles({scan}) по результатам prescanFiles: null — отправлять можно, 'secret' — в файле секрет,
 * 'unchecked' — файл не проверен (не был в предпроверке, изменился после неё или его нельзя проверить).
 * @param {Map<string, {digest: string, verdict: string|null, names: string[]}>} results
 * @param {(names: string[], file: {path: string, name: string}) => void} [onFound]
 */
export function prescannedScanner(results, onFound = () => {}) {
  return (/** @type {{path: string, name: string, buffer: Buffer}} */ file) => {
    const r = results.get(file.path);
    if (!r || r.digest !== digestOf(file.buffer)) return 'unchecked';
    if (r.verdict === 'secret') onFound(r.names, file);
    return r.verdict;
  };
}

// этот же модуль — тело потока проверки
if (!isMainThread && workerData?.acpgramScan) {
  try {
    const { buffer, name, entries } = workerData;
    const result = scanFile(Buffer.from(buffer), name, createMasker(entries));
    parentPort?.postMessage({ ok: true, result });
  } catch (e) {
    parentPort?.postMessage({ ok: false, message: /** @type {Error} */ (e).message });
  }
}
