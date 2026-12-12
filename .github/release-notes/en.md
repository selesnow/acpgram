<!-- Accumulated release notes: keep the most user-important changes first, skip minor internal fixes, clear only after a public release and successful Telegram/Facebook announcements. -->
- [high] **Personal or shared engine sign-in.** Each teammate can now sign in to Claude Code, Codex, OpenCode, Grok and Antigravity with their own account (`/login`) — their own subscription, limits and plan — while the administrator can still share one sign-in or API keys with chosen people.
- [normal] Personal sign-in is isolated: the administrator's API keys and tokens are never passed to a teammate's agent, and "🚪 Sign out" in `/login` removes the stored sign-in (history and settings stay).
- [normal] Every personal sign-in gets its own model list.
- [normal] Gemini, Qwen and Copilot accept your own API key (`/login`): the bot deletes your message and uses the key only for your requests.
- [low] Claude Code sign-in from the bot now runs the Claude CLI through the bridge.
- [low] Antigravity again starts in a session (it failed with a language server error).
