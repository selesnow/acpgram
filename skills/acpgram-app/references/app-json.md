# `.acpgram/app.json`

```json
{
  "name": "Sales on request",
  "welcome": "welcome.md",
  "help": "HELP.md",
  "isolated": true,
  "engines": {
    "mode": "choice",
    "default": "opencode",
    "allowed": {
      "opencode": { "auth": "shared", "models": { "mode": "fixed", "value": "provider/model" } },
      "claude": { "auth": "personal", "models": { "mode": "any" } }
    }
  },
  "ui": { "showSteps": true, "showTokens": false, "showModel": false },
  "writable": ["work/", "output/"]
}
```

| Field | Meaning |
|---|---|
| `name` | shown in `/start` and instead of server paths |
| `welcome`, `help` | files (relative to the project) for `/start` (up to 8 KB) and `/help` (up to 16 KB) |
| `isolated` | `true` (default): every user has a private home; server-wide agent settings are not read |
| `engines.mode` | `fixed` — one engine; `choice` — the user picks |
| `engines.default` | engine given to everyone |
| `engines.allowed.<id>.auth` | `shared` (the server's sign-in), `personal` (user's own account), `both` |
| `engines.allowed.<id>.models` | `{"mode":"fixed","value":…}`, `{"mode":"list","values":[…]}`, `{"mode":"any"}` |
| `ui.showSteps`, `ui.showTokens`, `ui.showModel` | what users see; defaults `true`, `false`, `false` |
| `writable` | the only folders users' agents may write to |
| `userFolders` | `true`: each writable folder gets a personal subfolder per user |
| `retentionDays` | lifetime of files in personal folders, default 30 |
| `secrets` | `{"files":[…],"minLength":8,"ignore":[…]}` — extra files whose values are masked |
| `limits` | per user: `requestsPerHour`, `requestsPerDay`, `tokensPerDay`, `costPerDayUsd`, `turnMinutes` |
| `schedule` | `enabled` (default `false`), `maxPerUser` (5), `timezone` (IANA), `minIntervalMinutes` (60), `catchUpHours` (12), `pinScripts` (`false`) |
| `groups` | `{"enabled":true,"filesInPrivate":false}` — work in Telegram groups |
| `templates` | `{"enabled":true,"maxPerUser":10,"scripts":false}` — users save good requests as buttons |
| `quickPrompts` | up to 12 buttons: a string or `{"text":…,"label":…}`; translations as `{"ru":…,"en":…,"uk":…}`; `{field}` in the text is asked before sending |
| `profile` | `emailRequired`, `emailDomains` — email is passed to scripts as `ACPGRAM_EMAIL` |
| `feedback` | `chat` (where 👍/👎 go), `escalate` (where `/support` goes); default: the administrator |
| `hygiene` | `contextPct` (80), `idleHours` (24) — when to offer a new topic |

An invalid file closes the application for users, so run `acpgram app check` after every edit.
