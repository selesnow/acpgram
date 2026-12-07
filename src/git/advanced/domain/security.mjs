// @ts-check
// Настройки безопасности репозитория для экрана «Дополнительно».
import { configValue } from './validation.mjs';

export async function repoSecurityInfo(cwd, opts = {}) {
  // Сам текст core.sshCommand не показываем: в нём бывают пути к ключам и другим чувствительным файлам.
  const sshCommand = await configValue(cwd, 'core.sshCommand', opts);
  return {
    signingKey: await configValue(cwd, 'user.signingkey', opts),
    gpgSign: await configValue(cwd, 'commit.gpgsign', opts),
    sshCommand: Boolean(sshCommand),
  };
}