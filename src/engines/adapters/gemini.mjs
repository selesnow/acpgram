import { defineEngine, envMode } from '../contract.mjs';

const GOOGLE_KEYS = ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY'];

/** Служебная строка Gemini «[MODE_UPDATE] <режим>» приходит как текст ответа — убираем её из начала. */
const stripGeminiModeUpdate = (s) => s.replace(/^\s*\[MODE_UPDATE\]\s*(?:default|autoEdit|auto_edit|yolo|plan)/, '');

export default defineEngine({
  id: 'gemini',
  label: 'Gemini CLI',
  short: 'Gemini',
  envVar: 'GEMINI_COMMAND',
  apiKeys: GOOGLE_KEYS,
  defaultCommand: 'gemini',
  args: ['--acp'],
  versionArgs: ['--version'],
  install: 'npm i -g @google/gemini-cli',
  defaultOrder: 1,
  proxyProvider: () => 'google',
  configDirs: ['.gemini'],
  setup: { keys: [{ name: 'GEMINI_API_KEY' }] },
  modes: { read: 'plan', normal: 'default', full: 'autoEdit' },
  modeRank: ['plan', 'default', 'autoEdit', 'yolo'],
  // модели — в ответе session/new (models.availableModels), смена — session/set_model; уровня рассуждений нет
  modelSource: 'models',
  autoModel: 'auto',
  effortConfig: null,
  adminMode: envMode(['GEMINI_ADMIN_MODE', 'ACP_MODE'], 'autoEdit', ['plan', 'default', 'autoEdit', 'yolo']),
  // «навсегда» (сохранение в политику агента) из удалённого чата не даём
  permanentOption: (o) => /_and_save$/.test(o.optionId),
  cleanText: stripGeminiModeUpdate,
  // Под службой (без консоли) вспомогательный процесс node-pty внутри Gemini CLI падает с «AttachConsole failed»
  // после каждой команды оболочки — на работу не влияет (команды выполняются), но засоряет журнал трассировкой
  // на ~16 строк. Пропускаем этот блок целиком: от строки с conpty_console_list_agent.js до «Node.js vXX».
  quietStderrBlock: { start: /conpty_console_list_agent\.js/, end: /^Node\.js v\d/ },
  // У Gemini имя инструмента зашито в toolCallId: «read_file__call_…»
  toolName: (u) => {
    const id = u.toolCallId || '';
    return id.includes('__call_') ? id.split('__call_')[0] : u.name || id || 'tool';
  },
});
