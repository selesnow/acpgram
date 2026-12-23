// Минимальный клиент Agent Client Protocol (JSON-RPC 2.0, построчный JSON по stdin/stdout)
// для запуска ACP-агента (Gemini CLI, Claude Code, Antigravity CLI, Codex, OpenCode) как подпроцесса. Движки — в engines.mjs.
import { spawn, spawnSync } from 'node:child_process';
import { i18nError } from './i18n.mjs';
import { log, logError } from './log.mjs';
import { resolveProgram } from './winsvc.mjs';

const IS_WIN = process.platform === 'win32';
const ALREADY_AUTHENTICATED = /already authenticated|already logged in|already signed in|already authorized|уже авторизован|уже вошёл|уже выполнен вход/i;
const AUTH_REQUIRED = /authentication required|not authenticated|unauthorized|требуется (?:вход|аутентификация)|не авторизован/i;

const reverseFallback = () => ({ outcome: 'cancelled' });

export const isAlreadyAuthenticatedError = (error) => ALREADY_AUTHENTICATED.test(String(error?.message ?? error ?? ''));
export const isAuthRequiredError = (error) => AUTH_REQUIRED.test(String(error?.message ?? error ?? ''));
/** Команды и навыки, объявленные агентом: имя без «/» и описание; null — сообщение не о командах. */
export const availableCommandList = (payload) => {
  const list = payload?.availableCommands ?? payload?.params?.availableCommands;
  if (!Array.isArray(list)) return null;
  return list
    .map((c) => ({ name: String(typeof c === 'string' ? c : c?.name ?? '').replace(/^\/+/, ''), description: String(c?.description ?? '') }))
    .filter((c) => c.name);
};
export const availableCommandNames = (payload) => {
  const list = availableCommandList(payload);
  return list && new Set(list.map((c) => c.name.toLowerCase()));
};

/** Запуск команды с учётом ОС. На Windows .cmd запускается только через оболочку. */
export function spawnCommand(command, args, opts = {}) {
  const { noShell = false, ...spawnOpts } = opts;
  if (IS_WIN && !noShell) {
    const q = (s) => (/\s/.test(s) ? `"${s}"` : s);
    // полный путь по PATH: имя без пути cmd.exe искал бы сначала в рабочей папке (у агента это папка проекта)
    const program = resolveProgram(command, { env: spawnOpts.env ?? process.env, shell: true });
    return spawn([program, ...args].map(q).join(' '), { ...spawnOpts, shell: true, windowsHide: true });
  }
  // своя группа процессов, чтобы при остановке завершить и всех потомков
  return spawn(command, args, { ...spawnOpts, ...(IS_WIN ? { windowsHide: true } : { detached: true }) });
}

// При остановке бота процессы агентов завершаются синхронно: бот сразу выходит, и асинхронный taskkill мог не успеть.
let syncKill = false;
/** Включает синхронное завершение процессов (вызывается перед остановкой бота). */
export const setSyncKill = (on = true) => {
  syncKill = on;
};
/** Текущий режим завершения процессов: вызывающий восстанавливает его после временного включения. */
export const syncKillEnabled = () => syncKill;

/**
 * Завершает процесс вместе со всеми дочерними. На Windows — taskkill /T; обычно асинхронно: синхронный вызов
 * занимает 0,1–0,5 с, и на это время замирал весь бот (закрытие сессии, простой, /close).
 */
export function killTree(proc, graceMs = 3000) {
  if (!proc?.pid) return;
  if (IS_WIN) {
    const args = ['/pid', String(proc.pid), '/T', '/F'];
    const taskkill = resolveProgram('taskkill');
    if (syncKill) spawnSync(taskkill, args, { windowsHide: true });
    else spawn(taskkill, args, { windowsHide: true, stdio: 'ignore' }).on('error', (e) => logError('[acp] taskkill:', e.message));
    return;
  }
  const signal = (sig) => {
    for (const pid of [-proc.pid, proc.pid]) {
      try {
        process.kill(pid, sig);
      } catch {
        /* процесс или группа уже завершились */
      }
    }
  };
  signal('SIGTERM');
  setTimeout(() => signal('SIGKILL'), graceMs).unref();
}

/**
 * Проверяет, что команда агента запускается: `<команда> --version`.
 * env — окружение процесса целиком (без него — окружение бота как есть).
 * @returns {Promise<{ok: boolean, version?: string, error?: string, timeout?: boolean}>}
 */
export function checkCommand(command, args = ['--version'], timeoutMs = 60_000, env = null) {
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    let proc;
    try {
      proc = spawnCommand(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...(env ? { env } : {}) });
    } catch (e) {
      return resolve({ ok: false, error: e.message });
    }
    const timer = setTimeout(() => {
      killTree(proc, 0);
      resolve({ ok: false, timeout: true, error: `нет ответа за ${timeoutMs / 1000} с`, errorI18n: { key: 'err.checkTimeout', vars: { sec: timeoutMs / 1000 } } });
    }, timeoutMs);
    proc.stdout.on('data', (d) => (out += d));
    proc.stderr.on('data', (d) => (err += d));
    proc.on('error', (e) => {
      clearTimeout(timer);
      resolve({ ok: false, error: e.message });
    });
    // 'close', а не 'exit': к 'exit' вывод процесса может быть ещё не дочитан — версия оказалась бы пустой
    // (и проверка минимальной версии движка пропустила бы старый), так изредка случалось на Linux
    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? { ok: true, version: out.trim() } : { ok: false, error: (err || out).trim().split(/\r?\n/).slice(-3).join(' | ') || `код ${code}`, errorI18n: { key: 'err.checkExit', vars: { code } } });
    });
  });
}

/**
 * Фильтр служебного вывода агента в stderr: строки по line (RegExp) и многострочные блоки block {start, end} —
 * от строки, где совпал start, до строки, где совпал end (включительно; не дольше 60 строк — на случай, если конца нет).
 * Возвращает функцию line → true, если строку в лог не писать.
 */
export function quietStderrFilter(line = null, block = null) {
  let inBlock = 0;
  return (l) => {
    if (inBlock) {
      inBlock = block.end.test(l) || inBlock >= 60 ? 0 : inBlock + 1;
      return true;
    }
    if (block?.start.test(l)) {
      inBlock = 1;
      return true;
    }
    return Boolean(line?.test(l));
  };
}

/** Предел длины одной строки stdout/stderr агента: без него readline копил бы гигабайты до перевода строки. */
export const MAX_LINE_BYTES = 32 * 1024 * 1024;
const MAX_LINE_MB = Math.round(MAX_LINE_BYTES / 1024 / 1024);

/**
 * Построчное чтение потока с жёстким пределом длины строки. После превышения остаток потока не накапливается
 * (и не разбирается), а вызывается onOverflow — вызывающий решает, остановить агента или только написать в журнал.
 */
export function readLines(stream, onLine, { maxBytes = MAX_LINE_BYTES, onOverflow } = {}) {
  stream.setEncoding('utf8');
  let buf = '';
  let bytes = 0;
  let overflowed = false;
  const overflow = () => {
    if (overflowed) return;
    overflowed = true;
    buf = '';
    bytes = 0;
    onOverflow?.(maxBytes);
  };
  const push = (part) => {
    if (overflowed || !part) return;
    const n = Buffer.byteLength(part);
    if (bytes + n > maxBytes) return overflow();
    buf += part;
    bytes += n;
  };
  const emit = () => {
    if (overflowed) return;
    const line = buf.endsWith('\r') ? buf.slice(0, -1) : buf;
    buf = '';
    bytes = 0;
    onLine?.(line);
  };
  stream.on('data', (chunk) => {
    if (overflowed) return;
    let rest = String(chunk);
    for (;;) {
      const i = rest.indexOf('\n');
      if (i < 0) {
        push(rest);
        return;
      }
      push(rest.slice(0, i));
      if (overflowed) return;
      emit();
      rest = rest.slice(i + 1);
    }
  });
  stream.on('end', () => {
    if (!overflowed && (buf || bytes)) emit();
  });
  stream.on('error', (e) => logError('[acp] поток агента:', e.message));
}

export class AcpAgent {
  /**
   * @param {object} o
   * @param {string} o.cwd             рабочая папка агента
   * @param {string} o.command         команда запуска агента
   * @param {string[]} [o.args]         аргументы режима ACP
   * @param {string} [o.name]           название агента для логов
   * @param {Record<string,string>} [o.env]  окружение процесса агента целиком (engines.agentEnv: без токена бота); без него — окружение бота
   * @param {(p:object)=>Promise<object>} [o.onPermission]  обработчик session/request_permission, возвращает outcome
   * @param {(p:object)=>Promise<object>} [o.onElicitation]  обработчик elicitation/create (вход по коду), возвращает
   *   { action: 'accept' | 'decline' | 'cancel' }
   * @param {(u:object)=>void} [o.onUpdate]                 обработчик session/update
   * @param {(code:number|null)=>void} [o.onExit]
   */
  constructor({ cwd, command, args = [], name = command, env = null, who = null, noShell = false, quietStderr = null, quietStderrBlock = null, reverseRequests = null, onPermission, onQuestion, onPlan, onElicitation, onUpdate, onExit }) {
    this.quietStderr = quietStderr; // RegExp служебных строк stderr, которые не пишем в лог бота
    this.quietStderrBlock = quietStderrBlock; // {start, end}: многострочный служебный блок stderr (трассировка), пропускается целиком
    this.noShell = noShell;
    this.cwd = cwd;
    this.name = name;
    this.command = command;
    this.args = args;
    this.env = env;
    this.who = who;
    this.onPermission = onPermission;
    this.onQuestion = onQuestion;
    this.onPlan = onPlan;
    this.onElicitation = onElicitation;
    this.reverseRequests = reverseRequests;
    this.onUpdate = onUpdate;
    this.onExit = onExit;
    this.nextId = 1;
    this.pending = new Map();
    this.sessionId = null;
    this.commandList = null;
    this.proc = null;
    this.closed = false;
    this.resumeFailed = false;
    this.caps = {}; // agentCapabilities из ответа initialize
  }

  start() {
    // окружение задаётся целиком: с окружением бота не смешивается, иначе в него вернулся бы токен бота
    this.proc = spawnCommand(this.command, this.args, { cwd: this.cwd, stdio: ['pipe', 'pipe', 'pipe'], noShell: this.noShell, ...(this.env ? { env: this.env } : {}) });
    // ошибка разбора одной строки агента не должна ронять бота (обработчик асинхронный: без catch это необработанное отклонение)
    readLines(this.proc.stdout, (l) => this.#onLine(l).catch((e) => logError(`[${this.name}] строка агента не обработана:`, e.message)), {
      onOverflow: () => {
        logError(`[${this.name}] строка длиннее ${MAX_LINE_MB} МБ — агент завершён`);
        killTree(this.proc);
        this.#finish(null, () => i18nError(`${this.name}: строка агента больше ${MAX_LINE_MB} МБ`, 'err.agentLineTooLong', { engine: this.name, mb: MAX_LINE_MB }));
      },
    });
    const skip = quietStderrFilter(this.quietStderr, this.quietStderrBlock);
    readLines(this.proc.stderr, (l) => {
      if (!skip(l)) logError(`[${this.name}:stderr]`, l);
    }, {
      onOverflow: () => logError(`[${this.name}:stderr] строка длиннее ${MAX_LINE_MB} МБ — дальнейший вывод игнорируется`),
    });
    // запись в уже завершившийся процесс (EPIPE) не должна ронять бота
    this.proc.stdin.on('error', (e) => logError('[acp] stdin:', e.message));
    // команда не найдена и т.п.: без обработчика 'error' Node уронит весь бот, а 'exit' может не прийти
    this.proc.on('error', (e) => this.#finish(null, () => i18nError(`не удалось запустить ${this.command}: ${e.message}`, 'err.agentSpawn', { command: this.command, msg: e.message })));
    this.proc.on('exit', (code) => this.#finish(code, () => i18nError(`${this.name} завершился (код ${code})`, 'err.agentExit', { engine: this.name, code })));
  }

  #finished = false;
  /** @param {() => Error} makeError ошибка для каждого запроса, который ждал ответа */
  #finish(code, makeError) {
    if (this.#finished) return;
    this.#finished = true;
    this.closed = true;
    for (const { reject } of this.pending.values()) reject(makeError());
    this.pending.clear();
    this.onExit?.(code);
  }

  /**
   * @param {string} [mode] режим сессии ACP (у каждого движка свои, см. engines.mjs); если не задан — режим агента по умолчанию
   * @param {{resume?: string, timeoutMs?: number}} [opts] resume — id ранее созданной сессии ACP, которую нужно загрузить
   *   вместо новой; timeoutMs — сколько ждать запуска (агент мог зависнуть, например, на входе в аккаунт): по истечении
   *   процесс завершается, а ошибка получает code = 'START_TIMEOUT'. 0 — без ограничения.
   */
  async init(mode, { resume, timeoutMs = 0 } = {}) {
    if (!timeoutMs) return this.#init(mode, { resume });
    let timer;
    const limit = new Promise((_, reject) => {
      timer = setTimeout(() => reject(i18nError(`${this.name}: нет ответа за ${Math.round(timeoutMs / 1000)} с`, 'err.agentNoReply', { engine: this.name, sec: Math.round(timeoutMs / 1000) }, { code: 'START_TIMEOUT' })), timeoutMs);
    });
    try {
      return await Promise.race([this.#init(mode, { resume }), limit]);
    } catch (e) {
      if (e.code === 'START_TIMEOUT') this.close();
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Общая для всех движков аутентификация ACP: метод берётся из authMethods ответа initialize,
   * предпочтения и обязательные переменные окружения — из engine.auth (engines.mjs).
   */
  async #authenticate(init) {
    const cfg = this.engine?.auth;
    if (!cfg) return false;
    const methods = (Array.isArray(init?.authMethods) ? init.authMethods : [])
      .map((m) => (typeof m === 'string' ? { id: m } : m))
      .filter((m) => m?.id);
    const source = this.env ?? process.env;
    let method = null;
    for (const id of cfg.prefer ?? []) {
      const found = methods.find((m) => m.id === id);
      if (!found) continue;
      const envVar = cfg.env?.[id];
      if (envVar && !source[envVar]) continue;
      method = found;
      break;
    }
    if (!method && !methods.length && cfg.fallback) {
      const envVar = cfg.env?.[cfg.fallback];
      if (!envVar || source[envVar]) method = { id: cfg.fallback };
    }
    if (!method) return false;
    const params = { methodId: method.id, ...(cfg.params ?? {}) };
    if (cfg.meta) params._meta = cfg.meta;
    try {
      await this.request('authenticate', params);
    } catch (e) {
      if (!cfg.ignoreAlreadyAuthenticated || !isAlreadyAuthenticatedError(e)) throw e;
      logError(`[${this.name}] authenticate: ${e.message}; продолжаем с уже сохранённым входом`);
    }
    return true;
  }

  /** Поля сессии, которые движок передаёт сам (Grok: yoloMode для «Полного»). */
  #sessionParams(mode) {
    const extra = this.engine?.sessionParams?.(mode, this.who) ?? {};
    return { cwd: this.cwd, mcpServers: [], ...extra };
  }

  #init(mode, { resume } = {}) {
    return this.#initialize().then((init) => this.#openSession(mode, { resume, init }));
  }

  /**
   * initialize без создания сессии: возможности агента и способы входа. Нужен и обычной сессии, и входу из бота.
   * @returns {Promise<object>} ответ initialize
   */
  async #initialize() {
    this.start();
    const init = await this.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: this.engine?.clientCapabilities ?? { fs: { readTextFile: false, writeTextFile: false } },
    });
    this.caps = init?.agentCapabilities ?? {}; // что принимает агент (promptCapabilities.image и др.)
    this.authMethods = Array.isArray(init?.authMethods) ? init.authMethods : []; // способы входа из initialize
    return init;
  }

  /** Создание или загрузка сессии после initialize. */
  async #openSession(mode, { resume, init } = {}) {
    const lazy = Boolean(this.engine?.lazyAuth);
    if (!lazy) await this.#authenticate(init);
    const openSession = async () => {
      let loaded = false;
      let res;
      if (resume) {
        try {
          res = await this.request('session/load', { sessionId: resume, ...this.#sessionParams(mode) });
          loaded = true;
        } catch (e) {
          if (this.closed) throw e;
          if (lazy && isAuthRequiredError(e)) throw e;
          logError(`[${this.name}] session/load ${resume}: ${e.message}; начинаем новую сессию`);
        }
      }
      if (!loaded) res = await this.request('session/new', this.#sessionParams(mode));
      return { loaded, res };
    };
    let opened;
    try {
      opened = await openSession();
    } catch (e) {
      if (!lazy || !isAuthRequiredError(e)) throw e;
      const authenticated = await this.#authenticate(init);
      if (!authenticated) throw e;
      opened = { loaded: false, res: await this.request('session/new', this.#sessionParams(mode)) };
    }
    const { loaded, res } = opened;
    const list = availableCommandList(res);
    if (list) {
      this.commandList = list;
      this.commands = availableCommandNames(res);
    }
    this.resumeFailed = Boolean(resume && !loaded);
    this.sessionId = loaded && resume ? resume : res.sessionId;
    if (loaded) await this.#settle();
    this.mode = res?.modes?.currentModeId ?? null;
    if (!this.engine?.skipSessionMode && mode && mode !== this.mode) {
      await this.request('session/set_mode', { sessionId: this.sessionId, modeId: mode });
      this.mode = mode;
    }
    return res;
  }

  /** @param {string | object[]} input текст или готовые блоки содержимого ACP (text, image, ...) */
  prompt(input) {
    return this.request('session/prompt', {
      sessionId: this.sessionId,
      prompt: typeof input === 'string' ? [{ type: 'text', text: input }] : input,
    });
  }

  cancel() {
    if (this.sessionId) this.#write({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: this.sessionId } });
  }

  /**
   * Вход из бота: initialize и authenticate выбранным способом, без создания сессии.
   * Обратные запросы агента (elicitation/create — ссылка и код) идут в onElicitation.
   * @param {string} methodId способ из authMethods ответа initialize
   * @param {{timeoutMs?: number}} [opts] timeoutMs — сколько ждать подтверждения входа (0 — без ограничения)
   */
  async login(methodId, { timeoutMs = 0 } = {}) {
    await this.#initialize();
    const supported = this.authMethods.map((m) => (typeof m === 'string' ? m : m?.id)).filter(Boolean);
    if (!supported.includes(methodId)) {
      throw i18nError(`${this.name}: способ входа «${methodId}» не поддерживается`, 'err.loginMethodUnsupported', { engine: this.name, method: methodId });
    }
    await this.request('authenticate', { methodId }, timeoutMs);
    return true;
  }

  /** @param {number} [timeoutMs] сколько ждать ответа (0 — без ограничения) */
  request(method, params, timeoutMs = 0) {
    // процесс уже закрыт или завершился: ответа не будет, иначе промис повиснет навсегда
    if (this.closed) return Promise.reject(i18nError(`${this.name}: процесс агента уже завершён`, 'err.agentClosed', { engine: this.name }));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = timeoutMs
        ? setTimeout(() => {
          if (this.pending.delete(id)) reject(i18nError(`${this.name}: нет ответа на ${method} за ${Math.round(timeoutMs / 1000)} с`, 'err.agentNoReply', { engine: this.name, sec: Math.round(timeoutMs / 1000) }));
        }, timeoutMs)
        : null;
      timer?.unref?.();
      const done = (fn) => (value) => {
        if (timer) clearTimeout(timer);
        fn(value);
      };
      this.pending.set(id, { resolve: done(resolve), reject: done(reject) });
      try {
        this.#write({ jsonrpc: '2.0', id, method, params });
      } catch (e) {
        this.pending.delete(id);
        if (timer) clearTimeout(timer);
        reject(e);
      }
    });
  }

  close() {
    if (this.closed || !this.proc) return;
    this.closed = true;
    // завершаем всё дерево процессов (оболочка -> node -> агент)
    killTree(this.proc);
  }

  /** Ждёт, пока агент перестанет присылать session/update (не дольше maxMs). */
  async #settle(quietMs = 1000, maxMs = 8000) {
    const start = Date.now();
    this.lastUpdateAt = Date.now();
    while (!this.closed && Date.now() - this.lastUpdateAt < quietMs && Date.now() - start < maxMs) {
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  #write(obj) {
    this.proc.stdin.write(JSON.stringify(obj) + '\n');
  }

  async #onLine(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return; // не JSON-RPC (например, служебный вывод) — игнорируем
    }
    if (!msg || typeof msg !== 'object') return; // «null», число, строка — тоже валидный JSON, но не сообщение
    // ответ на наш запрос
    if (msg.id !== undefined && !msg.method) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`ACP ${msg.error.code}: ${msg.error.message}`));
      else p.resolve(msg.result);
      return;
    }
    // запрос от агента
    if (msg.id !== undefined && msg.method) {
      const own = (map) => (map && Object.hasOwn(map, msg.method) ? map[msg.method] : null);
      const reverse = own(this.reverseRequests) ?? own(this.engine?.reverseRequests);
      const isElicitation = reverse === 'onElicitation';
      if (reverse === 'onQuestion' || reverse === 'onPlan' || isElicitation) {
        // Обработчика может не быть (план без onPlan) — fail-closed: cancelled для вопроса, cancel для входа по коду.
        let result = isElicitation ? { action: 'cancel' } : reverseFallback();
        const handler = this[reverse];
        if (handler) {
          try {
            result = (await handler(msg.params)) ?? result;
          } catch (e) {
            logError(`[acp] ${msg.method}:`, e.message);
          }
        }
        this.#write({ jsonrpc: '2.0', id: msg.id, result });
      } else if (msg.method === 'session/request_permission' && this.onPermission) {
        let outcome;
        try {
          outcome = await this.onPermission(msg.params);
        } catch {
          outcome = { outcome: 'cancelled' };
        }
        this.#write({ jsonrpc: '2.0', id: msg.id, result: { outcome } });
      } else {
        if (process.env.ACPGRAM_DEBUG === '1') log('[acp] неизвестный метод:', msg.method);
        this.#write({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not supported' } });
      }
      return;
    }
    // уведомление
    if (msg.method === 'session/update') {
      this.lastUpdateAt = Date.now();
      try {
        this.onUpdate?.(msg.params.update);
      } catch (e) {
        logError('[acp] ошибка в обработчике обновления:', e.message); // не роняем бота
      }
    }
  }
}
