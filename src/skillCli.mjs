// Команда acpgram skill: установка навыка AcpGram для разработчика приложения в выбранные код-агенты.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tc } from './cli-i18n.mjs';
import { ENGINES } from './engines.mjs';
import { prompter } from './prompt.mjs';
import { SKILL_NAME, SKILL_SOURCE, inspectSkill, isProtected, packageVersion, readInstalledDirs, refreshSkills, removeSkill, sameAsSource, skillTargets, skillsRegistry, sourceFiles, writeInstalledDirs, writeSkill } from './skills/install.mjs';

/** Есть ли команда движка на этой машине (без запуска). */
function commandExists(command, env) {
  if (isAbsolute(command)) return existsSync(command);
  const extensions = process.platform === 'win32' ? ['.cmd', '.exe', '.bat'] : [''];
  return String(env.PATH ?? env.Path ?? '')
    .split(delimiter)
    .some((dir) => dir && extensions.some((ext) => existsSync(join(dir, command + ext))));
}

export function parseSkillArgs(argv) {
  const [action = 'help', ...rest] = argv;
  const opts = { action, agents: [], scope: null, project: null, yes: false, force: false, allowAppProject: false };
  if (['help', '--help', '-h'].includes(action)) return { ok: true, opts: { ...opts, action: 'help' } };
  if (!['install', 'list', 'uninstall', 'refresh'].includes(action)) return { ok: false, key: 'skill.err.action', vars: { action } };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--agent' || a === '-a') {
      const value = rest[++i];
      if (!value || value.startsWith('-')) return { ok: false, key: 'skill.err.value', vars: { flag: a } };
      opts.agents.push(...value.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
    } else if (a === '--global' || a === '-g' || a === '--project' || a === '-p') {
      const scope = a === '--global' || a === '-g' ? 'global' : 'project';
      if (opts.scope && opts.scope !== scope) return { ok: false, key: 'skill.err.scopes', vars: {} };
      opts.scope = scope;
      if (scope === 'project' && rest[i + 1] && !rest[i + 1].startsWith('-')) opts.project = rest[++i];
    } else if (a === '--yes' || a === '-y') opts.yes = true;
    else if (a === '--force') opts.force = true;
    else if (a === '--allow-app-project') opts.allowAppProject = true;
    else if (a === '--help' || a === '-h') opts.action = 'help';
    else return { ok: false, key: 'skill.err.flag', vars: { flag: a } };
  }
  return { ok: true, opts };
}

const agentIds = () => Object.keys(ENGINES).join(', ');
// .acpgram/home повторяется в домашней папке каждого пользователя приложения
const isAppProject = (dir) => existsSync(join(dir, '.acpgram', 'app.json')) || /[\\/]\.acpgram[\\/]home([\\/]|$)/.test(resolve(dir));

/** Выбор агентов галочками; если терминал этого не умеет — номерами или именами. */
async function askAgents(p, engines, { isInstalled, where, out }) {
  const home = (dir) => (dir.startsWith(where.home) ? `~${dir.slice(where.home.length)}` : dir);
  const items = engines.map((engine) => {
    const [{ dir }] = skillTargets([engine], where);
    return `${engine.label}${isInstalled(engine) ? ` ✓ ${tc('skill.agents.found')}` : ''} — ${home(dir)}`;
  });
  const installed = engines.flatMap((engine, i) => (isInstalled(engine) ? [i] : []));
  const marked = await p.multiselect?.({ title: tc('skill.agents.title'), hint: tc('skill.agents.keys'), empty: tc('skill.agents.bad'), items, checked: installed });
  if (marked) return marked.map((i) => engines[i]);
  out(tc('skill.agents.title'));
  items.forEach((item, i) => out(`  ${i + 1}) ${item}`));
  const def = installed.map((i) => i + 1).join(',');
  for (;;) {
    const answer = String(await p.ask(tc('skill.agents.ask'), def)).trim().toLowerCase();
    if (answer === 'all') return engines;
    const picked = answer.split(/[\s,;]+/).filter(Boolean).map((item) => engines[Number(item) - 1] ?? engines.find((engine) => engine.id === item));
    if (picked.length && picked.every(Boolean)) return [...new Set(picked)];
    out(tc('skill.agents.bad'));
  }
}

async function install(opts, ctx) {
  const { engines, isInstalled, where, out, errOut, interactive, files, version, registry } = ctx;
  const ask = interactive && !opts.yes;
  let chosen = opts.agents.length ? engines.filter((engine) => opts.agents.includes(engine.id)) : null;
  let scope = opts.scope;
  if (!ask && !opts.yes) {
    errOut(tc('skill.err.noTty'));
    return 2;
  }
  if (!chosen) {
    chosen = ask ? await askAgents(ctx.p(), engines, { isInstalled, where: { ...where, scope: scope ?? 'global' }, out }) : engines.filter(isInstalled);
    if (!chosen.length) {
      errOut(tc('skill.err.noAgents'));
      return 2;
    }
  }
  if (!scope) {
    scope = 'global';
    if (ask) {
      out(tc('skill.scope.title', { path: where.project }));
      for (;;) {
        const answer = String(await ctx.p().ask(tc('skill.scope.ask'), '1')).trim();
        if (answer === '1' || answer === '2') {
          scope = answer === '2' ? 'project' : 'global';
          break;
        }
      }
    }
  }
  // навыки из папки приложения видят его пользователи, а этот навык — для разработчика
  if (scope === 'project' && isAppProject(where.project) && !opts.allowAppProject) {
    out(tc('skill.appProject', { path: where.project }));
    if (!ask) {
      errOut(tc('skill.appProject.flag'));
      return 2;
    }
    if (!(await ctx.p().yes(tc('skill.appProject.global'), true))) {
      out(tc('skill.cancelled'));
      return 0;
    }
    scope = 'global';
  }
  const targets = skillTargets(chosen, { ...where, scope });
  if (ask) {
    out(tc('skill.plan', { name: SKILL_NAME }));
    for (const target of targets) out(`  ${target.dir} (${target.ids.join(', ')})`);
    if (!(await ctx.p().yes(tc('skill.confirm'), true))) {
      out(tc('skill.cancelled'));
      return 0;
    }
  }
  let code = 0;
  const installed = [];
  for (const { dir } of targets) {
    const state = inspectSkill(dir, files, version);
    // ссылку и чужую копию с тем же содержимым оставляем как есть
    if ((state === 'link' || (state === 'copy' && !opts.force)) && sameAsSource(dir, files)) {
      out(tc('skill.same', { dir }));
      continue;
    }
    if (state === 'newer' || isProtected(state, opts.force)) {
      out(tc(`skill.skip.${state}`, { dir }));
      code = 1;
      continue;
    }
    writeSkill(dir, files, version);
    installed.push(dir);
    out(tc(state === 'absent' ? 'skill.installed' : state === 'current' ? 'skill.same' : 'skill.updated', { dir }));
  }
  if (installed.length) {
    writeInstalledDirs([...readInstalledDirs(registry), ...installed], registry);
    out(tc('skill.done'));
  }
  return code;
}

/** Все места, где навык может стоять: реестр и известные папки выбранных движков. */
function knownDirs(ctx, scopes) {
  const dirs = scopes.flatMap((scope) => skillTargets(ctx.engines, { ...ctx.where, scope }).map((target) => target.dir));
  return [...new Set([...dirs, ...readInstalledDirs(ctx.registry)])];
}

function list(ctx) {
  const found = knownDirs(ctx, ['global', 'project'])
    .map((dir) => ({ dir, state: inspectSkill(dir, ctx.files, ctx.version) }))
    .filter((item) => item.state !== 'absent');
  if (!found.length) ctx.out(tc('skill.list.empty'));
  else {
    ctx.out(tc('skill.list.title', { name: SKILL_NAME }));
    for (const { dir, state } of found) ctx.out(`  ${dir} — ${tc(`skill.state.${state}`)}`);
  }
  return 0;
}

async function uninstall(opts, ctx) {
  const { engines, where, files, version, registry, out, errOut } = ctx;
  if (!opts.yes && !ctx.interactive) {
    errOut(tc('skill.err.noTty'));
    return 2;
  }
  const chosen = opts.agents.length ? engines.filter((engine) => opts.agents.includes(engine.id)) : engines;
  // без --agent и --project / --global убираем всё, что известно
  const dirs = opts.agents.length || opts.scope
    ? skillTargets(chosen, { ...where, scope: opts.scope ?? 'global' }).map((target) => target.dir)
    : knownDirs(ctx, ['global']);
  const found = dirs.filter((dir) => inspectSkill(dir, files, version) !== 'absent');
  if (!found.length) {
    out(tc('skill.list.empty'));
    return 0;
  }
  if (!opts.yes) {
    for (const dir of found) out(`  ${dir}`);
    if (!(await ctx.p().yes(tc('skill.uninstall.confirm'), false))) {
      out(tc('skill.cancelled'));
      return 0;
    }
  }
  let code = 0;
  const removed = [];
  for (const dir of found) {
    const state = inspectSkill(dir, files, version);
    if (isProtected(state, opts.force)) {
      out(tc(`skill.skip.${state === 'copy' ? 'foreign' : state}`, { dir }));
      code = 1;
      continue;
    }
    removeSkill(dir, files);
    removed.push(dir);
    out(tc('skill.removed', { dir }));
  }
  writeInstalledDirs(readInstalledDirs(registry).filter((dir) => !removed.includes(dir)), registry);
  return code;
}

/** Код выхода: 0 — готово, 1 — часть папок пропущена или ошибка записи, 2 — аргументы. */
export async function runSkillCli(argv = process.argv.slice(2), options = {}) {
  const env = options.env ?? process.env;
  const out = options.log ?? console.log;
  const errOut = options.error ?? console.error;
  const parsed = parseSkillArgs(argv);
  if (!parsed.ok) {
    errOut(tc(parsed.key, parsed.vars));
    errOut(tc('skill.usage', { agents: agentIds() }));
    return 2;
  }
  const { opts } = parsed;
  if (opts.action === 'help') {
    out(tc('skill.usage', { agents: agentIds() }));
    return 0;
  }
  const engines = Object.values(ENGINES);
  const unknown = opts.agents.filter((id) => !engines.some((engine) => engine.id === id));
  if (unknown.length) {
    errOut(tc('skill.err.agent', { agent: unknown.join(', '), list: engines.map((engine) => engine.id).join(', ') }));
    return 2;
  }
  let p = null;
  try {
    const cwd = options.cwd ?? process.cwd();
    const version = options.version ?? packageVersion();
    const registry = options.registry ?? skillsRegistry(env);
    const source = options.source ?? SKILL_SOURCE;
    if (opts.action === 'refresh') {
      for (const dir of refreshSkills({ registry, source, version })) out(tc('skill.updated', { dir }));
      return 0;
    }
    const ctx = {
      engines,
      version,
      registry,
      out,
      errOut,
      files: sourceFiles(source),
      interactive: options.interactive ?? Boolean(process.stdin.isTTY),
      isInstalled: options.isInstalled ?? ((engine) => commandExists(env[engine.envVar] || engine.defaultCommand, env)),
      where: { home: options.home ?? homedir(), project: opts.project ? resolve(cwd, opts.project) : cwd, env },
      p: () => (p ??= (options.makePrompter ?? prompter)()),
    };
    if (opts.action === 'list') return list(ctx);
    return await (opts.action === 'install' ? install(opts, ctx) : uninstall(opts, ctx));
  } catch (e) {
    errOut(tc('skill.err.failed', { msg: e.message }));
    return 1;
  } finally {
    p?.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = await runSkillCli();
}
