// Мастер настройки: npm run setup (и автоматически при первом npm start без .env).
// Токен (проверка getMe) → администратор (определяется по сообщению боту) → корень проектов → движки и ключи API →
// .env → база → тестовое сообщение администратору → по желанию регистрация службы.
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';
import { envValue } from './envFile.mjs';
import { APP, DATA_DIR, ENV_PATH, HOME_DIR, resolveHomeDir } from './app.mjs';
import { getCliLang, tc } from './cli-i18n.mjs';
import { protectWindowsPath } from './protect.mjs';
import { ENGINES, checkEngines } from './engines.mjs';
import { prompter } from './prompt.mjs';
import { findOnPath } from './winsvc.mjs';
import { instanceNames, normalizeInstance, suggestInstance } from './instance.mjs';
import { checkConflicts, homeKey, readRegistry, tokenHash, upsertInstance } from './instances.mjs';

export { envValue };
export { opencodeKeysToAsk } from './engines/helpers/opencode.mjs';

const IS_WIN = process.platform === 'win32';

// ---------- .env: чтение и запись ----------

/** Значения .env (как их прочтёт Node). */
export const readEnvFile = (path = ENV_PATH) => (existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {});

/** Порядок и комментарии (ключи словаря) основных переменных в .env, созданном мастером. */
const LAYOUT = [
  ['TELEGRAM_BOT_TOKEN', 'env.c.token'],
  ['ALLOWED_USER_ID', 'env.c.admin'],
  ['ACPGRAM_INSTANCE', 'env.c.instance'],
  ['PROJECTS_ROOT', 'env.c.root'],
  ['USER_WORKSPACES', 'env.c.workspaces'],
  ['AGENT_SANDBOX', 'env.c.sandbox'],
  ['GIT_AGENT_AUTH', 'env.c.gitAgentAuth'],
  ['DEFAULT_ENGINE', 'env.c.engine'],
  // команды движков — из реестра адаптеров, без отдельного списка
  ...Object.values(ENGINES).map((engine) => [engine.envVar, null]),
  ['GEMINI_API_KEY', 'env.c.keys'],
  ['ANTHROPIC_API_KEY', null],
  ['OPENAI_API_KEY', null],
  ['OPENROUTER_API_KEY', null],
  ['GROQ_API_KEY', null],
  ['DEEPSEEK_API_KEY', null],
  ['MISTRAL_API_KEY', null],
  ['XAI_API_KEY', null],
  ['COPILOT_GITHUB_TOKEN', null],
];

export function applySetupDefaults(env) {
  if (env.GIT_AGENT_AUTH == null || env.GIT_AGENT_AUTH === '') env.GIT_AGENT_AUTH = '1';
  return env;
}

/**
 * Текст .env: основные переменные по порядку с комментариями, затем остальные ранее заданные (не теряем ручные настройки).
 * Пустые значения не пишутся.
 */
export function serializeEnv(values, { date = new Date().toISOString().slice(0, 10), lang = getCliLang() } = {}) {
  const lines = [tc('env.header', { label: APP.label, date }, lang), ''];
  const known = new Set(LAYOUT.map(([k]) => k));
  const has = (k) => values[k] != null && String(values[k]) !== '';
  for (const [key, comment] of LAYOUT) {
    if (!has(key)) continue;
    if (comment) lines.push(`# ${tc(comment, {}, lang)}`);
    lines.push(`${key}=${envValue(values[key])}`);
  }
  const rest = Object.keys(values).filter((k) => !known.has(k) && has(k));
  if (rest.length) {
    lines.push('', `# ${tc('env.rest', {}, lang)}`);
    for (const k of rest) lines.push(`${k}=${envValue(values[k])}`);
  }
  return lines.join('\n') + '\n';
}

/** Где лежит копия прежнего .env: в data/ (не попадает в git и в образ Docker). */
const envBackupPath = (dataDir = DATA_DIR) => join(dataDir, '.env.bak');

/**
 * Пишет .env; прежний сохраняется в data/.env.bak. Оба файла — только для владельца (0600): mode в writeFileSync
 * действует лишь при создании файла, поэтому права выставляются явно (на Windows chmod ничего не меняет).
 */
export function writeEnvFile(values, path = ENV_PATH, backup = envBackupPath()) {
  const text = serializeEnv(values); // сначала проверяем, что всё записывается, — до изменения файлов
  mkdirSync(dirname(path), { recursive: true }); // при установке через npm каталога (~/.acpgram) ещё нет
  // без проверки existsSync перед копированием: между проверкой и копированием файл мог измениться (гонка);
  // если прежнего .env нет — copyFileSync сообщает ENOENT, и это не ошибка
  try {
    mkdirSync(dirname(backup), { recursive: true });
    copyFileSync(path, backup);
    chmodSync(backup, 0o600);
    protectWindowsPath(backup);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  writeFileSync(path, text, { encoding: 'utf8', mode: 0o600 });
  chmodSync(path, 0o600);
  protectWindowsPath(dirname(backup), { directory: true });
  protectWindowsPath(path);
}

// ---------- перенос из прежней установки (install.ps1 / install.sh) ----------

/** Где установщики с GitHub (install.ps1 / install.sh) хранят .env и data/ по умолчанию. */
export function legacyHomeDirs(env = process.env, platform = process.platform, home = homedir()) {
  if (platform === 'win32') return env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, 'acpgram')] : [];
  return [join(home, '.local', 'share', 'acpgram')];
}

/** Каталог прежней установки с .env (не текущий), или undefined. */
export function findLegacyHome({ current = HOME_DIR, dirs = legacyHomeDirs(), exists = existsSync } = {}) {
  return dirs.find((d) => resolve(d) !== resolve(current) && exists(join(d, '.env')));
}

/** Копирует базу бота (с WAL-файлами) из прежней установки, если в новом каталоге её ещё нет. Возвращает true, если скопировано. */
export function copyLegacyDb(legacyDir, dataDir = DATA_DIR) {
  const from = join(legacyDir, 'data', 'bot.db');
  if (!existsSync(from) || existsSync(join(dataDir, 'bot.db'))) return false;
  mkdirSync(dataDir, { recursive: true });
  for (const f of ['bot.db', 'bot.db-wal', 'bot.db-shm']) {
    if (existsSync(join(legacyDir, 'data', f))) copyFileSync(join(legacyDir, 'data', f), join(dataDir, f));
  }
  return true;
}

// ---------- Telegram ----------

async function api(token, method, body = {}) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw new Error(data.description || `HTTP ${res.status}`);
  return data.result;
}

/**
 * Движок, который мастер предлагает по умолчанию: уже выбранный (повторный запуск не меняет настройку), иначе первый
 * установленный по defaultOrder среди разрешённых (defaultAllowed), иначе первый установленный.
 * @param {string[]} available установленные движки
 * @param {string} [current] DEFAULT_ENGINE из .env
 */
export function suggestDefaultEngine(available, current) {
  if (current && available.includes(current)) return current;
  const engines = Object.values(ENGINES);
  const ordered = engines
    .filter((engine) => available.includes(engine.id) && engine.defaultAllowed !== false)
    .sort((a, b) => (a.defaultOrder ?? Number.MAX_SAFE_INTEGER) - (b.defaultOrder ?? Number.MAX_SAFE_INTEGER))
    .map((engine) => engine.id);
  return ordered[0] ?? available.find((id) => ENGINES[id]?.defaultAllowed !== false) ?? available[0] ?? null;
}

/** Автор первого личного сообщения боту (не бота) из списка обновлений, или null. */
export function pickAdmin(updates) {
  for (const u of updates ?? []) {
    const m = u?.message;
    if (m?.chat?.type === 'private' && m.from && !m.from.is_bot) return m.from;
  }
  return null;
}

/** Ждёт личное сообщение боту и возвращает его автора. */
async function waitForAdmin(token, timeoutMs = 180_000) {
  await api(token, 'deleteWebhook').catch(() => {});
  const old = await api(token, 'getUpdates', { offset: -1, timeout: 0 });
  let offset = old.length ? old[old.length - 1].update_id + 1 : 0;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const updates = await api(token, 'getUpdates', { offset, timeout: 20, allowed_updates: ['message'] });
    if (updates.length) offset = updates[updates.length - 1].update_id + 1;
    const from = pickAdmin(updates);
    if (from) {
      await api(token, 'getUpdates', { offset, timeout: 0 }).catch(() => {}); // подтверждаем полученное
      return from;
    }
  }
  return null;
}

// ---------- движки ----------

/** Полный путь к команде через PATH (where / command -v), или null. */
function resolveCommandPath(cmd) {
  if (isAbsolute(cmd)) return existsSync(cmd) ? cmd : null;
  // Windows: поиск по PATH средствами Node — `where` печатает пути в OEM-кодировке (cp866), и в профиле с кириллицей они портятся.
  // Для npm-пакетов нужен .cmd, а не одноимённый скрипт без расширения.
  if (IS_WIN) return findOnPath(cmd, { exists: existsSync });
  const r = spawnSync('sh', ['-c', `command -v "${cmd.replace(/"/g, '')}"`], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  return r.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? null;
}

/**
 * npm той же установки Node, что и мастер (у установщика может быть свой Node, которого нет в PATH): [команда, аргументы].
 * Если npm-cli.js рядом с node не найден — npm из PATH.
 */
export function npmCommand(execPath = process.execPath, platform = process.platform, exists = existsSync) {
  const dir = dirname(execPath);
  const cli = platform === 'win32' ? join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js') : join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
  return exists(cli) ? [execPath, [cli]] : [platform === 'win32' ? 'npm.cmd' : 'npm', []];
}

/** Папка, куда `npm i -g` кладёт команды: на Windows — сама папка prefix, иначе prefix/bin. */
export const globalBinDir = (prefix, platform = process.platform) => (platform === 'win32' ? prefix : join(prefix, 'bin'));

/** Запуск npm: свой npm-cli.js — через node без оболочки, npm из PATH — через оболочку (на Windows это .cmd). */
function runNpm(args, opts = {}) {
  const [cmd, base] = npmCommand();
  if (base.length) return spawnSync(cmd, [...base, ...args], opts);
  return spawnSync([cmd, ...args].join(' '), { ...opts, shell: true });
}

/**
 * Ставит движок, который объявил setup.install (сейчас так мастер предлагает OpenCode — он работает сразу,
 * без ключей, на бесплатных моделях). Возвращает полный путь к команде или null, если установить не удалось.
 */
function installEngine({ args, bin }) {
  const r = runNpm(args, { stdio: 'inherit' });
  if (r.status !== 0) return null;
  const prefix = runNpm(['prefix', '-g'], { encoding: 'utf8' }).stdout?.trim();
  const full = prefix ? join(globalBinDir(prefix), IS_WIN ? `${bin}.cmd` : bin) : null;
  return full && existsSync(full) ? full : resolveCommandPath(bin);
}

// ---------- диалог (prompt.mjs) ----------

const ok = (s) => console.log(`  ✅ ${s}`);
const warn = (s) => console.log(`  ⚠️  ${s}`);
const step = (n, s) => console.log(`\n[${n}] ${s}`);

export async function migrateLegacySetup(p, env) {
  // Прежняя установка через install.ps1 / install.sh хранит данные в другом каталоге — предлагаем перенести
  const legacy = existsSync(ENV_PATH) ? undefined : findLegacyHome();
  if (!legacy) return;
  console.log(tc('setup.legacyFound', { dir: legacy }));
  console.log(tc('setup.legacyNote'));
  if (await p.yes(tc('setup.legacyAsk'))) {
    Object.assign(env, readEnvFile(join(legacy, '.env')));
    ok(tc('setup.legacyRead', { path: join(legacy, '.env') }));
    try {
      if (copyLegacyDb(legacy)) ok(tc('setup.legacyDb', { dir: DATA_DIR }));
    } catch (e) {
      warn(tc('setup.legacyDbFail', { msg: e.message }));
    }
  }
}

export async function setupToken(p, env) {
  // 1. токен
  step(1, tc('setup.s1'));
  let me;
  for (;;) {
    const token = (await p.secret(env.TELEGRAM_BOT_TOKEN ? tc('setup.tokenKeep') : tc('setup.token'))) || env.TELEGRAM_BOT_TOKEN;
    if (!token) continue;
    try {
      const raw = await api(token, 'getMe');
      const username = raw.username || raw.active_usernames?.[0] || '';
      me = { ...raw, username };
      env.TELEGRAM_BOT_TOKEN = token;
      ok(tc('setup.botOk', { username, name: me.first_name }));
      break;
    } catch (e) {
      warn(tc('setup.tokenBad', { msg: e.message }));
    }
  }
  return me;
}

/** Рекомендуемые настройки бота через setMySettings (Bot API 10.5): темы с боковой панелью, без групп. */
export async function setupBotSettings(p, env, me) {
  const ready = Boolean(me?.has_topics_enabled && me?.has_topic_sidebar && me?.can_join_groups === false);
  if (ready) {
    ok(tc('setup.botSettingsAlready'));
    return false;
  }
  console.log(tc('setup.botSettingsNote'));
  if (!(await p.yes(tc('setup.botSettingsAsk'), true))) return false;
  try {
    await api(env.TELEGRAM_BOT_TOKEN, 'setMySettings', {
      has_topics_enabled: true,
      has_topic_sidebar: true,
      allows_users_to_create_topics: true,
      can_join_groups: false,
    });
    ok(tc('setup.botSettingsOk'));
    return true;
  } catch (e) {
    warn(tc('setup.botSettingsFail', { msg: e.message }));
    return false;
  }
}

/**
 * Папка данных — та, что была бы без ACPGRAM_HOME (папка установки или ~/.acpgram). Служба «acpgram», поставленная до
 * появления экземпляров, работает именно с ней: для такой папки служба — своя, а не чужая.
 */
const isDefaultHome = (home = HOME_DIR) => homeKey(home) === homeKey(resolveHomeDir({ ...process.env, ACPGRAM_HOME: '' }));

/** Занято ли имя службы экземпляра по умолчанию («acpgram») — служба другой установки. */
async function defaultServiceTaken() {
  const { serviceStateOf } = await import('./instanceCli.mjs');
  const state = serviceStateOf({ name: null, service: instanceNames(null).service });
  return state === 'running' || state === 'stopped';
}

/**
 * Имя экземпляра для нескольких ботов на одном сервере. Первый экземпляр (в реестре никого, служба acpgram свободна)
 * имя не получает — всё как раньше. Если в реестре есть другие экземпляры или служба acpgram уже занята, спрашиваем имя
 * (по умолчанию — из имени папки данных) и проверяем его на конфликты. Записывает ACPGRAM_INSTANCE в env.
 * @returns {Promise<string|null>} имя экземпляра или null — экземпляр по умолчанию
 */
export async function setupInstance(p, env, { home = HOME_DIR, registry = readRegistry(), serviceTaken = defaultServiceTaken, defaultHome = isDefaultHome(home) } = {}) {
  const key = homeKey(home);
  const own = registry.find((e) => homeKey(e.home) === key);
  const others = registry.filter((e) => homeKey(e.home) !== key);
  let name = null;
  try {
    name = normalizeInstance(env.ACPGRAM_INSTANCE);
  } catch {
    /* неверное имя в .env — спросим заново */
  }
  const hash = tokenHash(env.TELEGRAM_BOT_TOKEN);
  const conflict = (n) => checkConflicts({ name: n, home, registry, tokenHash: hash });
  if (name == null && own) name = own.name ?? null;
  const taken = name != null && !conflict(name).ok;
  // служба «acpgram» мешает только чужой папке: установка, обновлённая с версии без экземпляров (её ещё нет в реестре),
  // при повторном setup не должна получить имя и вторую службу с тем же токеном
  const needAsk = taken || (name == null && !own && (others.length > 0 || (!defaultHome && (await serviceTaken()))));
  if (needAsk) {
    console.log(tc('setup.instanceNote'));
    const used = new Set(others.map((e) => e.name));
    const suggested = suggestInstance(basename(resolve(home)));
    for (;;) {
      const def = suggested && !used.has(suggested) ? suggested : undefined;
      const answer = await p.ask(tc('setup.instanceAsk'), def);
      let picked;
      try {
        picked = normalizeInstance(answer || def);
      } catch {
        warn(tc('setup.instanceBad'));
        continue;
      }
      if (!picked) {
        warn(tc('setup.instanceBad'));
        continue;
      }
      const c = conflict(picked);
      if (!c.ok) {
        warn(tc(c.key, { name: picked, home: c.other?.home ?? '' }));
        continue;
      }
      name = picked;
      break;
    }
  }
  if (name) env.ACPGRAM_INSTANCE = name;
  else delete env.ACPGRAM_INSTANCE;
  const shared = conflict(name).warn;
  if (shared.length) warn(tc('setup.instanceTokenShared', { names: shared.map((w) => w.other.name ?? tc('inst.default')).join(', ') }));
  return name;
}

/** После записи .env: экземпляр попадает в реестр (имя, папка, служба, хеш токена). Ошибка реестра мастер не прерывает. */
export function registerSetupInstance(env, name, { home = HOME_DIR } = {}) {
  try {
    upsertInstance({ name, home, service: instanceNames(name).service, tokenHash: tokenHash(env.TELEGRAM_BOT_TOKEN) });
  } catch (e) {
    warn(tc('setup.registryFail', { msg: e.message }));
  }
}

export async function setupAdmin(p, env, me) {
  // 2. администратор
  step(2, tc('setup.s2'));
  let adminId = env.ALLOWED_USER_ID;
  if (adminId && (await p.yes(tc('setup.adminKeep', { id: adminId })))) ok(tc('setup.adminOk', { id: adminId }));
  else {
    adminId = null;
    console.log(tc('setup.adminWait', { username: me.username }));
    try {
      const from = await waitForAdmin(env.TELEGRAM_BOT_TOKEN);
      if (from && (await p.yes(tc('setup.adminIsYou', { who: from.username ? '@' + from.username : from.first_name, id: from.id })))) adminId = String(from.id);
    } catch (e) {
      warn(tc('setup.adminFetchFail', { msg: e.message, hint: /conflict/i.test(e.message) ? tc('setup.conflictHint') : '' }));
    }
    while (!/^\d+$/.test(adminId ?? '')) adminId = await p.ask(tc('setup.adminAskId'));
    env.ALLOWED_USER_ID = adminId;
    ok(tc('setup.adminOk', { id: adminId }));
  }
  return adminId;
}

export async function setupWorkspaces(p, env) {
  // личные пространства сотрудников — только внутри корня проектов
  if (env.PROJECTS_ROOT) {
    console.log(tc('setup.wsNote'));
    if (await p.yes(tc('setup.wsAsk'), env.USER_WORKSPACES === '1')) {
      env.USER_WORKSPACES = '1';
      ok(tc('setup.wsOn'));
    } else delete env.USER_WORKSPACES;
  } else delete env.USER_WORKSPACES;
}

export async function setupSandbox(p, env) {
  // песочница агентов сотрудников — только на Linux
  if (process.platform === 'linux') {
    const { findCommand, bwrapCommand } = await import('./sandbox.mjs');
    console.log(tc('setup.sbNote'));
    if (!findCommand(bwrapCommand(env))) {
      warn(tc('setup.sbMissing'));
      delete env.AGENT_SANDBOX;
    } else if (await p.yes(tc('setup.sbAsk'), env.AGENT_SANDBOX === 'bwrap')) {
      env.AGENT_SANDBOX = 'bwrap';
      ok(tc('setup.sbOn'));
    } else delete env.AGENT_SANDBOX;
  }
  if (env.AGENT_SANDBOX === 'bwrap' && env.PROJECTS_ROOT) {
    console.log(tc('setup.adminSbNote'));
    if (await p.yes(tc('setup.adminSbAsk'), env.ADMIN_SANDBOX === '1')) {
      env.ADMIN_SANDBOX = '1';
      ok(tc('setup.adminSbOn'));
    } else {
      delete env.ADMIN_SANDBOX;
      ok(tc('setup.adminSbOff'));
    }
  } else delete env.ADMIN_SANDBOX;
}

export async function setupRoot(p, env) {
  // 3. корень проектов
  step(3, tc('setup.s3'));
  console.log(tc('setup.rootNote1'));
  console.log(tc('setup.rootNote2'));
  for (;;) {
    const v = await p.ask(tc('setup.rootAsk'), env.PROJECTS_ROOT);
    if (!v || v === '-') {
      delete env.PROJECTS_ROOT;
      ok(tc('setup.rootNone'));
      break;
    }
    const { resolveRoot } = await import('./projects.mjs');
    try {
      env.PROJECTS_ROOT = resolveRoot(v);
      ok(tc('setup.rootOk', { root: env.PROJECTS_ROOT }));
      break;
    } catch (e) {
      warn(e.message);
    }
  }
  await setupWorkspaces(p, env);
  await setupSandbox(p, env);
}

export async function setupEngines(p, env) {
  // 4. движки
  step(4, tc('setup.s4'));
  const engines = Object.values(ENGINES);
  const found = {};
  for (const e of engines) {
    const cmd = env[e.envVar] || e.defaultCommand;
    const full = resolveCommandPath(cmd);
    if (full) found[e.id] = full;
  }
  const checks = await checkEngines(engines.filter((e) => found[e.id]).map((e) => ({ ...e, defaultCommand: found[e.id], envVar: '__SETUP_NONE__' })), 60_000);
  const available = [];
  for (const e of engines) {
    const c = checks.find((r) => r.engine.id === e.id);
    if (c?.ok || c?.timeout) {
      available.push(e.id);
      // полный путь: под службой PATH пользователя может быть недоступен
      env[e.envVar] = found[e.id];
      ok(tc('setup.engineOk', { label: e.label, version: c.version ?? '', path: found[e.id] }));
    } else if (c?.tooOld) {
      // запускается, но слишком старый (у Antigravity до 1.5 нет `agy acp`) — бот его не предложит
      env[e.envVar] = found[e.id];
      warn(tc('setup.engineOld', { label: e.label, error: c.errorI18n ? tc(c.errorI18n.key, c.errorI18n.vars) : c.error }));
    } else console.log(tc('setup.engineMissing', { label: e.label, install: e.installKey ? tc(e.installKey) : e.install }));
  }
  // ни одного движка: если адаптер объявил установку в один шаг — предлагаем её (OpenCode работает сразу, без ключей)
  const installer = engines.find((engine) => engine.setup?.install);
  if (!available.length && installer && (await p.yes(tc(installer.setup.install.offerKey)))) {
    const meta = installer.setup.install;
    console.log(tc(meta.installingKey));
    const full = installEngine(meta);
    const [c] = full ? await checkEngines([{ ...installer, defaultCommand: full, envVar: '__SETUP_NONE__' }], 60_000) : [];
    if (c?.ok || c?.timeout) {
      available.push(installer.id);
      env[meta.envVar] = full;
      ok(tc('setup.engineOk', { label: installer.label, version: c.version ?? '', path: full }));
    } else warn(tc(meta.failKey, { install: installer.installKey ? tc(installer.installKey) : installer.install }));
  }
  if (!available.length) warn(tc('setup.noEngine'));
  else {
    const def = suggestDefaultEngine(available, env.DEFAULT_ENGINE);
    let choice = available.length === 1 ? available[0] : await p.ask(tc('setup.engineAsk', { list: available.join(' / ') }), def);
    if (!available.includes(choice)) choice = def;
    env.DEFAULT_ENGINE = choice;
    ok(tc('setup.engineDefault', { label: ENGINES[choice].label }));
  }
  return available;
}

/** setup.keys — единый формат { name, label?, hintKey? }; пары [name, label] из старых адаптеров тоже понимаем. */
const normalizeSetupKeys = (keys) => (keys ?? [])
  .map((key) => (Array.isArray(key) ? { name: key[0], label: key[1] } : key))
  .filter((key) => key?.name);
const setupKeyHint = (key) => (key.hintKey ? tc(key.hintKey) : key.label ? ` — ${key.label}` : '');

export async function setupApiKeys(p, env, available) {
  // 5. ключи API — по метаданным адаптеров: обычные keys, особые сценарии configure, установка на лету — install
  step(5, tc('setup.s5'));
  const askedKeys = new Set();
  const askKey = async (name, hint) => {
    askedKeys.add(name);
    const v = await p.secret(`  ${name}${hint}${env[name] ? tc('setup.keySet') : process.env[name] ? tc('setup.keyEnv') : ''}`);
    if (v) env[name] = v;
    // Ключ есть только в переменных окружения пользователя: служба (Windows) их не видит, даже работая от этого
    // пользователя, — предлагаем сохранить в .env.
    else if (!env[name] && process.env[name] && (await p.yes(tc('setup.keySave', { name })))) env[name] = process.env[name];
  };
  for (const engine of Object.values(ENGINES)) {
    if (!available.includes(engine.id)) continue;
    const config = engine.setup;
    if (!config) continue;
    if (config.noteKey) console.log(tc(config.noteKey));
    if (config.configure) {
      await config.configure({ prompt: p, env, tc, askKey, askedKeys });
      continue;
    }
    const keys = normalizeSetupKeys(typeof config.keys === 'function' ? config.keys({ available, askedKeys }) : config.keys);
    if (!keys.length) continue;
    if (config.keysAskKey) {
      if (await p.yes(tc(config.keysAskKey), false)) {
        for (const key of keys) await askKey(key.name, setupKeyHint(key));
      } else {
        console.log(tc(config.keysLaterKey, { path: ENV_PATH, list: keys.map((key) => key.name).join(', ') }));
      }
    } else {
      for (const key of keys) await askKey(key.name, setupKeyHint(key));
    }
  }
}

/** Навык AcpGram для код-агентов (создание приложений): только по желанию, по умолчанию не ставится. */
export async function setupSkill(p, env, available) {
  if (!(await p.yes(tc('setup.skillAsk'), false))) return;
  try {
    const { runSkillCli } = await import('./skillCli.mjs');
    await runSkillCli(['install'], {
      env: { ...process.env, ...env },
      interactive: true,
      // диалог — тот же, что у мастера; закрывает его сам мастер
      makePrompter: () => ({ ...p, close() {} }),
      isInstalled: (engine) => available.includes(engine.id),
    });
  } catch (e) {
    warn(tc('skill.err.failed', { msg: e.message }));
  }
}

export async function saveEnvAndDb(env) {
  // 6. запись
  step(6, tc('setup.s6'));
  const hadEnv = existsSync(ENV_PATH);
  try {
    writeEnvFile(env);
  } catch (e) {
    warn(tc('setup.saveFail', { msg: e.message }));
    return false;
  }
  ok(tc('setup.envOk', { path: ENV_PATH, prev: hadEnv ? tc('setup.envPrev', { backup: envBackupPath() }) : '' }));
  mkdirSync(DATA_DIR, { recursive: true });
  const { openDb } = await import('./db.mjs');
  openDb(join(DATA_DIR, 'bot.db')).close();
  ok(tc('setup.dbOk'));
  return true;
}

export async function sendTestMessage(env, adminId) {
  try {
    await api(env.TELEGRAM_BOT_TOKEN, 'sendMessage', { chat_id: adminId, text: tc('setup.testText', { label: APP.label }) });
    ok(tc('setup.testOk'));
  } catch (e) {
    warn(tc('setup.testFail', { msg: e.message }));
  }
}

export async function startSetupService(p, fromStart, install = null, instance = null) {
  // 7. служба
  step(7, tc('setup.s7'));
  console.log(tc('setup.instanceSummary', { service: instanceNames(instance).service, home: HOME_DIR, log: join(HOME_DIR, 'data', 'service.log') }));
  if (await p.yes(tc('setup.serviceAsk'), !fromStart)) {
    const runInstall = install ?? (await import('./service.mjs')).installService;
    const r = await runInstall({ prompt: p, instance, home: HOME_DIR });
    if (r.ok) return { ok: true, service: true };
    warn(r.installed ? tc('setup.serviceStartFail') : tc('setup.serviceFail'));
  } else console.log(tc('setup.manual'));
  return { ok: true, service: false };
}

/**
 * Интерактивная настройка. Возвращает {ok, service}: ok — .env создан; service — бот зарегистрирован и запущен как служба.
 * @param {{fromStart?: boolean}} [o] fromStart — вызвана из npm start (после настройки бот запустится в этом окне)
 */
export async function runSetup({ fromStart = false } = {}) {
  const p = prompter();
  const env = applySetupDefaults({ ...readEnvFile() });
  try {
    console.log(tc('setup.title', { label: APP.label, hint: existsSync(ENV_PATH) ? tc('setup.titleHint') : '' }));
    if (fromStart) console.log(tc('setup.fromStart'));

    await migrateLegacySetup(p, env);
    const me = await setupToken(p, env);
    const instance = await setupInstance(p, env);
    await setupBotSettings(p, env, me);
    const adminId = await setupAdmin(p, env, me);
    await setupRoot(p, env);
    const available = await setupEngines(p, env);
    await setupApiKeys(p, env, available);
    if (!(await saveEnvAndDb(env))) return { ok: false, service: false };
    registerSetupInstance(env, instance);
    await sendTestMessage(env, adminId);
    await setupSkill(p, env, available);
    return await startSetupService(p, fromStart, null, instance);
  } finally {
    p.close();
  }
}

// запуск напрямую: node src/setup.mjs
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  // понятная ошибка вместо трассировки (например, ввод закрылся раньше времени)
  const r = await runSetup().catch((e) => (console.error(tc('main.setupFailed', { msg: e.message })), { ok: false }));
  // без process.exit(): на Windows выход сразу после закрытия readline роняет Node (UV_HANDLE_CLOSING) — даём завершиться самому
  process.exitCode = r.ok ? 0 : 1;
}
