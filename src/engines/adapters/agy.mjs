import { defineEngine, envMode } from '../contract.mjs';
import { rmSync } from 'node:fs';
import { agyDirFlags, agyDirsArgs, agyGeminiDir, agyHasLogin, agyLoginMarker, ensureAgyDirs } from '../helpers/agy.mjs';
import { anyKey, googleCloud } from '../helpers/auth.mjs';
import { removePersonalFiles } from '../helpers/personal.mjs';

/** Вход Antigravity: `agy acp --login` печатает ссылку Google; каталоги входа у каждого сотрудника свои. */
const agyLogin = {
  command: (who) => ['acp', '--login', ...agyDirsArgs(who)],
  env: (who) => {
    ensureAgyDirs(who);
    return {};
  },
  prompt: true,
  marker: (who) => agyLoginMarker(who?.userId),
};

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
  skillDirs: ['.gemini/antigravity-cli/skills', '.gemini/antigravity/skills'],
  defaultOrder: 4,
  proxyProvider: () => 'google',
  authEnv: ['GOOGLE_GENAI_USE_VERTEXAI', 'GOOGLE_CLOUD_PROJECT', 'GOOGLE_CLOUD_LOCATION', 'GOOGLE_APPLICATION_CREDENTIALS'],
  // вход Google у каждого сотрудника свой (каталог `.gemini` в его домашней папке; бот токены не хранит)
  authStatus: (who, env = process.env) => (googleCloud(env) ? 'cloud' : anyKey(env, GOOGLE_KEYS) ? 'apiKey' : agyHasLogin(who) ? 'login' : 'unknown'),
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
    const args = [...argv, ...agyDirFlags(who)];
    return full ? [...args, '--dangerously-skip-permissions'] : args;
  },
  // каталоги сотрудника создаются до запуска (вход, настройки, сессии), окружение не меняется
  processEnv: (who) => {
    ensureAgyDirs(who);
    return {};
  },
  // Вход из бота: `agy acp --login` печатает ссылку Google, затем ждёт код или финальный URL в stdin.
  loginFromBot: agyLogin,
  // Личный вход: тот же вход Google, но без ключей Gemini API администратора и без его настроек `modelProvider`.
  // «Выйти» удаляет только данные входа (отметка бота и состояние Antigravity), настройки и сессии остаются.
  personal: {
    env: (who) => {
      ensureAgyDirs(who);
      return {};
    },
    status: (who) => (agyHasLogin(who) ? 'login' : 'unknown'),
    login: agyLogin,
    logout: (who) => removePersonalFiles(agyGeminiDir(who), ['antigravity/.acpgram-login', 'antigravity/state.json']),
    // доступ отозван: личный каталог Antigravity удаляется целиком
    wipe: (who) => rmSync(agyGeminiDir(who), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
  },
  cleanText: (s) => s,
  toolName: genericToolName,
  toolDescription: (u) => u.rawInput?.toolSummary || u.args?.toolSummary || '',
});
