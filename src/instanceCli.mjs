// Выбор экземпляра в командной строке (--home, --instance) и команда `acpgram instances`.
// cli.mjs загружает модуль только когда он нужен.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { tc } from './cli-i18n.mjs';
import { instanceNames } from './instance.mjs';
import { homeKey, readRegistry } from './instances.mjs';
import { decodeOutput, resolveProgram, serviceExists, serviceState } from './winsvc.mjs';

const FLAGS = ['--home', '--instance'];
/** Имя для выбора экземпляра по умолчанию (без ACPGRAM_INSTANCE) в --instance. */
const DEFAULT_WORD = 'default';

/**
 * Глобальные флаги экземпляра: --home <папка> | --instance <имя> (и вариант --флаг=значение), в любом месте строки.
 * Возвращает {argv без флагов, env для дочернего процесса} либо {error}. Выбор делается окружением дочернего процесса:
 * HOME_DIR вычисляется при импорте app.mjs, внутри запущенного процесса его уже не сменить.
 * @param {string[]} argv
 * @param {{env?: Record<string, string|undefined>, registry?: ReturnType<typeof readRegistry>}} [opts]
 */
export function instanceArgs(argv, { env = process.env, registry } = {}) {
  const rest = [];
  /** @type {Record<string, string>} */
  const found = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const flag = FLAGS.find((f) => a === f || a.startsWith(`${f}=`));
    if (!flag) {
      rest.push(a);
      continue;
    }
    if (flag in found) return { error: tc('inst.twice', { flag }) };
    const value = a === flag ? argv[++i] : a.slice(flag.length + 1);
    if (!value || value.startsWith('--')) return { error: tc('inst.noValue', { flag }) };
    found[flag] = value;
  }
  if (found['--home'] && found['--instance']) return { error: tc('inst.both') };
  if (found['--home']) return { argv: rest, env: { ...env, ACPGRAM_HOME: resolve(found['--home']) } };
  if (found['--instance']) {
    const name = found['--instance'].trim().toLowerCase();
    const list = registry ?? readRegistry();
    // экземпляр без имени выбирается словом default (если так не назван другой экземпляр)
    const hit = list.find((e) => e.name === name) ?? (name === DEFAULT_WORD ? list.find((e) => !e.name) : undefined);
    if (!hit) return { error: tc('inst.unknown', { name, list: list.map((e) => e.name ?? DEFAULT_WORD).join(', ') || '—' }) };
    return { argv: rest, env: { ...env, ACPGRAM_HOME: hit.home } };
  }
  return { argv: rest, env };
}

/** Состояние службы по sc query (Windows), systemctl (Linux) или launchctl (macOS): running | stopped | absent | unknown. */
export function serviceStateOf(entry, platform = process.platform, spawn = spawnSync) {
  const names = instanceNames(entry.name);
  const service = entry.service || names.service;
  try {
    if (platform === 'win32') {
      const r = spawn(resolveProgram('sc.exe'), ['query', service], { windowsHide: true, timeout: 15_000 });
      const out = { status: r.status, stdout: decodeOutput(r.stdout), stderr: decodeOutput(r.stderr) };
      const exists = serviceExists(out);
      if (exists === false) return 'absent';
      if (exists === null) return 'unknown';
      return serviceState(out.stdout) === 'RUNNING' ? 'running' : 'stopped';
    }
    if (platform === 'linux') {
      const r = spawn('systemctl', ['--user', 'is-active', service], { timeout: 15_000, encoding: 'utf8' });
      const text = String(r.stdout ?? '').trim();
      if (text === 'active') return 'running';
      return text === 'inactive' || text === 'failed' ? 'stopped' : r.status === 4 ? 'absent' : 'unknown';
    }
    if (platform === 'darwin') {
      const r = spawn('launchctl', ['print', `gui/${process.getuid?.() ?? ''}/${names.launchdLabel}`], { timeout: 15_000 });
      return r.status === 0 ? (/state = running/.test(String(r.stdout ?? '')) ? 'running' : 'stopped') : 'absent';
    }
  } catch {
    /* нет прав или программы */
  }
  return 'unknown';
}

/**
 * Текст команды `acpgram instances`: каждый экземпляр, состояние службы, предупреждения о совпадающих токенах.
 * @param {{registry?: ReturnType<typeof readRegistry>, state?: (e: any) => string}} [opts]
 */
export function instancesReport({ registry = readRegistry(), state = serviceStateOf } = {}) {
  if (!registry.length) return tc('inst.none');
  const out = [];
  for (const e of registry) {
    out.push(tc('inst.row', {
      name: e.name ?? tc('inst.default'),
      home: e.home,
      service: e.service,
      state: tc(`inst.state.${state(e)}`),
    }));
    if (e.tokenHash) {
      const same = registry.filter((o) => o !== e && homeKey(o.home) !== homeKey(e.home) && o.tokenHash === e.tokenHash);
      if (same.length) out.push(tc('inst.tokenShared', { names: same.map((o) => o.name ?? tc('inst.default')).join(', ') }));
    }
  }
  return out.join('\n');
}
