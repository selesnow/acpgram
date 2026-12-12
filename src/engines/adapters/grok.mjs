import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { i18nError } from '../../i18n.mjs';
import { defineEngine } from '../contract.mjs';
import { grokAuthSource, grokHome, grokLaunch, grokProcessEnv } from '../helpers/grok.mjs';
import { removePersonalDir, removePersonalFiles } from '../helpers/personal.mjs';

/** Вход Grok через grok.com: у каждого сотрудника свой GROK_HOME, вход пишет в него сам CLI. */
const grokLogin = {
  command: (who) => ['login', '--device-auth', '--leader-socket', join(grokHome(who?.userId), 'login-leader.sock')],
  env: (who) => grokProcessEnv(who),
};

const GROK_VERSION = '1.0.92';
const GROK_OLD = /(version|версия).{0,80}(old|стар|below|ниже|required|нужна)|protocol version|too old|unsupported version/i;
const GROK_BROWSER = /browser|sign[ -]?in|log[ -]?in|grok\.com|oauth/i;
const GROK_NO_KEY = /\bXAI_API_KEY\b|api[ _-]?key|unauthori[sz]ed|credential|auth\.json|\b401\b/i;

/** Ошибки Grok: старая версия, браузерный вход, отсутствующий ключ — понятные пользователю подсказки. */
const grokFormatError = (e) => {
  if (e?.i18n) return e;
  const message = String(e?.message ?? e ?? '');
  if (GROK_OLD.test(message)) return i18nError(message, 'err.grok.old', { min: GROK_VERSION }, {}, { cause: e });
  if (GROK_BROWSER.test(message)) return i18nError(message, 'err.grok.browser', {}, {}, { cause: e });
  if (GROK_NO_KEY.test(message)) return i18nError(message, 'err.grok.noKey', {}, {}, { cause: e });
  return e;
};

/** Мастер: ключ xAI или уже выполненный вход на сервере; общий GROK_HOME не настраиваем. */
async function configureGrok({ prompt, env, tc, askKey }) {
  const hasKey = !!(env.XAI_API_KEY || process.env.XAI_API_KEY);
  console.log(tc('setup.grokNote'));
  const def = hasKey ? '1' : '2';
  let mode = (await prompt.ask(tc('setup.grokModeAsk'), def)).trim();
  if (!['1', '2'].includes(mode)) mode = def;
  if (mode === '1') await askKey('XAI_API_KEY', tc('setup.keyGrok'));
  else console.log(tc('setup.grokSkip'));
}

const grokToolName = (u) => {
  const raw = u.rawInput?.tool || u._meta?.['x.ai/tool']?.name || u.name || u._meta?.toolName || (u.sessionUpdate === 'tool_call' && u.title) || u.kind || u.toolCallId || 'tool';
  return String(raw).replace(/^(?:functions|tools|grok)\./i, '');
};

export default defineEngine({
  id: 'grok',
  label: 'Grok Build CLI',
  short: 'Grok',
  envVar: 'GROK_COMMAND',
  apiKeys: ['XAI_API_KEY'],
  defaultCommand: 'grok',
  // Флаги режима — у подкоманды agent (до transport). Корневой --permission-mode stdio не переключает.
  args: ['agent', 'stdio'],
  agentCommands: ['compact', 'plan'],
  versionArgs: ['version'],
  install: `npm i -g @xai-official/grok@${GROK_VERSION}`,
  installKey: 'install.grok',
  // Grok выдаётся только через /engine: движком по умолчанию его не выбираем.
  defaultAllowed: false,
  defaultOrder: 100,
  configDirs: ['.grok'],
  sandboxEnv: ['GROK_HOME'],
  minVersion: GROK_VERSION,
  // версия, на которой проверена интеграция; более новая — доступна с предупреждением
  testedVersion: GROK_VERSION,
  strictVersion: true,
  update: `npm i -g @xai-official/grok@${GROK_VERSION}`,
  // Живой initialize 1.0.92 объявляет xai.api_key и grok.com. cached_token в ответе нет.
  // grok.com открывает браузер — в боте его не выбираем. Вход из auth.json агент берёт сам, без authenticate.
  auth: {
    prefer: ['xai.api_key'],
    env: { 'xai.api_key': 'XAI_API_KEY' },
    fallback: 'xai.api_key',
    meta: { headless: true },
    ignoreAlreadyAuthenticated: true,
  },
  lazyAuth: true,
  clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
  // Обратные запросы x.ai: ядро применяет объявленное соответствие метода обработчику.
  reverseRequests: {
    'x.ai/ask_user_question': 'onQuestion',
    '_x.ai/ask_user_question': 'onQuestion',
    'x.ai/exit_plan_mode': 'onPlan',
    '_x.ai/exit_plan_mode': 'onPlan',
  },
  // Пробник каталога — в режиме чтения и в отдельном временном GROK_HOME.
  probe: { who: { level: 'read' }, tempHomeEnv: 'GROK_HOME' },
  // ACP session/set_mode plan не запрещает команды. «Чтение» режем списком инструментов.
  // У 1.0.92 --tools и --permission-mode принимаются только до подкоманды agent.
  // --always-approve подкоманда agent принимает. «Полный» дублирует это _meta.yoloMode.
  modes: { read: 'plan', normal: 'default', full: 'default' },
  modeRank: ['plan', 'default'],
  denyPermissionsInModes: ['plan'],
  // Флаги доступа вставляются вокруг подкоманды agent/stdio. Это знание CLI остаётся здесь, не в ядре.
  processArgs: (who, argv) => {
    const before = [];
    const after = [];
    // Пробник каталога приходит с level read и получает те же флаги, что и сотрудник на чтение.
    if (who?.admin || who?.level === 'full') after.push('--always-approve');
    else if (who?.level === 'read') before.push('--tools', 'read_file,grep,list_dir', '--permission-mode', 'dontAsk');
    if (!before.length && !after.length) return argv;
    const at = argv.indexOf('agent');
    if (at < 0) return [...before, ...after, ...argv];
    return [...argv.slice(0, at), ...before, ...argv.slice(at, at + 1), ...after, ...argv.slice(at + 1)];
  },
  // Постоянные правила Grok пишутся в проект и переживают сессию — из чата не даём.
  permanentOption: (o) => o.kind === 'allow_always' || /always|remember|save/i.test(String(o.optionId ?? '')),
  adminMode: 'default',
  // модели — в models.availableModels и дублем в configOptions; смена — session/set_model
  modelSource: 'models',
  autoModel: null,
  modelFilter: (m) => {
    const id = String(m?.raw?.modelId ?? m?.id ?? '');
    const caps = [m?.raw?.capabilities, m?.raw?.modelCapabilities, m?.raw?.outputModalities, m?.raw?.inputModalities, m?.raw?.modalities, m?.raw?.tags].map((v) => JSON.stringify(v ?? '')).join(' ');
    return !/^grok-imagine-(image|video)/i.test(id) && !/\b(image|video|imagen)\b/i.test(caps) && !/multi-agent/i.test(id);
  },
  effortConfig: null,
  autoEffort: null,
  // Не слать session/set_mode: у живого агента список режимов пуст, plan не равен «только чтение».
  skipSessionMode: true,
  // always-approve на сессии. Флага процесса недостаточно: load после рестарта leader снова спрашивает.
  sessionParams: (_mode, who) => (who?.admin || who?.level === 'full' ? { _meta: { yoloMode: true } } : {}),
  processEnv: (who) => grokProcessEnv(who),
  launch: (command) => grokLaunch(command),
  authStatus: (who) => grokAuthSource(who?.userId),
  // Вход из бота: `grok login --device-auth` печатает ссылку и код, а auth.json пишет в GROK_HOME сотрудника.
  loginFromBot: grokLogin,
  // Личный вход: тот же вход, но без общего ключа XAI_API_KEY (его процесс сотрудника не получает).
  personal: {
    env: (who) => grokProcessEnv(who),
    status: (who) => (existsSync(join(grokHome(who?.userId), 'auth.json')) ? 'login' : 'unknown'),
    login: grokLogin,
    logout: (who) => removePersonalFiles(grokHome(who?.userId), ['auth.json']),
    // доступ отозван: каталог Grok сотрудника (GROK_HOME) удаляется целиком — вход, сессии и история
    wipe: (who) => removePersonalDir(who?.userId, '.grok'),
  },
  authNoteKey: 'final.grokAuth',
  chatNoteKey: 'grok.note',
  levelI18nPrefix: 'level.grok',
  generatedFiles: true,
  formatError: grokFormatError,
  setup: { configure: configureGrok },
  cleanText: (s) => s,
  toolName: grokToolName,
  toolDescription: (u) => u.rawInput?.description || '',
});
