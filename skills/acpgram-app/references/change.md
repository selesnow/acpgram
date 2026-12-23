# Change a working application

Find the application folder with `acpgram instances`. Check `git status` there before editing, so you do not commit someone else's unfinished work.

## Engines

```sh
acpgram app engines --project <folder>
acpgram app engines add <id> --project <folder>
acpgram app engines remove <id> --project <folder>
acpgram app engines default <id> --project <folder>
```

The command edits app.json and commits it. A new engine must be installed and signed in on the server, and the application's skills must be where that engine reads them (create.md, step 3).

## Everything else

Edit `.acpgram/app.json` ([app-json.md](app-json.md)), `AGENTS.md`, skills or texts directly.

## Apply

1. `acpgram app check <folder>` — no errors.
2. Commit in the application folder.
3. Changes of `app.json`: the administrator presses `/settings` → Application → reload config, or the service is restarted. Changes of `AGENTS.md`, skills and scripts take effect in new dialogs (`/new`).

## Per-person settings

Engines, models, limits and email of one person are set by the administrator in `/users`. The card can only narrow what app.json allows.

## Disconnect

`acpgram app unlink` removes `APP_PROJECT` (then restart). Application users lose access until it is linked again.
