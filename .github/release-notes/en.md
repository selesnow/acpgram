<!-- Accumulated release notes: keep the most user-important changes first, skip minor internal fixes, clear only after a public release and successful Telegram/Facebook announcements. -->

- [high] Qwen Code plan mode can no longer be escaped through the approval buttons: read-only users now see only “keep planning”.
- [high] Qwen Code now requires version 0.29.0: older CLI versions are detected at startup, and install/update hints use the same version.
- [normal] Qwen Code auto-update is disabled, so the tested ACP behavior stays stable until you update the bot.
- [normal] Importing Qwen settings no longer copies custom API endpoints, credentials or image/voice-only routes; safe generation settings and the selected model are preserved.
- [low] Documentation clarifies the OpenAI-compatible API limits for Qwen Code and the `QWEN_SETTINGS_FILE` option.
- [skip] Internal release fix: public announcements no longer require a Facebook page for locales that do not have one.
