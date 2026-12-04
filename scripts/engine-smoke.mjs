// Живая проверка совместимости установленных движков (opt-in): версия, initialize, session/new, каталог.
// Запуск: ENGINE_SMOKE=1 node scripts/engine-smoke.mjs
// Пробный запрос к модели (тратит токены): ENGINE_SMOKE_PROMPT=1
// Код возврата 0 — движок по умолчанию ответил и ни один установленный движок не упал в ACP; отсутствующие CLI пропускаются.
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENV_PATH, positiveEnv } from '../src/app.mjs';

// .env нужен и для локального запуска: команды движков, DEFAULT_ENGINE и ключи API.
if (existsSync(ENV_PATH)) process.loadEnvFile(ENV_PATH);
else if (existsSync('.env')) process.loadEnvFile('.env');

const {
  DEFAULT_ENGINE,
  ENGINES,
  checkEngines,
  createAgent,
  engineMode,
  parseCatalog,
} = await import('../src/engines.mjs');

if (process.env.ENGINE_SMOKE !== '1') {
  console.error('Живая проверка движков отключена. Запуск: ENGINE_SMOKE=1 node scripts/engine-smoke.mjs');
  process.exit(2);
}

const TIMEOUT_MS = positiveEnv('ENGINE_SMOKE_TIMEOUT', 30) * 1000;
const SEND_PROMPT = process.env.ENGINE_SMOKE_PROMPT === '1';
const cwd = mkdtempSync(join(tmpdir(), 'acpgram-engine-smoke-'));
const home = join(cwd, 'home');
mkdirSync(home, { recursive: true });
const problems = [];
const skipped = [];
const closing = [];
let defaultOk = false;

/** Ждёт завершения процесса агента (не дольше 5 с): на Windows taskkill /T работает асинхронно. */
function waitExit(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 5000);
    timer.unref?.();
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function withTimeout(promise, ms, label) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}: тайм-аут ${ms / 1000} с`)), ms);
    timer.unref?.();
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/** CLI не найден — это пропуск, а не поломка ACP (в отличие от установленного, но не ответившего движка). */
const looksMissing = (check) => !check.tooOld && !check.timeout && /ENOENT|not recognized|not found|не найден|не распознан/i.test(String(check.error ?? ''));

try {
  console.log(`Проверка движков${SEND_PROMPT ? ' с пробным запросом' : ''}, тайм-аут ${TIMEOUT_MS / 1000} с.\n`);
  const checks = await checkEngines(Object.values(ENGINES), 15_000);
  for (const check of checks) {
    const engine = check.engine;
    if (!check.ok) {
      const reason = check.error ?? 'не установлен';
      if (looksMissing(check)) {
        console.log(`⏭ ${engine.id}: не установлен`);
        skipped.push(engine.id);
      } else {
        console.log(`❌ ${engine.id}: ${reason}`);
        problems.push(`${engine.id}: ${reason}`);
      }
      continue;
    }
    let extraEnv = null;
    if (engine.probe?.tempHomeEnv) {
      const tempHome = join(home, engine.id);
      mkdirSync(tempHome, { recursive: true });
      extraEnv = { [engine.probe.tempHomeEnv]: tempHome };
    }
    const agent = createAgent(engine, {
      cwd,
      who: { level: 'read' },
      extraEnv,
      onPermission: async () => ({ outcome: 'cancelled' }),
    });
    try {
      const res = await withTimeout(agent.init(engineMode(engine, { level: 'read' }), { timeoutMs: TIMEOUT_MS }), TIMEOUT_MS, `${engine.id} init`);
      const catalog = parseCatalog(engine, res);
      if (SEND_PROMPT) await withTimeout(agent.prompt('Ответь одним словом: ok'), TIMEOUT_MS, `${engine.id} prompt`);
      const mode = res?.modes?.currentModeId ?? engineMode(engine, { level: 'read' });
      const modeCount = Array.isArray(res?.modes?.availableModes) ? res.modes.availableModes.length : null;
      const auth = agent.authMethods?.length ?? 0;
      const modes = modeCount === null ? mode : `${mode} (${modeCount})`;
      console.log(`✅ ${engine.id} ${check.version ?? ''} — моделей ${catalog.models.length}, режим ${modes}, уровней ${catalog.efforts.length}, вход ${auth}`);
      if (engine.id === DEFAULT_ENGINE) defaultOk = true;
    } catch (error) {
      const reason = String(error?.message ?? error);
      console.log(`❌ ${engine.id}: ${reason}`);
      problems.push(`${engine.id}: ${reason}`);
    } finally {
      agent.close();
      closing.push(waitExit(agent.proc));
    }
  }
  await Promise.all(closing);
  if (skipped.length) console.log(`\nНе установлены: ${skipped.join(', ')}`);
  if (problems.length) console.log(`\nПроблемы: ${problems.join('; ')}`);
  if (!defaultOk) console.log(`\nДвижок по умолчанию (${DEFAULT_ENGINE}) не ответил.`);
} finally {
  // агенты завершаются асинхронно (taskkill /T): даём Windows освободить рабочий каталог
  try {
    rmSync(cwd, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  } catch (error) {
    console.warn(`⚠️ временный каталог не удалён: ${cwd} (${error.message})`);
  }
}

process.exitCode = defaultOk && !problems.length ? 0 : 1;
