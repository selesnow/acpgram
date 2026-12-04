import { defineEngine, envMode } from '../contract.mjs';

const GOOGLE_KEYS = ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY'];

/** Имя инструмента по умолчанию: метаданные Claude Code, имя или вид действия. */
const genericToolName = (u) => u._meta?.claudeCode?.toolName || u.name || u.kind || u.toolCallId || 'tool';

export default defineEngine({
  id: 'agy',
  label: 'Antigravity CLI',
  short: 'Antigravity',
  envVar: 'AGY_COMMAND',
  apiKeys: GOOGLE_KEYS, // вход Google или ключ Gemini API
  defaultCommand: 'agy',
  args: ['acp'],
  versionArgs: ['--version'],
  install: 'Antigravity CLI 1.5+ (с подкомандой acp); войдите один раз (agy acp --login) или задайте ключ Gemini API (GEMINI_API_KEY и "modelProvider": "gemini" в settings.json)',
  installKey: 'install.agy',
  defaultOrder: 4,
  proxyProvider: () => 'google',
  setup: { noteKey: 'setup.agyNote' },
  // подкоманда `agy acp` появилась в 1.5: более старая версия запускается, но работать с ботом не может
  minVersion: '1.5.0',
  update: 'agy update',
  // режима без подтверждений в ACP у agy нет, «Полный» — правки файлов без подтверждений
  modes: { read: 'plan', normal: 'default', full: 'accept-edits' },
  modeRank: ['plan', 'default', 'accept-edits'],
  // модель и уровень рассуждений — configOptions model / thought_level; режима «авто» нет — по умолчанию модель агента
  modelSource: 'config',
  effortConfig: 'thought_level',
  adminMode: envMode('AGY_ADMIN_MODE', 'accept-edits', ['plan', 'default', 'accept-edits']),
  cleanText: (s) => s,
  toolName: genericToolName,
  toolDescription: (u) => u.rawInput?.toolSummary || u.args?.toolSummary || '',
});
