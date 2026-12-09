// Точка входа (npm start, служба): загружает .env из папки бота (из какой бы папки ни запускали) и запускает бот.
// Если бот ещё не настроен и запуск из терминала — сначала мастер настройки (npm run setup).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { DATA_DIR, ENV_PATH } from './app.mjs';
import { tc } from './cli-i18n.mjs';
import { beginRestartWatch } from './configRestart.mjs';

const configured = () => Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.ALLOWED_USER_ID);
const baseEnv = { ...process.env }; // окружение без .env — для перезапуска после мастера

// после перезапуска из /settings: если бот не стартовал дважды, вернуть прежний .env — до его чтения
try {
  beginRestartWatch({ dataDir: DATA_DIR, envPath: ENV_PATH });
} catch (e) {
  console.error(e.message);
}

// переменные, уже заданные в окружении (служба, Docker), важнее .env — loadEnvFile их не перезаписывает
if (existsSync(ENV_PATH)) process.loadEnvFile(ENV_PATH);

if (configured()) await import('./bot.mjs');
else if (process.stdin.isTTY && process.stdout.isTTY) {
  const { runSetup } = await import('./setup.mjs');
  const r = await runSetup({ fromStart: true }).catch((e) => (console.error(tc('main.setupFailed', { msg: e.message })), { ok: false }));
  if (!r.ok) process.exitCode = 1;
  else if (!r.service) {
    // Бот — отдельным процессом: модули настроек (движок по умолчанию, корень проектов, токен) читают окружение
    // при загрузке, а мастер уже загрузил часть из них со старыми значениями. Новый процесс прочтёт свежий .env.
    console.log(tc('main.starting'));
    const child = spawn(process.execPath, [...process.execArgv, import.meta.filename ?? new URL(import.meta.url).pathname], { stdio: 'inherit', env: baseEnv });
    for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
    child.on('exit', (code) => (process.exitCode = code ?? 0));
  }
  // зарегистрирован как служба — бот уже работает там; второй экземпляр с тем же токеном конфликтовал бы.
  // Без process.exit(): на Windows выход сразу после закрытия readline роняет Node — процесс завершится сам.
} else {
  console.error(tc('main.notConfigured', { path: ENV_PATH }));
  process.exitCode = 1;
}
