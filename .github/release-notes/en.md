<!-- Accumulated release notes: keep the most user-important changes first, skip minor internal fixes, clear only after a public release and successful Telegram/Facebook announcements. -->

- [high] Git now has an **Advanced** menu: commit selected files without pushing, fix the last commit, browse history with diff, revert and cherry-pick, stash changes, merge or rebase with conflict handling, manage tags and remotes, and inspect merge requests.
- [high] A connected Git account can now get a **new token without disconnecting** — use the refresh button on the account card. The message with the token is deleted from the chat.
- [normal] Added a **Check updates** button in Git: it fetches from the server and refreshes the unpushed and new commit counts without changing your files.
- [low] Grok now uses a single shared native binary instead of copying ~357 MB into each user's home folder, and cleans up old per-user copies automatically.
- [low] Qwen Code now picks OpenAI default models (`gpt-4.1-mini`, `gpt-4.1`, `o4-mini`) when running with `OPENAI_API_KEY` alone, avoiding `400 invalid model ID` errors from OpenRouter presets.
