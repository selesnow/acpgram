# Create an application

## 1. Interview

Follow [interview.md](interview.md) and continue only after the user confirms its summary. For a new ability of an existing application, cover only the topics the ability touches.

## 2. Scaffold

```sh
acpgram app init <folder> --name "<name>" --engine <id> --writable output,work --yes
```

It creates only missing files: `.acpgram/app.json`, `AGENTS.md`, `welcome.md`, `HELP.md`, `.gitignore`, the writable folders, and a git repository with the first commit. Preview with `--dry-run`. Engine ids: gemini, claude, agy, codex, opencode, qwen, grok, copilot.

For personal folders add `"userFolders": true` to app.json (`app init` has no option for it). Each user then gets `<folder>/<user id>/` inside every writable folder, and `ACPGRAM_WORKDIR` holds the path of the one in the **first** writable folder, so list the results folder first.

Choose a folder outside AcpGram's own data folder, holding nothing but this application. Avoid your home folder: `CLAUDE.md`, `AGENTS.md` and `GEMINI.md` in parent folders reach the users' agents.

If the application gets its own bot, propose one folder named after the application with two sibling folders in it, and use another layout if the user prefers:

```
<apps folder>/<app name>/
  app/   the application project: the <folder> of `app init`
  bot/   the data folder of the instance (`--home`): .env, data/
```

- Keep `app` and `bot` side by side. A project placed inside the instance folder would sit right under `.env` with the bot token.
- Keep the common folder to these two: no instruction files (they reach the users' agents) and no git repository (inside one, `app init` creates none for the project).
- When developing the application, open `app` as the agent's folder, not the common one.

If the application joins an existing bot, only the project folder is needed. Leave applications that already work where they are.

## 3. Fill it in

- **`AGENTS.md`** — replace every TODO: purpose, the tasks from the interview, data sources, the format of results, what to refuse, and to answer in plain words without server paths. Claude Code reads `CLAUDE.md`, which `app init` does not create: add it with the single line `@AGENTS.md`.
- **Application skills** — one skill per recurring task, `<folder>/.claude/skills/<name>/SKILL.md` for Claude Code, `<folder>/.agents/skills/<name>/SKILL.md` for the other engines. Frontmatter: `name`, `description` (what it does and when to use it). Put the exact steps into a script next to the skill, so the result does not depend on the model remembering them. Users see these skills in `/skills`.
- **Data access** — prefer an MCP server that keeps the credentials itself. Configure it in the format of the chosen engine (check the engine's current documentation). Otherwise a script reads credentials from the project's `.env`: list the variable names for the user to fill in, and add the file to `.gitignore`. Files with secrets outside `.env` and `.Renviron` go into `secrets.files` of app.json.
- **Outputs** — scripts write only into the `writable` folders (with personal folders, into `ACPGRAM_WORKDIR`); everything else is read-only for users. A file reaches the user when the agent's reply contains `[[send:<absolute path>]]`: AcpGram tells the agent this itself, so a skill only needs to say which file is the result.
- **Input data** — users' agents can read the whole project, so put there only what every user may see. Keep real data out of git (the generated `.gitignore` excludes `data/`); data that changes is better read from its source.
- **Runtimes** — users' agents run with a private home folder, so packages installed per user (R user library, `pip --user`) are not found. Use libraries installed system-wide or inside the project, and test the script that way.
- **`welcome.md`** (shown on `/start`) and **`HELP.md`** (shown on `/help`) — written for the end user: what the bot can do, with example requests. No technical terms.
- **`quickPrompts`** in app.json — buttons for the most frequent requests.
- Server-wide settings and skills of the developer are invisible to users. Anything they all need lives in the project, or in `.acpgram/home/`, which mirrors the home folder of every user.

`ACPGRAM_USER_ID` and related variables tell a script who is asking. A user's agent can override them in a shell command, so they are not a permission check: enforce data access on the data side or in an MCP server.

## 4. Verify

1. Run each example request yourself with the skills and scripts you wrote.
2. `acpgram app check <folder>`: fix every error, explain each remaining warning to the user.
3. Commit the code and texts, without secrets and data: the project guard works only with a committed repository.

Then continue with [connect.md](connect.md).
