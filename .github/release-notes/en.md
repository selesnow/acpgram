<!-- Accumulated release notes: keep the most user-important changes first, skip minor internal fixes, clear only after a public release and successful Telegram/Facebook announcements. -->

- [normal] **Claude Code auth fallback:** if `ANTHROPIC_API_KEY` fails with an authentication error and a local Claude Code login is present (with `API_KEY_PROXY` disabled), AcpGram automatically retries using the saved account.
- [skip] Administrator keyboard: a **Settings** button on the main keyboard and the /start screen opens bot settings.
- [skip] Bot settings: changed-but-not-applied settings are marked, and a restart button is available from the setting card.
