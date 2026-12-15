// Маскирование секретов в том, что бот показывает пользователю и пишет в базу. Правила «кому» — здесь, сами значения
// и замена — в app/secrets.mjs.
// Пользователям приложения маскирование включено всегда; разработчикам и администратору — при SECRET_MASK=all.
import { ENV_PATH } from './app.mjs';
import { appConfig, appProject } from './app/config.mjs';
import { createRegistry } from './app/secrets.mjs';
import { isAppUser, langOf } from './ctx.mjs';
import { t } from './i18n.mjs';

const registry = createRegistry(() => {
  const sec = appConfig()?.secrets;
  return { project: appProject(), files: sec?.files ?? [], minLength: sec?.minLength, ignore: sec?.ignore ?? [], envPath: ENV_PATH };
});

/** Маскирование для этого пользователя включено. */
export const maskEnabled = (/** @type {number} */ userId, env = process.env) => isAppUser(userId) || String(env.SECRET_MASK ?? '').toLowerCase() === 'all';

/** Маскировщик на один ход пользователя или null, если ему маскирование не нужно (или секретов нет). Метка — на его языке. */
export function secretMasker(/** @type {number} */ userId) {
  if (!maskEnabled(userId)) return null;
  const m = registry.masker({ mask: t('secret.mark', langOf(userId)) });
  return m.size ? m : null;
}

/** Перечитать источники сразу (кнопка «Перечитать конфиг», смена папки приложения). */
export const reloadSecrets = () => registry.reload();
