// Регистрация бота как службы: автозапуск с системой и перезапуск при сбое.
//   Windows — служба через nssm (нужны права администратора), Linux — systemd --user, macOS — launchd (LaunchAgent).
// acpgram service install | restart | stop | status | uninstall  (или npm run service:…; флаги: --name <имя>, --dry-run, --system)
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join, posix } from 'node:path';
import { parseEnv } from 'node:util';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { APP, DATA_DIR, HOME_DIR, INSTANCE, MAIN_PATH } from './app.mjs';
import { instanceNames } from './instance.mjs';
import { removeInstance, tokenHash, upsertInstance } from './instances.mjs';
import { tc } from './cli-i18n.mjs';
import { decodeOutput, deleteFlagArgs, diagnoseCreate, findOnPath, isGarbled, parseDeleteFlag, parseOemCp, parseTasklistPid, resolveProgram, serviceErrorCode, serviceExists, serviceState } from './winsvc.mjs';
import { regQuery } from './winReg.mjs';

const PLATFORM = process.platform;
const NODE_ARGS = ['--disable-warning=ExperimentalWarning'];
/** Имена службы текущего экземпляра (без ACPGRAM_INSTANCE — прежние: acpgram, io.github.acpgram). */
const NAMES = instanceNames(INSTANCE);

// ---------- описания служб (чистые функции, проверяются тестами) ----------

/** «%» в unit-файле — спецификатор systemd (%h, %u…): буквальный пишется как «%%». */
const sdPct = (s) => s.replace(/%/g, '%%');

/** Аргумент ExecStart: «%» → «%%», «$» → «$$» (подстановка переменных), в кавычках при пробелах и спецсимволах. */
const sdQuote = (s) => {
  const v = sdPct(s).replace(/\$/g, '$$$$');
  return /[\s"'\\;]/.test(v) ? `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : v;
};

/** Значение Environment=: «%» → «%%» ($ здесь не подставляется), в кавычках при пробелах. */
const sdEnv = (s) => {
  const v = sdPct(s);
  return /[\s"'\\]/.test(v) ? `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : v;
};

/** Unit-файл systemd --user. path — PATH, с которым бот найдёт агентов (как у пользователя, установившего службу). */
export function systemdUnit({ node, main = MAIN_PATH, dir = HOME_DIR, home = dir, path = process.env.PATH ?? '', description = APP.description } = {}) {
  return [
    '[Unit]',
    `Description=${description}`,
    'After=network-online.target',
    'Wants=network-online.target',
    '',
    '[Service]',
    `WorkingDirectory=${sdPct(dir)}`,
    `ExecStart=${[node, ...NODE_ARGS, main].map(sdQuote).join(' ')}`,
    `Environment=${sdEnv(`PATH=${path}`)}`,
    'Environment=ACPGRAM_SERVICE=1',
    `Environment=${sdEnv(`ACPGRAM_HOME=${home}`)}`,
    'Restart=on-failure',
    'RestartSec=5',
    '# agents run in their own process groups: the bot stops them itself on shutdown',
    'KillMode=mixed',
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n');
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** plist LaunchAgent (macOS). */
export function launchdPlist({ node, main = MAIN_PATH, dir = HOME_DIR, home = dir, path = process.env.PATH ?? '', label = APP.launchdLabel } = {}) {
  const log = posix.join(dir, 'data', 'service.log'); // только macOS — пути POSIX

  const args = [node, ...NODE_ARGS, main].map((a) => `    <string>${xml(a)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(label)}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>WorkingDirectory</key><string>${xml(dir)}</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${xml(path)}</string><key>ACPGRAM_SERVICE</key><string>1</string><key>ACPGRAM_HOME</key><string>${xml(home)}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict>
</plist>
`;
}

/**
 * Команды nssm (Windows): установка службы с перезапуском при сбое и ротацией лога.
 * account — {user, password} учётной записи, от которой работает служба (там авторизованы агенты); без него — LocalSystem.
 * @returns {string[][]} аргументы для nssm
 */
export function nssmCommands({ name = APP.id, node, main = MAIN_PATH, dir = HOME_DIR, home = dir, account = null, label = APP.label, description = APP.description } = {}) {
  const log = join(dir, 'data', 'service.log');
  return [
    // аргументы — отдельно и в кавычках: путь к боту может содержать пробелы, а nssm install склеивает их без кавычек
    ['install', name, node],
    ['set', name, 'AppParameters', [...NODE_ARGS, `"${main}"`].join(' ')],
    ['set', name, 'AppDirectory', dir],
    ['set', name, 'DisplayName', label],
    ['set', name, 'Description', description],
    ['set', name, 'Start', 'SERVICE_AUTO_START'],
    ['set', name, 'AppExit', 'Default', 'Restart'],
    // служба поднимает бот после перезапуска из /settings (см. configRestart.mjs)
    // AppEnvironmentExtra заменяет весь список — все переменные одним вызовом; ACPGRAM_HOME привязывает службу к своей папке данных
    ['set', name, 'AppEnvironmentExtra', 'ACPGRAM_SERVICE=1', `ACPGRAM_HOME=${home}`],
    ['set', name, 'AppRestartDelay', '5000'],
    ['set', name, 'AppStdout', log],
    ['set', name, 'AppStderr', log],
    ['set', name, 'AppRotateFiles', '1'],
    // Ротация лога только при запуске службы. AppRotateOnline=1 заставляет nssm читать вывод бота через pipe своими потоками,
    // и при остановке nssm.exe зависает в STOP_PENDING (воспроизведено на ноутбуке: служба не останавливается ни штатно,
    // ни через nssm stop; с 0 — 0,8 с). От AppKillProcessTree и учётной записи это не зависит.
    ['set', name, 'AppRotateOnline', '0'],
    ['set', name, 'AppRotateBytes', '10485760'],
    // остановка не должна зависать: Ctrl+C боту (он сам завершает агентов), затем окну и потокам — по 2–3 с,
    // после этого nssm завершает процесс вместе со всеми дочерними (зависший движок не держит службу)
    ['set', name, 'AppStopMethodConsole', '3000'],
    ['set', name, 'AppStopMethodWindow', '2000'],
    ['set', name, 'AppStopMethodThreads', '2000'],
    ['set', name, 'AppKillProcessTree', '1'],
    ...(account ? [['set', name, 'ObjectName', account.user, account.password]] : []),
  ];
}

// ---------- выполнение ----------

/** Кодовая страница OEM (cp866 на русской Windows): в ней консольные программы пишут в канал. Читается из реестра один раз. */
let oemCp = null;
const oemCodePage = () => {
  if (oemCp == null) {
    const r = PLATFORM === 'win32' ? regQuery(['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Nls\\CodePage', '/v', 'OEMCP'], { exe: resolveProgram('reg') }) : null;
    oemCp = parseOemCp(r?.stdout);
  }
  return oemCp;
};

// Вывод читается как байты и декодируется по кодовой странице консоли — только для показа пользователю:
// логика (есть ли служба, состояние, причина отказа) от текста не зависит, см. winsvc.mjs
// timeout: ни одна команда не должна подвешивать acpgram навсегда (nssm stop ждёт остановки службы сколько придётся)
const run = (cmd, args, { dry = false, secretAt = -1, quiet = false, timeout = 30_000 } = {}) => {
  const shown = args.map((a, i) => (i === secretAt ? '********' : /\s/.test(a) ? `"${a}"` : a)).join(' ');
  if (!quiet) console.log(`  $ ${cmd} ${shown}`);
  if (dry) return { status: 0, stdout: '', stderr: '' };
  const r = spawnSync(resolveProgram(cmd), args, { windowsHide: true, timeout }); // системные программы — по PATH, не из текущей папки
  const text = (b) => decodeOutput(b, PLATFORM === 'win32' ? oemCodePage() : 0).trim();
  return { status: r.status, error: r.error?.code, stdout: text(r.stdout), stderr: text(r.stderr) || r.error?.message || '' };
};

const WINGET_LINKS = process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links')] : [];

/** nssm: NSSM_PATH, каталог установки bin\, затем PATH (поиск средствами Node — `where` портит пути с кириллицей) и ссылки WinGet. */
export function findNssm({ env = process.env, homeDir = HOME_DIR, extra = WINGET_LINKS } = {}) {
  if (env.NSSM_PATH && existsSync(env.NSSM_PATH)) return env.NSSM_PATH;
  const privateNssm = join(homeDir, 'bin', 'nssm.exe');
  if (existsSync(privateNssm)) return privateNssm;
  return findOnPath('nssm', { exists: existsSync, exts: ['.exe'], pathVar: env.PATH ?? env.Path ?? '', extra });
}

const isWinAdmin = () => spawnSync(resolveProgram('net'), ['session'], { windowsHide: true, stdio: 'ignore' }).status === 0;

export const fail = (message, log = console.log) => (log(message), { ok: false });

export function winPrecheck({ dry = false, install = false, findNssm: find = findNssm, isAdmin = isWinAdmin, log = console.log } = {}) {
  const nssm = find();
  if (!nssm) return fail(tc(install ? 'svc.noNssmFull' : 'svc.noNssm'), log);
  if (!dry && !isAdmin()) return fail(tc(install ? 'svc.needAdminInstall' : 'svc.needAdmin'), log);
  return { ok: true, nssm };
}

/** Учётная запись Windows текущего пользователя в формате для служб: «.\user» (локальная) или «DOMAIN\user». */
export function windowsAccount(env = process.env, username = userInfo().username) {
  const domain = env.USERDOMAIN;
  return domain && env.COMPUTERNAME && domain.toLowerCase() !== env.COMPUTERNAME.toLowerCase() ? `${domain}\\${username}` : `.\\${username}`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Код Windows «служба не запущена из-за ошибки входа» (неверный пароль, PIN вместо пароля, вход без пароля запрещён). */
export const LOGON_FAILURE = 1069;

/** Запускает службу (sc.exe — ради кода ошибки) и ждёт до 10 с, пока nssm не покажет RUNNING. */
async function startAndWait(nssm, name) {
  const s = run('sc.exe', ['start', name]);
  // код выхода sc.exe — это код ошибки Windows (1069 вход, 1056 уже запущена, 1072 помечена для удаления), от языка не зависит;
  // разбор текста — запасной вариант
  const startCode = s.status > 0 ? s.status : serviceErrorCode(`${s.stdout}\n${s.stderr}`);
  let state = '';
  // при ошибке запуска (кроме «уже запущена» — 1056) ждать нечего
  for (let i = 0; i < 10 && !/RUNNING/.test(state) && (!startCode || startCode === 1056); i++) {
    await sleep(1000);
    state = run(nssm, ['status', name], { quiet: true }).stdout;
  }
  const running = /RUNNING/.test(state);
  const code = running ? 0 : startCode ?? serviceErrorCode(run('sc.exe', ['query', name], { quiet: true }).stdout);
  return { running, state: state || 'SERVICE_STOPPED', code };
}

/**
 * Что известно о службе: exists — true / false / null (не удалось спросить: sc.exe запрещён, нет прав), state — по значению
 * из закрытого списка (RUNNING, STOP_PENDING…). Решения «службы нет» и «остановлена» принимаются только по этим данным.
 */
const probe = (name) => {
  const r = run('sc.exe', ['query', name], { quiet: true });
  const exists = serviceExists(r);
  return { exists, state: exists ? serviceState(r.stdout) : null, error: r.error ?? (exists === null ? r.status : null) };
};

/** Помечена ли служба для удаления (DeleteFlag в реестре): Windows удалит её, когда закроются все дескрипторы или после перезагрузки. */
const isMarkedForDelete = (name) => {
  const r = regQuery(deleteFlagArgs(name), { exe: resolveProgram('reg'), encoding: null, timeout: 30_000 });
  return parseDeleteFlag({ status: r.status, stdout: decodeOutput(r.stdout, oemCodePage()) });
};

/** PID процесса службы (tasklist: столбцы CSV одинаковы на любом языке); null — процесса нет. */
const servicePid = (name) => parseTasklistPid(run('tasklist', ['/svc', '/fi', `SERVICES eq ${name}`, '/fo', 'csv', '/nh'], { quiet: true }).stdout);

const unknownHint = (p) => tc('svc.unknownHint', { err: p.error ?? tc('svc.noResponse') });

const requireExistingService = (name, absentKey, absentOk = false) => {
  const p = probe(name);
  if (p.exists === null) return fail(unknownHint(p));
  if (p.exists === false) return absentOk ? { ok: true, absent: true } : fail(tc(absentKey, { name }));
  return { ok: true, probe: p };
};

/** Сообщение Windows, которое не прочитать в этой кодировке (nssm выводит «?», OEM-текст в UTF-8 даёт U+FFFD), — честно говорим об этом. */
export const winMessage = (text) => (isGarbled(text) ? `${String(text).replace(/[?�\s.]{6,}$/, '').trim()} ${tc('svc.garbled')}`.trim() : text ?? '');

/**
 * Останавливает службу и ждёт остановки. Зависшую (STOP_PENDING: процесс бота или агента не завершается) —
 * добивает: завершает процесс службы вместе со всеми дочерними. Служба, о которой ничего не известно, остановленной не считается.
 */
async function stopService(nssm, name) {
  const stopped = () => {
    const p = probe(name);
    return p.exists === false || p.state === 'STOPPED';
  };
  const t0 = Date.now();
  const secs = () => Math.round((Date.now() - t0) / 1000);
  if (stopped()) return true;
  console.log(tc('svc.stopping', { name }));
  // у зависшей службы nssm ответит «не может принимать команды» — это нормально; ждать его дольше 20 с не будем
  const s = run(nssm, ['stop', name], { quiet: true, timeout: 20_000 });
  if (s.error === 'ETIMEDOUT') console.log(tc('svc.nssmTimeout', { secs: secs() }));
  for (let i = 0; i < 15; i++) {
    if (stopped()) {
      console.log(tc('svc.stopped', { secs: secs() }));
      return true;
    }
    if (i === 5 || i === 10) console.log(tc('svc.waiting', { secs: secs(), state: probe(name).state ?? tc('svc.unknown') }));
    await sleep(1000);
  }
  const pid = servicePid(name);
  if (pid) {
    console.log(tc('svc.killing', { name, pid }));
    run('taskkill', ['/PID', String(pid), '/T', '/F'], { quiet: true });
  } else {
    run('taskkill', ['/F', '/T', '/FI', `SERVICES eq ${name}`], { quiet: true });
  }
  for (let i = 0; i < 10; i++) {
    if (stopped()) return true;
    await sleep(1000);
  }
  return false;
}

/** Удаляет службу и ждёт, пока Windows её действительно удалит (sc.exe: 1060): иначе создать её заново нельзя (ошибка 1072). */
async function removeService(nssm, name) {
  await stopService(nssm, name);
  run(nssm, ['remove', name, 'confirm']);
  for (let i = 0; i < 15; i++) {
    if (probe(name).exists === false) return true;
    await sleep(1000);
  }
  return false;
}

const markedForDeleteHint = (name) => tc('svc.marked', { name });

const logHint = () => {
  const path = join(DATA_DIR, 'service.log');
  return tc('svc.log', { path }) + (PLATFORM === 'win32' ? tc('svc.logPs', { path }) : '');
};

/** Перезапуск службы: после обновления или смены настроек. Зависшую службу добивает. */
async function restartService({ name = NAMES.service, launchdLabel = NAMES.launchdLabel } = {}) {
  if (PLATFORM === 'win32') {
    const pre = winPrecheck({});
    if (!pre.ok) return pre;
    const { nssm } = pre;
    const existing = requireExistingService(name, 'svc.notInstalled');
    if (!existing.ok) return existing;
    // службы, установленные до 1.10.9, созданы с AppRotateOnline=1 (из-за него остановка зависает): чиним без переустановки,
    // новое значение nssm прочитает при запуске
    run(nssm, ['set', name, 'AppRotateOnline', '0'], { quiet: true });
    if (!(await stopService(nssm, name))) console.log(tc('svc.notStopped', { name }));
    const r = await startAndWait(nssm, name);
    if (r.running) console.log(tc('svc.restarted', { name, log: logHint() }));
    else if (r.code === 1072) console.log(markedForDeleteHint(name));
    else if (r.code === LOGON_FAILURE) console.log(tc('svc.logonRefused'));
    else console.log(tc('svc.notStarted', { name, state: r.state, code: r.code ? tc('svc.winCode', { code: r.code }) : '', log: logHint() }));
    return { ok: r.running };
  }
  if (PLATFORM === 'linux') return { ok: run('systemctl', ['--user', 'restart', name]).status === 0 };
  if (PLATFORM === 'darwin') return { ok: run('launchctl', ['kickstart', '-k', `gui/${process.getuid?.() ?? ''}/${launchdLabel}`]).status === 0 };
  return { ok: false };
}

export async function prepareWindowsInstall({
  nssm, name, dry, prompt, probe: probeFn = probe, marked: markedFn = isMarkedForDelete,
  remove: removeFn = removeService, restart: restartFn = restartService, log = console.log,
} = {}) {
  // служба уже есть: обычно её достаточно перезапустить (новые настройки и код подхватятся); переустановка —
  // только если нужно сменить учётную запись или что-то сломалось
  // Всё проверяется ДО вопроса о пароле: нельзя спрашивать пароль, если службу всё равно не создать.
  if (dry) return { done: false };
  const p = probeFn(name);
  if (p.exists === null) return { done: true, result: fail(unknownHint(p), log) };
  if (p.exists && markedFn(name)) {
    // прежняя служба уже удалена, но завис её процесс — завершаем его, и Windows дорабатывает удаление
    log(tc('svc.markedKilling', { name }));
    if (!(await removeFn(nssm, name))) {
      log(markedForDeleteHint(name));
      return { done: true, result: { ok: false } };
    }
  } else if (p.exists) {
    if (prompt && (await prompt.yes(tc('svc.askRestart', { name })))) {
      const r = await restartFn({ name });
      return { done: true, result: { ok: r.ok, installed: true } };
    }
    if (!prompt || !(await prompt.yes(tc('svc.askReinstall', { name }), false))) {
      log(tc('svc.leaveAsIs'));
      return { done: true, result: { ok: false, installed: true } };
    }
    if (!(await removeFn(nssm, name))) {
      log(markedForDeleteHint(name));
      return { done: true, result: { ok: false } };
    }
  }
  return { done: false };
}

export async function chooseWindowsAccount({ prompt, allowSystem, user = windowsAccount(), log = console.log } = {}) {
  let account = null;
  if (prompt) {
    if (await prompt.yes(tc('svc.askAccount', { user }))) {
      log(tc('svc.passwordNote'));
      const password = await prompt.secret(tc('svc.passwordAsk', { user }));
      if (!password) return { done: true, result: fail(tc('svc.noPassword'), log) };
      account = { user, password };
    }
  } else if (!allowSystem) return { done: true, result: fail(tc('svc.needTty'), log) };
  if (!account) log(tc('svc.localSystem'));
  return { done: false, account };
}

export function applyNssmCommands({
  nssm, name, node, account, dry, home = HOME_DIR, label = NAMES.displayName, commands = nssmCommands, run: runFn = run,
  probe: probeFn = probe, marked: markedFn = isMarkedForDelete, log = console.log,
} = {}) {
  for (const args of commands({ name, node, account, dir: home, home, label })) {
    // Пароль учётной записи (['set', name, 'ObjectName', user, password]) в вывод не попадает. nssm получает его
    // аргументом — других способов выдать право «вход в качестве службы» без сторонних утилит нет; виден он только
    // администраторам и этому пользователю, пока работает nssm (доли секунды).
    const isAccount = args[2] === 'ObjectName';
    const r = runFn(nssm, args, { dry, secretAt: isAccount ? 4 : -1 });
    if (r.status === 0) continue;
    log(`  ❌ ${winMessage(r.stderr || r.stdout)}`);
    // nssm не называет причину (номера нет, текст на русской Windows нечитаем) — определяем её сами по состоянию службы
    if (args[0] === 'install') {
      const p = probeFn(name);
      const marked = p.exists === true && markedFn(name);
      const keyNameTaken = p.exists === false && runFn('sc.exe', ['GetKeyName', label], { quiet: true }).status === 0;
      const d = diagnoseCreate({ exists: p.exists, marked, keyNameTaken, nssmStatus: r.status, name });
      log(tc('svc.createFailed', { text: d.text }));
      if (d.code === 1072) log(markedForDeleteHint(name));
      return { done: true, result: { ok: false } };
    }
    // без нужной учётной записи (неверный пароль) служба не будет видеть авторизацию агентов — откатываем
    if (args[0] === 'install' || isAccount) {
      if (isAccount) {
        runFn(nssm, ['remove', name, 'confirm']);
        log(tc('svc.checkPassword'));
      }
      return { done: true, result: { ok: false } };
    }
  }
  return { done: false };
}

export async function startInstalledService({ nssm, name, account, prompt, dry, start = startAndWait, run: runFn = run, log = console.log } = {}) {
  if (dry) {
    runFn(nssm, ['start', name], { dry });
    log(tc('svc.dryRun'));
    return { ok: true };
  }
  // убеждаемся, что служба действительно работает (бот мог сразу упасть, Windows мог не пустить учётную запись)
  let r = await start(nssm, name);
  // Ошибка входа: чаще всего это PIN вместо пароля учётной записи Microsoft. Пароль можно ввести заново —
    // служба уже установлена, меняем только учётную запись.

  for (let attempt = 1; !r.running && r.code === LOGON_FAILURE && account && prompt && attempt <= 3; attempt++) {
    log(tc('svc.logonDenied', { user: account.user }));
    // определять тип учётной записи не нужно (это требовало PowerShell, а защита Windows может не пускать его из Node) — даём обе подсказки
    log(tc('svc.msHint'));
    log(tc('svc.localHint'));
    const password = await prompt.secret(tc('svc.passwordAgain', { user: account.user }));
    if (!password) break;
    const set = runFn(nssm, ['set', name, 'ObjectName', account.user, password], { secretAt: 4 });
    if (set.status !== 0) {
      log(`  ❌ ${winMessage(set.stderr || set.stdout)}`);
      continue;
    }
    r = await start(nssm, name);
  }
  if (!r.running) {
    log(tc('svc.installedNotRunning', { name, state: r.state, code: r.code ? tc('svc.winCode', { code: r.code }) : '' }));
    if (r.code === LOGON_FAILURE) {
      log(tc('svc.fixPassword', { name, user: account?.user ?? windowsAccount() }));
    } else log(tc('svc.details', { log: logHint() }));
    return { ok: false, installed: true };
  }
  log(tc('svc.running', { name, log: logHint() }));
  return { ok: true, installed: true };
}

function installLinuxService({ name, dry, node, home }) {
  const dirUnit = join(homedir(), '.config', 'systemd', 'user');
  const file = join(dirUnit, `${name}.service`);
  console.log(`  → ${file}`);
  if (!dry) {
    mkdirSync(dirUnit, { recursive: true });
    writeFileSync(file, systemdUnit({ node, dir: home, home }));
  }
  // restart — чтобы при повторной установке подхватился обновлённый unit
  for (const args of [['--user', 'daemon-reload'], ['--user', 'enable', name], ['--user', 'restart', name]]) {
    const r = run('systemctl', args, { dry });
    if (r.status !== 0) return fail(`  ❌ ${r.stderr || r.stdout}`);
  }
  console.log(tc('svc.linuxRunning', { name }));
  console.log(tc('svc.linger', { user: userInfo().username }));
  return { ok: true };
}

async function installMacService({ dry, node, home, launchdLabel }) {
  const file = join(homedir(), 'Library', 'LaunchAgents', `${launchdLabel}.plist`);
  console.log(`  → ${file}`);
  if (!dry) {
    mkdirSync(join(homedir(), 'Library', 'LaunchAgents'), { recursive: true });
    writeFileSync(file, launchdPlist({ node, dir: home, home, label: launchdLabel }));
  }
  const domain = `gui/${process.getuid?.() ?? ''}`;
  run('launchctl', ['bootout', `${domain}/${launchdLabel}`], { dry }); // если уже был загружен
  // сразу после bootout launchd ещё выгружает агента — bootstrap может вернуть «Input/output error»; повторяем
  let r;
  for (let i = 0; i < 5; i++) {
    r = run('launchctl', ['bootstrap', domain, file], { dry });
    if (r.status === 0) break;
    await sleep(1000);
  }
  if (r.status !== 0) return fail(`  ❌ ${r.stderr || r.stdout}`);
  console.log(tc('svc.macRunning', { label: launchdLabel, path: join(home, 'data', 'service.log') }));
  return { ok: true };
}

async function installWindowsService({ name, dry, prompt, allowSystem, node, home, label }) {
  const pre = winPrecheck({ dry, install: true });
  if (!pre.ok) return pre;
  const { nssm } = pre;
  const existing = await prepareWindowsInstall({ nssm, name, dry, prompt });
  if (existing.done) return existing.result;
  const account = await chooseWindowsAccount({ prompt, allowSystem });
  if (account.done) return account.result;
  const applied = applyNssmCommands({ nssm, name, node, account: account.account, dry, home, label });
  if (applied.done) return applied.result;
  return startInstalledService({ nssm, name, account: account.account, prompt, dry });
}

/**
 * Регистрирует и запускает службу. prompt — диалог (prompt.mjs): учётная запись Windows, переустановка существующей службы.
 * Без диалога на Windows служба ставится от LocalSystem только с allowSystem, иначе — ошибка с подсказкой.
 * @returns {Promise<{ok: boolean}>}
 */
export async function installService({ instance = INSTANCE, home = HOME_DIR, name, dry = false, prompt = null, allowSystem = false, registry = undefined } = {}) {
  const node = process.execPath;
  const names = instanceNames(instance);
  const svc = name ?? names.service; // --name — явное переопределение имени службы
  if (!dry) mkdirSync(join(home, 'data'), { recursive: true });

  let r;
  if (PLATFORM === 'win32') r = await installWindowsService({ name: svc, dry, prompt, allowSystem, node, home, label: names.displayName });
  else if (PLATFORM === 'linux') r = installLinuxService({ name: svc, dry, node, home });
  else if (PLATFORM === 'darwin') r = await installMacService({ dry, node, home, launchdLabel: names.launchdLabel });
  else return fail(tc('svc.unsupportedOs', { platform: PLATFORM }));
  // служба установлена (даже если сразу не запустилась) — экземпляр попадает в реестр
  if (!dry && (r.ok || r.installed)) registerInstance({ instance, home, service: svc, path: registry });
  return r;
}

/** Запись в реестр экземпляров: имя, папка, служба и хеш токена из .env этого экземпляра. Ошибка записи установку не ломает. */
function registerInstance({ instance, home, service, path }) {
  try {
    let hash = null;
    try {
      hash = tokenHash(parseEnv(readFileSync(join(home, '.env'), 'utf8')).TELEGRAM_BOT_TOKEN);
    } catch {
      /* .env ещё нет */
    }
    upsertInstance({ name: instance, home, service, tokenHash: hash }, path);
  } catch (e) {
    console.log(`  ⚠️ instances.json: ${e instanceof Error ? e.message : e}`);
  }
}

/** Останавливает службу, не удаляя её (после перезагрузки она запустится снова). Зависшую на Windows добивает. */
async function stopServiceCommand({ name = NAMES.service, launchdLabel = NAMES.launchdLabel, dry = false } = {}) {
  if (PLATFORM === 'win32') {
    const pre = winPrecheck({ dry });
    if (!pre.ok) return pre;
    const { nssm } = pre;
    if (dry) {
      run(nssm, ['stop', name], { dry });
      return { ok: true };
    }
    const existing = requireExistingService(name, 'svc.notInstalled');
    if (!existing.ok) return existing;
    if (existing.probe.state === 'STOPPED') return console.log(tc('svc.alreadyStopped', { name })), { ok: true };
    const ok = await stopService(nssm, name);
    console.log(ok ? tc('svc.stopDone', { name }) : tc('svc.notStopped', { name }));
    return { ok };
  }
  const r =
    PLATFORM === 'linux'
      ? run('systemctl', ['--user', 'stop', name], { dry })
      : PLATFORM === 'darwin'
        ? run('launchctl', ['bootout', `gui/${process.getuid?.() ?? ''}/${launchdLabel}`], { dry })
        : null;
  if (!r) return fail(tc('svc.unsupportedOs', { platform: PLATFORM }));
  if (r.status !== 0) return fail(`  ❌ ${r.stderr || r.stdout}`);
  if (!dry) console.log(tc('svc.stopDone', { name }));
  return { ok: true };
}

async function uninstallService({ name = NAMES.service, launchdLabel = NAMES.launchdLabel, home = HOME_DIR, dry = false } = {}) {
  const r = await uninstallPlatform({ name, launchdLabel, dry });
  if (!dry && r.ok) {
    try {
      removeInstance(home);
    } catch {
      /* реестр не критичен */
    }
  }
  return r;
}

async function uninstallPlatform({ name, launchdLabel, dry }) {
  if (PLATFORM === 'win32') {
    const pre = winPrecheck({ dry });
    if (!pre.ok) return pre;
    const { nssm } = pre;
    if (dry) {
      run(nssm, ['stop', name], { dry });
      run(nssm, ['remove', name, 'confirm'], { dry });
      return { ok: true };
    }
    const existing = requireExistingService(name, 'svc.notInstalledOk', true);
    if (!existing.ok) return existing;
    if (existing.absent) return { ok: true };
    // зависшую службу (и помеченную для удаления) добиваем и ждём, пока Windows её действительно удалит
    const ok = await removeService(nssm, name);
    console.log(ok ? tc('svc.removed', { name }) : markedForDeleteHint(name));
    return { ok };
  }
  if (PLATFORM === 'linux') {
    run('systemctl', ['--user', 'disable', '--now', name], { dry });
    const file = join(homedir(), '.config', 'systemd', 'user', `${name}.service`);
    if (!dry) rmSync(file, { force: true });
    run('systemctl', ['--user', 'daemon-reload'], { dry });
    return { ok: true };
  }
  if (PLATFORM === 'darwin') {
    run('launchctl', ['bootout', `gui/${process.getuid?.() ?? ''}/${launchdLabel}`], { dry });
    if (!dry) rmSync(join(homedir(), 'Library', 'LaunchAgents', `${launchdLabel}.plist`), { force: true });
    return { ok: true };
  }
  return { ok: false };
}

function serviceStatus({ name = NAMES.service, launchdLabel = NAMES.launchdLabel } = {}) {
  if (PLATFORM === 'win32') {
    const nssm = findNssm();
    if (!nssm) return { status: 1, stdout: '', stderr: tc('svc.nssmNotFound') };
    const r = run(nssm, ['status', name]);
    // служба помечена для удаления: nssm покажет обычное состояние — предупреждаем отдельно
    if (probe(name).exists && isMarkedForDelete(name)) return { ...r, stdout: `${r.stdout}\n${markedForDeleteHint(name)}`.trim() };
    return r;
  }
  if (PLATFORM === 'linux') return run('systemctl', ['--user', 'status', name, '--no-pager']);
  if (PLATFORM === 'darwin') return run('launchctl', ['print', `gui/${process.getuid?.() ?? ''}/${launchdLabel}`]);
  return { status: 1, stdout: '', stderr: tc('svc.unsupported') };
}

// node src/service.mjs install|restart|stop|status|uninstall [--name <имя>] [--dry-run] [--system]
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [cmd, ...rest] = process.argv.slice(2);
  const i = rest.indexOf('--name');
  const name = i >= 0 ? rest[i + 1] : NAMES.service;
  const dry = rest.includes('--dry-run');
  let r;
  if (cmd === 'install') {
    // в терминале — с вопросами (учётная запись Windows, переустановка); без терминала — только с --system
    const { prompter } = await import('./prompt.mjs');
    const prompt = process.stdin.isTTY && !dry ? prompter() : null;
    try {
      r = await installService({ name, dry, prompt, allowSystem: rest.includes('--system') || dry });
    } finally {
      prompt?.close();
    }
  } else if (cmd === 'uninstall') r = await uninstallService({ name, dry });
  else if (cmd === 'restart') r = await restartService({ name });
  else if (cmd === 'stop') r = await stopServiceCommand({ name, dry });
  else if (cmd === 'status') {
    r = serviceStatus({ name });
    console.log(r.stdout || r.stderr);
    r = { ok: r.status === 0 };
  } else {
    console.log(tc('svc.usage'));
    r = { ok: false };
  }
  // без process.exit(): на Windows выход сразу после закрытия readline роняет Node — процесс завершится сам
  process.exitCode = r.ok ? 0 : 1;
}
