// @ts-check
// Команды git, которые бот выполняет сам (/git): клонирование, состояние, получение и отправка изменений, коммит.
// Git — системная программа, не зависимость бота: нет её на сервере — раздел /git не показывается.
//
// Безопасность. Репозиторий лежит в папке, куда пишет агент, а настройки и хуки репозитория умеют запускать программы.
// Поэтому: хуки отключены, общий и системный конфиги не читаются (где это возможно), вход передаётся только через
// окружение процесса, а при включённой песочнице (AGENT_SANDBOX) git запускается в песочнице того же сотрудника.
import { spawn } from 'node:child_process';
import { devNull } from 'node:os';
import { join } from 'node:path';
import { checkCommand, killTree } from './acp.mjs';
import { AgentFileError, updateNoFollow } from './agentFiles.mjs';
import { agentEnv } from './engines.mjs';
import { isSecretName } from './files.mjs';
import { resolveProgram } from './winsvc.mjs';

const IS_WIN = process.platform === 'win32';

/** Команда git: из GIT_COMMAND или из PATH. */
export const gitCommand = (env = process.env) => env.GIT_COMMAND?.trim() || 'git';

let available = false;
/** Проверка при старте: есть ли git на сервере. */
export async function checkGit() {
  const r = await checkCommand(gitCommand(), ['--version'], 20_000);
  available = r.ok;
  return r;
}
/** Доступен ли git (по проверке при старте). */
export const gitAvailable = () => available;
/** Для тестов и повторной проверки. */
export const setGitAvailable = (on) => {
  available = Boolean(on);
};

/**
 * Настройки git через окружение (GIT_CONFIG_COUNT / KEY_n / VALUE_n): действуют как «-c ключ=значение», но не видны
 * в списке процессов. Добавляются к уже заданным в env.
 * @param {[string, string][]} entries
 * @param {Record<string, string|undefined>} [env]
 * @returns {Record<string, string|undefined>}
 */
export function configEnv(entries, env = {}) {
  const out = { ...env };
  let n = Number(out.GIT_CONFIG_COUNT) || 0;
  for (const [key, value] of entries) {
    out[`GIT_CONFIG_KEY_${n}`] = key;
    out[`GIT_CONFIG_VALUE_${n}`] = value;
    n++;
  }
  out.GIT_CONFIG_COUNT = String(n);
  return out;
}

/** Настройки безопасного запуска: без хуков, без наблюдателя файлов, без помощников входа и внешних транспортов. */
const SAFE_CONFIG = [
  ['core.hooksPath', devNull],
  ['core.fsmonitor', 'false'],
  ['credential.helper', ''],
  ['protocol.allow', 'never'],
  ['protocol.https.allow', 'always'],
  ['protocol.ext.allow', 'never'],
  ['safe.bareRepository', 'explicit'],
  ['advice.detachedHead', 'false'],
  ['core.quotePath', 'false'], // имена файлов не латиницей — как есть, а не восьмеричными кодами
];

/**
 * Окружение процесса git, который запускает бот: без токена бота и ключей API, без вопросов в терминале, с безопасными
 * настройками; identity — автор коммитов {name, email}; auth — настройки входа (gitHosts.authConfig).
 * На Linux и macOS общий и системный конфиги не читаются: в песочнице общий конфиг лежит в папке, куда пишет агент.
 */
export function gitEnv({ identity = null, auth = [], base = process.env } = {}) {
  const env = { ...agentEnv({ apiKeys: [] }, base), GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', GIT_EDITOR: 'true', GIT_PAGER: 'cat', LC_ALL: 'C' };
  // Где это безопасно, общий и системный конфиги не читаем: в песочнице общий конфиг лежит в папке, куда пишет агент.
  // На Windows Git для Windows исторически хуже принимает NUL в GIT_CONFIG_GLOBAL, поэтому по умолчанию оставляем
  // поведение как есть; GIT_ISOLATE_GLOBAL=1 включает изоляцию и на Windows (для серверов с локальным конфигом агента).
  if (!IS_WIN || base.GIT_ISOLATE_GLOBAL === '1') Object.assign(env, { GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1' });
  if (identity?.name && identity?.email) {
    Object.assign(env, { GIT_AUTHOR_NAME: identity.name, GIT_AUTHOR_EMAIL: identity.email, GIT_COMMITTER_NAME: identity.name, GIT_COMMITTER_EMAIL: identity.email });
  }
  return configEnv([...SAFE_CONFIG, ...auth], env);
}

/** Команда git завершилась с ошибкой: code — код выхода, stderr — её вывод (без секретов). */
export class GitError extends Error {
  constructor(message, { code = null, stderr = '', timeout = false, i18n = null } = {}) {
    super(message);
    this.code = code;
    this.stderr = stderr;
    this.timeout = timeout;
    this.i18n = i18n;
  }
}

export class GitConfigError extends GitError {
  constructor(keys) {
    super(`небезопасные настройки репозитория: ${keys.join(', ')}`);
    this.keys = keys;
  }
}

/**
 * Запускает git. Без оболочки: аргументы (описание коммита, имена файлов) передаются как есть.
 * @param {string[]} args
 * @param {{cwd?: string, env?: object, wrap?: {command: string, args: string[], env: Function}|null, timeoutMs?: number, hide?: string[], okCodes?: number[], maxOut?: number}} [o]
 *   wrap — песочница (sandbox.agentSandbox с командой git); hide — строки, которые нужно вычистить из вывода (токены)
 * @returns {Promise<string>} stdout
 */
export function runGit(args, { cwd, env = gitEnv(), wrap = null, timeoutMs = 120_000, hide = [], okCodes = [0], maxOut = 4 * 1024 * 1024 } = {}) {
  // okCodes — коды выхода, которые не считаются ошибкой (git diff --no-index возвращает 1, когда различия есть);
  // maxOut — сколько символов вывода хранить (остальное отбрасывается: большой diff целиком не нужен)
  // полный путь по PATH: рабочая папка git — проект, и Windows иначе запустила бы `git.exe`, лежащий в нём
  const command = wrap ? wrap.command : resolveProgram(gitCommand(), { env });
  const argv = wrap ? [...wrap.args, ...args] : args;
  const clean = (s) => hide.filter(Boolean).reduce((acc, h) => acc.replaceAll(h, '***'), s);
  return new Promise((resolve, reject) => {
    let proc;
    try {
      proc = spawn(command, argv, { cwd, env: wrap ? wrap.env(env) : env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: !IS_WIN });
    } catch (e) {
      return reject(new GitError(e.message));
    }
    let out = '';
    let err = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(proc, 1000);
    }, timeoutMs);
    // кодировка задаётся потоку: иначе символ не из латиницы, попавший на границу порций, превращается в мусор
    proc.stdout.setEncoding('utf8');
    proc.stderr.setEncoding('utf8');
    proc.stdout.on('data', (d) => {
      if (out.length < maxOut) out += d;
    });
    proc.stderr.on('data', (d) => {
      if (err.length < 64 * 1024) err += d;
    });
    proc.on('error', (e) => {
      clearTimeout(timer);
      reject(new GitError(e.message));
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        const sec = Math.round(timeoutMs / 1000);
        return reject(new GitError(`git ${args[0]}: нет ответа за ${sec} с`, { timeout: true, i18n: { key: 'err.gitTimeout', vars: { cmd: args[0] ?? '', sec } } }));
      }
      if (!okCodes.includes(code)) {
        const stderr = clean(err.trim());
        // подсказки git («hint: …») пользователю не нужны — в сообщение идут последние содержательные строки
        const lines = stderr.split(/\r?\n/).filter((l) => l.trim() && !/^hint:/i.test(l));
        return reject(new GitError(lines.slice(-3).join(' | ') || `git ${args[0]}: код ${code}`, { code, stderr, i18n: { key: 'err.gitExit', vars: { cmd: args[0] ?? '', code } } }));
      }
      resolve(clean(out));
    });
  });
}

// Ключи, которые заставляют git (или git-lfs) запустить программу из настроек репозитория либо подменить сервер/сертификат,
// пока в окружении программы лежит токен входа. Значения в сообщение об ошибке не попадают.
const DENIED_KEYS = new Set(['core.sshcommand', 'core.askpass', 'gpg.program', 'gpg.ssh.program', 'gpg.x509.program', 'gpg.openpgp.program', 'gpg.ssh.defaultkeycommand', 'core.alternaterefscommand', 'diff.external', 'lfs.standalonetransferagent']);
// программа git-lfs, которую пишет сам «git lfs install»: любое другое значение — чужая команда
const LFS_PROGRAM = /^git-lfs(?:\.exe)?\s/i;

const DENIED_CONFIG = (key, value = '') =>
  DENIED_KEYS.has(key) ||
  key === 'include.path' ||
  /^includeif\..*\.path$/.test(key) ||
  /^remote\..+\.(uploadpack|receivepack)$/.test(key) ||
  /^diff\..+\.(textconv|command)$/.test(key) ||
  /^merge\..+\.driver$/.test(key) ||
  (/^submodule\..+\.update$/.test(key) && String(value).trim().startsWith('!')) ||
  /^lfs\.customtransfer\./.test(key) ||
  /^http(\..+)?\.(sslcainfo|sslcapath|curloptresolve)$/.test(key) ||
  (/^filter\./.test(key) && (!key.startsWith('filter.lfs.') || (/^filter\.lfs\.(clean|smudge|process)$/.test(key) && !LFS_PROGRAM.test(String(value).trim()))));

const isFalse = (value) => /^(false|no|off|0)$/i.test(String(value).trim());

/**
 * Булево значение настройки по правилам git (git_parse_maybe_bool): ключ без значения и true/yes/on — истина, пустое
 * значение и false/no/off — ложь, число (десятичное, восьмеричное, 0x…, с суффиксом k/m/g) — «не ноль». null — git значение не понимает.
 */
export function parseGitBool(value, bare = false) {
  if (bare) return true;
  const v = String(value).trim().toLowerCase();
  if (v === '') return false;
  if (/^(true|yes|on)$/.test(v)) return true;
  if (/^(false|no|off)$/.test(v)) return false;
  if (/^[-+]?(0x0+|0+)[kmg]?$/.test(v)) return false;
  if (/^[-+]?([1-9]\d*|0x[0-9a-f]*[1-9a-f][0-9a-f]*|0[0-7]*[1-7][0-7]*)[kmg]?$/.test(v)) return true;
  return null;
}

/** Записи вывода `git config --list -z`: ключ (в нижнем регистре), значение и признак «ключ без значения». */
function configRecords(text) {
  return text.split('\0').filter(Boolean).map((rec) => {
    const cut = rec.indexOf('\n');
    return { key: (cut < 0 ? rec : rec.slice(0, cut)).toLowerCase(), value: cut < 0 ? '' : rec.slice(cut + 1), bare: cut < 0 };
  });
}

/**
 * Проверяет настройки репозитория перед сетевой командой или записью. Читаются обе области, которые git применяет к
 * репозиторию: общий .git/config (--local) и config.worktree (--worktree: при extensions.worktreeConfig=true лежит
 * отдельно, а «--local --list» его не показывает). Общий и системный конфиги не смотрим: ими владеет администратор сервера.
 */
export async function assertPlainConfig(cwd, opts = {}) {
  // Значение, которое git не может разобрать (например, extensions.worktreeConfig = abc), он отвергает сам, при любой команде:
  // вместо сырого «fatal: bad boolean config value» сообщаем о небезопасной настройке, имя ключа — из сообщения git.
  const listed = await runGit(['config', '--local', '--list', '-z'], { cwd, ...opts }).catch((e) => {
    const bad = e instanceof GitError ? /bad (?:boolean|numeric) config value '[^']*' for '([^']+)'/i.exec(e.message) : null;
    throw bad ? new GitConfigError([bad[1].toLowerCase()]) : e;
  });
  const records = configRecords(listed);
  // Отдельный config.worktree git применяет только при extensions.worktreeConfig. Значение разбираем так же, как git
  // (parseGitBool: при повторах действует последний ключ), а не «true или нет»: иначе «2» git посчитает включённым, а мы
  // пропустим опасные настройки. Отдельный процесс git для этого не нужен — запись уже есть в списке. Значение, которое
  // git не понимает, считаем небезопасным: что именно применит git, неизвестно. Без расширения читать --worktree нечего,
  // а у репозитория с несколькими рабочими копиями git даже отказывается его читать. Ошибки чтения пробрасываем:
  // настоящую проблему с конфигом прятать нельзя.
  const ext = records.filter((r) => r.key === 'extensions.worktreeconfig').at(-1);
  const enabled = ext ? parseGitBool(ext.value, ext.bare) : false;
  if (enabled === null) throw new GitConfigError(['extensions.worktreeconfig']);
  if (enabled) records.push(...configRecords(await runGit(['config', '--worktree', '--list', '-z'], { cwd, ...opts })));
  const bad = [];
  for (const { key, value } of records) {
    if (DENIED_CONFIG(key, value) || (/^http(\..+)?\.sslverify$/.test(key) && isFalse(value))) bad.push(key);
  }
  if (bad.length) throw new GitConfigError([...new Set(bad)]);
}

/**
 * Разбор `git status --porcelain=v2 --branch`.
 * @returns {{branch: string|null, upstream: string|null, ahead: number, behind: number, changed: number}}
 */
export function parseStatus(text) {
  const st = { branch: null, upstream: null, ahead: 0, behind: 0, changed: 0 };
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (line.startsWith('# branch.head ')) st.branch = line.slice(14) === '(detached)' ? null : line.slice(14);
    else if (line.startsWith('# branch.upstream ')) st.upstream = line.slice(18);
    else if (line.startsWith('# branch.ab ')) {
      const m = /\+(\d+) -(\d+)/.exec(line);
      if (m) [st.ahead, st.behind] = [Number(m[1]), Number(m[2])];
    } else if (line && !line.startsWith('#')) st.changed++;
  }
  return st;
}

/**
 * Состояние репозитория в папке cwd или null, если это не репозиторий git.
 * @returns {Promise<null | {top: string, remote: string|null, branch: string|null, upstream: string|null, ahead: number, behind: number, changed: number}>}
 */
export async function repoState(cwd, opts = {}) {
  let top;
  try {
    top = (await runGit(['rev-parse', '--show-toplevel'], { cwd, ...opts })).trim();
  } catch (e) {
    if (e?.timeout) throw e; // git не ответил — это сбой, а не «папка не репозиторий»
    return null;
  }
  // адрес как записан в настройках репозитория (без подстановок url.*.insteadOf): по нему определяется сервис
  const remote = await runGit(['config', '--get', 'remote.origin.url'], { cwd, ...opts }).then((s) => s.trim() || null, () => null);
  const status = parseStatus(await runGit(['status', '--porcelain=v2', '--branch'], { cwd, ...opts }));
  return { top, remote, ...status };
}

/** Клонирует репозиторий url в папку dest (её ещё нет), запускается из её родительской папки cwd. Подмодули не тянутся. */
export async function cloneRepo(url, dest, { cwd, ...opts }) {
  await runGit(['clone', '--no-recurse-submodules', '--', url, dest], { cwd, timeoutMs: 10 * 60_000, ...opts });
  await assertPlainConfig(join(cwd, dest), opts);
}

const fetchRaw = (cwd, opts) => runGit(['fetch', '--prune', 'origin'], { cwd, timeoutMs: 60_000, ...opts });

/** Сверяется с сервером (git fetch): рабочие файлы не трогает, обновляет сведения о ветках сервера. */
export async function fetchRepo(cwd, opts = {}) {
  await assertPlainConfig(cwd, opts);
  return fetchRaw(cwd, opts);
}

/**
 * Получает изменения с сервера: fetch и перемотка вперёд, если это возможно без слияния.
 * @returns {Promise<'updated'|'uptodate'|'diverged'|'noupstream'>} diverged — истории разошлись, нужно слияние (его делает агент)
 */
export async function pullRepo(cwd, opts = {}) {
  await assertPlainConfig(cwd, opts);
  await fetchRaw(cwd, opts);
  const before = parseStatus(await runGit(['status', '--porcelain=v2', '--branch'], { cwd, ...opts }));
  if (!before.upstream) return 'noupstream';
  if (!before.behind) return 'uptodate';
  if (before.ahead) return 'diverged';
  await runGit(['merge', '--ff-only', '@{u}'], { cwd, ...opts });
  return 'updated';
}

/** Файлы с секретами среди коммитов, которые ещё не отправлены на сервер (по именам: .env, ключи, учётные данные). */
export async function unpushedSecrets(cwd, opts = {}) {
  const st = parseStatus(await runGit(['status', '--porcelain=v2', '--branch'], { cwd, ...opts }));
  const list = (args) => runGit(args, { cwd, ...opts }).then((s) => s.split(/\r?\n/).filter(Boolean));
  // без ветки на сервере (или если она уже удалена) сравнивать не с чем — смотрим все файлы текущего коммита
  const all = () => list(['ls-tree', '-r', '--name-only', 'HEAD']);
  let names;
  try {
    names = st.upstream ? await list(['diff', '--name-only', '--diff-filter=AM', '@{u}', 'HEAD']).catch(all) : await all();
  } catch (e) {
    // в репозитории ещё нет коммитов — проверять нечего; любой другой сбой git — это не «секретов нет»
    if (await runGit(['rev-parse', '--verify', '-q', 'HEAD'], { cwd, ...opts }).then(() => true, () => false)) throw e;
    names = [];
  }
  return names.filter((n) => isSecretName(`/${n}`));
}

/** Адрес без входа (https://user:токен@хост/…) и без хвоста «.git» и «/»: для сравнения и для показа в чате. */
export const maskUrl = (url) => String(url ?? '').trim().replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, '$1');
const sameUrl = (a, b) => maskUrl(a).replace(/\/+$/, '').replace(/\.git$/i, '').toLowerCase() === maskUrl(b).replace(/\/+$/, '').replace(/\.git$/i, '').toLowerCase();

/**
 * Куда на самом деле уйдёт «git push origin»: туда, откуда репозиторий получают, или на другой адрес — его задают
 * remote.origin.pushurl и url.<база>.pushInsteadOf (в настройках репозитория, где пишет и агент). Вход к серверу
 * подходит к любому репозиторию того же сервиса, поэтому отправка на другой адрес требует согласия пользователя.
 * Адрес в результате — без входа (maskUrl).
 * @returns {Promise<{fetchUrl: string, pushUrls: string[], other: string[]}>} other — адреса отправки, не совпадающие с адресом получения
 */
export async function pushTarget(cwd, opts = {}) {
  await assertPlainConfig(cwd, opts);
  const lines = (s) => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const [fetchUrl = ''] = lines(await runGit(['remote', 'get-url', 'origin'], { cwd, ...opts }));
  const pushUrls = lines(await runGit(['remote', 'get-url', '--push', '--all', 'origin'], { cwd, ...opts }));
  return { fetchUrl: maskUrl(fetchUrl), pushUrls: pushUrls.map(maskUrl), other: pushUrls.filter((u) => !sameUrl(u, fetchUrl)).map(maskUrl) };
}

/** Отправляет текущую ветку на сервер (и связывает её с веткой сервера). */
export async function pushRepo(cwd, opts = {}) {
  await assertPlainConfig(cwd, opts);
  return runGit(['push', '-u', 'origin', 'HEAD'], { cwd, ...opts });
}

/** Делит подготовленные файлы на секретные: новые (skipped, уйдут в .gitignore) и уже отслеживаемые (tracked). */
export function classifyStagedSecrets(staged) {
  const secrets = staged.filter((f) => f.status !== 'D' && isSecretName(`/${f.name}`));
  return {
    secrets,
    skipped: secrets.filter((f) => f.status === 'A').map((f) => f.name),
    tracked: secrets.filter((f) => f.status !== 'A').map((f) => f.name),
  };
}

/**
 * Коммитит все изменения, кроме файлов с секретами: их из коммита убирает, новые — дописывает в .gitignore.
 * @returns {Promise<{committed: boolean, skipped: string[], tracked: string[], ignoreWarning: boolean}>} committed —
 *   коммит создан (было что коммитить); skipped — новые файлы с секретами, внесённые в .gitignore; tracked — файлы
 *   с секретами, которые уже были в репозитории: их изменения в коммит не вошли; ignoreWarning — .gitignore
 *   подменён ссылкой или недоступен, правила туда не записаны
 */
export async function commitAll(cwd, message, opts = {}) {
  await assertPlainConfig(cwd, opts);
  await runGit(['add', '-A'], { cwd, ...opts });
  const staged = (await runGit(['diff', '--cached', '--name-status'], { cwd, ...opts }))
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => ({ status: l[0], name: l.split('\t').pop() }));
  const { secrets, skipped, tracked } = classifyStagedSecrets(staged);
  const ignored = [];
  let ignoreWarning = false;
  if (secrets.length) {
    await runGit(['reset', '-q', '--', ...secrets.map((f) => f.name)], { cwd, ...opts });
    if (skipped.length) {
      const top = (await runGit(['rev-parse', '--show-toplevel'], { cwd, ...opts })).trim();
      const file = join(top, '.gitignore');
      try {
        let lines = [];
        const changed = updateNoFollow(file, top, (have) => {
          lines = skipped.map((n) => `/${n}`).filter((l) => !have.split(/\r?\n/).includes(l));
          return lines.length ? `${have}${have && !have.endsWith('\n') ? '\n' : ''}${lines.join('\n')}\n` : have;
        });
        ignored.push(...lines.map((l) => l.slice(1)));
        if (changed) await runGit(['add', '--', '.gitignore'], { cwd: top, ...opts });
      } catch (e) {
        if (e instanceof AgentFileError && ['link', 'notfile', 'outside', 'changed'].includes(e.code)) {
          ignoreWarning = true;
          await runGit(['reset', '-q', '--', '.gitignore'], { cwd: top, ...opts });
        } else throw e;
      }
    }
  }
  const left = (await runGit(['diff', '--cached', '--name-only'], { cwd, ...opts })).trim();
  if (!left) return { committed: false, skipped: ignored, tracked, ignoreWarning };
  await runGit(['commit', '-q', '-m', message], { cwd, ...opts });
  return { committed: true, skipped: ignored, tracked, ignoreWarning };
}
