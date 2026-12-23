# Troubleshoot an application

Collect facts before changing anything:

1. `acpgram instances` — is the service running, which `APP_PROJECT` does it have, do two instances share a token?
2. `acpgram app check <folder>` — fix errors first.
3. The log: `<data folder>/data/service.log` (Linux: `journalctl --user -u acpgram` or `acpgram-<name>`). Search around the time of the problem. Do not quote secrets from it.
4. In Telegram the administrator can open `/users` → a person → journal: requests, commands, permission decisions, blocked files.

| Symptom | Usual cause |
|---|---|
| «The application is temporarily unavailable» | `app.json` is invalid, `APP_PROJECT` is wrong, or another instance holds the folder. The administrator got the reason in a message |
| The bot is silent, `409 Conflict` in the log | the same token runs twice |
| No «Application user» level in `/invite` | `APP_PROJECT` is not set or not applied — restart |
| The engine is missing or refuses to start | the CLI is not installed, too old, or not signed in under the account that runs the service; `<ID>_COMMAND` in `.env` needs a full path |
| A skill is not listed in `/skills` | it lies where this engine does not read, outside the project, or `SKILL.md` has no `name` and `description` |
| Files are not written or are rolled back | the path is outside `writable` |
| «The file contains secret data» | a value from `.env` got into the output; fix the script, or add the variable to `secrets.ignore` only if it is not a secret |
| Changes have no effect | config not reloaded, or the old dialog is still open (`/new`) |

After the fix, reproduce the original request and confirm it works.
