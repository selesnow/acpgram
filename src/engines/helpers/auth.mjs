// @ts-check
// Определение способа входа движка по окружению и файлам — без запуска CLI. Используют адаптеры: статус входа в /engine
// (authStatus) и откат с API-ключа на сохранённый вход (canFallbackToLogin). Содержимое файлов входа наружу не выходит.
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Статусы входа для /engine (ключи i18n eng.auth.<статус>).
 * @typedef {'apiKey'|'token'|'login'|'cloud'|'local'|'free'|'unknown'} AuthStatus
 */

/** Домашняя папка из окружения (USERPROFILE на Windows, HOME на остальных), иначе — текущего пользователя. */
export const homeOf = (env = process.env) => String(env?.USERPROFILE || env?.HOME || homedir());

/** Переменная задана и не пустая. */
export const hasEnv = (env, name) => Boolean(String(env?.[name] ?? '').trim());

/** Значение-флаг: 1, true, yes, on. */
export const envFlag = (env, name) => /^(1|true|yes|on)$/i.test(String(env?.[name] ?? '').trim());

/** Файл есть и в нём больше, чем пустой JSON «{}». */
export function nonEmptyFile(path) {
  try {
    return statSync(path).size > 2;
  } catch {
    return false;
  }
}

/** Вход Claude Code по подписке: токен CLAUDE_CODE_OAUTH_TOKEN или файл .credentials.json (CLAUDE_CONFIG_DIR или ~/.claude). */
export function hasClaudeLogin(env = process.env) {
  if (hasEnv(env, 'CLAUDE_CODE_OAUTH_TOKEN')) return true;
  const dir = String(env?.CLAUDE_CONFIG_DIR ?? '').trim() || join(homeOf(env), '.claude');
  return nonEmptyFile(join(dir, '.credentials.json'));
}

/** Claude Code через облако: Bedrock, Vertex AI или Microsoft Foundry. */
export const claudeCloud = (env = process.env) => ['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'].some((name) => envFlag(env, name));

/**
 * Вход Codex через ChatGPT: в auth.json (CODEX_HOME или ~/.codex) есть токены. Файл со одним OPENAI_API_KEY
 * («codex login --with-api-key») входом по учётной записи не считается: при отказе ключа он не поможет.
 */
export function hasCodexLogin(env = process.env) {
  const dir = String(env?.CODEX_HOME ?? '').trim() || join(homeOf(env), '.codex');
  try {
    const data = JSON.parse(readFileSync(join(dir, 'auth.json'), 'utf8'));
    return Boolean(data && typeof data === 'object' && data.tokens && typeof data.tokens === 'object');
  } catch {
    return false;
  }
}

/** Вход Google в Gemini CLI: oauth_creds.json в GEMINI_CLI_HOME (или его .gemini) либо в ~/.gemini. */
export function hasGeminiLogin(env = process.env) {
  const own = String(env?.GEMINI_CLI_HOME ?? '').trim();
  const dirs = own ? [own, join(own, '.gemini')] : [join(homeOf(env), '.gemini')];
  return dirs.some((dir) => nonEmptyFile(join(dir, 'oauth_creds.json')));
}

/** Gemini CLI и Antigravity через Vertex AI. */
export const googleCloud = (env = process.env) => envFlag(env, 'GOOGLE_GENAI_USE_VERTEXAI');

/** Задан хотя бы один ключ из списка. */
export const anyKey = (env, names) => names.some((name) => hasEnv(env, name));
