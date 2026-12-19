// Общие хелперы Grok Build CLI: каталог пользователя, вход, окружение, запуск нативного бинарника.
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { DATA_DIR } from '../../app.mjs';
import { homeDir } from './personal.mjs';

export const grokHome = (userId, base = DATA_DIR) => homeDir(userId, '.grok', base);

export function grokAuthSource(userId, base = DATA_DIR, env = process.env) {
  if (env.XAI_API_KEY) return 'apiKey';
  if (existsSync(join(grokHome(userId, base), 'auth.json'))) return 'local';
  return 'unknown';
}

export function grokProcessEnv(who = {}, base = DATA_DIR) {
  const home = grokHome(who, base);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  try {
    chmodSync(home, 0o700);
  } catch (error) {
    if (process.platform !== 'win32') throw error;
  }
  return { GROK_DISABLE_AUTOUPDATER: '1', GROK_HOME: home, GROK_MANAGED_BY_NPM: '1' };
}

/** Удаляет устаревшие копии бинарников Grok из data/homes/*\/.grok/bin, не трогая сессии, память и auth.json. */
export function cleanupGrokHomeBins(base = DATA_DIR) {
  const homesDir = join(base, 'homes');
  if (!existsSync(homesDir)) return 0;
  let removed = 0;
  let entries;
  try {
    entries = readdirSync(homesDir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const binDir = join(homesDir, entry.name, '.grok', 'bin');
    if (!existsSync(binDir)) continue;
    try {
      rmSync(binDir, { recursive: true, force: true });
      removed += 1;
    } catch {
      // Файл может быть занят запущенным процессом Grok — пропустим до следующего запуска.
    }
  }
  return removed;
}

const grokLaunchCache = new Map();
let grokBinsCleaned = false;

function readGrokPackageVersion(pkgDir, existsFile, readFile) {
  const pkgJson = join(pkgDir, 'package.json');
  if (!existsFile(pkgJson)) return null;
  try {
    const ver = JSON.parse(readFile(pkgJson, 'utf8'))?.version;
    return typeof ver === 'string' && /^[\w.-]+$/.test(ver) ? ver : null;
  } catch {
    return null;
  }
}

function resolveGrokNativeBinary(root, { platform = process.platform, arch = process.arch, base = DATA_DIR, existsFile = existsSync, readFile = readFileSync } = {}) {
  const exe = platform === 'win32' ? '.exe' : '';
  const binName = `grok${exe}`;
  const pkgDir = join(root, '@xai-official', 'grok');
  const platName = `grok-${platform}-${arch}`;
  const candidates = [
    join(pkgDir, 'node_modules', '@xai-official', platName),
    join(root, '@xai-official', platName),
  ];
  const platformDir = candidates.find((dir) => existsFile(join(dir, 'bin', `${binName}.br`)) || existsFile(join(dir, 'bin', binName)));
  if (!platformDir) return null;

  const binaryPath = join(platformDir, 'bin', binName);
  const brotliPath = `${binaryPath}.br`;
  const version = readGrokPackageVersion(pkgDir, existsFile, readFile) ?? 'current';
  const cacheDir = join(base, 'bin');
  const destPath = join(cacheDir, `grok-${version}${exe}`);
  if (existsFile(destPath)) return destPath;

  const tmp = `${destPath}.tmp.${process.pid}`;
  try {
    mkdirSync(cacheDir, { recursive: true });
    if (existsFile(brotliPath)) {
      writeFileSync(tmp, brotliDecompressSync(readFile(brotliPath)));
    } else if (existsFile(binaryPath)) {
      copyFileSync(binaryPath, tmp);
    } else {
      return null;
    }
    if (platform !== 'win32') chmodSync(tmp, 0o755);
    renameSync(tmp, destPath);
    return destPath;
  } catch {
    return null;
  } finally {
    try { unlinkSync(tmp); } catch { /* ignore */ }
  }
}

function resolveGrokLaunch(command, { platform = process.platform, arch = process.arch, execPath = process.execPath, env = process.env, base = DATA_DIR, existsFile = existsSync, readFile = readFileSync, run = execFileSync } = {}) {
  const npmCli = env?.npm_execpath && existsFile(env.npm_execpath) ? env.npm_execpath : join(dirname(execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const hasNpmCli = existsFile(npmCli);
  if (!hasNpmCli && platform === 'win32') return null;
  let root;
  try {
    root = hasNpmCli
      ? run(execPath, [npmCli, 'root', '-g'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000, windowsHide: true }).trim()
      : run('npm', ['root', '-g'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000, windowsHide: true }).trim();
  } catch {
    return null;
  }
  if (!root) return null;
  if (platform === 'win32') {
    const win = (p) => String(p ?? '').replace(/\//g, '\\').toLowerCase();
    if (win(command) !== 'grok' && !win(command).startsWith(win(dirname(root)))) return null;
  } else if (command !== 'grok' && !String(command ?? '').startsWith(dirname(dirname(root)))) {
    return null;
  }

  const nativeBin = resolveGrokNativeBinary(root, { platform, arch, base, existsFile, readFile });
  if (nativeBin) return { command: nativeBin, args: [], noShell: true };

  if (platform !== 'win32') return null;
  const bin = join(root, '@xai-official', 'grok', 'bin', 'grok');
  if (!existsFile(bin)) return null;
  return { command: execPath, args: [bin], noShell: true };
}

export function grokLaunch(command, deps = {}) {
  const injected = Object.keys(deps).length > 0;
  if (!injected && grokLaunchCache.has(command)) return grokLaunchCache.get(command);
  const result = resolveGrokLaunch(command, deps);
  if (!injected) {
    grokLaunchCache.set(command, result);
    if (result && !result.args.length && !grokBinsCleaned) {
      grokBinsCleaned = true;
      cleanupGrokHomeBins();
    }
  }
  return result;
}
