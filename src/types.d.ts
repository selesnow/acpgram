// Общие контракты проекта для постепенной проверки типов (`// @ts-check` в отдельных модулях).
// types.d.ts подключается tsconfig.json; глобальный checkJs выключен, поэтому проверяются только аннотированные файлы.

/** Язык интерфейса бота. */
type Lang = 'en' | 'ru' | 'uk';

/** Перевод одной строки интерфейса. */
interface I18nEntry {
  en: string;
  ru: string;
  uk: string;
}

/** Словарь интерфейса: ключ → переводы. */
type I18nMessages = Record<string, I18nEntry>;

/** Языки терминальных команд. */
type CliLang = Lang;

/** Общие параметры git-операций. */
interface GitOpts {
  cwd?: string;
  timeoutMs?: number;
  env?: Record<string, string | undefined>;
  [key: string]: unknown;
}

/** Аккаунт Git-сервиса, сохранённый для пользователя. */
interface GitAccount {
  host: string;
  login?: string | null;
  name?: string | null;
  email?: string | null;
  token: string;
  expiresAt?: string | null;
  refreshToken?: string | null;
  accessUntil?: string | null;
}

/** Описание Git-сервиса: GitHub, GitLab или свой GitLab / GitHub Enterprise. */
interface GitHost {
  id: string;
  label: string;
  kind?: string;
  url?: string;
  api?: string;
  [key: string]: unknown;
}

/** Состояние git-репозитория проекта: ветка, изменения и расхождение с remote. */
interface GitRepoState {
  branch?: string | null;
  changed?: number;
  ahead?: number;
  behind?: number;
  remote?: string | null;
}

/** Репозиторий проекта для экранов /git: состояние плюс путь и Git-сервис. */
interface GitRepo extends GitRepoState {
  path?: string;
  host?: GitHost | null;
  [key: string]: unknown;
}

/** Состояние диалога пользователя. Поля добавляются по мере аннотирования state.mjs. */
interface State {
  userId: number;
  chatId: number;
  topic: number;
  threadId?: number | null;
  engine?: string | null;
  project: string;
  resumeId?: string | null;
  requestId?: number | null;
  proxyToken?: string | null;
  busy: boolean;
  lastActive: number;
  queued?: unknown;
  agent?: Agent | null;
  [key: string]: unknown;
}

/** Процесс агента диалога. Поля добавляются по мере аннотирования. */
interface Agent {
  cwd: string;
  name?: string;
  sessionId?: string | null;
  engine?: EngineSpec | null;
  mode?: string;
  ready?: boolean;
  closed?: boolean;
  startedAt?: number;
  dbSessionId?: number | null;
  applied?: unknown;
  costBaseUnknown?: boolean;
  close: () => void;
  cancel?: () => void;
}

/** Описание движка (адаптер src/engines/adapters/*.mjs). */
interface EngineSpec {
  id: string;
  label: string;
  short: string;
  [key: string]: unknown;
}

/** Расход запроса в том виде, в каком его присылает агент. */
interface Usage {
  model?: string | null;
  effort?: string | null;
  input?: number | null;
  output?: number | null;
  cachedRead?: number | null;
  thought?: number | null;
  total?: number | null;
  cost?: number | null;
}

/** Поля темы, которые обновляет db.saveTopic. */
interface TopicPatch {
  name?: string | null;
  named?: boolean | number | null;
  project?: string | null;
  engine?: string | null;
  acpSessionId?: string | null;
  hidden?: boolean | number | null;
}
