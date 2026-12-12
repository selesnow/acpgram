// @ts-check
// Группа терминальных текстов: обновление и установка движков
export const cliMessages_update = {
  'install.agy': {
    en: 'Antigravity CLI 1.5+ (with the acp subcommand); sign in once (agy acp --login) or set a Gemini API key (GEMINI_API_KEY and "modelProvider": "gemini" in settings.json)',
    ru: 'Antigravity CLI 1.5+ (с подкомандой acp); войдите один раз (agy acp --login) или задайте ключ Gemini API (GEMINI_API_KEY и "modelProvider": "gemini" в settings.json)',
    uk: 'Antigravity CLI 1.5+ (з підкомандою acp); увійдіть один раз (agy acp --login) або задайте ключ Gemini API (GEMINI_API_KEY і "modelProvider": "gemini" у settings.json)',
  },
  'install.codex': {
    en: 'npm i -g @agentclientprotocol/codex-acp (requires Codex CLI installed and signed in: codex login)',
    ru: 'npm i -g @agentclientprotocol/codex-acp (нужен установленный Codex CLI и вход: codex login)',
    uk: 'npm i -g @agentclientprotocol/codex-acp (потрібен встановлений Codex CLI та вхід: codex login)',
  },
  'install.qwen': {
    en: 'npm i -g @qwen-code/qwen-code@0.29.0 (sign-in type in QWEN_AUTH_TYPE: OpenRouter/OpenAI/DashScope, Anthropic, Gemini or Vertex AI; model list in QWEN_MODELS)',
    ru: 'npm i -g @qwen-code/qwen-code@0.29.0 (тип входа в QWEN_AUTH_TYPE: OpenRouter/OpenAI/DashScope, Anthropic, Gemini или Vertex AI; список моделей — QWEN_MODELS)',
    uk: 'npm i -g @qwen-code/qwen-code@0.29.0 (тип входу в QWEN_AUTH_TYPE: OpenRouter/OpenAI/DashScope, Anthropic, Gemini або Vertex AI; список моделей — QWEN_MODELS)',
  },
  'install.grok': {
    en: 'npm i -g @xai-official/grok@1.0.92 (set XAI_API_KEY; sessions are stored separately for each employee, models are reported by the agent itself)',
    ru: 'npm i -g @xai-official/grok@1.0.92 (задайте XAI_API_KEY; сессии хранятся отдельно для каждого сотрудника, модели агент сообщает сам)',
    uk: 'npm i -g @xai-official/grok@1.0.92 (задайте XAI_API_KEY; сесії зберігаються окремо для кожного співробітника, моделі агент повідомляє сам)',
  },
  'install.opencode': {
    en: 'npm i -g opencode-ai (models: provider API keys in the environment or opencode auth login; free OpenCode Zen models need no key)',
    ru: 'npm i -g opencode-ai (модели: ключи API провайдеров в окружении или opencode auth login; бесплатные модели OpenCode Zen — без ключа)',
    uk: 'npm i -g opencode-ai (моделі: ключі API провайдерів у оточенні або opencode auth login; безкоштовні моделі OpenCode Zen — без ключа)',
  },
  'install.copilot': {
    en: 'npm i -g @github/copilot@1.0.122 (GitHub Copilot Free or a paid plan; COPILOT_GITHUB_TOKEN — a fine-grained PAT with the Copilot Requests permission or a token from `gh auth token`; classic ghp_ tokens do not work)',
    ru: 'npm i -g @github/copilot@1.0.122 (GitHub Copilot Free или платный план; COPILOT_GITHUB_TOKEN — fine-grained PAT с правом Copilot Requests или токен из `gh auth token`; classic ghp_ не подходит)',
    uk: 'npm i -g @github/copilot@1.0.122 (GitHub Copilot Free або платний план; COPILOT_GITHUB_TOKEN — fine-grained PAT із правом Copilot Requests або токен із `gh auth token`; classic ghp_ не підходить)',
  },
};
