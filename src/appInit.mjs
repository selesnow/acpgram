// Команда acpgram app init: идемпотентный скаффолдер проекта приложения (режим приложения AcpGram).
// Ничего не удаляет и не перезаписывает: только добавляет отсутствующие файлы и папки, проверяет app.json,
// по явному согласию инициализирует git и подсказывает следующие шаги. .env и экземпляры не трогает.
import { accessSync, constants, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, parse as parsePath, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { getCliLang, tc } from './cli-i18n.mjs';
import { resolveHomeDir } from './app.mjs';
import { ENGINES } from './engines.mjs';
import { prompter } from './prompt.mjs';
import { APP_CONFIG_PATH, validateAppConfig, loadAppConfig, realizePath } from './app/config.mjs';
import { errorLine } from './app/errorText.mjs';
import { t } from './i18n.mjs';
import { defaultIsAlive, OWNER_STALE_MS, readOwner } from './app/owner.mjs';
import { homeKey } from './instances.mjs';

export const SKELETON_MARKERS = Object.freeze(['.acpgram', 'AGENTS.md', 'welcome.md', '.mcp.json']);
export const GITIGNORE = '# AcpGram application project\n.env\n.Renviron\ndata/\noutbox/\nuploads/\n*.log\n';

const normKey = (p, platform = process.platform) => {
  const r = resolve(p);
  return platform === 'win32' ? r.toLowerCase() : r;
};

/** child лежит внутри parent (или совпадает с ним). */
const insideOrEqual = (parent, child, platform = process.platform) => {
  const rel = relative(normKey(parent, platform), normKey(child, platform));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

/** Раскрывает ~ и относительный путь от cwd; возвращает абсолютный путь. */
export function expandPath(input, { cwd = process.cwd(), home = homedir() } = {}) {
  const s = String(input ?? '').trim();
  if (!s) return resolve(cwd);
  if (s === '~') return resolve(home);
  if (s.startsWith('~/') || s.startsWith('~\\')) return resolve(home, s.slice(2));
  return resolve(cwd, s);
}

/** Корни системных папок, куда скаффолдер писать не должен. */
export function systemRoots(platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    return [env.SystemRoot || 'C:\\Windows', env.ProgramFiles || 'C:\\Program Files', env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', env.ProgramData || 'C:\\ProgramData'];
  }
  return ['/etc', '/usr', '/bin', '/sbin', '/lib', '/lib64', '/boot', '/dev', '/proc', '/sys', '/System', '/Applications'];
}

/**
 * Проверка пути до любых записей. Возвращает {ok:true, path} либо {ok:false, code, path}.
 * @returns {{ok: true, path: string} | {ok: false, code: string, path: string}}
 */
export function checkTarget(target, { platform = process.platform, env = process.env, homeDir = resolveHomeDir(env) } = {}) {
  const path = resolve(target);
  const realPath = realizePath(path);
  const realHome = realizePath(homeDir);
  const candidates = normKey(realPath, platform) === normKey(path, platform) ? [path] : [path, realPath];
  const homes = normKey(realHome, platform) === normKey(homeDir, platform) ? [homeDir] : [homeDir, realHome];
  for (const p of candidates) {
    if (normKey(p, platform) === parsePath(p).root.toLowerCase()) return { ok: false, code: 'root', path };
    for (const root of systemRoots(platform, env)) {
      if (insideOrEqual(root, p, platform)) return { ok: false, code: 'system', path };
    }
    for (const h of homes) {
      const dataDir = join(h, 'data');
      if (normKey(p, platform) === normKey(h, platform) || insideOrEqual(dataDir, p, platform) || insideOrEqual(p, h, platform) || insideOrEqual(p, dataDir, platform)) {
        return { ok: false, code: 'botData', path };
      }
    }
  }
  let exists = false;
  try {
    const info = lstatSync(path);
    exists = true;
    if (info.isSymbolicLink()) return { ok: false, code: 'link', path };
    if (!info.isDirectory()) return { ok: false, code: 'notDir', path };
  } catch (e) {
    if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') return { ok: false, code: 'notDir', path };
  }
  if (exists) {
    try {
      accessSync(path, constants.W_OK);
    } catch {
      return { ok: false, code: 'noAccess', path };
    }
    const cfgDir = join(path, '.acpgram');
    if (existsSync(cfgDir)) {
      try {
        const info = lstatSync(cfgDir);
        if (info.isSymbolicLink() || !info.isDirectory()) return { ok: false, code: 'notDir', path: cfgDir };
      } catch {
        return { ok: false, code: 'notDir', path: cfgDir };
      }
    }
    return { ok: true, path };
  }
  // папки ещё нет: проверяем ближайшего существующего предка
  let cur = dirname(path);
  while (!existsSync(cur) && dirname(cur) !== cur) cur = dirname(cur);
  try {
    const info = lstatSync(cur);
    if (!info.isDirectory()) return { ok: false, code: 'ancestorFile', path: cur };
    accessSync(cur, constants.W_OK);
  } catch (e) {
    return { ok: false, code: e.code === 'EACCES' || e.code === 'EPERM' ? 'noAccess' : 'notDir', path: cur };
  }
  return { ok: true, path };
}

/** Классификация папки: empty | skeleton | unrelated. */
export function classifyFolder(target) {
  if (!existsSync(target)) return { kind: 'empty', entries: [], markers: [], count: 0, sample: '' };
  const entries = readdirSync(target);
  const lower = new Set(SKELETON_MARKERS.map((m) => m.toLowerCase()));
  const markers = entries.filter((n) => lower.has(n.toLowerCase()));
  if (markers.length) return { kind: 'skeleton', entries, markers, count: entries.length, sample: entries.slice(0, 5).join(', ') };
  const kind = entries.length === 0 ? 'empty' : 'unrelated';
  return { kind, entries, markers, count: entries.length, sample: entries.slice(0, 5).join(', ') };
}

/** Список writable-папок из строки/массива; формат проверяется здесь, полная проверка — validateAppConfig. */
export function normalizeWritable(raw) {
  const defaults = ['work/', 'output/'];
  if (raw === undefined || raw === null) return { ok: true, value: defaults.slice() };
  const parts = Array.isArray(raw) ? raw : String(raw).split(/[,\n;]+/);
  const values = [];
  for (const item of parts.map((s) => String(s).trim()).filter(Boolean)) {
    const norm = item.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+/g, '/');
    if (!norm || norm.startsWith('/') || /^[a-z]:/i.test(norm) || norm === '.') return { ok: false, bad: item };
    const withSlash = norm.endsWith('/') ? norm : `${norm}/`;
    const segs = withSlash.split('/').filter(Boolean);
    if (!segs.length || segs.includes('..') || segs[0].toLowerCase() === '.git' || segs[0].toLowerCase() === '.acpgram') return { ok: false, bad: item };
    if (!values.includes(withSlash)) values.push(withSlash);
  }
  return { ok: true, value: values };
}

/** Объект .acpgram/app.json по ответам мастера/флагам. */
export function buildAppConfig({ name, engine, model, writable }) {
  return {
    name: String(name ?? '').trim(),
    welcome: 'welcome.md',
    engines: {
      mode: 'fixed',
      default: engine,
      allowed: {
        [engine]: { auth: 'shared', models: model ? { mode: 'fixed', value: model } : { mode: 'any' } },
      },
    },
    ui: { showSteps: true, showTokens: false, showModel: false },
    writable,
  };
}

const fsRel = (target, rel) => join(target, ...rel.split('/'));

/** План скаффолда: что создать и что оставить. Ничего не пишет. */
export function planScaffold(target, { config, lang = 'en' }) {
  const items = [];
  const addFile = (rel, content) => items.push({ rel, type: 'file', content, exists: existsSync(fsRel(target, rel)) });
  addFile(APP_CONFIG_PATH.replace(/\\/g, '/'), `${JSON.stringify(config, null, 2)}\n`);
  addFile('AGENTS.md', tc('appInit.tpl.agents', { name: config.name }, lang));
  if (config.welcome) {
    const wRel = String(config.welcome).replace(/\\/g, '/').replace(/^\.\/+/, '');
    const wParts = wRel.split('/').filter(Boolean);
    if (wParts.length && !wParts.includes('..') && !isAbsolute(config.welcome) && !/^[a-z]:/i.test(config.welcome)) {
      addFile(wParts.join('/'), tc('appInit.tpl.welcome', { name: config.name }, lang));
    }
  }
  addFile('.gitignore', GITIGNORE);
  for (const w of config.writable) {
    const dirRel = w.replace(/\/+$/, '');
    const dirPath = fsRel(target, dirRel);
    let exists = false;
    let empty = false;
    try {
      const info = lstatSync(dirPath);
      if (info.isSymbolicLink() || !info.isDirectory()) return { ok: false, path: w };
      exists = true;
      empty = readdirSync(dirPath).length === 0;
    } catch (e) {
      if (e.code !== 'ENOENT') return { ok: false, path: w };
    }
    items.push({ rel: dirRel, type: 'dir', exists });
    if (!exists || empty) {
      const keepRel = `${dirRel}/.gitkeep`;
      items.push({ rel: keepRel, type: 'file', content: '', exists: existsSync(fsRel(target, keepRel)) });
    }
  }
  return { ok: true, items };
}

/** Применяет план: создаёт только отсутствующее; существующее не перезаписывает. */
export function applyScaffold(target, planned, { dryRun = false } = {}) {
  const statuses = [];
  if (!dryRun) mkdirSync(target, { recursive: true });
  for (const item of planned.items) {
    if (item.exists) {
      statuses.push({ ...item, action: 'kept' });
      continue;
    }
    if (dryRun) {
      statuses.push({ ...item, action: 'wouldCreate' });
      continue;
    }
    const full = fsRel(target, item.rel);
    if (item.type === 'dir') {
      mkdirSync(full, { recursive: true });
      statuses.push({ ...item, action: 'created' });
      continue;
    }
    mkdirSync(dirname(full), { recursive: true });
    try {
      writeFileSync(full, item.content ?? '', { encoding: 'utf8', flag: 'wx' });
      statuses.push({ ...item, action: 'created' });
    } catch (e) {
      if (e.code === 'EEXIST') statuses.push({ ...item, action: 'kept' });
      else throw e;
    }
  }
  return statuses;
}

const firstLine = (r) => {
  if (r?.error?.message) return r.error.message;
  const text = String(r?.stderr || r?.stdout || '').trim().split(/\r?\n/).find(Boolean);
  return text || `exit code ${r?.status ?? '?'}`;
};

/** Состояние git: none | repo | parent | gitMissing. */
export function inspectGit(target, { spawn = spawnSync, platform = process.platform } = {}) {
  const opts = { encoding: 'utf8', windowsHide: true, timeout: 15_000 };
  if (existsSync(join(target, '.git'))) {
    const r = spawn('git', ['-C', target, 'rev-parse', '--verify', 'HEAD'], opts);
    if (r?.error?.code === 'ENOENT') return { state: 'gitMissing' };
    return { state: 'repo', hasCommits: r?.status === 0 };
  }
  let cur = resolve(target);
  while (!existsSync(cur) && dirname(cur) !== cur) cur = dirname(cur);
  if (existsSync(cur)) {
    const r = spawn('git', ['-C', cur, 'rev-parse', '--show-toplevel'], opts);
    if (r?.error?.code === 'ENOENT') return { state: 'gitMissing' };
    if (r?.status === 0) {
      const root = String(r.stdout ?? '').trim();
      if (root && normKey(root, platform) !== normKey(target, platform)) return { state: 'parent', root };
    }
  }
  return { state: 'none' };
}

/** git init + add только созданных файлов + первый коммит. */
export function initGit(target, files, { spawn = spawnSync, message = 'Initial AcpGram app project' } = {}) {
  const opts = { cwd: target, encoding: 'utf8', windowsHide: true, timeout: 30_000 };
  const init = spawn('git', ['init'], opts);
  if (init?.error || init?.status !== 0) return { ok: false, stage: 'init', msg: firstLine(init) };
  if (!files.length) return { ok: true, hash: null, noFiles: true };
  const add = spawn('git', ['add', '--', ...files], opts);
  if (add?.error || add?.status !== 0) return { ok: false, stage: 'add', msg: firstLine(add) };
  const commit = spawn('git', ['commit', '-m', message], opts);
  if (commit?.error || commit?.status !== 0) return { ok: false, stage: 'commit', msg: firstLine(commit) };
  const head = spawn('git', ['rev-parse', '--short', 'HEAD'], opts);
  return { ok: true, hash: head?.status === 0 ? String(head.stdout ?? '').trim() : null };
}

/** Предупреждение о живом замке проекта другого экземпляра. */
export function ownerWarning(target, { homeDir, now = Date.now(), isAlive = defaultIsAlive } = {}) {
  const owner = readOwner(target);
  if (!owner) return null;
  if (homeDir && homeKey(owner.home) === homeKey(homeDir)) return null;
  if (now - owner.at >= OWNER_STALE_MS || !isAlive(owner.pid)) return null;
  return { instance: owner.instance || 'default' };
}

/** Разбор аргументов app init (без i18n: возвращает ключ и подстановки). */
export function parseArgs(argv) {
  const valueFlags = { '--name': 'name', '--engine': 'engine', '--model': 'model', '--writable': 'writable' };
  const boolFlags = { '--yes': 'yes', '--dry-run': 'dryRun', '--no-git': 'noGit', '--help': 'help', '-h': 'help' };
  const opts = {};
  const seen = new Set();
  let folder;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') {
      for (const rest of argv.slice(i + 1)) {
        if (folder !== undefined) return { ok: false, key: 'appInit.err.extraArg', vars: { arg: rest } };
        folder = rest;
      }
      break;
    }
    if (boolFlags[a]) {
      opts[boolFlags[a]] = true;
      continue;
    }
    const eq = a.indexOf('=');
    const flag = eq > 0 ? a.slice(0, eq) : a;
    if (valueFlags[flag]) {
      if (seen.has(flag)) return { ok: false, key: 'appInit.err.argTwice', vars: { flag } };
      seen.add(flag);
      const value = eq > 0 ? a.slice(eq + 1) : argv[++i];
      if (value === undefined || (eq < 0 && value.startsWith('--'))) return { ok: false, key: 'appInit.err.argValue', vars: { flag } };
      opts[valueFlags[flag]] = value;
      continue;
    }
    if (a.startsWith('-')) return { ok: false, key: 'appInit.err.unknownFlag', vars: { flag: a } };
    if (folder !== undefined) return { ok: false, key: 'appInit.err.extraArg', vars: { arg: a } };
    folder = a;
  }
  return { ok: true, opts, folder };
}

/** Есть ли предупреждение по существующему .gitignore (не игнорирует .env). */
export function gitignoreNeedsEnvNotice(target) {
  try {
    const text = readFileSync(join(target, '.gitignore'), 'utf8');
    return !/(^|\n)\s*\.env\s*(\r?$|\n)/.test(text);
  } catch {
    return false;
  }
}

/** Предупреждения по welcome-файлу из конфига: отсутствует или больше 8 КБ. */
export function welcomeNotices(target, config) {
  if (!config.welcome) return [];
  const parts = String(config.welcome).split(/[\\/]+/).filter((p) => p && p !== '.');
  if (!parts.length || parts.includes('..') || isAbsolute(config.welcome) || /^[a-z]:/i.test(config.welcome)) {
    return [{ key: 'appInit.warn.welcomeMissing', vars: { file: config.welcome } }];
  }
  try {
    let cur = target;
    for (const p of parts) {
      cur = join(cur, p);
      if (lstatSync(cur).isSymbolicLink()) return [{ key: 'appInit.warn.welcomeMissing', vars: { file: config.welcome } }];
    }
    const info = lstatSync(cur);
    if (!info.isFile()) return [{ key: 'appInit.warn.welcomeMissing', vars: { file: config.welcome } }];
    if (info.size > 8 * 1024) return [{ key: 'appInit.warn.welcomeBig', vars: { file: config.welcome } }];
    return [];
  } catch {
    return [{ key: 'appInit.warn.welcomeMissing', vars: { file: config.welcome } }];
  }
}

const targetError = (e) => tc(`appInit.err.${e.code}`, { path: e.path });

/** Выводит ошибки валидации app.json через штатный перевод app.err.*. */
function printConfigErrors(errOut, errors, lang) {
  errOut(tc('appInit.err.configErrors'));
  for (const e of errors) errOut(`  ${errorLine(e, t, lang)}`);
}

/** Вопросы мастера и сборка конфига; возвращает {ok:true, config} или {ok:false, code, key?, vars?, errors?}. */
async function collectOptions({ opts, interactive, ask, target, env, engineIds }) {
  const defaultEngine = env.DEFAULT_ENGINE && engineIds.includes(env.DEFAULT_ENGINE) ? env.DEFAULT_ENGINE : (engineIds.includes('opencode') ? 'opencode' : engineIds[0]);
  const defName = basename(target) || 'app';
  let name = opts.name;
  if (name === undefined) name = interactive ? await ask(tc('appInit.askName'), defName) : defName;
  let engine = opts.engine;
  if (engine === undefined) engine = interactive ? await ask(tc('appInit.askEngine', { list: engineIds.join(', ') }), defaultEngine) : defaultEngine;
  engine = String(engine).trim().toLowerCase();
  if (!engineIds.includes(engine)) return { ok: false, code: 2, key: 'appInit.err.unknownEngine', vars: { engine, list: engineIds.join(', ') } };
  let model = opts.model;
  if (model === undefined) model = interactive ? await ask(tc('appInit.askModel'), '') : '';
  let writableRaw = opts.writable;
  if (writableRaw === undefined && interactive) writableRaw = await ask(tc('appInit.askWritable'), 'work, output');
  const wr = normalizeWritable(writableRaw);
  if (!wr.ok) return { ok: false, code: 2, key: 'appInit.err.badWritable', vars: { path: wr.bad } };
  const config = buildAppConfig({ name, engine, model: String(model ?? '').trim(), writable: wr.value });
  const valid = validateAppConfig(config, { engineIds, projectDir: target });
  if (!valid.ok) return { ok: false, code: 2, errors: valid.errors };
  return { ok: true, config };
}

function printPlan(out, target, planned, doGit) {
  out(tc('appInit.plan.title', { path: target }));
  for (const item of planned.items) {
    const shown = item.type === 'dir' ? `${item.rel}/` : item.rel;
    const key = item.exists ? 'appInit.plan.keep' : (item.type === 'dir' ? 'appInit.plan.dir' : 'appInit.plan.file');
    out(tc(key, { path: shown }));
  }
  if (doGit) out(tc('appInit.plan.git'));
}

function printStatuses(out, statuses) {
  for (const info of statuses) {
    const shown = info.type === 'dir' ? `${info.rel}/` : info.rel;
    out(tc(info.action === 'created' ? 'appInit.res.created' : 'appInit.res.kept', { path: shown }));
  }
}

/**
 * Печатает состояние git до записи (dry-run и отчёт).
 * handled=true — репозиторий уже есть или git недоступен/отключён, инициализировать не нужно.
 */
function reportGitState(out, { noGit, gitInfo }) {
  if (noGit) {
    out(tc('appInit.git.skipped'));
    return { handled: true, ok: false };
  }
  if (gitInfo.state === 'parent') {
    out(`  ⚠️ ${tc('appInit.git.insideParent', { root: gitInfo.root })}`);
    return { handled: true, ok: false };
  }
  if (gitInfo.state === 'gitMissing') {
    out(`  ⚠️ ${tc('appInit.git.unavailable')}`);
    return { handled: true, ok: false };
  }
  if (gitInfo.state === 'repo') {
    out(`  • ${tc('appInit.git.existing')}`);
    if (!gitInfo.hasCommits) out(`  ⚠️ ${tc('appInit.git.noCommits')}`);
    return { handled: true, ok: Boolean(gitInfo.hasCommits) };
  }
  return { handled: false, ok: false };
}

/** Результат git-шага после записи файлов. Возвращает true, если у проекта есть репозиторий с коммитом. */
function runGitStep(out, { noGit, gitInfo, doGit, target, statuses, spawn }) {
  const pre = reportGitState(out, { noGit, gitInfo });
  if (pre.handled) return pre.ok;
  if (!doGit) return false;
  const createdFiles = statuses.filter((s) => s.action === 'created' && s.type === 'file').map((s) => s.rel);
  const gr = initGit(target, createdFiles, { spawn });
  if (gr.ok) {
    out(`  ✅ ${tc('appInit.git.initOk')}`);
    if (gr.noFiles) {
      out(`  ⚠️ ${tc('appInit.git.noCommits')}`);
      return false;
    }
    out(`  ✅ ${tc('appInit.git.commitOk')}${gr.hash ? ` (${gr.hash})` : ''}`);
    return true;
  }
  if (gr.stage === 'init') out(`  ⚠️ ${tc('appInit.git.initFail', { msg: gr.msg })}`);
  else out(`  ⚠️ ${tc('appInit.git.commitFail', { msg: gr.msg })}`);
  return false;
}

/** Подтверждение работы в непустой/чужой папке; возвращает код выхода или null — можно продолжать. */
async function confirmFolder({ cls, target, yes, interactive, confirm, out, errOut }) {
  if (cls.kind === 'empty') return null;
  if (cls.kind === 'skeleton') out(tc('appInit.scan.skeleton', { list: cls.markers.join(', ') }));
  else out(tc('appInit.scan.unrelated', { count: cls.count, sample: cls.sample }));
  if (yes) return null;
  if (!interactive) {
    errOut(tc('appInit.err.confirmNeeded', { path: target }));
    return 2;
  }
  const ok = await confirm(tc(cls.kind === 'skeleton' ? 'appInit.confirm.skeleton' : 'appInit.confirm.unrelated'), cls.kind === 'skeleton');
  if (ok) return null;
  out(tc('appInit.cancelled'));
  return 0;
}

/**
 * Запуск команды. Возвращает код выхода: 0 — успех, 1 — ошибка валидации/записи, 2 — аргументы/безопасность.
 */
export async function runAppInit(argv = process.argv.slice(2), options = {}) {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const cwd = options.cwd ?? process.cwd();
  const homeDir = options.homeDir ?? resolveHomeDir(env);
  const engineIds = options.engineIds ?? Object.keys(ENGINES);
  const lang = getCliLang();
  const out = options.log ?? console.log;
  const errOut = options.error ?? console.error;
  const parsed = parseArgs(argv);
  if (!parsed.ok) {
    errOut(tc(parsed.key, parsed.vars));
    return 2;
  }
  if (parsed.opts.help) {
    out(tc('appInit.usage'));
    return 0;
  }
  const yes = Boolean(parsed.opts.yes);
  const interactive = options.interactive ?? (!yes && Boolean(process.stdin.isTTY));
  let p = null;
  const getPrompter = () => {
    if (!p) p = (options.makePrompter ?? prompter)();
    return p;
  };
  const ask = (q, def) => getPrompter().ask(q, def);
  const confirm = (q, def) => getPrompter().yes(q, def);
  try {
    let folderInput = parsed.folder;
    if (folderInput === undefined && interactive) folderInput = await ask(tc('appInit.askFolder'), cwd);
    const target = expandPath(folderInput ?? cwd, { cwd });
    const check = checkTarget(target, { platform, env, homeDir });
    if (!check.ok) {
      errOut(targetError(check));
      return 2;
    }
    const cls = classifyFolder(target);
    const stop = await confirmFolder({ cls, target, yes, interactive, confirm, out, errOut });
    if (stop !== null) return stop;
    let existingConfig = null;
    if (existsSync(fsRel(target, APP_CONFIG_PATH.replace(/\\/g, '/')))) {
      const loaded = loadAppConfig(target, { engineIds });
      if (!loaded.ok) {
        printConfigErrors(errOut, loaded.errors, lang);
        return 1;
      }
      existingConfig = loaded.config;
    }
    let config = existingConfig;
    if (!config) {
      const chosen = await collectOptions({ opts: parsed.opts, interactive, ask, target, env, engineIds });
      if (!chosen.ok) {
        if (chosen.errors) printConfigErrors(errOut, chosen.errors, lang);
        else errOut(tc(chosen.key, chosen.vars));
        return chosen.code;
      }
      config = chosen.config;
    }
    const spawn = options.spawn ?? spawnSync;
    let gitInfo = { state: 'none' };
    let doGit = false;
    if (!parsed.opts.noGit) {
      gitInfo = inspectGit(target, { spawn, platform });
      if (gitInfo.state === 'none') {
        const defGit = cls.kind === 'empty' || cls.kind === 'skeleton';
        doGit = yes || !interactive ? defGit : await confirm(tc('appInit.git.ask'), defGit);
      }
    }
    const planned = planScaffold(target, { config, lang });
    if (!planned.ok) {
      errOut(tc('appInit.err.badWritable', { path: planned.path }));
      return 2;
    }
    printPlan(out, target, planned, doGit);
    if (parsed.opts.dryRun) {
      reportGitState(out, { noGit: parsed.opts.noGit, gitInfo });
      out(tc('appInit.plan.dry'));
      return 0;
    }
    let statuses;
    try {
      statuses = applyScaffold(target, planned);
    } catch (e) {
      errOut(tc('appInit.err.write', { path: target, msg: e.message }));
      return 1;
    }
    printStatuses(out, statuses);
    const gitOk = runGitStep(out, { noGit: parsed.opts.noGit, gitInfo, doGit, target, statuses, spawn });
    const finalCheck = loadAppConfig(target, { engineIds });
    if (!finalCheck.ok) {
      printConfigErrors(errOut, finalCheck.errors, lang);
      return 1;
    }
    if (gitignoreNeedsEnvNotice(target)) out(`  ⚠️ ${tc('appInit.warn.gitignore')}`);
    for (const n of welcomeNotices(target, finalCheck.config)) out(`  ⚠️ ${tc(n.key, n.vars)}`);
    const lock = ownerWarning(target, { homeDir });
    if (lock) out(`  ⚠️ ${tc('appInit.warn.lock', { instance: lock.instance })}`);
    out(tc('appInit.done', { path: target }));
    out(tc('appInit.next.title'));
    out(tc('appInit.next.current', { path: target }));
    out(tc('appInit.next.newInstance'));
    if (!gitOk) out(tc('appInit.next.guard'));
    return 0;
  } catch (e) {
    errOut(tc('appInit.err.failed', { msg: e.message }));
    return 1;
  } finally {
    p?.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const code = await runAppInit(process.argv.slice(2));
  process.exitCode = code;
}
