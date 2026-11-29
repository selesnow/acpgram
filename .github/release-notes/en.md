<!-- Accumulated release notes: keep the most user-important changes first, skip minor internal fixes, clear only after a public release and successful Telegram/Facebook announcements. -->

- [normal] The reply footer now shows **context window usage** as a percentage when the engine reports it.
- [low] Commands provided by the agent itself are no longer mistaken for typos in bot commands.
- [low] Quick-reply buttons are more reliable: agents are now explicitly told to put the `[[ask: ...]]` marker on its own line, outside backticks and code blocks.
- [skip] Release checks no longer produce a false warning about direct GitHub changes after every sync.
- [skip] Internal-only release tests are no longer copied into the public package, so CI no longer fails.
