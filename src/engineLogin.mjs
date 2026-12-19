// Вход из бота двумя способами:
//   • ACP `authenticate` (Codex): ссылку и код агент присылает обратным запросом `elicitation/create`;
//   • команда CLI (Grok, Copilot): `grok login --device-auth` / `copilot login --device-code` печатают ссылку и код
//     и завершаются сами, когда вход подтверждён.
// Секретов в чате нет: код одноразовый и виден только тому, кто открыл ссылку. Процессы входа закрываются при отмене.
import { spawnCommand, killTree } from './acp.mjs';
import { appIsolationEnv, stripIsolationEnv } from './app/environment.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname } from 'node:path';
import { envMatcher } from './engines/contract.mjs';
import { agentEnv, createAgent, engineCommand, isPersonalWho, stripSharedAuth } from './engines.mjs';

/** Вход не состоялся: code — 'cancelled' (отменил пользователь), 'timeout', 'failed'. */
export class LoginError extends Error {
  constructor(code, message = code) {
    super(message);
    this.code = code;
  }
}

/**
 * Движки со входом из бота: способ ACP или команда CLI (общий вход администратора или личный вход сотрудника)
 * либо личный ключ API, который сотрудник присылает сообщением (personal.keys).
 */
export const loginEngineList = (engines) =>
  Object.values(engines ?? {}).filter((engine) => [engine.loginFromBot, engine.personal?.login].some((spec) => spec && (spec.acp || spec.command)) || engine.personal?.keys);

/** Убирает ANSI escape-коды (цвета, подчёркивание, OSC-ссылки), чтобы они не портили URL, код и токен. */
// eslint-disable-next-line no-control-regex
const stripAnsi = (text) => String(text ?? '').replace(/\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|\[[0-?]*[ -/]*[@-~])/g, '');

/**
 * Код из ссылки (`?user_code=DN35-BVPB`) или из текста CLI:
 * «Confirm this code in your browser: DN35-BVPB», «enter code 4B94-E918», «enter this code: ABCD-EFGH».
 * Ссылки из поиска исключаются: у Antigravity код в выводе не печатается, его присылает пользователь.
 */
export function loginCode(text) {
  const source = stripAnsi(text);
  const fromUrl = /[?&]user_code=([A-Za-z0-9-]+)/.exec(source)?.[1];
  if (fromUrl) return fromUrl;
  const plain = source.replace(/https?:\/\/\S+/g, ' ');
  const labelled = /\bcode\b[\s\S]{0,60}?\b([A-Z0-9]{3,}(?:-[A-Z0-9]+)+)\b/i.exec(plain)?.[1];
  if (labelled) return labelled;
  return /\b([A-Z0-9]{4,}-[A-Z0-9]{3,})\b/.exec(plain)?.[1] ?? null;
}

/** Ссылка и код из вывода CLI (null, пока не видно ссылку). */
export function parseLoginNotice(text) {
  const clean = stripAnsi(text);
  const url = /(https?:\/\/[^\s"'<>]+)/.exec(clean)?.[1];
  return url ? { url, code: loginCode(clean) } : null;
}

/** Последние строки вывода — для сообщения об ошибке (токенов CLI не печатает). */
const lastLines = (text, count = 3) => stripAnsi(text).trim().split(/\r?\n/).filter(Boolean).slice(-count).join(' | ');

/**
 * Вход через ACP: initialize + authenticate, без сессии. Процесс агента закрывается в любом случае.
 * @param {object} engine адаптер с loginFromBot.acp (или personal.login.acp)
 * @param {{who?: object|null, onElicitation: (p: object) => Promise<object>, timeoutMs?: number, create?: Function, spec?: {acp?: string}}} opts
 *   spec — способ входа (по умолчанию общий loginFromBot; для личного входа сотрудника — personal.login)
 * @returns {{agent: object, done: Promise<boolean>}}
 */
export function runEngineLogin(engine, { who = null, onElicitation, timeoutMs = 600_000, create = createAgent, spec = engine.loginFromBot } = {}) {
  const agent = create(engine, {
    cwd: tmpdir(),
    who,
    onElicitation,
    onPermission: async () => ({ outcome: 'cancelled' }),
  });
  const done = (async () => {
    try {
      return await agent.login(spec.acp, { timeoutMs });
    } finally {
      agent.close();
    }
  })();
  return { agent, done };
}

/**
 * Вход через команду CLI: ссылка и код берутся из вывода, успех — код возврата 0 (CLI завершается сам).
 * Если `prompt`, пользователь присылает код/финальный URL в stdin процесса; если `capture: 'token'`, токен
 * забирается из вывода и отдаётся в onToken (в чат он не попадает).
 * @param {object} engine адаптер с loginFromBot.command (или personal.login.command)
 * @param {{who?: object|null, onNotice?: (p: {url: string, code: string|null}) => void, onToken?: (token: string) => void,
 *   timeoutMs?: number, spawn?: Function, envFor?: Function, spec?: object}} opts
 *   spec — способ входа (по умолчанию общий loginFromBot; для личного входа сотрудника — personal.login). Личный вход
 *   (who.auth.mode === 'personal') идёт в каталоге сотрудника и без ключей администратора.
 * @returns {{cancel: () => void, send: (text: string) => boolean, done: Promise<boolean>}}
 */
export function runCommandLogin(engine, { who = null, onNotice, onToken, timeoutMs = 600_000, spawn: spawnFn = spawnCommand, envFor = agentEnv, spec = engine.loginFromBot } = {}) {
  const args = typeof spec.command === 'function' ? spec.command(who) : [...spec.command];
  const personal = isPersonalWho(engine, who);
  const inherited = envFor(engine, process.env, { personal });
  if (who?.envHome) stripIsolationEnv(inherited);
  const shared = { ...inherited, ...(engine.processEnv ? engine.processEnv(who) : {}) };
  const env = { ...(personal ? stripSharedAuth(engine, shared) : shared), ...(who?.envHome ? appIsolationEnv(who.envHome) : {}), ...(personal ? engine.personal.env(who) : {}), ...(spec.env ? spec.env(who) : {}) };
  // Вход по учётной записи: ключи API и токены движка из окружения убираем, иначе CLI может «войти» по ним
  // и не показать ссылку с кодом.
  const authOwn = envMatcher(engine.authEnv);
  const ownKeys = new Set((engine.apiKeys ?? []).map((key) => key.toUpperCase()));
  for (const key of Object.keys(env)) {
    if (ownKeys.has(key.toUpperCase()) || authOwn(key)) delete env[key];
  }
  let proc = null;
  let timer = null;
  let noticeTimer = null;
  let settled = false;
  let cancelled = false;
  let buffer = '';
  let announced = false;
  const done = new Promise((resolve, reject) => {
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (noticeTimer) clearTimeout(noticeTimer);
      fn(value);
    };
    const fail = (code, message) => finish(reject, new LoginError(code, message));
    const emitNotice = (notice) => {
      if (announced) return;
      announced = true;
      if (noticeTimer) {
        clearTimeout(noticeTimer);
        noticeTimer = null;
      }
      onNotice?.(notice);
    };
    const feed = (chunk) => {
      buffer += String(chunk);
      if (buffer.length > 20_000) buffer = buffer.slice(-20_000);
      if (announced) return;
      const notice = parseLoginNotice(buffer);
      if (!notice) return;
      // Если CLI печатает ссылку и код отдельными чанками (без prompt), даём коду немного времени дойти
      if (!spec.prompt && !notice.code) {
        if (!noticeTimer) {
          noticeTimer = setTimeout(() => {
            noticeTimer = null;
            const latest = parseLoginNotice(buffer);
            if (latest) emitNotice(latest);
          }, 150);
          noticeTimer.unref?.();
        }
        return;
      }
      emitNotice(notice);
    };
    timer = setTimeout(() => {
      killTree(proc);
      fail('timeout', 'время входа истекло');
    }, timeoutMs);
    timer.unref?.();
    try {
      proc = spawnFn(engineCommand(engine), args, { cwd: tmpdir(), env, stdio: [spec.prompt ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
    } catch (e) {
      clearTimeout(timer);
      settled = true;
      reject(new LoginError('failed', e.message));
      return;
    }
    proc.stdout?.on('data', feed);
    proc.stderr?.on('data', feed);
    proc.stdin?.on?.('error', () => {});
    proc.on('error', (e) => fail('failed', e.message));
    proc.on('close', (code) => {
      if (cancelled) return fail('cancelled', 'вход отменён');
      const cleanBuffer = stripAnsi(buffer);
      if (code !== 0) {
        const safeOutput = spec.tokenPattern ? cleanBuffer.replace(spec.tokenPattern, '[REDACTED]') : cleanBuffer;
        return fail('failed', lastLines(safeOutput) || `код ${code}`);
      }
      let token = null;
      if (spec.capture === 'token') {
        token = spec.tokenPattern.exec(cleanBuffer)?.[1] ?? null;
        if (!token) return fail('failed', 'CLI не выдал токен');
      }
      if (spec.marker) {
        try {
          const marker = spec.marker(who);
          mkdirSync(dirname(marker), { recursive: true });
          writeFileSync(marker, `${new Date().toISOString()}\n`);
        } catch {
          /* отметка не критична: вход уже состоялся */
        }
      }
      if (token) onToken?.(token);
      return finish(resolve, true);
    });
  });
  const cancel = () => {
    if (settled) return;
    cancelled = true;
    killTree(proc);
  };
  const send = (text) => {
    const line = String(text ?? '').trim();
    if (settled || !line || !proc?.stdin || proc.stdin.destroyed) return false;
    try {
      proc.stdin.write(`${line}\n`);
      return true;
    } catch {
      return false;
    }
  };
  return { cancel, send, done };
}
