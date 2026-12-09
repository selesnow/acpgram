import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DATA_DIR } from '../../app.mjs';
import { qwenProcessEnv } from '../../qwen.mjs';
import { defineEngine, envMode } from '../contract.mjs';

const QWEN_EXIT_PLAN = {
  proceed_always: 'auto-edit',
  proceed_once: 'default',
};

const qwenPlanMode = (o) => {
  if (o.optionId === 'restore_previous') {
    const mode = /restore previous mode \((.+?)\)/i.exec(o.name ?? '')?.[1]?.trim().toLowerCase().replace(/_/g, '-');
    return mode === 'autoedit' ? 'auto-edit' : mode || 'auto';
  }
  return QWEN_EXIT_PLAN[o.optionId] ?? null;
};

/** Qwen Code: OpenAI-совместимый API (OpenRouter или OpenAI) либо уже готовый глобальный settings.json. */
async function configureQwen({ prompt, env, tc, askKey }) {
  const globalQwen = env.QWEN_SETTINGS_FILE || process.env.QWEN_SETTINGS_FILE || join(homedir(), '.qwen', 'settings.json');
  const hasGlobal = existsSync(globalQwen);
  console.log(tc('setup.qwenNote'));
  if (hasGlobal) console.log(tc('setup.qwenFound', { path: globalQwen }));
  const hasOpenRouter = !!(env.OPENROUTER_API_KEY || process.env.OPENROUTER_API_KEY);
  const hasOpenAi = !!(env.OPENAI_API_KEY || process.env.OPENAI_API_KEY);
  const hasBase = !!(env.QWEN_BASE_URL || process.env.QWEN_BASE_URL);
  const detected = [hasOpenRouter ? 'OpenRouter' : null, hasOpenAi ? 'OPENAI_API_KEY' : null, hasBase ? 'QWEN_BASE_URL' : null].filter(Boolean);
  if (detected.length) console.log(tc('setup.qwenDetected', { list: detected.join(', ') }));
  const def = hasOpenRouter ? '1' : (hasOpenAi || hasBase) ? '2' : hasGlobal ? '3' : '1';
  let mode = (await prompt.ask(tc('setup.qwenModeAsk'), def)).trim();
  if (!['1', '2', '3'].includes(mode)) mode = def;
  if (mode === '1') {
    await askKey('OPENROUTER_API_KEY', tc('setup.keyQwen'));
  } else if (mode === '2') {
    await askKey('OPENAI_API_KEY', tc('setup.keyQwenOpenAi'));
    const base = await prompt.ask(tc('setup.qwenBaseUrlOptional'), env.QWEN_BASE_URL || process.env.QWEN_BASE_URL || '');
    if (base) env.QWEN_BASE_URL = base;
  } else {
    console.log(tc('setup.qwenSkip'));
  }
}

export default defineEngine({
  id: 'qwen',
  label: 'Qwen Code',
  short: 'Qwen',
  envVar: 'QWEN_COMMAND',
  // OpenAI-совместимый API: OpenRouter (бесплатные модели) или OpenAI; ключ в файл настроек не пишется
  apiKeys: ['OPENROUTER_API_KEY', 'OPENAI_API_KEY'],
  defaultCommand: 'qwen',
  args: ['--acp', '--auth-type', 'openai', '--channel', 'ACP'],
  versionArgs: ['--version'],
  install: 'npm i -g @qwen-code/qwen-code@0.29.0 (OpenAI-совместимый API: OPENROUTER_API_KEY или OPENAI_API_KEY; список моделей — QWEN_MODELS)',
  installKey: 'install.qwen',
  defaultOrder: 5,
  minVersion: '0.29.0',
  // версия, на которой проверена интеграция; более новая — доступна с предупреждением
  testedVersion: '0.29.0',
  strictVersion: true,
  update: 'npm i -g @qwen-code/qwen-code@0.29.0',
  proxyProvider: (env) => (env.OPENROUTER_API_KEY ? 'openrouter' : env.OPENAI_API_KEY ? 'openai' : null),
  proxyEnv: (proxy) => ({ OPENAI_API_KEY: proxy.token, QWEN_BASE_URL: proxy.baseUrl }),
  configDirs: ['.qwen'],
  sandboxEnv: ['QWEN_BASE_URL', 'QWEN_HOME'],
  // Служебная переменная бота (путь к глобальному settings.json) агенту не нужна.
  hiddenEnv: ['QWEN_SETTINGS_FILE'],
  setup: { configure: configureQwen },
  // ACP-режимы Qwen: plan / default / auto-edit / auto (классификатор) / yolo; по умолчанию сессия стартует в auto,
  // поэтому режим задаём всегда. «Полный» — auto (правки и команды без подтверждений классификатора).
  modes: { read: 'plan', normal: 'default', full: 'auto' },
  modeRank: ['plan', 'default', 'auto-edit', 'auto', 'yolo'],
  // модели и режим — настройки сессии (configOptions model / mode); уровня рассуждений у OpenAI-совместимых моделей нет
  modelSource: 'config',
  effortConfig: null,
  adminMode: envMode('QWEN_ADMIN_MODE', 'yolo', ['plan', 'default', 'auto-edit', 'auto', 'yolo']),
  optionMode: (o) => qwenPlanMode(o),
  // настройки моделей и каталог QWEN_HOME — на каждого сотрудника (файл создаёт бот, ключа в нём нет)
  processEnv: (who, proxy) => qwenProcessEnv(who, process.env, DATA_DIR, proxy),
  cleanText: (s) => s,
  // имя инструмента — в _meta.toolName (read_file, run_shell_command…), иначе заголовок или вид действия
  toolName: (u) => u._meta?.toolName || u.title || u.kind || u.toolCallId || 'tool',
  toolDescription: (u) => u.rawInput?.description || '',
  // Qwen предупреждает о неподдерживаемой версии Node и о непонятном шаблоне в Windows — к работе не относится
  quietStderr: /^(?:Warning: Node\.js|INFO: Could not find files)/,
});
