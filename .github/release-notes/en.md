<!-- Accumulated release notes: keep the most user-important changes first, skip minor internal fixes, clear only after a public release and successful Telegram/Facebook announcements. -->
- [normal] OpenCode: the work log now shows the skill name and file path instead of repeating the tool name
- [normal] The `acpgram-app` skill now interviews you thoroughly before creating an application (tasks, data, agent instructions, skills and MCP, settings) and builds nothing until you confirm the summary
- [low] For an application with its own bot the skill suggests one folder with `app` (project) and `bot` (instance data) side by side
- [skip] internal: project write permissions moved to one module, import cycle removed, pending input registry completed
- [skip] internal: buttons and commands are now declared by features in one route table
- [skip] internal: role checks, dialog turn lifecycle and per-feature dialog data moved into dedicated modules
- [low] Git sign-in with a code no longer saves the account if the sign-in was cancelled or access was revoked while the service was issuing the token
