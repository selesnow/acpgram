<!-- Accumulated release notes: keep the most user-important changes first, skip minor internal fixes, clear only after a public release and successful Telegram/Facebook announcements. -->
- [skip] **Hardened file reads/writes and log redaction:** file checks and reads now use a single descriptor and writes are atomic, closing file-race findings; token-like values are redacted from log messages.
