#!/usr/bin/env node
// Команда acpgram (устанавливается install.ps1 / install.sh):
//   acpgram [start]            запустить бота (первый запуск без .env — мастер настройки)
//   acpgram setup              мастер настройки
//   acpgram service <install|restart|stop|status|uninstall> [--name <имя>] [--dry-run] [--system]
//   acpgram skill <install|list|uninstall>   навык AcpGram для код-агентов (создание приложений)
//   acpgram instances          экземпляры (несколько ботов на одном сервере) и их службы
//   acpgram --home <папка> | --instance <имя> <команда>   выбрать экземпляр
//   acpgram update             обновить до последнего релиза (повторный запуск установщика)
//   acpgram version | help
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tc } from './cli-i18n.mjs';

const version = () => JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')).version;
const REPO = 'selesnow/acpgram';
const NODE_FLAGS = ['--disable-warning=ExperimentalWarning'];
const UPDATE_MANUAL = process.platform === 'win32'
  ? `irm https://github.com/${REPO}/releases/latest/download/install.ps1 | iex`
  : `curl -fsSL https://github.com/${REPO}/releases/latest/download/install.sh -o install.sh && bash install.sh`;

/** Справка на языке системы. */
export const help = () => tc('cli.help', { repo: REPO });

/** Разбор аргументов: что запускать. */
export function route(argv) {
  const [cmd = 'start', ...rest] = argv;
  switch (cmd) {
    case 'start':
      return { run: 'main.mjs', args: rest };
    case 'setup':
      return { run: 'setup.mjs', args: rest };
    case 'service':
      if (!['install', 'restart', 'stop', 'uninstall', 'status'].includes(rest[0])) return { error: 'acpgram service install | restart | stop | status | uninstall' };
      return { run: 'service.mjs', args: rest };
    case 'instances':
      return { instances: true };
    case 'app':
      if (rest[0] === 'init') return { run: 'appInit.mjs', args: rest.slice(1) };
      if (rest[0] === 'check') return { run: 'appCheck.mjs', args: rest.slice(1) };
      if (rest[0] === 'link' || rest[0] === 'unlink') return { run: 'appLink.mjs', args: rest };
      if (rest[0] === 'engines') return { run: 'appEnginesCli.mjs', args: rest.slice(1) };
      return { error: tc('appCheck.appUsage') };
    case 'skill':
    case 'skills':
      return { run: 'skillCli.mjs', args: rest };
    case 'update':
      return { update: true };
    case 'version':
    case '--version':
    case '-v':
      return { print: version() };
    case 'help':
    case '--help':
    case '-h':
      return { print: help() };
    default:
      return { error: tc('cli.unknown', { cmd, help: help() }) };
  }
}

/**
 * Команда обновления: тот же установщик, что и для установки (настройки и данные сохраняются).
 * На Linux / macOS установщик сначала скачивается целиком: при ошибке загрузки обновление завершается с ошибкой,
 * а не «успешно» (в `curl | bash` код выхода curl теряется).
 */
export function updateCommand(platform = process.platform, env = process.env) {
  const base = `https://github.com/${REPO}/releases/latest/download`;
  if (platform !== 'win32') return ['sh', ['-c', `f="$(mktemp)" && curl -fsSL ${base}/install.sh -o "$f" && bash "$f"; r=$?; rm -f "$f"; exit $r`]];
  // Windows PowerShell — по полному пути: папки WindowsPowerShell может не быть в PATH, а терминал при этом открыт
  // из меню «Пуск» и работает (так было на ноутбуке: `acpgram update` молча завершался с кодом 1)
  // путь из окружения попадает в командную строку (в том числе через cmd.exe): допускаем только обычный путь диска
  // без кавычек, &, |, ^, % и других служебных символов, иначе — стандартный C:\Windows
  const root = [env.SystemRoot, env.SYSTEMROOT, env.windir].find((r) => r && /^[A-Za-z]:\\[\w .()\\-]*$/.test(r)) || 'C:\\Windows';
  const ps = win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return [existsSync(ps) ? ps : 'powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `irm ${base}/install.ps1 | iex`]];
}

/** Установлен ли пакет через npm (находится внутри node_modules). */
export const isNpm = (appDir = fileURLToPath(new URL('..', import.meta.url))) => /[\\/]node_modules[\\/]/.test(appDir);

/** Окружение для обновления: установщик обновляет именно эту установку (ACPGRAM_HOME), а не папку по умолчанию. */
export const updateEnv = (env = process.env, appDir = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '')) => ({
  ...env,
  ACPGRAM_HOME: env.ACPGRAM_HOME || appDir,
});

/** Запущен ли модуль как команда (сравниваем реальные пути: команда может вести сюда через симлинк или junction). */
const isMain = () => {
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1] ?? '');
  } catch {
    return false;
  }
};

/** Ставился ли навык AcpGram: без этого после обновления лишний процесс не запускаем. */
async function hasSkillCopies() {
  try {
    return (await import('./skills/install.mjs')).readInstalledDirs().length > 0;
  } catch {
    return false;
  }
}

async function refreshSkill() {
  try {
    const updated = (await import('./skills/install.mjs')).refreshSkills();
    if (updated.length) console.log(tc('skill.refreshed', { count: updated.length }));
  } catch {
    // навык — не повод мешать запуску бота
  }
}

if (isMain()) {
  // --home / --instance выбирают экземпляр: папка данных попадает в окружение дочернего процесса (до импорта app.mjs)
  let argv = process.argv.slice(2);
  let childEnv = process.env;
  let instanceError = null;
  if (argv.some((a) => /^--(home|instance)(=|$)/.test(a))) {
    const picked = (await import('./instanceCli.mjs')).instanceArgs(argv);
    if (picked.error) instanceError = picked.error;
    else ({ argv, env: childEnv } = picked);
  }
  const r = instanceError ? { error: instanceError } : route(argv);
  if (r.print) console.log(r.print);
  else if (r.instances) console.log((await import('./instanceCli.mjs')).instancesReport());
  else if (r.error) {
    console.error(r.error);
    process.exitCode = 2;
  } else if (r.update && isNpm()) {
    console.log(tc('cli.npmUpdate'));
  } else {
    // отдельный процесс: так у мастера и службы честный терминал и свой код выхода
    const before = version();
    // копии навыка AcpGram, не изменённые вручную, догоняют версию бота (после npm update — здесь)
    if (['main.mjs', 'setup.mjs'].includes(r.run) || (r.run === 'service.mjs' && ['install', 'restart'].includes(r.args[0]))) await refreshSkill();
    if (r.update) console.log(tc('cli.updating', { before }));
    const [cmd, args] = r.update ? updateCommand() : [process.execPath, [...NODE_FLAGS, fileURLToPath(new URL(`./${r.run}`, import.meta.url)), ...r.args]];
    const env = r.update ? updateEnv(childEnv) : childEnv;
    let res = spawnSync(cmd, args, { stdio: 'inherit', env });
    // Защита Windows (правила ASR Защитника, антивирус) может запрещать node.exe запускать PowerShell — EPERM / EACCES.
    // Тогда — через cmd.exe: родителем PowerShell будет cmd.exe, а не node.exe. (Новый acpgram.cmd вообще обновляет
    // сам, без Node — этот путь для старых копий команды и прямого запуска cli.mjs.)
    if (r.update && res.error && process.platform === 'win32') {
      console.log(tc('cli.psBlocked', { code: res.error.code }));
      res = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${[cmd, ...args].map((a) => (/[\s|]/.test(a) ? `"${a}"` : a)).join(' ')}"`], {
        stdio: 'inherit',
        env,
        windowsVerbatimArguments: true,
      });
    }
    // никогда не молчим: если процесс не удалось запустить — говорим почему и что делать
    if (res.error) {
      console.error(tc('cli.spawnFail', { cmd, msg: res.error.message }));
      if (/EPERM|EACCES/.test(res.error.code ?? '')) console.error(tc('cli.blocked'));
      if (r.update) console.error(tc('cli.updateManual', { cmd: UPDATE_MANUAL }));
    } else if (r.update) {
      const after = version();
      // отдельным процессом: в этом остался код прежней версии
      if (res.status === 0 && (await hasSkillCopies())) spawnSync(process.execPath, [...NODE_FLAGS, fileURLToPath(new URL('./cli.mjs', import.meta.url)), 'skill', 'refresh'], { stdio: 'inherit', env });
      console.log(res.status === 0 ? tc('cli.updated', { before, after, same: before === after ? tc('cli.alreadyLatest') : '' }) : tc('cli.updateFailed', { code: res.status, after }));
    }
    process.exitCode = res.status ?? 1;
  }
}
