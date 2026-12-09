import { defineEngine, envMode } from '../contract.mjs';

const GOOGLE_KEYS = ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY'];

/** Имя инструмента по умолчанию: метаданные Claude Code, имя или вид действия. */
const genericToolName = (u) => u._meta?.claudeCode?.toolName || u.name || u.kind || u.toolCallId || 'tool';

const adminMode = envMode('AGY_ADMIN_MODE', 'accept-edits', ['plan', 'default', 'accept-edits']);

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
  // отдельного ACP-режима без подтверждений у agy нет: на «Полном» и у админа добавляем --dangerously-skip-permissions
  modes: { read: 'plan', normal: 'default', full: 'accept-edits' },
  modeRank: ['plan', 'default', 'accept-edits'],
  // модель и уровень рассуждений — configOptions model / thought_level; режима «авто» нет — по умолчанию модель агента
  modelSource: 'config',
  effortConfig: 'thought_level',
  adminMode,
  processArgs: (who, argv) => {
    const full = (who?.admin && adminMode === 'accept-edits') || who?.level === 'full';
    return full ? [...argv, '--dangerously-skip-permissions'] : argv;
  },
  cleanText: (s) => s,
  toolName: genericToolName,
  toolDescription: (u) => u.rawInput?.toolSummary || u.args?.toolSummary || '',
});
