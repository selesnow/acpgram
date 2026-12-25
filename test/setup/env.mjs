// Какие переменные окружения достались от уже запущенного бота: тесты и тестовый бот не должны их видеть.

/** Имена настроек из .env.example (в том числе закомментированных). */
const settingNames = (exampleText) => new Set([...exampleText.matchAll(/^#?[ \t]*([A-Z][A-Z0-9_]+)=/gm)].map((match) => match[1]));

/** Унаследованные переменные: настройки и папка данных бота, git-настройки входа, которые бот передаёт своим агентам. */
export function inheritedNames(env, exampleText) {
  const settings = settingNames(exampleText);
  return Object.keys(env).filter((name) => settings.has(name) || name === 'ACPGRAM_HOME' || /^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/.test(name));
}
