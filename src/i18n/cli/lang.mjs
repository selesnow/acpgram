// @ts-check
// Язык команд acpgram в терминале (справка, мастер настройки, служба, обновление): определяется по системе пользователя —
// русский, украинский, в любом другом случае английский. Выбора в мастере нет; ACPGRAM_LANG (ru | uk | en) — скрытая
// подмена для Docker, CI и проверки. Тексты бота в Telegram — отдельно (src/i18n/, язык Telegram пользователя).
import { regQuery as runRegQuery } from '../../winReg.mjs';

export const CLI_LANGS = ['en', 'ru', 'uk'];

/** Код локали («ru_RU.UTF-8», «uk-UA», «ru:en», 0x0419) → ru | uk | en, а для не распознанного — null. Служебные «C» и «POSIX» — null. */
export function langFromLocale(value) {
  let v = String(value ?? '').trim().toLowerCase();
  if (!v) return null;
  v = v.split(':')[0].trim(); // LANGUAGE=ru:en — первый по приоритету
  if (v === 'c' || v === 'posix') return null;
  const lcid = /^(?:0x)?(0[0-9a-f]{3})$/.exec(v); // идентификатор языка Windows (InstallLanguage = 0419)
  if (lcid) {
    const id = parseInt(lcid[1], 16) & 0x3ff; // основной язык без региона
    return id === 0x19 ? 'ru' : id === 0x22 ? 'uk' : 'en';
  }
  const m = /^([a-z]{2,3})(?:[_@.-]|$)/.exec(v);
  if (!m) return null;
  return m[1] === 'ru' ? 'ru' : m[1] === 'uk' ? 'uk' : 'en';
}

/** Значение из вывода `reg query … /v Имя`: «    Имя    REG_MULTI_SZ    ru-RU\0en-US» → «ru-RU\0en-US». */
export function parseRegValue(stdout) {
  const m = /REG_\w+\s+(.+?)\s*$/m.exec(String(stdout ?? ''));
  return m ? m[1] : null;
}

// reg.exe — по полному пути из папки Windows: имя без пути Windows искала бы сначала в текущей папке, а acpgram
// запускают откуда угодно (в том числе из папки чужого проекта)
const REG_EXE = process.env.SystemRoot ? `${process.env.SystemRoot}\\System32\\reg.exe` : 'reg';

const regQuery = (key, name) => {
  const r = runRegQuery(['query', key, '/v', name], { exe: REG_EXE, encoding: 'utf8', timeout: 3000 });
  return r.status === 0 ? parseRegValue(r.stdout) : null;
};

// где Windows хранит язык интерфейса: выбранный пользователем, язык по умолчанию системы, язык установки
const WIN_UI_KEYS = [
  ['HKCU\\Control Panel\\Desktop', 'PreferredUILanguages'],
  ['HKCU\\Control Panel\\Desktop\\MuiCached', 'MachinePreferredUILanguages'],
  ['HKLM\\SYSTEM\\CurrentControlSet\\Control\\Nls\\Language', 'InstallLanguage'],
];

/**
 * Язык терминала: ACPGRAM_LANG → (Windows) язык интерфейса системы из реестра, а не региональный формат →
 * (Linux, macOS) LC_ALL, LC_MESSAGES, LANGUAGE, LANG → локаль Intl → английский.
 * reg и intl подставляются в тестах.
 */
export function detectLang({ env = process.env, platform = process.platform, reg = regQuery, intl = () => Intl.DateTimeFormat().resolvedOptions().locale } = {}) {
  const forced = String(env.ACPGRAM_LANG ?? '').trim().toLowerCase();
  if (CLI_LANGS.includes(forced)) return forced;
  if (platform === 'win32') {
    for (const [key, name] of WIN_UI_KEYS) {
      let v = null;
      try {
        v = reg(key, name);
      } catch {
        /* параметра нет в реестре — пробуем следующий */
      }
      const lang = v && langFromLocale(v.split(/\\0|\s/)[0]);
      if (lang) return lang;
    }
  } else {
    for (const name of ['LC_ALL', 'LC_MESSAGES', 'LANGUAGE', 'LANG']) {
      const lang = langFromLocale(env[name]);
      if (lang) return lang;
    }
  }
  try {
    return langFromLocale(intl()) ?? 'en';
  } catch {
    return 'en';
  }
}

let current = null;
/** Язык терминала (определяется один раз при первом обращении). */
export const getCliLang = () => (current ??= detectLang());
/** Задать язык явно (тесты). */
export const setCliLang = (lang) => {
  current = CLI_LANGS.includes(lang) ? lang : null;
};
