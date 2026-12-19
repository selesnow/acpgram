// Сборка реестра движков из статического списка встроенных адаптеров (без dynamic import стороннего кода).
import agy from './adapters/agy.mjs';
import claude from './adapters/claude.mjs';
import codex from './adapters/codex.mjs';
import copilot from './adapters/copilot.mjs';
import gemini from './adapters/gemini.mjs';
import grok from './adapters/grok.mjs';
import opencode from './adapters/opencode.mjs';
import qwen from './adapters/qwen.mjs';
import { installEngines } from './core.mjs';

// installEngines — внутренний контракт сборки реестра: наружу не реэкспортируем, чтобы не рассинхронизировать ENGINES.
export {
  PROVIDER_KEYS,
  engineProviderKeys,
  isRequired,
  getEngine,
  setAvailability,
  applyEngineChecks,
  isEngineChecked,
  engineVersion,
  engineVersionState,
  versionPolicy,
  engineMinVersion,
  isAvailable,
  setSandboxBroken,
  brokenInSandbox,
  isAuthError,
  isKeyAuthError,
  setNeedsLogin,
  needsLogin,
  preferLoginAuth,
  setPreferLoginAuth,
  canAuthFallback,
  LOGIN_FALLBACK_MS,
  resolveEngine,
  engineCommand,
  engineMode,
  modeAllowed,
  permissionOptions,
  vendorName,
  parseCatalog,
  autoValue,
  selectionRequest,
  actualModelFromUpdate,
  parseUsage,
  agentEnv,
  stripProviderKeys,
  stripSharedAuth,
  isPersonalWho,
  personalKeyEnv,
  sharedKind,
  createAgent,
  parseVersion,
  versionAtLeast,
  checkEngines,
} from './core.mjs';
export * from './helpers/grok.mjs';
export * from './helpers/opencode.mjs';
export * from './helpers/copilot.mjs';

/** Порядок адаптеров = порядок движков в интерфейсе. */
export const ADAPTERS = Object.freeze([gemini, claude, agy, codex, qwen, grok, opencode, copilot]);

const installed = installEngines(ADAPTERS);

/** Реестр без прототипа: id из кнопки (eng:constructor и т.п.) не находит унаследованных свойств. */
export const ENGINES = installed.engines;

/** Движок по умолчанию: DEFAULT_ENGINE из .env, иначе Gemini. Движки с defaultAllowed=false — только через /engine. */
export const DEFAULT_ENGINE = installed.defaultEngine;
