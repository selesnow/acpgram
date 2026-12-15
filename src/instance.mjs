// @ts-check
// Имя экземпляра (несколько ботов на одном сервере) и все производные от него имена службы.
// Чистый модуль: без побочных эффектов при импорте, все входы — аргументами.
import { parseEnv } from 'node:util';

/** Допустимое имя: строчная латиница, цифры, дефис; 1–32; не начинается и не кончается дефисом. */
export const INSTANCE_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;

export class InstanceNameError extends Error {
  /** @param {string} raw */
  constructor(raw) {
    super(`invalid instance name: ${raw}`);
    this.name = 'InstanceNameError';
    this.raw = raw;
  }
}

/**
 * Нормализует имя из .env или флага: trim, toLowerCase; пусто → null; неверное → InstanceNameError.
 * @param {unknown} raw
 * @returns {string|null}
 */
export function normalizeInstance(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return null;
  if (!INSTANCE_RE.test(s)) throw new InstanceNameError(s);
  return s;
}

/**
 * Приводит произвольную строку (например, имя папки) к допустимому имени экземпляра; не вышло — null.
 * @param {string} text
 * @returns {string|null}
 */
export function suggestInstance(text) {
  const s = String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '');
  return INSTANCE_RE.test(s) ? s : null;
}

/**
 * Все имена, производные от имени экземпляра. name = null — экземпляр по умолчанию (обратная совместимость).
 * @param {string|null} name
 * @returns {{name: string|null, service: string, label: string, launchdLabel: string, displayName: string}}
 */
export function instanceNames(name) {
  if (!name) return { name: null, service: 'acpgram', label: 'AcpGram', launchdLabel: 'io.github.acpgram', displayName: 'AcpGram' };
  return {
    name,
    service: `acpgram-${name}`,
    label: `AcpGram (${name})`,
    launchdLabel: `io.github.acpgram.${name}`,
    displayName: `AcpGram (${name})`,
  };
}

/**
 * Имя экземпляра: env.ACPGRAM_INSTANCE → строка ACPGRAM_INSTANCE в тексте .env → null.
 * Неверное имя не бросает: возвращается null и причина в `error` (бот не должен падать при старте из-за имени).
 * @param {{env?: Record<string, string|undefined>, envText?: string}} [opts]
 * @returns {{name: string|null, error: string|null}}
 */
export function resolveInstance({ env = process.env, envText = '' } = {}) {
  let raw = env.ACPGRAM_INSTANCE;
  if (!raw) {
    try {
      raw = parseEnv(envText).ACPGRAM_INSTANCE;
    } catch {
      raw = '';
    }
  }
  try {
    return { name: normalizeInstance(raw), error: null };
  } catch (e) {
    return { name: null, error: e instanceof InstanceNameError ? e.raw : String(raw) };
  }
}
