<!-- Accumulated release notes: keep the most user-important changes first, skip minor internal fixes, clear only after a public release and successful Telegram/Facebook announcements. -->

- [normal] **Full autopilot for Gemini CLI and Antigravity CLI**: admins and `full`-access users now run without per-action approval prompts (`yolo` for Gemini CLI, `--dangerously-skip-permissions` for Antigravity CLI).
- [low] **Clearer `/engine` status**: shows why an unavailable engine cannot start and supports soft CLI version checks (`ENGINE_VERSION_POLICY=warn`).
- [skip] Security hardening: CodeQL alerts closed (file-access races, URL host checks in tests), TypeScript 7 and pinned CI actions.
- [skip] Last CodeQL warning in the test suite fixed.
