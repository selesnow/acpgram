// Команда acpgram app check: read-only проверка готовности проекта режима приложения.
// Ничего не меняет: не пишет файлы, не трогает git, .env и службы; не печатает секреты.
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseEnv } from 'node:util';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { getCliLang, tc } from './cli-i18n.mjs';
import { resolveHomeDir } from './app.mjs';
import { ENGINES } from './engines.mjs';
import { APP_CONFIG_PATH, loadAppConfig } from './app/config.mjs';
import { inspectAppHomeTemplate, APP_HOME_TEMPLATE } from './app/environment.mjs';
import { skillTargets } from './skills/install.mjs';
import { errorLine } from './app/errorText.mjs';
import { t } from './i18n.mjs';
import { expandPath, checkTarget, ownerStatus, welcomeFileState, helpFileState, inspectGit as inspectRepo } from './appProject.mjs';

const makeCheck = (id, status, code, vars = {}, details = undefined) => ({ id, status, code, vars, ...(details ? { details } : {}) });

/** Разбор аргументов app check (без i18n: возвращает ключ и подстановки). */
export function parseCheckArgs(argv) {
  const opts = { json: false, strict: false, help: false };
  let folder;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') {
      for (const rest of argv.slice(i + 1)) {
        if (folder !== undefined) return { ok: false, key: 'appCheck.err.extraArg', vars: { arg: rest } };
        folder = rest;
      }
      break;
    }
    if (a === '--json') { opts.json = true; continue; }
    if (a === '--strict') { opts.strict = true; continue; }
    if (a === '--help' || a === '-h') { opts.help = true; continue; }
    if (a.startsWith('-')) return { ok: false, key: 'appCheck.err.unknownFlag', vars: { flag: a } };
    if (folder !== undefined) return { ok: false, key: 'appCheck.err.extraArg', vars: { arg: a } };
    folder = a;
  }
  return { ok: true, opts, folder };
}

/** APP_PROJECT из .env экземпляра (или из окружения, если в .env его нет). */
export function readAppProject(env = process.env, envPath) {
  let fromFile;
  try {
    if (existsSync(envPath)) fromFile = parseEnv(readFileSync(envPath, 'utf8')).APP_PROJECT;
  } catch {
    fromFile = undefined;
  }
  const raw = fromFile !== undefined ? fromFile : env.APP_PROJECT;
  const value = String(raw ?? '').trim();
  return value || null;
}

function agentsCheck(target) {
  try {
    if (lstatSync(join(target, 'AGENTS.md')).isFile()) return makeCheck('agents', 'ok', 'agents.ok');
  } catch {
    /* нет файла */
  }
  return makeCheck('agents', 'warn', 'agents.missing');
}

function configCheck(target, engineIds, lang) {
  const file = join(target, APP_CONFIG_PATH);
  if (!existsSync(file)) return { check: makeCheck('config', 'fail', 'config.missing'), config: null };
  const loaded = loadAppConfig(target, { engineIds });
  if (!loaded.ok) {
    const details = loaded.errors.map((e) => errorLine(e, t, lang));
    return { check: makeCheck('config', 'fail', 'config.invalid', { count: loaded.errors.length }, details), config: null };
  }
  const check = makeCheck('config', 'ok', 'config.ok', { name: loaded.config.name, engine: loaded.config.engines.default });
  return { check, config: loaded.config };
}

function welcomeCheck(target, config) {
  const state = welcomeFileState(target, config.welcome);
  const file = config.welcome;
  if (state.state === 'skip') return makeCheck('welcome', 'skip', 'welcome.skip');
  if (state.state === 'ok') return makeCheck('welcome', 'ok', 'welcome.ok', { kb: (state.size / 1024).toFixed(1) });
  if (state.state === 'notFile') return makeCheck('welcome', 'warn', 'welcome.notFile', { file });
  if (state.state === 'big') return makeCheck('welcome', 'warn', 'welcome.big', { file });
  return makeCheck('welcome', 'warn', 'welcome.missing', { file });
}

function helpCheck(target, config) {
  const state = helpFileState(target, config.help);
  const file = config.help;
  if (state.state === 'skip') return makeCheck('help', 'skip', 'help.skip');
  if (state.state === 'ok') return makeCheck('help', 'ok', 'help.ok', { kb: (state.size / 1024).toFixed(1) });
  if (state.state === 'notFile') return makeCheck('help', 'warn', 'help.notFile', { file });
  if (state.state === 'big') return makeCheck('help', 'warn', 'help.big', { file });
  return makeCheck('help', 'warn', 'help.missing', { file });
}

function writableCheck(target, config) {
  const writable = config.writable;
  if (!writable.length) return makeCheck('writable', 'skip', 'writable.none');
  const ok = [];
  const missing = [];
  const bad = [];
  for (const folder of writable) {
    const full = join(target, ...folder.replace(/\/+$/, '').split('/'));
    try {
      const info = lstatSync(full);
      if (info.isSymbolicLink() || !info.isDirectory()) bad.push(folder);
      else ok.push(folder);
    } catch (e) {
      if (e.code === 'ENOENT') missing.push(folder);
      else bad.push(folder);
    }
  }
  if (bad.length) return makeCheck('writable', 'fail', 'writable.bad', { list: bad.join(', ') }, bad);
  if (missing.length) return makeCheck('writable', 'warn', 'writable.missing', { list: missing.join(', ') }, missing);
  return makeCheck('writable', 'ok', 'writable.ok', { list: ok.join(', ') });
}

const PARENT_PROMPTS = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', 'QWEN.md'];

function parentPrompts(project, parentRoot = null) {
  const found = [];
  if (parentRoot && project === parentRoot) return found;
  let cur = dirname(project);
  if (cur === project) return found;
  for (;;) {
    for (const name of PARENT_PROMPTS) {
      const file = join(cur, name);
      try {
        const info = lstatSync(file);
        if (info.isFile() || info.isSymbolicLink()) found.push(file);
      } catch {
        /* файла нет */
      }
    }
    if (parentRoot && cur === parentRoot) break;
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return found;
}

/** Системные (управляемые) конфиги движков, которые изоляция каталогов пользователя не отключает. */
function systemManagedConfigs(platform = process.platform, env = process.env) {
  const paths = [];
  if (platform === 'win32') {
    paths.push(join(env.ProgramData || 'C:\\ProgramData', 'ClaudeCode', 'managed-settings.json'));
  } else if (platform === 'darwin') {
    paths.push('/Library/Application Support/ClaudeCode/managed-settings.json');
  } else {
    paths.push('/etc/claude-code/managed-settings.json', '/etc/codex/config.toml');
  }
  return paths.filter((p) => {
    try {
      return existsSync(p);
    } catch {
      return false;
    }
  });
}

function isolationCheck(project, config, platform, parentRoot = null) {
  if (!config) return makeCheck('isolation', 'skip', 'isolation.skipConfig');
  if (config.isolated === false) return makeCheck('isolation', 'warn', 'isolation.off');
  const found = [...parentPrompts(project, parentRoot), ...systemManagedConfigs(platform)];
  if (found.length) return makeCheck('isolation', 'warn', 'isolation.external', { count: found.length }, found);
  return makeCheck('isolation', 'ok', 'isolation.ok');
}

function appHomeCheck(project) {
  const info = inspectAppHomeTemplate(project);
  if (info.state === 'none') return makeCheck('home', 'skip', 'home.skip');
  if (info.state === 'bad') return makeCheck('home', 'warn', 'home.bad', { path: APP_HOME_TEMPLATE });
  if (info.issues.length) {
    return makeCheck('home', 'warn', 'home.issues', { count: info.issues.length }, info.issues.map((i) => `${i.rel || APP_HOME_TEMPLATE}: ${i.code}`));
  }
  return makeCheck('home', 'ok', 'home.ok', { count: info.files.length });
}

/** Навык разработчика внутри приложения: пользователи приложения увидели бы его. */
function devSkillCheck(project) {
  const inside = (root) => skillTargets(Object.values(ENGINES), { scope: 'project', project: root }).some(({ dir }) => existsSync(join(dir, 'SKILL.md')));
  const found = [project, join(project, APP_HOME_TEMPLATE)].find(inside);
  return found ? makeCheck('devskill', 'warn', 'devskill', { path: found }) : null;
}

function gitCheck(target, { spawn = spawnSync, platform = process.platform } = {}) {
  const opts = { encoding: 'utf8', windowsHide: true, timeout: 15_000 };
  const info = inspectRepo(target, { spawn, platform });
  if (info.state === 'none') return makeCheck('git', 'warn', 'git.none');
  if (info.state === 'parent') return makeCheck('git', 'warn', 'git.parent', { root: info.root }, [info.root]);
  if (info.state === 'gitMissing') return makeCheck('git', 'warn', 'git.unavailable');
  if (!info.hasCommits) return makeCheck('git', 'warn', 'git.noCommits');
  let dotGitIsFile = false;
  try {
    dotGitIsFile = lstatSync(join(target, '.git')).isFile();
  } catch {
    /* не удалось прочитать .git */
  }
  if (dotGitIsFile) return makeCheck('git', 'warn', 'git.worktree');
  const rev = spawn('git', ['-C', target, 'rev-parse', '--short', 'HEAD'], opts);
  const head = rev?.status === 0 ? String(rev.stdout ?? '').trim() || '?' : '?';
  const status = spawn('git', ['-C', target, 'status', '--porcelain', '--untracked-files=no'], opts);
  if (status?.status === 0 && String(status.stdout ?? '').trim()) return makeCheck('git', 'warn', 'git.dirty', { head });
  return makeCheck('git', 'ok', 'git.ok', { head });
}

function lockCheck(target, { homeDir, now = Date.now(), isAlive } = {}) {
  const info = ownerStatus(target, { homeDir, now, isAlive });
  const instance = info.owner?.instance || 'default';
  if (info.state === 'free') return makeCheck('lock', 'ok', 'lock.free');
  if (info.state === 'own') return makeCheck('lock', 'ok', 'lock.own');
  if (info.state === 'other') return makeCheck('lock', 'fail', 'lock.other', { instance });
  if (info.state === 'stale') return makeCheck('lock', 'warn', 'lock.stale', { instance });
  return makeCheck('lock', 'warn', 'lock.dead', { instance });
}

/** Собирает все проверки проекта и нормализованный конфиг (если он валиден). */
export function collectProjectChecks(project, { engineIds, homeDir, lang = 'en', now = Date.now(), spawn = spawnSync, platform = process.platform, isAlive, parentRoot = null } = {}) {
  if (!existsSync(project)) return { checks: [makeCheck('path', 'fail', 'path.notFound')], config: null };
  const checks = [agentsCheck(project)];
  const cfg = configCheck(project, engineIds, lang);
  checks.push(cfg.check);
  if (cfg.config) {
    checks.push(welcomeCheck(project, cfg.config));
    checks.push(helpCheck(project, cfg.config));
    checks.push(writableCheck(project, cfg.config));
  } else {
    checks.push(makeCheck('welcome', 'skip', 'welcome.skipConfig'));
    checks.push(makeCheck('help', 'skip', 'help.skipConfig'));
    checks.push(makeCheck('writable', 'skip', 'writable.skipConfig'));
  }
  checks.push(isolationCheck(project, cfg.config, platform, parentRoot));
  checks.push(appHomeCheck(project));
  const devSkill = devSkillCheck(project);
  if (devSkill) checks.push(devSkill);
  checks.push(gitCheck(project, { spawn, platform }));
  checks.push(lockCheck(project, { homeDir, now, isAlive }));
  return { checks, config: cfg.config };
}

/** Полный отчёт check: код ok учитывает fail и (в strict) warn. */
export function checkProject(project, options = {}) {
  const strict = Boolean(options.strict);
  const { checks, config } = collectProjectChecks(project, options);
  const summary = { ok: 0, warn: 0, fail: 0, skip: 0 };
  for (const check of checks) summary[check.status] += 1;
  const ok = summary.fail === 0 && (!strict || summary.warn === 0);
  const publicConfig = config ? { name: config.name, engine: config.engines.default, welcome: config.welcome, help: config.help } : null;
  return { ok, strict, project, config: publicConfig, checks, summary };
}

/** JSON-представление отчёта: стабильные поля, без внутренних vars и секретов. */
export function toJsonReport(result) {
  return {
    ok: result.ok,
    strict: result.strict,
    project: result.project,
    config: result.config,
    checks: result.checks.map((check) => ({
      id: check.id,
      status: check.status,
      code: check.code,
      ...(check.details ? { details: check.details } : {}),
    })),
    summary: result.summary,
  };
}

const statusIcon = (status) => (status === 'ok' ? '✅' : status === 'warn' ? '⚠️' : status === 'fail' ? '❌' : '➖');

/** Строки отчёта check для терминала; onlyProblems — только предупреждения и ошибки (без итога). */
export function formatCheckLines(result, { lang = getCliLang(), onlyProblems = false } = {}) {
  const lines = [];
  for (const check of result.checks) {
    if (onlyProblems && check.status !== 'warn' && check.status !== 'fail') continue;
    lines.push(`${statusIcon(check.status)} ${tc(`appCheck.msg.${check.code}`, check.vars, lang)}`);
    if (Array.isArray(check.details) && ['config.invalid', 'isolation.external', 'home.issues'].includes(check.code)) {
      for (const line of check.details) lines.push(`    ${line}`);
    }
  }
  if (!onlyProblems) lines.push(tc('appCheck.summary', result.summary, lang));
  return lines;
}

/**
 * Запуск команды. Возвращает код выхода: 0 — без ошибок (и без предупреждений в --strict), 1 — есть fail/warn в strict, 2 — аргументы/путь/нет APP_PROJECT.
 */
export async function runAppCheck(argv = process.argv.slice(2), options = {}) {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const cwd = options.cwd ?? process.cwd();
  const homeDir = options.homeDir ?? resolveHomeDir(env);
  const engineIds = options.engineIds ?? Object.keys(ENGINES);
  const lang = getCliLang();
  const out = options.log ?? console.log;
  const errOut = options.error ?? console.error;
  const parsed = parseCheckArgs(argv);
  if (!parsed.ok) {
    errOut(tc(parsed.key, parsed.vars));
    return 2;
  }
  if (parsed.opts.help) {
    out(tc('appCheck.usage'));
    return 0;
  }
  try {
    let input = parsed.folder;
    if (input === undefined) {
      input = readAppProject(env, join(homeDir, '.env'));
      if (!input) {
        errOut(tc('appCheck.err.noProject'));
        return 2;
      }
    }
    const project = expandPath(input, { cwd });
    const safe = checkTarget(project, { platform, env, homeDir, requireWrite: false });
    if (!safe.ok) {
      errOut(tc(`appCheck.err.${safe.code}`, { path: safe.path }));
      return 2;
    }
    const result = checkProject(project, {
      strict: parsed.opts.strict,
      engineIds,
      homeDir,
      lang,
      now: options.now,
      spawn: options.spawn ?? spawnSync,
      platform,
      isAlive: options.isAlive,
      parentRoot: options.parentRoot ?? null,
    });
    if (parsed.opts.json) {
      out(JSON.stringify(toJsonReport(result), null, 2));
    } else {
      out(tc('appCheck.title', { path: result.project }, lang));
      for (const line of formatCheckLines(result, { lang })) out(line);
      if (result.strict && result.summary.fail === 0 && result.summary.warn > 0) out(tc('appCheck.strictNote', {}, lang));
    }
    return result.ok ? 0 : 1;
  } catch (e) {
    errOut(tc('appCheck.err.failed', { msg: e.message }));
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const code = await runAppCheck(process.argv.slice(2));
  process.exitCode = code;
}
