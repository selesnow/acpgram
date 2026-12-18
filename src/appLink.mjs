// Команды acpgram app link / app unlink: безопасная привязка проекта приложения к экземпляру.
// Пишет только APP_PROJECT в .env выбранного экземпляра (с резервной копией), службу не перезапускает.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { getCliLang, tc } from './cli-i18n.mjs';
import { resolveHomeDir } from './app.mjs';
import { ENGINES } from './engines.mjs';
import { prompter } from './prompt.mjs';
import { envValue, setEnvValue } from './envFile.mjs';
import { protectWindowsPath } from './protect.mjs';
import { resolveInstance } from './instance.mjs';
import { expandPath, checkTarget, ownerStatus } from './appProject.mjs';
import { checkProject, formatCheckLines } from './appCheck.mjs';

const isFlag = (value) => value.startsWith('-');

/** Разбор аргументов app link / app unlink. */
export function parseLinkArgs(argv, { kind = 'link' } = {}) {
  const opts = { yes: false, dryRun: false, help: false };
  let folder;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      for (const rest of argv.slice(i + 1)) {
        if (kind === 'unlink' || folder !== undefined) return { ok: false, key: 'appLink.err.extraArg', vars: { arg: rest } };
        folder = rest;
      }
      break;
    }
    if (arg === '--yes') { opts.yes = true; continue; }
    if (arg === '--dry-run') { opts.dryRun = true; continue; }
    if (arg === '--help' || arg === '-h') { opts.help = true; continue; }
    if (isFlag(arg)) return { ok: false, key: 'appLink.err.unknownFlag', vars: { flag: arg } };
    if (kind === 'unlink' || folder !== undefined) return { ok: false, key: 'appLink.err.extraArg', vars: { arg } };
    folder = arg;
  }
  return { ok: true, opts, folder };
}

/** Читает .env экземпляра и сведения о нём; ошибки возвращает ключом перевода. */
export function readEnvContext(envPath, env = process.env) {
  if (!existsSync(envPath)) return { ok: false, key: 'appLink.err.noEnv', vars: { path: envPath } };
  let text;
  try {
    text = readFileSync(envPath, 'utf8');
  } catch (e) {
    return { ok: false, key: 'appLink.err.readEnv', vars: { path: envPath, msg: e.message } };
  }
  let parsed;
  try {
    parsed = parseEnv(text);
  } catch (e) {
    return { ok: false, key: 'appLink.err.badEnv', vars: { path: envPath, msg: e.message } };
  }
  const inst = resolveInstance({ env, envText: text });
  return {
    ok: true,
    envPath,
    text,
    parsed,
    instance: inst.name || 'default',
    restartCmd: inst.name ? `acpgram --instance ${inst.name} service restart` : 'acpgram service restart',
  };
}

const pathKey = (value, platform) => {
  const full = resolve(value);
  return platform === 'win32' ? full.toLowerCase() : full;
};

/** Одинаковый ли путь проекта (с учётом регистра на Windows). */
export function sameProject(a, b, platform = process.platform) {
  return pathKey(a, platform) === pathKey(b, platform);
}

function backupEnv(backupPath, text) {
  mkdirSync(dirname(backupPath), { recursive: true });
  writeFileSync(backupPath, text, { encoding: 'utf8', mode: 0o600 });
  chmodSync(backupPath, 0o600);
  protectWindowsPath(backupPath);
}

function writeEnvAtomic(envPath, text) {
  const tmp = `${envPath}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 });
    chmodSync(tmp, 0o600);
    protectWindowsPath(tmp);
    renameSync(tmp, envPath);
    chmodSync(envPath, 0o600);
    protectWindowsPath(envPath);
  } finally {
    rmSync(tmp, { force: true });
  }
}

/**
 * Проверяет новый текст, сохраняет резервную копию и атомарно пишет .env.
 * expectedProject: строка для link или null для unlink.
 */
export function writeEnvChange({ envPath, homeDir, currentText, next, expectedProject }) {
  let parsedNext;
  try {
    parsedNext = parseEnv(next);
  } catch {
    return { ok: false, key: 'appLink.err.verify', vars: { path: envPath } };
  }
  const actual = parsedNext.APP_PROJECT;
  if (expectedProject === null ? actual !== undefined : actual !== expectedProject) {
    return { ok: false, key: 'appLink.err.verify', vars: { path: envPath } };
  }
  const backupPath = join(homeDir, 'data', '.env.app-link.bak');
  try {
    backupEnv(backupPath, currentText);
  } catch (e) {
    return { ok: false, key: 'appLink.err.backup', vars: { path: backupPath, msg: e.message } };
  }
  try {
    writeEnvAtomic(envPath, next);
  } catch (e) {
    return { ok: false, key: 'appLink.err.write', vars: { path: envPath, msg: e.message } };
  }
  let actualAfter;
  try {
    actualAfter = parseEnv(readFileSync(envPath, 'utf8')).APP_PROJECT;
  } catch {
    return { ok: false, key: 'appLink.err.verify', vars: { path: envPath } };
  }
  if (expectedProject === null ? actualAfter !== undefined : actualAfter !== expectedProject) {
    return { ok: false, key: 'appLink.err.verify', vars: { path: envPath } };
  }
  return { ok: true, backup: backupPath };
}

function linkWarnings(result, out, lang) {
  const lines = formatCheckLines(result, { lang, onlyProblems: true });
  if (!lines.length) return;
  out(tc('appLink.checkWarnings', {}, lang));
  for (const line of lines) out(line);
}

async function linkProject({ ctx, parsed, options, lang, out, errOut, ask, confirm, yes, dryRun, interactive, platform, env, homeDir, engineIds }) {
  const cwd = options.cwd ?? process.cwd();
  let input = parsed.folder;
  if (input === undefined) {
    if (!interactive) {
      errOut(tc('appLink.err.folderRequired', {}, lang));
      return 2;
    }
    input = await ask(tc('appLink.askFolder', {}, lang), cwd);
  }
  const project = expandPath(input, { cwd });
  const safe = checkTarget(project, { platform, env, homeDir, requireWrite: false });
  if (!safe.ok) {
    errOut(tc(`appCheck.err.${safe.code}`, { path: safe.path }, lang));
    return 2;
  }
  const result = checkProject(project, {
    strict: false,
    engineIds,
    homeDir,
    lang,
    now: options.now,
    spawn: options.spawn ?? spawnSync,
    platform,
    isAlive: options.isAlive,
  });
  if (!result.ok) {
    out(tc('appCheck.title', { path: result.project }, lang));
    for (const line of formatCheckLines(result, { lang })) out(line);
    errOut(tc('appLink.err.checkFailed', { path: project }, lang));
    return 1;
  }
  linkWarnings(result, out, lang);
  const currentRaw = ctx.parsed.APP_PROJECT;
  const current = currentRaw !== undefined && String(currentRaw).trim() ? String(currentRaw).trim() : null;
  if (current && sameProject(expandPath(current, { cwd }), project, platform)) {
    out(tc('appLink.already', { path: project, instance: ctx.instance }, lang));
    return 0;
  }
  if (dryRun) {
    out(current
      ? tc('appLink.dry.replace', { current, path: project, instance: ctx.instance }, lang)
      : tc('appLink.dry.link', { path: project, instance: ctx.instance }, lang));
    return 0;
  }
  if (!yes) {
    if (!interactive) {
      errOut(tc(current ? 'appLink.err.confirmReplace' : 'appLink.err.confirmLink', {}, lang));
      return 2;
    }
    const ok = await confirm(
      current
        ? tc('appLink.confirm.replace', { current, path: project, instance: ctx.instance }, lang)
        : tc('appLink.confirm.link', { path: project, instance: ctx.instance }, lang),
      !current,
    );
    if (!ok) {
      out(tc('appLink.cancelled', {}, lang));
      return 0;
    }
  }
  const next = setEnvValue(ctx.text, 'APP_PROJECT', envValue(project));
  const written = writeEnvChange({ envPath: ctx.envPath, homeDir, currentText: ctx.text, next, expectedProject: project });
  if (!written.ok) {
    errOut(tc(written.key, written.vars, lang));
    return 1;
  }
  out(tc('appLink.linked', { path: project, instance: ctx.instance }, lang));
  out(tc('appLink.backup', { path: written.backup }, lang));
  out(tc('appLink.next.restart', { cmd: ctx.restartCmd }, lang));
  return 0;
}

async function unlinkProject({ ctx, lang, out, errOut, confirm, yes, dryRun, interactive, homeDir, options }) {
  const currentRaw = ctx.parsed.APP_PROJECT;
  const current = currentRaw !== undefined && String(currentRaw).trim() ? String(currentRaw).trim() : null;
  if (!current) {
    out(tc('appLink.unlinkedAlready', { instance: ctx.instance }, lang));
    return 0;
  }
  if (dryRun) {
    out(tc('appLink.dry.unlink', { path: current, instance: ctx.instance }, lang));
    return 0;
  }
  if (!yes) {
    if (!interactive) {
      errOut(tc('appLink.err.confirmUnlink', {}, lang));
      return 2;
    }
    const ok = await confirm(tc('appLink.confirm.unlink', { path: current, instance: ctx.instance }, lang), false);
    if (!ok) {
      out(tc('appLink.cancelled', {}, lang));
      return 0;
    }
  }
  const next = setEnvValue(ctx.text, 'APP_PROJECT', null);
  const written = writeEnvChange({ envPath: ctx.envPath, homeDir, currentText: ctx.text, next, expectedProject: null });
  if (!written.ok) {
    errOut(tc(written.key, written.vars, lang));
    return 1;
  }
  out(tc('appLink.unlinked', { path: current, instance: ctx.instance }, lang));
  out(tc('appLink.backup', { path: written.backup }, lang));
  let lock = null;
  try {
    lock = ownerStatus(current, { homeDir, now: options.now, isAlive: options.isAlive });
  } catch {
    /* путь из .env может быть недоступен — это не мешает снять привязку */
  }
  if (lock?.state === 'own') out(tc('appLink.warn.lockActive', { path: current }, lang));
  out(tc('appLink.next.restart', { cmd: ctx.restartCmd }, lang));
  return 0;
}

/** Запуск app link / app unlink. */
export async function runAppLink(kind = 'link', argv = process.argv.slice(2), options = {}) {
  const command = kind === 'unlink' ? 'unlink' : 'link';
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const homeDir = options.homeDir ?? resolveHomeDir(env);
  const engineIds = options.engineIds ?? Object.keys(ENGINES);
  const lang = getCliLang();
  const out = options.log ?? console.log;
  const errOut = options.error ?? console.error;
  const parsed = parseLinkArgs(argv, { kind: command });
  if (!parsed.ok) {
    errOut(tc(parsed.key, parsed.vars, lang));
    return 2;
  }
  if (parsed.opts.help) {
    out(tc(`appLink.usage.${command}`, {}, lang));
    return 0;
  }
  const yes = Boolean(parsed.opts.yes);
  const dryRun = Boolean(parsed.opts.dryRun);
  const interactive = options.interactive ?? Boolean(process.stdin.isTTY);
  let p = null;
  const getPrompter = () => {
    if (!p) p = (options.makePrompter ?? prompter)();
    return p;
  };
  const ask = (q, def) => getPrompter().ask(q, def);
  const confirm = (q, def) => getPrompter().yes(q, def);
  try {
    const ctx = readEnvContext(join(homeDir, '.env'), env);
    if (!ctx.ok) {
      errOut(tc(ctx.key, ctx.vars, lang));
      return 2;
    }
    const args = { ctx, parsed, options, lang, out, errOut, ask, confirm, yes, dryRun, interactive, platform, env, homeDir, engineIds };
    return command === 'unlink' ? await unlinkProject(args) : await linkProject(args);
  } catch (e) {
    errOut(tc('appLink.err.failed', { msg: e.message }, lang));
    return 1;
  } finally {
    p?.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [kind = 'link', ...args] = process.argv.slice(2);
  const code = await runAppLink(kind, args);
  process.exitCode = code;
}
