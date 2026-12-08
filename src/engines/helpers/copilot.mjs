// Общие хелперы GitHub Copilot CLI: отдельный каталог пользователя и окружение процесса.
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from '../../app.mjs';

export const copilotHome = (userId, base = DATA_DIR) => join(base, 'homes', String(userId ?? 0), '.copilot');

/**
 * Окружение процесса Copilot CLI: свой COPILOT_HOME у каждого сотрудника (сессии, настройки и разрешения
 * не пересекаются), отключённое автообновление и токен только процессу Copilot.
 */
export function copilotProcessEnv(who = {}, base = DATA_DIR, env = process.env) {
  const home = copilotHome(who?.userId ?? 0, base);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  try {
    chmodSync(home, 0o700);
  } catch (error) {
    if (process.platform !== 'win32') throw error;
  }
  return {
    COPILOT_HOME: home,
    COPILOT_AUTO_UPDATE: 'false',
    ...(env.COPILOT_GITHUB_TOKEN ? { COPILOT_GITHUB_TOKEN: env.COPILOT_GITHUB_TOKEN } : {}),
  };
}
