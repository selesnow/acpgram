// Команда acpgram app engines: просмотр и изменение списка движков приложения в .acpgram/app.json.
// Общая логика правки — в appEngines.mjs (её же использует настройка в боте).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getCliLang, tc } from './cli-i18n.mjs';
import { resolveHomeDir } from './app.mjs';
import { ENGINES } from './engines.mjs';
import { APP_CONFIG_PATH, loadAppConfig } from './app/config.mjs';
import { errorLine } from './app/errorText.mjs';
import { t as i18nT } from './i18n.mjs';
import { saveAppEngines } from './appEngines.mjs';
import { expandPath, checkTarget } from './appProject.mjs';
import { readAppProject } from './appCheck.mjs';

/**
 * Разбор аргументов app engines (без i18n: возвращает ключ и подстановки).
 * @param {string[]} argv
 */
export function parseEnginesArgs(argv) {
  const opts = { help: false, commit: true, project: undefined };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { opts.help = true; continue; }
    if (a === '--no-commit') { opts.commit = false; continue; }
    if (a === '--project') {
      const value = argv[i + 1];
      if (value === undefined || value === '') return { ok: false, key: 'appEngines.err.argValue', vars: { flag: a } };
      opts.project = value;
      i++;
      continue;
    }
    if (a.startsWith('--project=')) {
      const value = a.slice('--project='.length);
      if (!value) return { ok: false, key: 'appEngines.err.argValue', vars: { flag: '--project' } };
      opts.project = value;
      continue;
    }
    if (a.startsWith('-')) return { ok: false, key: 'appEngines.err.unknownFlag', vars: { flag: a } };
    positional.push(a);
  }
  const action = positional[0] ?? 'list';
  if (action === 'list') {
    if (positional.length > 1) return { ok: false, key: 'appEngines.err.extraArg', vars: { arg: positional[1] } };
    return { ok: true, opts: { ...opts, action, engine: null } };
  }
  if (!['add', 'remove', 'default'].includes(action)) return { ok: false, key: 'appEngines.err.unknownAction', vars: { action } };
  const engine = positional[1];
  if (!engine) return { ok: false, key: 'appEngines.err.missingEngine', vars: { action } };
  if (positional.length > 2) return { ok: false, key: 'appEngines.err.extraArg', vars: { arg: positional[2] } };
  return { ok: true, opts: { ...opts, action, engine } };
}

const changeOf = ({ action, engine }) => (action === 'add' ? { add: engine } : action === 'remove' ? { remove: engine } : { setDefault: engine });

/** Печать ошибок чтения/проверки app.json. */
function printErrors(errOut, errors, lang) {
  for (const e of errors) errOut(errorLine(e, i18nT, lang));
}

/**
 * Запуск команды. Возвращает код выхода: 0 — успех, 1 — ошибка конфига/операции, 2 — аргументы/путь/нет APP_PROJECT.
 * @param {string[]} [argv] @param {Record<string, any>} [options]
 */
export async function runAppEngines(argv = process.argv.slice(2), options = {}) {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const cwd = options.cwd ?? process.cwd();
  const homeDir = options.homeDir ?? resolveHomeDir(env);
  const engineIds = options.engineIds ?? Object.keys(ENGINES);
  const lang = getCliLang();
  const out = options.log ?? console.log;
  const errOut = options.error ?? console.error;
  const parsed = parseEnginesArgs(argv);
  if (!parsed.ok) {
    errOut(tc(parsed.key, parsed.vars, lang));
    return 2;
  }
  if (parsed.opts.help) {
    out(tc('appEngines.usage', {}, lang));
    return 0;
  }
  try {
    const input = parsed.opts.project ?? readAppProject(env, join(homeDir, '.env'));
    if (!input) {
      errOut(tc('appEngines.err.noProject', {}, lang));
      return 2;
    }
    const project = expandPath(input, { cwd, home: homeDir });
    const safe = checkTarget(project, { platform, env, homeDir, requireWrite: parsed.opts.action !== 'list' });
    if (!safe.ok) {
      errOut(tc(`appCheck.err.${safe.code}`, { path: safe.path }, lang));
      return 2;
    }
    const configFile = join(project, APP_CONFIG_PATH);
    if (parsed.opts.action === 'list') {
      if (!existsSync(configFile)) {
        errOut(tc('appEngines.err.noConfig', { path: project }, lang));
        return 1;
      }
      const loaded = loadAppConfig(project, { engineIds });
      if (!loaded.ok) {
        printErrors(errOut, loaded.errors, lang);
        return 1;
      }
      const cfg = loaded.config;
      out(tc('appEngines.list.title', { path: project, default: cfg.engines.default, mode: cfg.engines.mode }, lang));
      for (const id of engineIds) {
        const label = ENGINES[id]?.label ?? id;
        const key = !Object.hasOwn(cfg.engines.allowed, id) ? 'appEngines.list.disabled' : cfg.engines.default === id ? 'appEngines.list.default' : 'appEngines.list.enabled';
        out(tc(key, { label, id }, lang));
      }
      return 0;
    }
    if (!existsSync(configFile)) {
      errOut(tc('appEngines.err.noConfig', { path: project }, lang));
      return 1;
    }
    const { action, engine } = parsed.opts;
    const saved = await saveAppEngines(project, changeOf(parsed.opts), { engineIds, commit: parsed.opts.commit });
    if (!saved.ok) {
      if (saved.errors?.length) printErrors(errOut, saved.errors, lang);
      else if (saved.code === 'noConfig') errOut(tc('appEngines.err.noConfig', { path: project }, lang));
      else if (saved.code === 'writeFailed') errOut(tc('appEngines.err.writeFailed', { msg: saved.message ?? '' }, lang));
      else errOut(tc(`appEngines.err.${saved.code}`, saved.vars ?? { engine }, lang));
      return 1;
    }
    if (!saved.changed) {
      out(tc('appEngines.nochange', { engine }, lang));
      return 0;
    }
    const allowed = Object.keys(saved.config.engines.allowed);
    const vars = { engine, list: allowed.join(', '), mode: saved.config.engines.mode };
    const key = action === 'add' ? 'appEngines.added' : action === 'remove' ? 'appEngines.removed' : 'appEngines.defaultSet';
    out(tc(key, vars, lang));
    if (saved.commit?.committed) out(tc('appEngines.committed', { sha: saved.commit.sha ?? '' }, lang));
    else if (saved.commit?.error) errOut(tc('appEngines.commitFailed', { error: saved.commit.error }, lang));
    out(tc('appEngines.reloadHint', {}, lang));
    return 0;
  } catch (e) {
    errOut(tc('appEngines.err.failed', { msg: e instanceof Error ? e.message : String(e) }, lang));
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const code = await runAppEngines(process.argv.slice(2));
  process.exitCode = code;
}
