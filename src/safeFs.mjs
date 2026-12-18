// @ts-check
// Безопасная работа с небольшими файлами: открываем файл один раз и проверяем/читаем/пишем по дескриптору,
// чтобы между проверкой пути и обращением к нему файл нельзя было подменить (гонка файловой системы, TOCTOU).
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';

/** Ошибка проверки файла с причиной: ссылка, не обычный файл, подмена или превышение размера. */
export class FileSafetyError extends Error {
  /** @param {'link'|'notFile'|'changed'|'tooBig'} reason */
  constructor(reason) {
    super(reason);
    this.name = 'FileSafetyError';
    this.reason = reason;
  }
}

/**
 * Открывает файл на чтение и проверяет, что это обычный файл (не ссылка) и путь не подменён после открытия.
 * Все последующие чтения идут по дескриптору fd, без повторного обращения к пути.
 * @param {string} file
 * @param {{ checkPath?: boolean }} [opts] checkPath: false — не проверять путь на ссылку (как обычный stat/readFile).
 * @returns {{ fd: number, stat: import('node:fs').Stats }}
 */
export function openRegular(file, { checkPath = true } = {}) {
  const fd = openSync(file, 'r');
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new FileSafetyError('notFile');
    if (checkPath) {
      const cur = lstatSync(file);
      if (cur.isSymbolicLink()) throw new FileSafetyError('link');
      if (!cur.isFile()) throw new FileSafetyError('notFile');
      if (cur.dev !== stat.dev || cur.ino !== stat.ino || cur.size !== stat.size) throw new FileSafetyError('changed');
    }
    return { fd, stat };
  } catch (e) {
    closeSync(fd);
    throw e;
  }
}

/**
 * Читает файл как текст через один дескриптор; опционально проверяет максимальный размер до чтения.
 * @param {string} file
 * @param {{ maxBytes?: number, encoding?: BufferEncoding, checkPath?: boolean }} [opts]
 * @returns {string}
 */
export function readRegularText(file, { maxBytes = Infinity, encoding = 'utf8', checkPath = true } = {}) {
  const { fd, stat } = openRegular(file, { checkPath });
  try {
    if (stat.size > maxBytes) throw new FileSafetyError('tooBig');
    return readFileSync(fd, encoding);
  } finally {
    closeSync(fd);
  }
}

/**
 * Читает файл как Buffer через один дескриптор; опционально проверяет максимальный размер до чтения.
 * @param {string} file
 * @param {{ maxBytes?: number, checkPath?: boolean }} [opts]
 * @returns {Buffer}
 */
export function readRegularBuffer(file, { maxBytes = Infinity, checkPath = true } = {}) {
  const { fd, stat } = openRegular(file, { checkPath });
  try {
    if (stat.size > maxBytes) throw new FileSafetyError('tooBig');
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * Создаёт новый файл (не перезаписывает существующий: атомарный O_CREAT|O_EXCL через 'wx') и пишет текст.
 * @param {string} file
 * @param {string} text
 * @param {{ mode?: number }} [opts]
 */
export function writeNewText(file, text, { mode = 0o600 } = {}) {
  const fd = openSync(file, 'wx', mode);
  try {
    const buf = Buffer.from(text, 'utf8');
    let offset = 0;
    while (offset < buf.length) offset += writeSync(fd, buf, offset, buf.length - offset);
  } finally {
    closeSync(fd);
  }
}

/**
 * Атомарно заменяет/создаёт файл: пишет во временный файл рядом и переименовывает его.
 * @param {string} file
 * @param {string} text
 * @param {{ mode?: number }} [opts]
 */
export function writeTextAtomic(file, text, { mode = 0o600 } = {}) {
  const tmp = join(dirname(file), `.acpgram-${randomBytes(8).toString('hex')}.tmp`);
  let fd;
  try {
    fd = openSync(tmp, 'wx', mode);
    const buf = Buffer.from(text, 'utf8');
    let offset = 0;
    while (offset < buf.length) offset += writeSync(fd, buf, offset, buf.length - offset);
    closeSync(fd);
    fd = undefined;
    renameSync(tmp, file);
  } catch (e) {
    if (fd != null) {
      try {
        closeSync(fd);
      } catch {
        /* уже закрыт */
      }
    }
    try {
      rmSync(tmp, { force: true });
    } catch {
      /* временного файла нет или не удалился */
    }
    throw e;
  }
}
