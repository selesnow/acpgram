<!-- Accumulated release notes: keep the most user-important changes first, skip minor internal fixes, clear only after a public release and successful Telegram/Facebook announcements. -->

- [high] An optional **API key proxy** (`API_KEY_PROXY=1`) keeps provider keys out of agent processes: agents receive short-lived tokens instead. Supported engines: Gemini CLI, Claude Code, Antigravity CLI, Codex and Qwen Code; Grok and OpenCode are unavailable in this mode.
- [normal] The reply footer now shows **context window usage** as a percentage when the engine reports it.
- [low] Commands provided by the agent itself are no longer mistaken for typos in bot commands.
- [low] Quick-reply buttons are more reliable: agents are now explicitly told to put the `[[ask: ...]]` marker on its own line, outside backticks and code blocks.
- [skip] Short-lived proxy tokens are no longer mixed up when switching engines and are accepted in the form used by supported CLI tools.
- [skip] Qwen Code now receives the local proxy address in proxy mode, and OpenRouter requests use the correct `/api/v1/...` path.
- [skip] Release checks no longer produce a false warning about direct GitHub changes after every sync.
- [skip] Internal-only release tests are no longer copied into the public package, so CI no longer fails.
- [skip] Release notes are now cleared through a pull request when repository rules block direct commits.
- [skip] Release workflow permissions now allow pull-request-based note cleanup.
- [skip] Release workflow test is stable on Windows line endings.
