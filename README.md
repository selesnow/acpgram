<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/selesnow/acpgram/main/logo/acpgram-logo-light.svg">
    <img alt="AcpGram" src="https://raw.githubusercontent.com/selesnow/acpgram/main/logo/acpgram-logo-dark.svg" width="120">
  </picture>
</p>

# AcpGram

[![CI](https://github.com/selesnow/acpgram/actions/workflows/ci.yml/badge.svg)](https://github.com/selesnow/acpgram/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/acpgram.svg)](https://www.npmjs.com/package/acpgram)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22.13.0-brightgreen.svg)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![CodeQL](https://github.com/selesnow/acpgram/actions/workflows/codeql.yml/badge.svg)](https://github.com/selesnow/acpgram/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/selesnow/acpgram/badge)](https://scorecard.dev/viewer/?uri=github.com/selesnow/acpgram)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/16722/badge)](https://www.bestpractices.dev/projects/16722)

**English** · [Русский](README.ru.md) · [Website](https://alexey-seleznev.pro/acpgram/)
**News channels:** [@acpgram](https://t.me/acpgram) (English) · [@acpgram_ru](https://t.me/acpgram_ru) (Russian) · [@acpgram_ua](https://t.me/acpgram_ua) (Ukrainian)


A Telegram gateway to AI coding agents — **Gemini CLI**, **Claude Code**, **Antigravity CLI**, **OpenAI Codex**, **OpenCode**, **Qwen Code**, **Grok Build CLI** (Grok) and **GitHub Copilot CLI**. The bot runs the agent as a subprocess on the machine where it is installed and talks to it over the [Agent Client Protocol](https://agentclientprotocol.com) (JSON-RPC over stdin/stdout). You write a task in Telegram; the agent works in the selected project on your server, PC or laptop, and you watch its progress, approve its actions and get the answer right in the chat.

- No runtime npm dependencies — plain Node.js 24 (built-in `node:sqlite`, `fetch`); ESLint is used for development only.
- Windows, Linux and macOS. Tested on Windows Server and Linux (Ubuntu in WSL); macOS uses the same code as Linux.
- Multi-user: the main admin invites teammates and controls what each of them can do.

> The bot's default language is English. It also speaks Russian and Ukrainian: each user gets the language of their Telegram app (`ru`, `uk` or `en`), and `/language` changes it.

## Verified releases

**Published with npm provenance: verify the exact commit behind every release.** Every version of AcpGram is built from the public code in GitHub Actions and signed there; it is never uploaded by hand. The "Provenance" block on the [npm page](https://www.npmjs.com/package/acpgram) links to the exact commit, the workflow file and the public transparency log entry.

<p align="center"><img src="https://raw.githubusercontent.com/selesnow/acpgram/main/docs/images/npm-provenance.png" alt="The Provenance block on the npm page: built and signed on GitHub Actions, with the source commit, the build file and the public ledger entry" width="420"></p>

Check it yourself after installing: `npm audit signatures` verifies the registry signature and the provenance of the package. GitHub Release files are also signed with Sigstore (how to verify: [SECURITY.md](SECURITY.md)). The package has no runtime dependencies, the code is scanned by CodeQL, and the project has the OpenSSF Best Practices "passing" badge.

## Features

- **Streaming replies** in a Telegram draft with a stop button: the agent's thoughts, the steps it takes (reading files, running commands, searching, editing) and the elapsed time, then the answer itself.
- **Rich final answer** — headings, lists, tables, code blocks — with a collapsible "work log" of every step and a footer showing the engine, the actual model, reasoning level, tokens, cost (Claude Code and OpenCode) and time.
- **Eight engines, one interface** — `/engine` switches between Gemini CLI, Claude Code, Antigravity CLI, Codex, OpenCode, Qwen Code, Grok and GitHub Copilot CLI; the default engine is set in `.env`. Grok is not meant to be `DEFAULT_ENGINE`: it is available only through `/engine` when the admin grants it to teammates. Under the engine list you see how it will sign in: an API key, an access token, a saved account login on the server, a cloud provider (Vertex AI, Bedrock, Foundry), a local grok.com login or free models without a key; when the CLI keeps its sign-in to itself and it cannot be checked, it says "not detected". The method is worked out from the environment and sign-in files, without starting the CLI.
- **Quick-reply buttons** — when the agent asks you to choose ("Which fix should I apply?"), buttons appear under its question; a tap sends the option to the agent as your message. The bot builds the buttons from the agent's `[[ask: Yes | No]]` marker; raw button tags in the agent's text do not work.
- **See the edit before you allow it** — a permission request for a file edit shows the diff, not only the path.
- **Plan** — if the agent keeps a plan, the draft shows "Plan: 3/7" and its items with check marks.
- **Messages sent while the agent is busy are not lost** — the bot queues the message and sends it as soon as the agent is done; the notice has "Stop and send this now" and "Do not send" buttons.
- **Reply with a quote** — reply to the agent's message with a selected fragment and the agent gets both your text and the fragment ("rewrite this part").
- **Widgets** (Bot API 10.4, enabled with `WIDGETS=1`) — `/model` and `/sessions` open as a widget right in the message: the whole model catalog with groups and vendors is browsed instantly, with no round trips to the bot; project sessions are cards with the start of the request. Widgets are off by default: since November 13, 2026 Telegram does not let ordinary bots send them, and they have not been verified in the app. With `WIDGETS=1` the bot tries the widget and shows the plain button menu if Telegram refuses it or the catalog does not fit the size limit; the same menu is behind the "Plain menu" button under the widget.
- **Model and reasoning level** — `/model` lists the models the agent itself reports (plus `effort` for Claude Code and `thought_level` for Antigravity); the choice is remembered per user and per engine. Grok also reports models through ACP `session/new`; the bot does not control reasoning effort. OpenCode reports hundreds of models (every connected provider), so `/model` first offers groups — "🆓 Free" and the providers — and pages through 20 models at a time; models that cannot call tools (image or music generation) are hidden. Aggregators like OpenRouter (hundreds of models) are split further by model vendor — OpenAI, Anthropic, Qwen… (vendors with 1–2 models go to "Other"). The quickest way is search: `/model sonnet` lists every matching model as buttons; the top of `/model` also has "🕘" buttons with your recently chosen models.
- **Permission requests as buttons** — "Allow", "Allow for this session", "Reject". Options that would persist a rule forever or raise the session above the user's access level are never shown. "Allow for this session" is available in every engine: when the agent has no such option of its own (Claude Code), the bot adds it and keeps the rule for as long as the agent process lives (until `/new`, `/close`, the idle timeout or a bot restart). The button says exactly what will be allowed. File edits are allowed as a whole, commands by program name (allowing `ls` lets every `ls …` through), and for programs with subcommands (`git`, `npm`, `docker` and the like) by program and subcommand: allowing `git status` lets every `git status …` through, but not `git push`. Every part of a compound command must be allowed. Only the exact same command is allowed for shell wrappers (`bash -c`, `powershell`, `cmd /c`, `sudo`), interpreters (`python`, `node`, `Rscript`, `npx` and the like), commands with substitutions, writing to a file (`>`) or variables before the program (`PATH=… git`).
- **Files and images** — send the bot a photo or a file (text, PDF, spreadsheet, etc., up to 20 MB); the caption becomes the request. The file is saved to `<data dir>/uploads/<user id>/` and the agent gets its path and reads it with its own tools. An album of several photos or files is handled as one request. `.zip`, `.tar`, `.tar.gz` and `.tgz` archives are unpacked next to the file (`…_unpacked`, at most 500 files and 100 MB; unsafe paths and links are skipped) and the agent gets the file list; `.7z` and `.rar` stay a plain file; images are also passed as an `image` block when the agent supports it. In the other direction the agent can create a file and send it to the chat: it saves the file to `<data dir>/outbox/<user id>/` (or the project folder) and puts a `[[send:path]]` marker in its reply. The file appears right inside the reply, where the marker was: JPEG and PNG as an image, everything else as a document. If Telegram rejects such a message or the files together exceed 45 MB, they arrive as separate messages after the reply. A marker inside code (backticks or a code block) is ignored. Only files from these two folders are sent, never secrets (`.env`, the bot's database and logs, `.git`). Files are kept for 7 days (`FILES_KEEP_DAYS`). Uploads and archive extraction run one at a time; a message that looks like a token is deleted and never reaches the agent.
- **Dialogs mode (topics)** — if topics in private chats are turned on for the bot (the admin can enable them right from `acpgram setup` or `/topics` without `@BotFather`, including the topic sidebar `has_topic_sidebar`, user topic creation, and disallowing groups), each topic of the chat is a separate dialog with the agent, with its own project, engine and history. You can work in several topics at once and come back to a topic later to continue where you left off: the agent session resumes by itself. `/new` creates a new topic, and the agent names it after the first answer (with a short project name in front); when asked to create a topic, the agent can do it itself with the `[[topic: Name]]` marker — the bot creates the topic and sends a link; General works as a regular dialog, and `/project` there shows the dialogs of the chosen project as buttons that open the topic. A command sent from the chat list rather than from inside a topic (Telegram creates a new topic for such a message by itself) runs in General, and the empty topic is deleted. A topic stays in its own project. Everyone picks the mode with `/topics`: "Dialogs" or "One chat". A teammate runs up to `MAX_AGENTS_PER_USER` agents at once (2), the admin up to `ADMIN_MAX_AGENTS` (4); when there is no room, the user's own oldest idle agent is unloaded, and that dialog continues when the user comes back to it.
- **Language** — the bot talks to each user in their Telegram language (`ru`, `uk` or `en`; any other falls back to `DEFAULT_LANG`, English by default). `/language` changes it and takes priority over the Telegram language. The `acpgram` terminal commands (setup wizard, service, update, help) speak the system language: Russian, Ukrainian, otherwise English; on Windows the system UI language is used, not the regional format.
- **Reply keyboard** — a compact button menu for the basic actions (project, files, Git, engine, model, sessions, new session/topic, stop, close, language and help; admins get two 2-button rows, and dialogs mode puts the topic switch in row 4). It attaches automatically once per dialog and topic: when access is granted, on the first `/start`, when a topic is created by the bot, by the agent, or manually by the user, and on the first agent reply in implicit or previously opened topics. After any tap it folds back into the keyboard icon in the input field (`one_time_keyboard: true`) and reopens on click; later `/start` calls and language changes leave it alone, while older labels in any supported language keep working. `/keyboard` (listed in the bot menu) attaches it again and `/keyboard off` removes it and disables auto-attaching. On some Android clients with topics enabled, the keyboard may show only inside topics, not in General — that is a Telegram client limitation. Typed `/commands` and the bot's menu button keep working.
- **Documentation** — `/help` and the bot's menu button open the docs page with an AI chat; the `/help` message offers to open it in a browser or as a mini app.
- **Projects** — `/project` picks the working folder by buttons, by name search or by path (`/project ~/projects/web`), with one-tap recent projects.
- **Project files, bypassing the agent** — `/files` lists the project files, creates a file from a message, uploads a file from your device and deletes files. The contents never go into a model request, which is how secrets (`.env`, keys) get into a project.
- **Git: GitHub and GitLab** — `/git` connects an account with an access token, clones a repository picked from a list, and pulls, pushes or "saves and pushes" changes. The token stays with the bot and is not given to the agent; files with secrets never get into commits.
- **Personal workspaces** — with `USER_WORKSPACES=1` each teammate gets their own folder inside the projects root and chooses projects only there; a new project is created with the "➕ New project" button.
- **Application mode** (`APP_PROJECT`) — the bot as a wrapper around a ready-made coding-agent project for teammates who do not develop: the "App user" level, a reduced command set, a pinned project, project protection by a git guard, identity variables for skills (see "Application mode"). Without `APP_PROJECT` nothing changes.
- **Sessions** — `/sessions` resumes a previous conversation (in the engine it was created in), even after a restart; if the old history cannot be loaded, the bot starts a new session, reports it, and reapplies the chosen model, reasoning level, and access mode. `/new` starts fresh; `/close` unloads the agent process.
- **Skills** — `/skills` lists the skills (`SKILL.md`) of the current engine and project, so you do not have to remember their names. The agent reports what it has, and the bot keeps only the entries it finds a `SKILL.md` for (project, home folder, plugins); built-in skills and the agent's own commands are not shown. Pinned, recent and project skills come first, then a collapsible list of all; there is search (`/skills git`). A skill card has the full description and "✏️ Give a task" (your next message or captioned file goes with this skill), "▶️ Run", "📋 Copy" and "⭐ Pin". If the agent has not run yet, `/skills` starts it without a model request. If the engine sends no list, the bot says so.
- **Team access** — invite links and access requests; per-user access levels, engines and model restrictions; `/active` shows who is working and lets the admin end any session.
- **Audit log** — SQLite database with sessions, requests, tool calls, permissions, answers, token usage and cost.

## Supported engines

| Engine | How it is started | Install | Auth |
|---|---|---|---|
| [Gemini CLI](https://github.com/google-gemini/gemini-cli) | `gemini --acp` | `npm i -g @google/gemini-cli` | `GEMINI_API_KEY` or Gemini CLI login |
| [Claude Code](https://www.anthropic.com/claude-code) | `claude-agent-acp` ([ACP bridge](https://www.npmjs.com/package/@agentclientprotocol/claude-agent-acp)) | `npm i -g @agentclientprotocol/claude-agent-acp` | `ANTHROPIC_API_KEY` or Claude Code login |
| [Antigravity CLI](https://antigravity.google/docs/cli/acp/) 1.5+ | `agy acp` | see Antigravity docs | Google sign-in once (`agy acp --login`) or a Gemini API key: `GEMINI_API_KEY` plus `"modelProvider": "gemini"` in `~/.gemini/antigravity-cli/settings.json` |
| [OpenCode](https://opencode.ai) | `opencode acp` | `npm i -g opencode-ai` | provider keys in the bot environment (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, …) or `opencode auth login`; free OpenCode Zen models need no key (they may use requests for training — keep secrets out) |
| [OpenAI Codex](https://github.com/openai/codex) | `codex-acp` ([ACP bridge](https://www.npmjs.com/package/@agentclientprotocol/codex-acp)) | `npm i -g @agentclientprotocol/codex-acp` (Codex CLI required) | `OPENAI_API_KEY` or `codex login`; on Windows `read-only`/`workspace-write` need a working Codex sandbox |
| [Qwen Code](https://github.com/QwenLM/qwen-code) 0.29.0+ | `qwen --acp --auth-type <type>` | `npm i -g @qwen-code/qwen-code@0.29.0` | The sign-in type comes from `QWEN_AUTH_TYPE` (`openai` — OpenRouter, OpenAI or DashScope; `openai-responses`; `anthropic`; `gemini`; `vertex-ai`), the key from the matching variable (`OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `DASHSCOPE_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY` or a Vertex service account); `QWEN_MODELS` sets the list. CLI auto-update is disabled and the version is checked at startup. If Qwen Code is already configured, AcpGram imports only ids, names and safe generation settings from the matching provider section of `~/.qwen/settings.json` (or `QWEN_SETTINGS_FILE`); secrets, custom API endpoints and image/live routes are not copied, and the selected model is preserved. |
| [Grok Build CLI](https://github.com/xai-org/grok-cli) | `grok agent stdio` | `npm i -g @xai-official/grok@1.0.92` | `XAI_API_KEY` from the environment/`.env`; a shared local CLI login in `GROK_HOME` is not used. Sessions and memory are stored separately for each employee in `homes/<id>/.grok`. AcpGram calls ACP `authenticate` only with `xai.api_key` and only when the agent reports that sign-in is needed; after a successful sign-in, session creation is retried once. Browser `grok.com` login is not started from the bot. |
| [GitHub Copilot CLI](https://docs.github.com/copilot/how-tos/copilot-cli) | `copilot --acp --stdio` | `npm i -g @github/copilot@1.0.122` | `COPILOT_GITHUB_TOKEN`, `GH_TOKEN` or `GITHUB_TOKEN`: a fine-grained PAT with the **Copilot Requests** permission, or an OAuth token from `gh auth token` (classic `ghp_` tokens do not work). Requires GitHub Copilot Free or a paid plan — or your own provider (BYOK) in `COPILOT_PROVIDER_BASE_URL`, `COPILOT_PROVIDER_TYPE` and `COPILOT_PROVIDER_API_KEY`/`COPILOT_PROVIDER_BEARER_TOKEN`, with no GitHub subscription. Free offers only the Auto model and a shared AI credit quota. Sessions, settings and permissions are stored separately for each employee in `homes/<id>/.copilot`; the version is checked at startup and auto-update is disabled. |

Only the default engine (`DEFAULT_ENGINE`, Gemini CLI unless set) is required; the others are optional — engines that are not installed are simply not offered. Grok cannot be used as `DEFAULT_ENGINE`: it is available only through `/engine` when the admin grants it to teammates.

**CLI version checks.** By default an engine older than its minimum version is not offered, and `/engine` shows the reason: the current version, the required one and the update command. An engine newer than the tested version works but is marked with a warning. The check can be relaxed with `ENGINE_VERSION_POLICY=warn` (keep a mismatched version available with a warning) and `<ID>_MIN_VERSION` (e.g. `QWEN_MIN_VERSION=0.28.0`) — see the variables table.

## Quick start

You need at least one engine from the table above and a Telegram bot token from [@BotFather](https://t.me/BotFather) (Bot API 10.1+ — rich messages and drafts).

### Option 1. Install via npm (requires Node.js 22.13+)

```bash
npm install -g acpgram
```

Then run the setup wizard:
```bash
acpgram setup
```

Settings (`.env`) and SQLite database (`data/bot.db`) are stored in `~/.acpgram` (or `ACPGRAM_HOME`), so updating via `npm install -g acpgram@latest` keeps all settings and history intact.

#### Migrating from install.ps1 (resolving PATH conflict)
The `install.ps1` script adds `%LOCALAPPDATA%\acpgram\bin` to the user `PATH`. If you switch to the npm installation, Windows might still invoke the old script due to `PATH` order.

You do not need to move settings and the database by hand: on the first `acpgram setup` the wizard finds `%LOCALAPPDATA%cpgram` (`~/.local/share/acpgram` on Linux and macOS) and offers to import `.env` and `data/bot.db`. Stop the old service first, otherwise the bot token stays busy and Telegram returns a `Conflict` error.

To switch:
1. Stop and uninstall any previous service:
   ```powershell
   acpgram service uninstall
   ```
2. Check which binary is resolved:
   ```powershell
   Get-Command acpgram
   ```
3. Remove `%LOCALAPPDATA%\acpgram\bin` from user `PATH`:
   ```powershell
   [Environment]::SetEnvironmentVariable("Path", (([Environment]::GetEnvironmentVariable("Path", "User") -split ';') | Where-Object { $_ -notlike '*\acpgram\bin' }) -join ';', "User")
   ```
4. Optionally copy your previous settings and database:
   ```powershell
   New-Item -ItemType Directory -Force "$HOME\.acpgram"
   Copy-Item "$env:LOCALAPPDATA\acpgram\.env" "$HOME\.acpgram\.env"
   if (Test-Path "$env:LOCALAPPDATA\acpgram\data") { Copy-Item -Recurse "$env:LOCALAPPDATA\acpgram\data" "$HOME\.acpgram\" }
   ```
5. Restart your terminal window.

### Option 2. One-line installer

**Windows** (PowerShell):

```powershell
irm https://github.com/selesnow/acpgram/releases/latest/download/install.ps1 | iex
```

**Linux / macOS**:

```bash
curl -fsSL https://github.com/selesnow/acpgram/releases/latest/download/install.sh -o install.sh && bash install.sh
```

The installer downloads the latest [release](https://github.com/selesnow/acpgram/releases) (checksum verified) into `%LOCALAPPDATA%\acpgram` or `~/.local/share/acpgram`, installs a private Node.js 24 if yours is missing or older and a private `nssm.exe` (Windows service manager) if it is not found — both official builds, SHA-256 verified, no admin rights — adds the `acpgram` command to your PATH and starts the setup wizard. An existing nssm is left alone; `ACPGRAM_NO_NSSM=1` skips it. Run it again — or `acpgram update` — to update; your settings and data are kept.

```text
acpgram                    start the bot
acpgram setup              settings wizard
acpgram service install    run as a service (also: restart, stop, status, uninstall)
acpgram update             update to the latest release
```

From source instead (Node.js 24+): `git clone https://github.com/selesnow/acpgram.git && cd acpgram && npm start` — npm scripts mirror the commands: `npm run setup`, `npm run service:install`.

> On Windows, `nssm` is only needed to run the bot as a service. The one-line `install.ps1` installs it automatically into `%LOCALAPPDATA%\acpgram\bin`; with `npm install -g acpgram` you need to install it yourself: `winget install --id NSSM.NSSM -e`. Running `acpgram` in a terminal does not need nssm.

The **setup wizard** (`acpgram setup` / `npm run setup`, safe to re-run — current values are suggested):

1. bot token — checked right away with `getMe`;
2. main admin — just send any message to your bot, the wizard picks up your Telegram ID;
3. projects root — optional (see `PROJECTS_ROOT` below);
4. engines — finds installed Gemini CLI, Claude Code, Antigravity CLI, Codex, OpenCode, Qwen Code, Grok and GitHub Copilot CLI, stores their full paths (so they are found under a service too), asks for the default engine — OpenCode is suggested first (works right away, no keys, on free models), then Gemini CLI; a re-run suggests the engine already chosen. Grok is neither offered as the default engine nor used as a fallback; normally it is granted to teammates separately through `/engine`. For Qwen Code the wizard asks for the OpenRouter key (free models by default). For OpenCode the wizard asks whether to add provider keys now (Gemini, Anthropic, OpenAI, OpenRouter, Groq, DeepSeek, Mistral) or shows the path to `.env` to add them later. For Grok the wizard offers to choose `XAI_API_KEY` / skip; a shared local CLI login is not configured. For Copilot the wizard offers to add `COPILOT_GITHUB_TOKEN` or write it to `.env` later. If no engine is installed at all, the wizard offers to install OpenCode right away (`npm i -g opencode-ai` with the same Node installation), so the bot works without a single key;
5. API keys — optional; the token, keys and passwords are typed hidden;
6. writes `.env` (owner-only permissions; the previous one goes to `data/.env.bak`), creates the database and sends you a test message;
7. offers to install the bot as a service.

### Run as a service

Autostart with the system and restart on failure — one command:

| OS | How | Command |
|---|---|---|
| Windows | Windows service via [nssm](https://nssm.cc) (the Windows installer already puts a private `nssm.exe` into `%LOCALAPPDATA%\acpgram\bin`; for an npm install use `winget install --id NSSM.NSSM -e`); run the terminal as administrator; you will be offered to run the service under your account (where the agents are signed in) | `npm run service:install` |
| Linux | `systemd --user` (to keep it running without a login session: `sudo loginctl enable-linger $USER`) | `npm run service:install` |
| macOS | LaunchAgent (`launchd`) | `npm run service:install` |

Also: `acpgram service restart` (after an update; a hung service is force-stopped), `acpgram service stop` (stops it without removing: the service starts again after a reboot), `acpgram service status`, `acpgram service uninstall` (npm: `npm run service:status`, `npm run service:uninstall`). Options go after `--` (otherwise npm takes them for itself): `npm run service:install -- --dry-run` prints the commands without running them, `-- --name <name>` sets another service name (default `acpgram`; Windows and Linux), `-- --system` installs a Windows service under LocalSystem without a terminal. Logs: `data/service.log` (Linux: `journalctl --user -u acpgram -f`; Windows PowerShell 5.1: `Get-Content <path>\data\service.log -Tail 30 -Encoding UTF8`, otherwise non-English text looks garbled).

> On Windows the service needs your account's **password**: if you sign in with a Microsoft account, that is the Microsoft account password, not the Windows PIN (with a PIN the service fails to log on — the wizard detects this and asks again). Accounts without a password cannot run services.
>
> The account password is passed to `nssm` as a command-line argument — this is how nssm grants the "Log on as a service" right. It is never printed or stored by the bot and is visible in the process list only to administrators and the same user for the fraction of a second the command runs. Without a terminal the service can only be installed with `--system` (LocalSystem).

### Docker

```bash
cp .env.example .env     # set TELEGRAM_BOT_TOKEN, ALLOWED_USER_ID, engine API keys and uncomment PROJECTS_DIR
docker compose up -d --build
```

In the container the agent sees only the mounted projects folder (`PROJECTS_DIR` → `/projects`). The image ships all eight engines: Gemini CLI, Claude Code (`claude-agent-acp` bridge), OpenAI Codex (`codex` + `codex-acp` bridge), Antigravity CLI, OpenCode (`opencode-ai`), Qwen Code (`@qwen-code/qwen-code`), Grok Build CLI (`@xai-official/grok@1.0.92`) and GitHub Copilot CLI (`@github/copilot@1.0.122`). To build a lighter image, list only the engines you need in `ENGINES` in `.env` (e.g. `ENGINES=gemini claude`); `DEFAULT_ENGINE` must be one of them (Grok cannot be used as `DEFAULT_ENGINE`: it is granted only through `/engine`).

- Authentication: Gemini - `GEMINI_API_KEY`, Claude Code - `ANTHROPIC_API_KEY`, Codex - `OPENAI_API_KEY`; OpenCode - any of these keys (models of those providers) plus free models without a key; Qwen Code - a sign-in type in `QWEN_AUTH_TYPE` (`openai` with `OPENROUTER_API_KEY`, `OPENAI_API_KEY` + `QWEN_BASE_URL` or `DASHSCOPE_API_KEY`, `openai-responses`, `anthropic`, `gemini`, `vertex-ai`); Grok - `XAI_API_KEY`; Copilot - `COPILOT_GITHUB_TOKEN` (a fine-grained PAT with the Copilot Requests permission or a token from `gh auth token`), `GH_TOKEN`, `GITHUB_TOKEN` or a BYOK provider in `COPILOT_PROVIDER_*`.
- Antigravity CLI: either log in once with your Google account (a link and a code, no browser needed on the server): `docker compose exec -it bot agy acp --login`, or use a Gemini API key: set `GEMINI_API_KEY` in `.env` and add `"modelProvider": "gemini"` to `/home/node/.gemini/antigravity-cli/settings.json` inside the container (it lives in the `gemini-home` volume). The login and settings are kept in the `gemini-home` volume. The build fails if Antigravity cannot be installed or lacks the `acp` subcommand (1.5+) - then drop `agy` from `ENGINES`.
- Volumes: `bot-data` (also holds Qwen Code settings and sessions in `homes/<id>/.qwen`, Grok sessions and memory in `homes/<id>/.grok`, and Copilot sessions and settings in `homes/<id>/.copilot`), `gemini-home`, `claude-home`, `codex-home`, `opencode-home` survive container re-creation; `docker compose down -v` removes them. Grok runs with `GROK_DISABLE_AUTOUPDATER=1` and Copilot with `COPILOT_AUTO_UPDATE=false` in Docker.
- An engine that starts but is not authenticated is shown as "login needed" in `/engine`.

### Several bots on one server

You need this when one server hosts several applications (application mode: "one installation — one application") or a working and a test bot. An **instance** is one bot: its own Telegram token, its own data folder (`.env`, `data/`: database, outbox, logs, personal sign-ins) and its own service. The code can be installed once (npm `-g` or a single clone): instances differ only by the data folder.

```bash
acpgram --home C:\bots\sales\bot setup              # the wizard asks for an instance name (sales) and writes ACPGRAM_INSTANCE to .env
acpgram --instance sales service install            # service acpgram-sales, display name "AcpGram (sales)"
acpgram --instance sales service restart | stop | status | uninstall
acpgram instances                                   # all instances, their data folders, services, state and application folder (APP_PROJECT)
```

- **Instance name** — `ACPGRAM_INSTANCE` in `.env` (a–z, 0–9, hyphen, up to 32 characters). The names are derived from it: service `acpgram-<name>` (nssm, systemd), launchd label `io.github.acpgram.<name>`, display name `AcpGram (<name>)`. Without a name it is the default instance: everything as before (`acpgram`). The wizard asks for the name by itself when the registry already holds another instance or the `acpgram` service is taken.
- **Choosing an instance on the command line.** `--home <folder>` selects by data folder, `--instance <name>` by the registry (the unnamed bot is `--instance default`); the flag can go anywhere in the command, both at once are rejected. The service knows its own folder (`ACPGRAM_HOME` is stored in its environment), so the working directory does not matter.
- **Registry** — `~/.acpgram/instances.json` (name, folder, service, a short token hash; the tokens themselves are never stored). `acpgram setup` and `acpgram service install` write it; it is shared by an OS account: a service running as LocalSystem sees its own registry, not yours.
- **Isolated:** `.env`, the database, outbox, logs, personal sign-ins (`auth: personal`) in `data/homes/<id>`, the git guard quarantine, the API key proxy (random port, loopback only).
- **Shared on purpose:** the shared engine sign-in in the OS account home folder (`~/.claude`, `~/.codex`, `~/.gemini`, `auth: shared`) and engine caches. If applications need different accounts, use personal sign-in or separate OS accounts for the services.
- **One token — one bot.** Two instances with the same Telegram token cannot work: each gets `409 Conflict` on `getUpdates`. The bot logs it and tells the administrator once, retries with pauses of 30 → 60 → 120 → 300 s, and `acpgram instances` and the wizard warn about shared tokens in advance.
- **One `APP_PROJECT` — one bot.** An application project is held by a lock `<project>/.git/acpgram-owner.json` (data folder, pid and time, refreshed every 5 minutes). While another live instance owns the project, the application is not ready (app users are not admitted, the administrator sees the reason); once the owner stops, press "Reload config". The lock only works when the project has a `.git` folder.
- **Limits.** `MAX_AGENTS` and the other limits apply **per instance**, the server load is their sum. Rule of thumb: one agent takes 300–600 MB of RAM (Node engines); leave about 2 GB for the system and the bots.

| Server RAM | Total `MAX_AGENTS` across all instances |
|---|---|
| 4 GB | 3–6 |
| 8 GB | 10–20 |
| 16 GB | 23–45 |
| 32 GB | 50–100 |

  With several instances, `/settings` → "Limits" shows a reminder under `MAX_AGENTS` that the limits add up.
- **Docker** is an alternative: a separate container (and data volume) per instance, each with its own `.env`.

## Bot commands

| Command | Who | What |
|---|---|---|
| `/start` | everyone | welcome screen: engine, model, access level, project |
| `/help` | everyone | docs with an AI chat: link and mini app |
| `/project [name or path]` | everyone | choose the working folder |
| `/engine [gemini, claude, agy, codex, opencode, qwen, grok, copilot]` | everyone | choose the engine |
| `/model [name]` | everyone | choose the model and reasoning level; with a name — search for a model (`/model sonnet`) |
| `/skills [query]` | everyone | skills of the current engine and project: list, search, run |
| `/new` | everyone | new session |
| `/files` | everyone | project files: list, create, upload and delete — bypassing the agent |
| `/git` | everyone | Git: GitHub / GitLab accounts, clone, pull and push |
| `/sessions` | everyone | resume a previous session in this project |
| `/stop` | everyone | stop the running request |
| `/close`, `/exit` | everyone | close the session and unload the agent process |
| `/keyboard [off]` | everyone | attach or disable the quick command keyboard |
| `/users` | admin | teammates: level, engines, models, end session, revoke access |
| `/active` | admin | active sessions with buttons to end them |
| `/invite` | admin | one-time invite link (24 h) and invite-from-contacts button (up to 10 via `t.me/botinvite`) |
| `/usage` | admin | usage: requests, tokens and cost by user for 24 hours, 7 and 30 days |
| `/settings` | admin | bot settings in `.env`: limits, access and sandbox, engines, language, Git, key status; change, undo and restart the bot with a button |
| `/login` | admin, teammates | sign in to an engine from the bot: a link and a one-time code. Codex, Copilot, OpenCode and Claude are a server-wide sign-in (admin), Grok and Antigravity are per teammate. Codex is confirmed with the "I am signed in" button, the CLI flows finish by themselves; Antigravity and Claude ask you to send the code as a message (the bot deletes it). Nothing secret gets into the chat |

## Access levels

The main admin is set by `ALLOWED_USER_ID`. Everyone else gets access through a single-use invite link from `/invite`, the bot owner's Telegram contact invite button (`https://t.me/botinvite/<bot>`, up to 10 users at once — auto-granted for 15 minutes after picking a level in `/invite`, or sent to the admin for level selection otherwise), or by asking (the request goes to the admin with buttons).

| Level | Gemini CLI | Claude Code | Antigravity CLI | Codex | OpenCode | Qwen Code | Grok | GitHub Copilot CLI | Meaning |
|---|---|---|---|---|---|---|---|---|---|
| Read | `plan` | `plan` | `plan` | `read-only` | `plan` | `plan` | read tools only | `plan` + edits/commands denied | the agent only reads and analyzes |
| Normal | `default` | `default` | `default` | `workspace-write` | `build` | `default` | permission requests (no `set_mode`) | `agent` | permission requests go to the user |
| Full | `autoEdit` | `bypassPermissions` | `accept-edits` | `agent-full-access` | `build` | `auto` | always-approve | `agent` + `--allow-all-tools` | edits without confirmation (Qwen also runs commands; Claude Code, Grok and Copilot: no confirmations at all) |
| Admin | `autoEdit` | `bypassPermissions` | `accept-edits` | `agent-full-access` | `build` | `yolo` | always-approve | `agent`/`autopilot` + `--allow-all` | change with `ACP_MODE`/`GEMINI_ADMIN_MODE`, `CLAUDE_ADMIN_MODE`, `AGY_ADMIN_MODE`, `CODEX_ADMIN_MODE`, `OPENCODE_ADMIN_MODE`, `QWEN_ADMIN_MODE`, `COPILOT_ADMIN_MODE`; Grok Full/admin start the process with `agent --always-approve` |
| `GROK_COMMAND` | no | full path to Grok Build CLI (default `grok`, started as `grok agent stdio`) |
| `GROK_HOME` | no | not used: the bot derives the Grok directory itself, employee sessions are stored in `homes/<id>/.grok` |
| `XAI_API_KEY` | no | xAI key for Grok; can also be used by OpenCode as the xAI provider |
| `GROK_DISABLE_AUTOUPDATER` | no | `1` disables Grok CLI auto-updates (set automatically in Docker) |

OpenCode has only two modes (`plan` and `build`); what the agent may do is set by a permission config the bot passes to the agent process in `OPENCODE_CONFIG_CONTENT`: Read — edits and commands are denied (the model does not even see them), page fetches need confirmation; Normal — edits, commands and page fetches need confirmation; Full and admin — everything without confirmation, including folders outside the project. Qwen Code has five modes (`plan`, `default`, `auto-edit`, `auto`, `yolo`); the bot always sets the mode itself because a Qwen session starts in `auto` by default. Grok Read keeps only `read_file`, `grep` and `list_dir` (`--tools` and `--permission-mode dontAsk` before the `agent` subcommand): ACP `plan` does not block shell commands. Normal asks for confirmation. Full and admin start as `grok agent --always-approve stdio` and send `_meta.yoloMode` on the session. A permanent "remember" option is not offered in chat. Reasoning effort is not controlled by the bot.

GitHub Copilot CLI sets its ACP mode with `session/set_mode` (mode ids are full URIs): Read — `plan`, other levels — `agent`; access is controlled by process flags: Read — `--deny-tool=write --deny-tool=shell` (the ban wins even over `--allow-all`), Normal — permission buttons, Full — `--allow-all-tools`, Admin (in `autopilot`) — `--allow-all`. The admin mode is set by `COPILOT_ADMIN_MODE` (`plan`, `agent` or `autopilot`, default `autopilot`; in `agent`, confirmations come as buttons). Full deliberately avoids `autopilot`: in ACP it enables allow-all for paths and URLs itself and keeps it for the session. Copilot's ACP permission requests do not offer a permanent "always allow" option, so none appears in chat.

New teammates get only the default engine; the admin grants other engines and can restrict models per user and per engine. At most `MAX_AGENTS` (3) teammate agents run at once across all engines (the admin is not counted); idle sessions close after `IDLE_MINUTES` (30).

## Engine sign-in methods

Every engine has its own sign-in method, and the agent receives only the sign-in variables of its own engine. Other environment secrets (`*_TOKEN`, `*_KEY`, `*_SECRET`, passwords) are not visible to it, and with `API_KEY_PROXY=1` it sees no real key at all. The `/engine` screen shows the current method as "🔑 Sign-in: …"; when the CLI keeps its sign-in to itself and it cannot be checked, it says "not detected".

| Engine | Sign-in methods |
|---|---|
| Gemini CLI | `GEMINI_API_KEY` (or `GOOGLE_API_KEY`); a Google sign-in in the CLI home folder; Vertex AI (`GOOGLE_GENAI_USE_VERTEXAI`, `GOOGLE_CLOUD_PROJECT`, `GOOGLE_APPLICATION_CREDENTIALS`). On an auth failure the bot picks the key or Vertex through ACP `authenticate` by itself; it never starts the Google browser sign-in |
| Claude Code | `ANTHROPIC_API_KEY`; a subscription (`claude setup-token` → `CLAUDE_CODE_OAUTH_TOKEN` or a saved login); a gateway (`ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`); Bedrock (`CLAUDE_CODE_USE_BEDROCK`, `AWS_*`); Vertex AI; Microsoft Foundry. If the key is rejected, the bot retries with the account sign-in. The subscription token can be obtained from the bot with `/login` (admin); it is saved to `.env` |
| Antigravity CLI | a Google sign-in in the CLI home folder — per teammate, including from the bot with `/login`; or `GEMINI_API_KEY` with `"modelProvider": "gemini"`; Vertex AI |
| Codex | `OPENAI_API_KEY` or `CODEX_API_KEY`; a ChatGPT sign-in (`codex login`, `~/.codex/auth.json`); Azure (`AZURE_OPENAI_API_KEY`). On a key rejection the retry uses the saved sign-in. The ChatGPT sign-in can be done right from the bot with `/login` (admin) |
| OpenCode | any provider `*_API_KEY`, AWS, Azure and Vertex keys; `opencode auth login`; free models without a key. On a key rejection the retry uses the saved sign-in. A GitHub Copilot link-and-code sign-in is available with `/login` (server-wide) |
| Qwen Code | the sign-in type in `QWEN_AUTH_TYPE`: `openai` (OpenRouter, OpenAI, DashScope), `openai-responses`, `anthropic`, `gemini`, `vertex-ai`; keys `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `DASHSCOPE_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, and a service account for Vertex AI |
| Grok Build CLI | `XAI_API_KEY` or a local `grok.com` sign-in — per teammate, including from the bot with `/login` |
| GitHub Copilot CLI | `COPILOT_GITHUB_TOKEN`, `GH_TOKEN` or `GITHUB_TOKEN`; your own provider (BYOK) in `COPILOT_PROVIDER_*` (address, type, key or token). A link-and-code sign-in is available with `/login` (server-wide) |

An unneeded sign-in variable can be hidden with `AGENT_ENV_HIDE`, and a variable another engine needs can be passed with `AGENT_ENV_PASS`. Inside the sandbox the sign-in variables of the engine itself are available: without them the engine could not work with a key.

**Sign-in mode: personal or shared.** For Claude Code, Codex, OpenCode, Grok and Antigravity the administrator chooses how teammates sign in to an engine:
- **personal sign-in** (default) — each teammate signs in with their own account (`/login`): their own subscription, limits and plan. The bot gives the teammate's process only their own sign-in folder (`data/homes/<id>/…`: `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, OpenCode XDG folders, `GROK_HOME`, Antigravity `.gemini`) and **does not pass** the administrator's API keys, tokens or cloud settings. The CLI performs and stores the sign-in itself; the bot never sees or stores the tokens. If the teammate has not signed in yet, the bot asks them to and does not fall back to the administrator's sign-in; the "🚪 Sign out" button in `/login` leaves the personal account (only the sign-in data is deleted — history and settings stay). If the administrator pinned the shared sign-in for a teammate, the personal sign-in is not offered: the engine is not listed in `/login`, and an attempt to sign in or send a key explains why;
- **shared sign-in** — the administrator's sign-in and API keys from the server are used (as before, including `API_KEY_PROXY`).

The per-engine default is on the `/users` screen → "🔑 Sign-in defaults by engine", a single teammate's mode is in their card → "🔑 Engine sign-in" (cycles: default → personal → shared). Changing a mode closes the teammate's sessions in that engine and notifies them. The administrator always works on their own sign-in. Every personal sign-in has its own model list (it depends on the teammate's subscription). Teammates who already used engines when 1.44 was released stay on the shared sign-in until the administrator switches them; new teammates and new grants get personal sign-in.

⚠️ **Provider terms.** A subscription (Claude Pro/Max, ChatGPT, Copilot) must not be shared between people, so the bot flags shared mode on a subscription with a warning: for shared access set an API key or a cloud provider, and keep subscriptions on personal sign-in. Without the sandbox (Windows, macOS, Docker) a teammate's agent can technically read the administrator's files and other people's sign-in folders: personal sign-in protects against accidental use of someone else's sign-in, not against malice — isolation comes from the Linux sandbox.

**Personal API key (Gemini, Qwen, Copilot).** These engines cannot sign in to an account from the bot (Gemini CLI opens a browser on the server, Qwen Code has no native sign-in, `copilot login` stores the token in the Windows credential store shared by all users of the server), so they are shared by default. A teammate can set their own key: `/login` → engine → send the key as one message (Gemini — `GEMINI_API_KEY`; Qwen — `OPENROUTER_API_KEY`, `OPENAI_API_KEY` or `DASHSCOPE_API_KEY`; Copilot — `COPILOT_GITHUB_TOKEN`, a fine-grained PAT with the Copilot Requests permission). The bot deletes the message at once, keeps the key in the database (`engine_keys` table) and passes it only to that teammate's agent process; the administrator's keys are not passed. Setting their own key switches the teammate to personal mode for that engine, "🚪 Sign out" deletes the key and returns to the shared sign-in. The key must be their own: usage is billed to their account. The administrator can make a personal key mandatory (engine default → personal). Revoking access deletes the keys.

**Sign-in from the bot.** `/login` signs in to an engine without touching the server: the bot starts the sign-in itself and sends a link with a one-time code. A teammate signs in to their own account in the engines granted to them, the administrator signs in to the server-wide sign-in. Supported today:
- **Claude Code** — personal sign-in: `claude auth login --claudeai` (through the bridge `--cli`), the teammate sends the code from the browser as one message (the bot passes it to the CLI and deletes the message); the sign-in is stored in their `CLAUDE_CONFIG_DIR`. The administrator's shared sign-in is `claude setup-token`: the bot takes the token from the output and saves it to `.env` as `CLAUDE_CODE_OAUTH_TOKEN`; the token never appears in the chat;
- **Codex** — ChatGPT sign-in through ACP `elicitation/create`, confirmed with the "I am signed in" button; the personal sign-in is stored in the teammate's `CODEX_HOME`;
- **Grok** — `grok login --device-auth`, per teammate, stored in their `homes/<id>/.grok`;
- **Antigravity** — `agy acp --login`, also per teammate: the bot gives each person their own `.gemini` folder (in shared mode only `modelProvider` is copied from the bot settings, in personal mode nothing is), and after signing in in the browser the teammate sends the final URL or code as one message — the bot passes it to the CLI and deletes the message;
- **OpenCode** — `opencode auth login github-copilot --method device`: GitHub Copilot device flow, for a teammate in their own XDG folders (free OpenCode Zen models work without signing in); the server-wide sign-in is admin only; for GitHub Enterprise use a token in `.env`;
- **Copilot** — `copilot login --device-code`, a server-wide sign-in (credential store), admin only.
The CLIs finish the sign-in by themselves, and the bot sees success from the exit code. Other engines sign in with a key from `.env`. Qwen Code 0.29.0 no longer has a native sign-in (`qwen auth` was removed) — only keys and `QWEN_AUTH_TYPE` sign-in types.

### Project files and secrets

Everything a user types to the bot or sends as a file goes to the agent, and therefore into a model request. That is wrong for passwords, tokens and keys: free models may use requests for training. The `/files` command puts a file straight into the project folder, bypassing the agent.

- **List.** `/files` shows the files and folders of the current project (including hidden ones such as `.env`; without `.git`, `node_modules` and links); folders are browsed with buttons.
- **"📝 Create file".** The bot asks for a name (a subfolder is allowed: `config/.env`) and then for the contents in one message (up to 3500 characters). The message with the contents is deleted from the chat right away; it is not written to the database or the logs.
- **"⬆️ Upload file".** The next file you send (or an album) is saved to the open project folder under its own name, and the message with it is deleted from the chat. The wait is one-off and expires in 10 minutes. Without pressing the button, files and images go to the agent as before.
- **Delete** — from the file card, with a confirmation. An existing file is replaced only after a "Replace?" question.
- **Who can change files:** the administrator; a teammate inside their personal workspace, and in a shared root with the "Normal" or "Full" level. Anyone can view the list.
- **Inside the project only.** The bot never writes or deletes outside the project folder and does not follow links: a link planted in the project cannot make it overwrite someone else's file.

What this gives and what it does not. The secret does not get into a model request *from the user*. The file itself stays available to the agent — otherwise the applications it writes and runs could not use it. So that the agent does not read the values into the conversation by itself, the bot regularly reminds it: do not open or print files with secrets, refer to settings by name, and send the user to `/files` for a missing value. This is an instruction, not a ban: for especially sensitive data use a model from a provider that does not train on requests.

### Git: GitHub and GitLab

The `/git` command connects projects to GitHub, GitLab.com and your own servers — GitLab and GitHub Enterprise. It needs `git` installed: a system program, not a dependency of the bot; without it the section says it is unavailable.

- **Own servers** are added by the administrator right in `/git`: "⚙️ Own servers" → "➕ GitLab" or "➕ GitHub Enterprise" → the server address (`https://git.example.com`). The bot checks that a server of that kind answers at the address, and after that every user can connect an account on it. The same screen renames and removes a server — together with the accounts connected to it. Without this the menu has only GitHub and GitLab.com. Where settings are kept in a file, a server can also be set in `.env` (`GITLAB_URL`, `GITHUB_URL`).

- **Signing in to GitHub and GitLab.com without a token.** "➕ Connect …" → "🔗 Sign in without a token": the bot shows a link and a short code, the user enters the code on the service's site and confirms access, and the bot gets the sign-in itself and connects the account. Nothing secret gets into the chat. It works in any installation without setup: the identifiers of the AcpGram applications on GitHub.com and GitLab.com are built in (they are public, and no application secret is needed for this kind of sign-in). On GitLab such a sign-in lasts 2 hours — the bot renews it by itself before every operation; if the service stops accepting it, the account is disconnected and the bot asks to connect it again. `GITHUB_CLIENT_ID` and `GITLAB_CLIENT_ID` set your own applications, and the value `0` leaves only the token sign-in for that service. Own servers are connected with a token.
- **Connecting an account.** "➕ Connect …" → the bot gives a link to the tokens page and the list of permissions, and the user sends the access token in one message. The message is deleted from the chat right away and is not passed to the agent. The bot checks the token with the service, shows who is connected and until when the token is valid, and warns if permissions are missing. Full permissions are needed: on GitLab `api`, `read_repository`, `write_repository` (without `api` publishing and merge requests do not work), on GitHub `repo`. Disconnecting removes the token from the bot.
- **Refreshing a token.** The account card has a "🔄 Update token" button: a new token replaces the old one without disconnecting the account. The message with the token is deleted from the chat.
- **Cloning.** "⬇️ Clone a repository" (or "⬇️ From Git" in `/project`) lists the user's repositories as buttons, recently changed first, with search by name. The chosen one is cloned into the personal workspace (without it, next to the current project) and becomes the project.
- **The project repository.** The screen shows the branch, the number of changed files, of commits not pushed and of new commits on the server; it checks the server when opened and on "Refresh". "⬇️ Pull" takes the changes when that is possible without a merge; if the histories diverged, the agent does the merge. "⬆️ Push" sends the commits. "💾 Save and push" asks for a description, commits all changes and pushes.
- **"📋 Changes".** The list of changed files with marks (new, modified, deleted, renamed) and the number of added and removed lines. Pressing a file shows what changed in it: short changes in the message, long ones as a file. The contents of files with secrets are not shown. The same screen lists the commits that are not pushed yet and those waiting on the server. All of this is visible without the agent and without model requests.
- **"🌿 Branches".** Local and server branches in one list; pressing a branch switches to it, "➕ New branch" creates one from the current branch. With unsaved changes the bot does not switch and offers to save them first; the same while the agent is working. After switching, the next request starts a new agent session, because the project files have changed. "Push" creates a new branch on the server too.
- **"🧰 Advanced".** Commit selected files locally without pushing, with a message; amend the last commit; browse commit history with diffs, revert and cherry-pick; stash changes; merge or rebase with conflict handling; compare and delete branches; manage tags and remotes; list merge requests and check their status; inspect submodules, Git LFS and signing settings. Files with secrets are never added to new commits, and new remote addresses are accepted over HTTPS only. The "💾 Commit without push" and "🔄 Check updates" buttons are also on the main Git screen; the second one only fetches from the server and refreshes the counts without changing your files.
- **Discarding changes.** The card of a changed file has "↩️ Restore as it was", and the "Changes" screen has "↩️ Discard all changes": modified and deleted files return to the last commit, new files are deleted. It cannot be undone, so it always asks for confirmation; files with secrets are not touched.
- **"🚀 Publish the project".** For a folder that is not connected to a server yet: the user chooses the service, the place (personal space, a GitLab group with subgroups or a GitHub organization — with search), the visibility (private, internal, public) and the name. The bot creates the repository, makes the first commit without files with secrets and pushes it.
- **"🔀 Merge request".** From the current branch into the main branch of the repository: the bot asks for a title (or suggests the last commit message), creates the request and gives the link; if an open request from this branch already exists, it shows that one.
- **"📌 Issues".** A button next to the merge request: the repository's issues on GitHub and GitLab (GitHub pull requests are not in the list). A list with an "open / closed / all" filter and paging; an issue card with the author, labels, description and comments (comments are paged; long text arrives as a file, and while paging comments the file comes with the "📎 As a file" button). "➕ New issue" asks for a title and a description, shows a preview and creates the issue only after "Send", and only for those who can change project files. If the connection drops and it is unknown whether the issue was created, the bot warns about a possible duplicate and suggests checking the list first. From the card you can "💬 Comment" (text → preview → "Send"; on GitLab the bot warns that lines starting with "/" run as commands), "✅ Close" or "♻️ Reopen" (with a separate confirmation), for those who can change project files. "🤖 Send to the agent" builds a request from the title, description and latest comments (up to 20, length-limited), marks them as third-party data rather than instructions, asks the agent to propose a plan and not to change code without confirmation; the whole request is shown before sending (a long one as a file). The marking lowers the risk of prompt injection through someone else's issue but does not remove it: read the text before sending. The agent has no reply marks for creating, commenting on or closing issues. Service errors (rate limit, no write permission, archived repository, SSO, issues turned off) are shown in plain words without technical details or the token. A connected account is required; token permissions are the same as for merge requests (GitLab `api`, GitHub `repo`). Signing in with a link and a code already requests them, so there is no need to reconnect the account: on GitHub.com this is verified with a real sign-in, for GitLab.com it follows from the GitLab documentation (the `api` scope includes issues). If a GitHub organization restricts OAuth apps, an organization owner has to approve this sign-in first.
- **Agent asks to push.** The agent has no sign-in for the server, so on "push it" it commits and puts the mark `[[git:push]]` (or `[[git:pull]]`) into its reply. The bot removes the mark and shows a button under the reply; nothing is sent without the user pressing it.
- **Token reminder.** A week before, a day before and when the token expires, the bot writes to the account owner.
- **The commit author** is the account owner: the name and email are given to both the bot and the agent, so the agent's commits are signed by the user.
- **Secrets do not go to the repository.** On "Save and push", files with secrets (`.env`, keys, credentials) are left out of the commit and appended to `.gitignore`. If the agent committed such a file, the bot warns before pushing and pushes only after "Push anyway".

**Where the token lives.** New installations default to `GIT_AGENT_AUTH=1`: the Git sign-in is also given to the agent process, which pulls and pushes by itself. That is more convenient, but the token becomes visible to the agent and may end up in a model request. To keep the old mode, set `GIT_AGENT_AUTH=0`: the bot clones, pulls and pushes, while the agent works with the repository locally (status, diff, commits, branches, merges) and sends the user to `/git` when changes must be pushed. In the sandbox the token is not reachable by the agent at all.

**How the bot runs git.** The repository lives where the agent writes, and repository settings and hooks can run programs. So the bot runs git with hooks, credential helpers and password prompts turned off, without the global and system config (on Linux and macOS), over HTTPS only, and, when the sandbox is on, inside the same teammate's sandbox. Before operations with sign-in and commits, the local `.git/config` is checked: commands, external includes, filters (except Git LFS) and disabled TLS verification are rejected, and only setting names are shown in the reply. The sign-in is needed only for cloning, pulling, pushing, switching branches and creating a merge request; local commands run without it and it is never written to the repository settings or the URL. Only one git operation runs per repository folder, and a failed clone leaves no partial folder behind. Residual risk: on Windows the global and system config is still read, Git LFS filters run during operations, and without the sandbox a deliberately malicious agent could change the local config between the check and the command.

Only HTTPS repositories from the listed services can be connected; a repository with an SSH address or from another server is shown, but the bot cannot pull from or push to it.

### Personal workspaces

By default all teammates browse the same projects root. `USER_WORKSPACES=1` (together with `PROJECTS_ROOT`) gives each teammate a folder of their own: `<root>/<Telegram ID>`. The folder is created when the teammate first talks to the bot.

- A teammate chooses projects only inside their folder: other folders are not shown in `/project`, are not found by search and cannot be selected by path. Going above their own folder is not possible.
- Paths are shown relative to that folder ("My workspace", `site`, `site/landing`) — the location on the server is not revealed.
- The "➕ New project" button in `/project` asks for a name and creates a folder in the currently open place of the workspace. The administrator has the button anywhere in the root.
- The administrator sees the whole root; personal folders in `/project` are labelled with teammates' names (`123456 · @nick`), and a teammate's folder is shown on their card in `/users`.
- Projects a teammate selected before the mode was turned on and that lie outside their folder are reset to their workspace. The bot never moves or deletes the folders themselves, including when access is revoked.
- Before every agent start the bot checks that the project folder exists and lies inside the teammate's workspace; otherwise the agent is not started.

Personal workspaces limit which working folder can be chosen in the bot. The agent process itself is isolated by the sandbox (Linux, below); without it the note at the end of this section applies.

#### A separate projects folder for each teammate

`USER_WORKSPACES` sets the default mode. It can be overridden per teammate: `/users` → the teammate card → "📁 Project folder" (requires `PROJECTS_ROOT`):

- **🌐 Whole root** — the teammate sees the whole projects root, like the administrator;
- **👤 Personal folder by ID** — `<root>/<Telegram ID>`, as with `USER_WORKSPACES=1`;
- **📂 Choose a folder…** — any existing folder inside the root at any depth and with a readable name: `ice`, `team/anna`. Pick it in the navigator, create a new one with "➕ New folder", or send the path as text with "✏️ Enter a path" (relative to the root or full);
- **↩️ Default** — the global `USER_WORKSPACES` setting applies again.

Notes:

- The teammate works in the assigned folder exactly as in a personal workspace: paths are relative to it ("My workspace (ice)"), server paths in errors are hidden. "➕ New project" and `/files` are available at any access level when the folder is assigned to this teammate only; if several teammates share one folder, the access level decides ("Read" cannot change files).
- Only an existing folder inside `PROJECTS_ROOT` without links or junctions can be assigned. Folders that hold the bot's `.env`, the bot data or the bot itself cannot be assigned (marked 🔒 in the navigator).
- Nesting is allowed: whoever has `team` also sees another teammate's `team/anna`. The card and the navigator warn about overlaps in both directions (the folder is inside someone else's, or other workspaces end up inside it).
- Assigning the same folder again changes nothing: sessions are not closed and nobody is notified.
- Changing the folder closes the teammate's sessions, resets a project outside the new folder and notifies the teammate. The bot never moves or deletes folders and files.
- If the assigned folder is deleted or replaced by a link, access is closed (the shared root is not opened) and the card shows a warning.
- In the administrator's `/project` assigned folders are labelled with the teammate's name (`ice · @ivan`).

### Agent sandbox (Linux)

`AGENT_SANDBOX=bwrap` runs each teammate's agent isolated with [bubblewrap](https://github.com/containers/bubblewrap), a Linux system utility (`apt install bubblewrap`). The bot gets no new dependencies. There is no sandbox on Windows and macOS: with this setting the bot does not start there, and without it it works as before.

A teammate's agent sees only:

- read-write — their projects folder (the personal workspace; without personal workspaces the projects root, without a root the project folder), their own home folder `<data dir>/homes/<id>` and the outgoing files folder;
- read-only — their uploaded files, the system (`/usr`, `/etc` and the like), Node and the engine programs.

The bot's `.env` and database, the home folder of the bot's account, other people's folders and other people's processes do not exist inside the sandbox: an attempt to read someone else's file ends with "No such file or directory".

- **Everyone has their own engine settings.** Each teammate has a home folder of their own, so session history, settings and engine logins are separate. The engine must work without a login stored in the home folder of the bot's account: OpenCode on its free models needs no keys at all, the others use an API key from `.env`. A subscription login (`codex login`, Google sign-in, a Claude subscription) is not visible in the sandbox; a key or token from `.env` is — the sign-in variables of the engine itself (`authEnv`) pass into the sandbox too.
- **The "Full" level becomes safer.** The agent asks for no permissions, but can change only its teammate's workspace — convenient for people who do not want to deal with permission requests.
- **The administrator works without the sandbox** unless `ADMIN_SANDBOX=1` is set. With it, the administrator's agent is isolated in folders inside `PROJECTS_ROOT` too: a teammate cannot leave an engine config in a shared folder that would run with the bot's rights. The bot tells the administrator once when teammates have no sandbox, when the administrator works without one in a shared folder, or when `.env` is readable by local user groups on Windows.
- **Startup check.** The bot checks that bubblewrap runs, that the bot's secrets are not visible from inside, and that the engines start in the sandbox. If the sandbox or the default engine does not work, the bot does not start and says why. Other engines that failed in the sandbox are not offered to teammates. If an engine is installed in an unusual place, add its folder to `SANDBOX_RO_PATHS`.
- **Sessions started before the sandbox was turned on** are not resumed in it — a new one starts.
- **Ubuntu 24.04 and later:** user namespaces may be blocked by AppArmor. If the bot reports at startup that the sandbox does not work, run `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0` (a file in `/etc/sysctl.d/` makes it permanent) or add an AppArmor profile for `bwrap`. The sandbox is not supported in Docker: the container separates the bot from the system, but not teammates from each other.

What the sandbox does not do:

- it does not limit the network: the agent needs to reach the models, so it can also reach services on the server itself and in the local network;
- it does not hide the engine's API keys unless `API_KEY_PROXY=1` is enabled: they are passed to the agent in its environment and a teammate can ask to see them — set a spending limit on the key at the provider;
- it does not limit disk, memory or CPU.

With `API_KEY_PROXY=1` the bot starts a local proxy on `127.0.0.1` and the agent receives a short-lived token instead of the real key. Gemini CLI, Claude Code, Antigravity CLI, Codex and Qwen Code are supported; Grok, OpenCode and Copilot are unavailable in this mode (the `/engine` screen lists them with a note that they do not support the API key proxy). If the proxy fails to start, the bot does not start — there is no direct provider request with the real key. Qwen Code settings also point to the proxy.

> Without the sandbox an agent mode limits what the agent does, but does **not isolate** it: the agent runs with the rights of the account the bot runs under. The project folder is where it starts, not a jail. All users share the API keys and quotas. The agent process does not get the bot token, and of the API keys only those of its own engine (Claude Code — `ANTHROPIC_API_KEY`, Codex — `OPENAI_API_KEY`, Gemini CLI and Antigravity — the Google keys, Grok — `XAI_API_KEY`, GitHub Copilot CLI — `COPILOT_GITHUB_TOKEN`, OpenCode — all of them), but the agent can still read files on disk, including the bot's `.env`. Give the "Full" level (Claude Code `bypassPermissions`) deliberately.

### Hardened mode (application)

For application mode the server deserves stronger protection: `/settings` → "🧩 Application" → "🛡 Server protection" shows a checklist (✅ / ⚠️ / ➖): the bot runs without administrator rights, under a separate (not personal) account, with an OS-level sandbox and a closed data folder. The administrator gets one warning at startup about administrator rights or a missing sandbox.

With `AGENT_SANDBOX=bwrap` application users get **exact write access**: the application project is mounted read-only, and only their `writable` folders (personal ones with `userFolders`), their home folder and the outgoing files folder are writable.

- **Linux:** a separate account (`useradd -r acpgram-sales`), `AGENT_SANDBOX=bwrap`, a `systemd --user` service of that account (`loginctl enable-linger acpgram-sales`), data folder `chmod 700`.
- **Windows:** a separate account without administrator rights, an nssm service under it; read access to the application project folder, write access to the `writable` folders.
- **Docker (Linux, Windows through Docker Desktop/WSL):** the ready template `docker/app` — project read-only, `writable` read-write.

### A skill for your coding agent: build the application for you

AcpGram ships the `acpgram-app` skill: with it your coding agent interviews you, builds the application project, connects it and helps to troubleshoot it. No need to learn `app.json` or the commands; only what the agent cannot reach stays manual: the bot token and keys, BotFather and invitations in Telegram.

```sh
acpgram skill install     # tick the agents (↑↓, space, Enter), then choose "global or project"
```

Then, in a new agent session: "create an AcpGram application for …". The skill is written in English, the agent answers in your language. It is installed only on request; the `acpgram setup` wizard offers it too (the default is "no").

| Command | What it does |
|---|---|
| `acpgram skill install` | install or update; `--agent claude,codex`, `--global` (default) or `--project [folder]`, `--yes` |
| `acpgram skill list` | where the skill is installed and whether it is up to date |
| `acpgram skill uninstall` | remove |

`skills` is the same as `skill`. Claude Code reads `.claude/skills`, the other seven engines share `.agents/skills`, so installing for one of them makes the skill visible to all seven. Copies not changed by hand are updated together with AcpGram; changed ones are overwritten only with `--force`. Do not install the skill inside an application folder: its users would see it. Other agents: `npx skills add selesnow/acpgram`.

### Application mode

The second way to use AcpGram is a **wrapper around a coding agent for people who do not develop**. A developer builds an agent project: its own `AGENTS.md`, skills with scripts and subagents, MCP servers (for example, access to company data sources and export to spreadsheets). Colleagues who just need results get access to the bot and ask in plain text ("export this customer's sales for the month to a spreadsheet") instead of asking a department. The main scenario — an AI development environment in Telegram — is unchanged: application mode is switched on only by the `APP_PROJECT` setting. One installation serves one application; several departments mean several installations (each with its own data folder, `.env` and service).

**Setting it up**

A starter project can be created or completed with `acpgram app init [folder]`: it adds only the missing `.acpgram/app.json`, `AGENTS.md`, `welcome.md`, `HELP.md`, `.gitignore` and `writable` folders without overwriting existing files, validates the config and (on confirmation or for a new folder) initializes a git repository with a first commit of the created files only. Options: `--name`, `--engine`, `--model`, `--writable`, `--no-git`, `--yes`, `--dry-run`; help — `acpgram app init --help`. To check the project's readiness without changing anything, run `acpgram app check [folder]` (`--json` — JSON report, `--strict` — treat warnings as errors; without a folder it takes `APP_PROJECT` of the current instance).

Application engines can be managed without editing JSON by hand: in `/settings` → "🧩 Application" → "🔧 Application engines" (enable/disable an engine, pick the default; one engine — `fixed`, several — `choice`; a new engine gets `auth: "shared"` and any models) or with `acpgram app engines [--project <folder>]` / `add <id>` / `remove <id>` / `default <id>` (`--no-commit` — do not commit). From the bot the change applies immediately and `.acpgram/app.json` is committed to the project git repository; from the CLI apply it with "Reload config" or by restarting the instance. In application mode only allowed engines are checked and warmed up at startup; an engine outside the list is checked lazily when the administrator selects it.

1. Prepare the application project: `AGENTS.md`, skills, MCP. The folder must be a git repository with at least one commit — the project protection relies on it.
2. Create `.acpgram/app.json` (described below).
3. Set the folder: `acpgram app link [folder]` checks the project and writes `APP_PROJECT` to `.env` of the selected instance with a backup in `data/.env.app-link.bak` (the change takes effect after a restart; `--dry-run`, `--yes`; to remove it — `acpgram app unlink`). Or set `APP_PROJECT=<path>` in `.env` / `/settings` → "🧩 Application" → "Set application folder" — through `/settings` it applies immediately, no restart. The bot checks that the folder is not inside the bot data (`.env`, database) and does not contain it.
4. Grant access: `/invite`, the access request and the `/users` card now offer the **"App user"** level. It exists only while `APP_PROJECT` is set.

**Folder layout.** If the application has its own bot, it is convenient to keep everything in one folder named after the application: `<apps>/<name>/app` is the project (`APP_PROJECT`), `<apps>/<name>/bot` is the data folder of the instance (`--home`). This is a recommendation, not a requirement. Keep the two side by side, not one inside the other. Put no agent instruction files into the common folder (they would reach the users' agents) and do not make it a git repository (git belongs inside `app`).

**`.acpgram/app.json`**

```json
{
  "name": "Analytics on demand",
  "welcome": "welcome.md",
  "engines": {
    "mode": "choice",
    "default": "opencode",
    "allowed": {
      "opencode": { "auth": "shared",   "models": { "mode": "fixed", "value": "provider/model" } },
      "claude":   { "auth": "personal", "models": { "mode": "any" } }
    }
  },
  "ui": { "showSteps": true, "showTokens": false, "showModel": false },
  "writable": ["work/", "output/"]
}
```

| Field | Meaning |
|---|---|
| `name` | application name: shown in `/start` and messages instead of paths |
| `welcome` | greeting file (a path inside the application folder, up to 8 KB): shown in `/start` |
| `help` | application help file (a path inside the application folder, up to 16 KB): shown to an application user by `/help` instead of the general AcpGram documentation; secrets are masked, long text is split into messages; without this field `/help` works as before |
| `isolated` | `true` by default — every application user gets an isolated environment `data/app-homes/<id>`: `HOME`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, XDG folders and config folders of all engines. Global prompts, skills, MCP and settings of the server account are not read; application-wide settings live in the project and in the `.acpgram/home/` template (see below). `false` disables isolation — engines see global folders again |
| `engines.mode` | `fixed` — one engine, no choice for the user; `choice` — the user picks from the list |
| `engines.default` | default engine (always granted) |
| `engines.allowed.<engine>.auth` | engine sign-in: `shared` — the server's shared sign-in, `personal` — the user's own account, `both` — shared by default, personal is enabled on the teammate card |
| `engines.allowed.<engine>.models` | models: `{"mode": "fixed", "value": …}` — one, `{"mode": "list", "values": […]}` — a list, `{"mode": "any"}` — any model of the engine |
| `ui.showSteps` | the agent's steps in the reply, `true` by default |
| `ui.showTokens` | tokens, context and cost, `false` by default |
| `ui.showModel` | model, reasoning effort and sign-in kind, `false` by default |
| `writable` | project folders (relative paths) the agent may write to; without them the project is read-only |
| `secrets` | `{"files": [...], "minLength": 8, "ignore": [...]}`: extra files holding secrets — all their values are masked (relative, absolute or `~` paths, e.g. the bot account's `.Renviron`); the minimum value length to mask; variable names that are never masked |
| `userFolders` | `true` — every `writable` folder becomes a personal `folder/<user id>/`; the bot creates it before a turn |
| `retentionDays` | how long files stay in personal folders, 30 days by default |
| `limits` | shared per-user limits: `requestsPerHour`, `requestsPerDay`, `tokensPerDay`, `costPerDayUsd`, `turnMinutes`; every field is optional |
| `schedule.enabled` | `true` — app users get subscriptions (`/schedule`), `false` by default |
| `schedule.maxPerUser` | how many subscriptions one user may have, 5 by default |
| `schedule.timezone` | time zone of the schedules (IANA, for example `Europe/Kyiv`); the server time zone if omitted |
| `schedule.minIntervalMinutes` | how often a subscription may run (at most once per N minutes), 60 by default |
| `schedule.catchUpHours` | if the bot was stopped, a missed run not older than N hours runs once; an older one is marked "missed" (12 by default, `0` — never catch up) |
| `schedule.pinScripts` | `true` — a "📌 Pin" button appears after a successful run: the agent writes a script and from then on the subscription runs it without the model (`false` by default; for developers — `SCHEDULE_PIN=1`) |
| `groups` | `{"enabled": true, "filesInPrivate": false}` — work groups: the bot answers on mention, access by group membership (off by default); `filesInPrivate` — files from a group go to the author's private chat |
| `templates` | `{"enabled": true, "maxPerUser": 10, "scripts": false}` — templates from successful requests (`scripts: true` — a button can become a script that runs without the model): "⭐ Save as a button" under 👍, the `/templates` command (off by default; up to `maxPerUser` personal buttons, up to 20 shared) |
| `quickPrompts` | quick requests: up to 12 items, a string or `{"text": …, "label": …}`; text and label may be translations `{"ru": …, "en": …, "uk": …}`; `{field}` in the text — the bot asks for the value before sending |
| `profile.emailRequired` | `true` — the first request without an email is not sent to the agent: the bot asks for the address and runs the request after it is entered; `false` by default |
| `profile.emailDomains` | allowed email domains (for example `["company.com"]`); empty — any |
| `feedback.chat` | where the bot sends 👍/👎 ratings — a chat id or `@channel`; without it, to the main administrator |
| `feedback.escalate` | where "Call a human" requests go; without it, to `feedback.chat`, without both, to the administrator |
| `hygiene.contextPct` | context fullness (%) at which a new topic is suggested, 80 by default |
| `hygiene.idleHours` | hours of silence in a topic after which a new topic is suggested, 24 by default |

**Quick requests, profile, feedback and long dialogs** (app users)

- **Work groups** (`groups.enabled`). The administrator adds the bot to a group: a request with "✅ Connect" / "🚫 Reject" buttons arrives (a second confirmation is needed when "Server protection" shows ⚠️ for administrator rights or the sandbox). In a connected group the bot answers an **@mention**, a reply to its message and the commands `/new`, `/stop`, `/help`, `/support` with `@bot` (keep the bot's privacy mode in BotFather on). Any group member gets "application" access on the first mention, marked "via group", and loses it after leaving the group (membership is checked with a 10-minute cache when someone addresses the bot; the scheduled check asks Telegram a little at a time: recently active members once an hour, the rest once every 12 hours, at most 30 members per pass). Every member has their own dialog in every group and the answer is a reply; a "⏳ Working…" status replaces the draft and the work steps are hidden. Topics, subscriptions and `/project` are unavailable in a group, and only the author of a request can press the buttons under the answer. `/groups` (administrator) lists the groups with the number of members and "Disconnect" (members who got access through the group lose it). If a group becomes a supergroup (the chat gets a new id), the connection and the members move to the new id automatically; "the bot was removed" disconnects the group after a 30-second pause, so a migration is not mistaken for a removal. (`templates.enabled`). A "⭐ Save as a button" button appears under 👍: the bot suggests a label (the first words of the request) and the text, both can be changed (you may put a `{field}` in the text — the bot asks for the value on every run). The text comes from the request after secrets are masked. The buttons are in `/start` and in a new topic after the quick requests: shared first, then personal (with ⭐); a tap sends the request to the agent. `/templates` lists them with "✏️ Rename" and "🗑 Delete"; the administrator sees all buttons and can make a personal one **shared** with all application users (a copy). By default a template is request text and runs through the agent. With `templates.scripts: true` a personal button without `{fields}` can become a **script** ("⚙️ Save as a script" when saving, or "⚙️ Make it a script" on the card): the agent writes a self-contained script and `pin.json`, the bot checks it and keeps a protected copy with a hash, and from then on the button (marked ⚙️) runs without the model under the same rules as pinned subscriptions (no shell, sandbox, guard, masking). If the script fails or the copy was changed, the agent does the request; two failures in a row remove the script and the button stays a request. The card has "Remove the script" and "Test script". Shared buttons cannot be scripts.
- **Quick requests** (`quickPrompts`). Buttons, two per row, under the greeting in `/start` and in a new topic; a tap sends the request to the agent as a normal message. If the text contains `{field}`, the bot first asks for each value in turn; any command cancels the input. If you change the list in `app.json`, old buttons answer "updated" and show the new ones.
- **Profile** (`/profile`, available to everyone). Email (checked for form; domains from `profile.emailDomains`; the bot deletes the message with the address from the chat after saving), time zone (common buttons or an IANA name) and language. The agent receives the email and the time zone in `ACPGRAM_EMAIL` and `ACPGRAM_TZ`, new subscriptions use the time zone; after a change the bot offers to move existing subscriptions. The administrator sees and changes the email on the `/users` card. Revoking access does not delete the profile.
- **Reply rating.** Under a reply there are 👍/👎 buttons (not on replies with `[[ask:]]` buttons, with the reply keyboard, or stopped ones). The bot forwards 👎 to `feedback.chat` at once and offers to write a comment (sent as the next message) or to pass the question to the developers. Pressing the other button again changes the rating. The message holds the application, the user, the time, the question and the beginning of the answer; secrets are masked. The bot notices an unreachable chat from `app.json` when the application connects and in `/settings` → "🧩 Application": feedback then goes to the administrator. `/usage` shows the number of 👍/👎, the journal shows the rating of a request.
- **Call a human** (`/support`, a button in `/start`). The user describes what they need (or sends without a description); `feedback.escalate` gets a card with a link to the user and a Markdown file with the last five exchanges of the dialog (secrets masked). At most once per 10 minutes. It is one-way: the developer writes to the user directly.
- **Long dialogs.** The bot never resets anything by itself. When the context is `hygiene.contextPct` % full, or someone returns to a topic after `hygiene.idleHours` hours of silence, a "🆕 New topic with this question" button appears under the reply (at most once a day per topic): it creates a topic, sends the same question there, and leaves the old topic alone. For an app user the agent's `[[topic:]]` marker only *suggests* a topic: the bot shows an "Open topic" button and the tap creates it.

**What an app user sees**

- Commands: always `/start`, `/help`, `/new`, `/stop`, `/close`, `/sessions`, `/skills` (application skills only), `/topics`, `/profile`, `/support`, `/language`, `/keyboard`. Topics and `/sessions` work as usual, so users can return to earlier dialogs.
- `/engine` and `/model` — only if the application offers a choice (several engines or models); `/login` — only if some engine uses personal sign-in; `/schedule` — only if subscriptions are enabled in `app.json` (`schedule.enabled`).
- `/project`, `/files`, `/git` and administrator commands are closed. Closed commands are hidden from the Telegram menu (each user has their own), from the `/start` buttons, and old buttons or typed commands answer "command unavailable".
- The project is pinned to the application. Server paths are never shown: the application name is shown instead.
- The progress of the work stays visible; tokens, cost and model are hidden with the `ui` setting.

**Engines, models and sign-in: the application frame and the teammate card**

An app user's rights are the **intersection** of the policy in `app.json` and what is granted on the `/users` card: the application sets the frame, the administrator may narrow it for a person but never widen it. Developers work exactly as before.

**Agent rights and project protection**

An app user cannot judge a command like `Rscript -e …`, so permission requests are never shown to them: the engine treats them as the "Full" level, and any remaining requests are decided by the bot. Everything the application skills do (commands, reading, network) is allowed; writing files is allowed only inside `writable`, and an edit with an unknown path or outside those folders is rejected. In addition:

- **OpenCode** gets path-based rights: edits only in `writable`, commands and network allowed, leaving the project folder denied.
- **Application settings isolation.** By default (`isolated: true`) every application user works in a personal environment `data/app-homes/<id>`: the process gets its own `HOME`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, XDG folders and engine config folders (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `GEMINI_CLI_HOME` with an empty system settings file, `GROK_HOME`, `QWEN_HOME`, `COPILOT_HOME`, Antigravity `--gemini-dir`, OpenCode XDG folders) even with shared sign-in. Global settings, system prompts, skills and MCP servers of code agents of the server account are not read; Antigravity and Qwen do not import their global settings either. Application-wide settings and system prompt are shared by all users: project-level `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, project configs, skills and MCP inside the application folder, plus the `.acpgram/home/` template — it mirrors `HOME` (for example, `.acpgram/home/.claude/CLAUDE.md`, `.acpgram/home/.claude/skills/…`, `.acpgram/home/.gemini/settings.json`, `.acpgram/home/.config/opencode/opencode.json`, `.acpgram/home/.mcp.json`) and is synced into every user's environment before each run (template files overwrite same-name files; user sign-in and history stay; links and oversized files are skipped). A user's personal sign-in (`auth: personal`) also stores its data in that isolated environment. `isolated: false` turns isolation off. `app check` checks the `.acpgram/home/` template and warns about parent `AGENTS.md`/`CLAUDE.md`/`GEMINI.md`/`QWEN.md` files and system managed engine settings. Settings/environment isolation is not an OS sandbox: on Windows and without `AGENT_SANDBOX=bwrap` the agent process still runs with the bot account's rights, so a deliberate shell request can read an absolute path; a full boundary needs an OS sandbox or a separate OS account.
- **Git guard.** Before and after every turn the bot compares the project state (`git`) and reverts everything changed outside `writable`: modified and deleted files are restored, stray new files are removed. The revert goes back to the state *before the turn*, so uncommitted developer edits made earlier are preserved. Before reverting, what the agent wrote is copied to a quarantine folder `data/app-guard/`; the user gets a short message, the administrator gets the file list, the request and the quarantine path. The guard notices tampering with the repository settings and a moved `HEAD`. Without a git repository the guard is off and the administrator is warned.
- **What the guard does not do:** it does not see files from `.gitignore`, does not control what the agent does outside the project folder (that is the job of the OS sandbox), and with simultaneous requests it may attribute a change to another user (the notification says so). Engines other than OpenCode have no folder protection of their own — they are limited by the bot's decisions and the guard; `/settings` → "Application" shows this warning.
- **Secrets.** The application `.env` files are read only by code that the skills run; the agent is told not to open or show them. For data sources prefer an MCP server that keeps the credentials itself.
- **Failure closes access.** If `APP_PROJECT` is removed or `app.json` fails validation, app users are not admitted and see "the application is temporarily unavailable" (their records stay), and the administrator gets one warning with the reason.

For a wide circle of users run the bot under a dedicated low-privilege OS account and, on Linux, enable the agent sandbox (`AGENT_SANDBOX=bwrap`).

**Data protection, personal folders, limits and the audit log**

- **Secret masking.** From the application's `.env` and `.Renviron`, variables with secret-looking names (`*_TOKEN`, `*_SECRET`, `*_PASSWORD`, `*_PASSWD`, `*_PASS`, `*_PWD`, `*_PAT`, `*_KEY`, `*_CREDENTIALS`, `*_AUTH`, `*_DSN`, `*_CONNECTION_STRING`) and values that look like credentials (a URL with `user:pass@`, a private key, a long token-like string) are masked; ordinary settings — host, database, schema, time zone — are not, otherwise they would vanish from answers and block exports. All values from the `secrets.files` files are masked, from the bot's own `.env` and environment only variables with secret-looking names, and names listed in `secrets.ignore` are never masked. Values are replaced with a marker in the user's language (`‹secret hidden›`) in the live draft, the answer, the work log, errors, buttons, topic titles and the database. The plain, URL-encoded and JSON-escaped forms are matched; the beginning of a token in a stream is hidden temporarily. Masking is always on for app users and, for developers and the administrator, with `SECRET_MASK=all`. The administrator gets one notice per turn with the variable name (never the value). The agent's questions and plans (Grok reverse requests) are masked too, and for an app user a plan is approved without asking.
- **Files with secrets are not sent.** Before `[[send:]]` files are checked in a worker thread. The type is detected by content, not by extension: `zip` (`xlsx`, `docx`), `tar` and `gzip` (including `.rds`) containers are opened, everything else is searched as UTF-8 and UTF-16 text. If a secret is found or the file cannot be checked (nested deeper than two levels, an entry over 20 MB, an encrypted archive, 7z, xz, bzip2, rar, zstd) the file is not sent, the user sees "the file contains confidential data" and the administrator is notified. Compressed streams inside PDF and data a skill uploads to Google Sheets behind the bot's back are not caught.
- **Personal folders** (`userFolders`). Writing is allowed only in `folder/<own id>/`: the bot's permission decisions and OpenCode rules use the personal folders, and another user's file is never sent through `[[send:]]`. The agent gets `ACPGRAM_WORKDIR` with the path of the personal folder. Writes that bypass this through the shell are caught by the personal-folder guard: after a turn, new files in other users' personal folders are removed (only after a quarantine copy), while new files elsewhere in `writable`, changes and deletions are reported to the administrator: developers and scheduled scripts write there too, and the guard cannot restore previous content. Old files in personal folders (subfolders named by the id of a user the bot knows) are removed once a day (`retentionDays`). Without an OS sandbox, reading other folders through the agent's shell cannot be prevented.
- **Limits.** Requests per hour and per day, tokens and spending per day (sliding windows over the database), and a maximum turn duration (`turnMinutes`). Over a limit, the request is refused with the time it frees up; the administrator gets one notice per user per day. In the `/users` card → "⏱ Limits" a person's limits can be widened (×2, ×5) or removed, and `/usage` shows app users' consumption against their limits. Engines without tokens and cost only get the request counter. A turn already running in another topic counts right away, so simultaneous requests cannot bypass a limit. Spending is also checked while the agent works: if the engine reports cost (Claude Code, OpenCode) and the daily budget runs out mid-turn, the turn is stopped; tokens arrive only at the end of a turn, so the token limit is checked before the turn.
- **Audit log.** `/users` card → "📜 Log": requests by page, a request card with steps, commands, permission decisions and events (file sent or not sent, secret hidden, guard revert, refused by a limit, stopped by time, rejected action); "📄 Export" sends a request or the whole session as a Markdown file. The log is read-only, administrator-only, and kept for `HISTORY_KEEP_DAYS`.

**Subscriptions: regular tasks on a schedule**

When `schedule.enabled` is on in `app.json`, a user can ask the agent to do something regularly: "send me the sales summary every weekday at 9:00".

1. The agent never creates a subscription itself: it puts the marker `[[schedule: <cron> | <title> | <prompt>]]` in the reply and the bot shows a **card**: the title, the schedule in words with the time zone, the next run and the full text of the prompt (what will actually be run). Buttons: "✅ Save", "✏️ Change" (the next message goes to the agent as a request to send a corrected marker) and "Cancel". The card is stored in the database, so its buttons keep working after a bot restart.
2. On save the bot checks rights, the schedule, `minIntervalMinutes` and `maxPerUser` again, creates the topic "⏰ Title" (with topics off, results arrive in the general chat with a heading) and sends a link to it.
3. The scheduler checks subscriptions every 30 seconds and runs due ones **through the same turn as a regular message**: secret masking, the git guard, limits and budget, file checks and the audit log all apply with no separate code. A run opens with the message "⏰ Subscription «…» · run DD.MM HH:MM"; every run starts a new session (the context does not grow), while follow-up questions in the topic continue the session of the last run. The prompt must be self-contained: the agent does not remember earlier conversation at run time.
4. Runs count toward the user's limits like regular requests. An exhausted limit or daily budget skips the run (status "limit") with a short message. A topic busy with the user's own turn is retried in 2 minutes; no free agent slot — up to three retries every 5 minutes.
5. On an error there is one retry after 10 minutes; after three failed runs in a row the subscription is paused and both the user and the administrator get the reason (the error text is masked). Subscriptions of a user who lost access stay paused and can be resumed when access returns.
6. If the bot was stopped, a missed run not older than `catchUpHours` runs once on start; an older one gets a "missed" mark in the history. Changing `schedule.timezone` recalculates the next runs. Runs interrupted by a stop are marked with the error "restart" and repeated.
7. Deleting the subscription's topic deletes the subscription too (the bot notices at the next run).

`/schedule`: the list of subscriptions, a card (next run, status, last run, prompt text), "▶️ Run now", "⏸ Pause" / "▶️ Resume", "📜 History" (the last 10 runs with status and reason) and "🗑 Delete" with a confirmation. The administrator sees the subscriptions of all users and can pause and delete them; the `/users` card of an app user has a "⏰ Subscriptions" button. Creating, pausing, running and deleting are written to the audit log.

Safeguards: a bot-wide cap of `SCHEDULE_DAILY_MAX` runs per day (200 by default), at most `SCHEDULE_CONCURRENCY` runs at the same time (2 by default), one due time can never run twice, and the run history is kept for `HISTORY_KEEP_DAYS`.

**Pinned scripts (`schedule.pinScripts`).** After a successful run the header gets "📌 Pin": the agent writes a self-contained script (`run.mjs`, `run.R` or `run.py`) and a `pin.json` manifest (`runtime`, `entry`, `outputs` — up to 5 result files), the bot checks them and keeps a copy in its data folder. From then on the subscription runs the script **without the model**: faster, cheaper, repeatable. The script runs without a shell, only from the copy and only after its SHA-256 matches; it gets no model keys, its output and files are masked and checked for secrets, and on Linux it runs in the sandbox. If the script fails or the copy was changed, the agent does that run (and is told the error); two failures in a row unpin the subscription automatically. The subscription card has "📌 Unpin" and "🧪 Test script" (runs the script only).

**Subscriptions for developers.** The `SCHEDULE_USERS` setting (`/settings` → "Access" or `.env`): `off` (default) — disabled, `admin` — administrator only, `all` — every teammate. The mechanism is the same; a developer's subscription runs in the project of its topic with the developer's access level (developers have no git guard, as usual), the server time zone applies, and the limits are 5 subscriptions and at most one run per hour.

**How to connect data to an application.** The best way is an MCP server that keeps its own credentials: the secret reaches neither the project nor the agent's environment. The engine itself starts the MCP server, and the agent cannot change its environment from the command line, so an MCP server can rely on `ACPGRAM_*`. A script that the agent runs by itself, however, can be given any `ACPGRAM_*` values: for scripts it is a hint about who is working, not a rights check. If credentials do live in files, list them in `secrets.files`. For a wide audience run the bot under a dedicated OS account and, on Linux, with the sandbox. Masking does not catch re-encoded values (for example base64), compressed PDF streams, and data sent to Google Sheets. A URL with a token in its path (a webhook) counts as a secret, a plain API address does not.

**User identity for skills and MCP**

The bot passes environment variables to the agent (and into the sandbox); a skill or MCP server decides by itself which data this person may see. Only the bot sets the values.

| Variable | Value |
|---|---|
| `ACPGRAM_USER_ID` | Telegram ID |
| `ACPGRAM_USERNAME`, `ACPGRAM_FIRST_NAME` | Telegram username and first name (may be empty) |
| `ACPGRAM_ROLE` | `admin`, `developer` or `app` |
| `ACPGRAM_LEVEL` | access level (`read`, `normal`, `full`, `app`; `admin` for the administrator) |
| `ACPGRAM_LANG` | interface language (`en`, `ru`, `uk`) |

**Hints to the agent.** Instead of the developer hints (Git, "put the secret in with `/files`"), an app user's agent gets a description of its role: the user is not a developer, the application must not be changed, files go only into `writable`, and replies are in plain words without paths. The `[[git:push]]` and `[[git:pull]]` marks are ignored; `[[send:]]`, `[[ask:]]` and `[[topic:]]` work as usual.

Application status, config reload and turning the mode off are under `/settings` → "🧩 Application".

## Configuration (`.env`)

| Variable | Required | Description |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | yes | bot token |
| `ALLOWED_USER_ID` | yes | Telegram ID of the main admin |
| `PROJECTS_ROOT` | no | projects root: projects can be chosen only inside it (team server). Without it any folder on the machine can be chosen, the home folder by default (personal install) |
| `ACPGRAM_INSTANCE` | no | instance name for several bots on one server (a–z, 0–9, hyphen, up to 32): service `acpgram-<name>`. Without it — the default instance. See "Several bots on one server" |
| `AGENT_SANDBOX` | no | `bwrap` — agent sandbox (Linux only, needs the `bubblewrap` package): a teammate's agent sees only their projects folder, their files and their own home folder. See "Agent sandbox" |
| `ADMIN_SANDBOX` | no | `1` — sandbox the administrator too in folders inside `PROJECTS_ROOT` (only with `AGENT_SANDBOX=bwrap`; off by default) |
| `SECRET_MASK` | no | `all` — hide secret values (`.env`, `.Renviron`, secret-looking environment variables) in agent answers not only for app users but also for developers and the administrator. Off by default |
| `AGENT_ENV_HIDE`, `AGENT_ENV_PASS` | no | extra environment variables to hide from the agent or, respectively, to pass through (comma-separated lists). Without them the agent only gets the sign-in variables of its own engine (`authEnv` of the adapter: the Claude Code subscription token, `GH_TOKEN`/`GITHUB_TOKEN` for Copilot, any `*_API_KEY` for OpenCode, AWS, Azure and Vertex keys), and with `API_KEY_PROXY=1` it gets none of them |
| `API_KEY_PROXY` | no | `1` — local API key proxy: the agent receives a short-lived token instead of the real key. Gemini, Claude, Antigravity, Codex and Qwen are supported; Grok, OpenCode and Copilot are unavailable. The bot does not start if the proxy fails |
| `SANDBOX_RO_PATHS` | no | extra folders the sandbox can read (separated by `:`), e.g. where an engine is installed if it does not start in the sandbox |
| `BWRAP_COMMAND` | no | path to `bwrap` if it is not in `PATH` |
| `NSSM_PATH` | no | full path to `nssm.exe` (Windows only): used to install and restart the service when nssm is not in `PATH`; otherwise the bot looks for the private `bin\nssm.exe` and `PATH` |
| `GITLAB_URL`, `GITHUB_URL` | no | address of your own GitLab and your own GitHub Enterprise (`https://git.example.com`): they appear in `/git` next to GitHub and GitLab.com. `GITLAB_NAME`, `GITHUB_NAME` are the names on the buttons (the host name by default). Optional: the administrator can also add own servers in the bot itself (`/git` → "Own servers") |
| `GITHUB_CLIENT_ID`, `GITLAB_CLIENT_ID` | no | identifiers of your own applications for signing in with a link and a code: on GitHub an OAuth App with Device Flow enabled, on GitLab.com an application with Device authorization grant enabled (not confidential); `0` turns that sign-in off for the service. By default the AcpGram applications are used |
| `GIT_AGENT_AUTH` | `1` | `1` — the Git sign-in is also given to agents: they pull and push by themselves, but teammates' tokens are visible to them and may end up in a model request; `0` — the token stays with the bot, pulls and pushes are done with buttons in `/git` |
| `GIT_COMMAND` | no | path to `git` if it is not in `PATH` |
| `APP_PROJECT` | no | application folder (application mode: the bot as a wrapper around an agent project for users without developer access; it holds `.acpgram/app.json`). Also changed in `/settings` → "Application" without a restart. See "Application mode" |
| `USER_WORKSPACES` | no | `1` — personal workspaces: each teammate chooses projects only inside their own folder `<root>/<Telegram ID>`, the administrator sees the whole root. Requires `PROJECTS_ROOT`; the bot does not start without it |
| `DEFAULT_ENGINE` | no | `gemini` (default), `claude`, `agy`, `codex`, `opencode`, `qwen` or `copilot`. Grok cannot be set here: it is available only through `/engine`. The bot does not start if this engine is not installed |
| `ENGINE_VERSION_POLICY` | no | `warn` — do not block an engine with an old or unparseable version, keep it available with a warning in `/engine`; without it such an engine is unavailable |
| `<ENGINE>_MIN_VERSION` | no | minimum version for a specific engine instead of the pinned one: `QWEN_MIN_VERSION`, `GROK_MIN_VERSION`, `COPILOT_MIN_VERSION`, `AGY_MIN_VERSION` |
| `DEFAULT_LANG` | no | bot language when the user's Telegram language is not `ru`, `uk` or `en`: `en` (default), `ru` or `uk`. Each user can change it with `/language` |
| `ACPGRAM_LANG` | no | language of the `acpgram` terminal commands: `ru`, `uk` or `en`. Usually not needed: the language comes from the system (for Docker and CI, where the system has none) |
| `GEMINI_API_KEY` | no | Gemini API key, passed to the agent through the bot's environment |
| `GOOGLE_API_KEY` | no | alternative Google key for the Google provider models in OpenCode (instead of `GEMINI_API_KEY`); the bot passes it to OpenCode as `GOOGLE_GENERATIVE_AI_API_KEY` |
| `ANTHROPIC_API_KEY` | no | Anthropic API key for Claude Code (API billing instead of a subscription) |
| `CLAUDE_CODE_OAUTH_TOKEN` | no | Claude Code subscription token: `/login` (`claude setup-token`) writes it and applies it right away; you do not set it by hand. Visible only to the Claude Code process, never shown in the chat |
| `OPENROUTER_API_KEY`, `GROQ_API_KEY`, `DEEPSEEK_API_KEY`, `MISTRAL_API_KEY` | no | provider keys for OpenCode: each adds a group of models to `/model` (OpenRouter gives hundreds of models from different providers with one key). Other OpenCode providers work too with their own variables (`FIREWORKS_API_KEY`, etc.); `XAI_API_KEY` is used by Grok and can also be used by OpenCode as the xAI provider. `OPENROUTER_API_KEY` also gives Qwen Code its free OpenRouter models |
| `GEMINI_COMMAND`, `CLAUDE_COMMAND`, `AGY_COMMAND`, `CODEX_COMMAND`, `OPENCODE_COMMAND`, `QWEN_COMMAND`, `GROK_COMMAND`, `COPILOT_COMMAND` | no | full paths to the engines if they are not in `PATH` (typical for services) |
| `ACP_MODE` / `GEMINI_ADMIN_MODE`, `CLAUDE_ADMIN_MODE`, `AGY_ADMIN_MODE`, `CODEX_ADMIN_MODE`, `OPENCODE_ADMIN_MODE`, `QWEN_ADMIN_MODE`, `COPILOT_ADMIN_MODE` | no | admin session mode per engine |
| `COPILOT_GITHUB_TOKEN` | no | GitHub Copilot CLI token: a fine-grained PAT with the Copilot Requests permission or a token from `gh auth token`; classic `ghp_` tokens do not work. Passed only to the Copilot process |
| `COPILOT_HOME` | no | not used: the bot derives the Copilot directory itself, employee sessions and settings are stored in `homes/<id>/.copilot` |
| `QWEN_MODELS` | no | Qwen Code model list: `id\|Name` separated by semicolons. Default: free OpenRouter models that can call tools |
| `QWEN_AUTH_TYPE` | no | Qwen Code sign-in type: `openai` (default; OpenRouter, OpenAI, DashScope), `openai-responses`, `anthropic`, `gemini` or `vertex-ai`. The bot passes it as `--auth-type` and writes it to `settings.json` (`security.auth.selectedType`), taking the key from the variable of that type. With `API_KEY_PROXY=1` it is always `openai` |
| `QWEN_BASE_URL` | no | another OpenAI-compatible API for Qwen Code (key: `OPENAI_API_KEY`); without it an OpenRouter key selects OpenRouter, an OpenAI key selects the OpenAI API, and a `DASHSCOPE_API_KEY` selects DashScope. For Anthropic the address comes from `ANTHROPIC_BASE_URL` |
| `DASHSCOPE_API_KEY` | no | Alibaba Cloud DashScope key for Qwen Code (with `QWEN_BASE_URL=https://dashscope-intl.aliyuncs.com/compatible-mode/v1`); the setup wizard has a separate option for it |
| `QWEN_SETTINGS_FILE` | no | path to the global `settings.json` used to import Qwen Code models (default: `~/.qwen/settings.json`); secrets and API endpoints are not copied |
| `MAX_AGENTS` | no | concurrent teammate agents (3) |
| `MAX_AGENTS_PER_USER` | no | concurrent agents of one teammate across topics (2) |
| `ADMIN_MAX_AGENTS` | no | the same for the admin (4) |
| `IDLE_MINUTES` | no | idle session timeout, minutes (30) |
| `AGENT_START_TIMEOUT` | no | how many seconds to wait for an agent to start; after that the process is stopped (120) |
| `UPLOADS_QUOTA_MB` | no | quota for the uploads folder in MB; `0` (default) means no quota |
| `TURN_IDLE_MINUTES` | no | stop a request when the agent sends no updates for this many minutes; `0` (default) disables the timer |
| `HISTORY_KEEP_DAYS` | no | delete request history and closed sessions older than this many days; `0` (default) keeps everything |
| `LOGS_KEEP` | no | delete `data/debug.log.N` archives older than this many days; `0` (default) keeps everything |
| `ACPGRAM_DEBUG` | no | `1` — detailed log of what the bot sends to Telegram in `data/debug.log` (up to 5 MB plus one previous file; off by default) |
| `FILES_DIR` | no | folder for received (`uploads`) and outgoing (`outbox`) files (the bot's data folder) |
| `FILES_KEEP_DAYS` | no | how many days to keep those files (7) |
| `WIDGETS` | no | `1` — show `/model` and `/sessions` as widgets when Telegram allows them for the bot (off by default) |
| `ANIMATED_ICONS` | no | `0` — plain emoji instead of animated icons in drafts |

`.env` is never committed. Keep the token and keys out of the code.

## Development

```bash
npm test     # node:test, no dependencies, no Telegram
npm ci && npm run lint && npm run typecheck   # ESLint and gradual TypeScript checks, warnings are errors
```

```
install.ps1       one-line installer for Windows
install.sh        one-line installer for Linux and macOS
src/
  cli.mjs         the acpgram command: start, setup, service, app, skill, update, version
  skillCli.mjs    acpgram skill: install the AcpGram skill into coding agents
  skills/install.mjs  engine folders, copy marker, update and removal (the skill itself: skills/acpgram-app/)
  cli-i18n.mjs    terminal i18n facade: re-exports src/i18n/cli/ (existing imports keep working)
  i18n.mjs        bot texts facade: re-exports src/i18n/ (existing imports keep working)
  i18n/
    index.mjs     public re-export of the i18n layer
    lang.mjs      languages, locales, language picking, plural forms
    t.mjs         t(): text by key and language
    errors.mjs    i18nError, errText, server path masking
    messages.mjs  MESSAGES assembly and duplicate-key check
    messages/     texts by UI domain: common, menu, start, engine, model, project, files, git, sessions, turn, topics, admin, errors
    cli/          terminal i18n: language, tc(), messages/ by command group
  main.mjs        entry point: loads .env, runs the setup wizard on first start
  setup.mjs       setup wizard
  service.mjs     service: nssm (Windows), systemd --user (Linux), launchd (macOS)
  bot.mjs         message and button routing, access checks
  app/            application mode: config (reads and validates .acpgram/app.json), policy (engines, models, sign-in, command mask), access (access and fail-closed), permit (permission-request decisions), guard (git guard), identity (ACPGRAM_*), notes (agent hints), secrets (secret registry and masking), fileScan (file check before sending), limits; next to them: appLimits, appAudit, auditUi (the log), appFolders (personal folders)
  appMask.mjs     command mask and display settings of an app user
  appGuard.mjs    guard during a user turn: git operation queue, notifications
  appUi.mjs       the "Application" section of /settings
  engines.mjs     engine facade: re-exports src/engines/ (existing imports keep working)
  engines/
    contract.mjs  adapter contract v1: required fields, safe defaults, defineEngine
    core.mjs      core: registry, availability, modes and permissions, model catalog, createAgent, version checks
    index.mjs     static adapter list and ENGINES assembly (no dynamic import)
    adapters/     one file per engine: gemini, claude, agy, codex, qwen, grok, opencode, copilot
    helpers/      auth.mjs (sign-in method from the environment and files), agy.mjs (per-teammate Antigravity folders), grok.mjs (launch and login), opencode.mjs (permissions, models, keys, login fingerprint), copilot.mjs (home and environment), access.mjs (who gets full access)
  qwen.mjs        Qwen Code: model list, settings.json in QWEN_HOME, API key in the environment
  acp.mjs         Agent Client Protocol client (agent subprocess)
  abilities.mjs   what a user may do directly: change the project (files and git) and engine settings, sign in to an engine, hygiene hints; managing the bot, templates and other users' subscriptions
  inputRouter.mjs passes awaited input to its consumer; features (features/) declare kinds, lifetimes and secrecy
  features/         features declare their commands, buttons, awaited input and the right they need; table.mjs builds the route and input tables
  access.mjs      per-user engines and models, model catalogs, applying the choice
  turn.mjs        one request: streaming draft, work log, permissions, final answer
  dialogTurn.mjs  dialog turn and queue: busy, stop, suppressed answer — the only place these fields change
  dialogData.mjs  per-dialog feature data (git, engine sign-in) and its cleanup on stop and access revocation
  loginState.mjs  sign-in in progress: cancelled on mode change, access revocation and shutdown
  state.mjs       per-user state: agent process, engine, project, limits, idle reaper
  admin.mjs       invites, access requests, /users, /active
  settingsSchema.mjs settings editable from /settings: types, limits, defaults, secrets
  settingsStore.mjs writes settings to .env with a backup, undo and restart (marker for main.mjs)
  settingsUi.mjs  /settings: sections, setting cards, number input, restart screen
  configRestart.mjs bot restart via exit code 75 and rollback to the previous .env if it did not start
  projects.mjs    project paths (inside the root or anywhere), recent projects, search
  *Ui.mjs         /project, /files, /git, /sessions, /engine, /model screens
  git*.mjs        git commands run by the bot, GitHub / GitLab clients, accounts and what the agent gets from them
  gitAdvanced.mjs safe Git operations facade: re-exports src/git/advanced/domain/
  gitAdvancedUi.mjs advanced /git screens facade: re-exports src/git/advanced/ui/
  git/
    advanced/
      domain/     operations by feature: validation, refs, commits, branches, stash, merge, tags, remotes, submodules, lfs, security
      ui/         screens and actions: shared, views, commits, stash, branches, tags, remotes, extras, merge-requests, issues, confirm (preview-then-confirm writes), dispatch
  projectFiles.mjs project files bypassing the agent: safe writes and deletes inside the project, no links
  ui.mjs          rendering: drafts, steps, final message, screens
  telegram.mjs    Bot API calls, rich messages, long text splitting, file download and upload
  sandbox.mjs     agent sandbox (Linux, bubblewrap): what a teammate's agent can see, the startup check
  files.mjs       attachments: names, saving, prompt blocks, [[send:path]] markers, outgoing file checks, cleanup
  archive.mjs     safe unpacking of zip, tar, tar.gz without dependencies
  albums.mjs      collects Telegram albums (shared media_group_id) into one request
  asks.mjs        quick-reply buttons from the agent: the [[ask: …]] marker, button markup, the tapped choice
  answerParse.mjs parsing the agent reply: markers and which of them apply in this dialog
  agentMarks.mjs  shared agent marker parser outside code blocks: send, ask, git, title, topic
  topics.mjs      private-chat topics: creating and renaming, the [[title: …]] and [[topic: …]] markers
  topicsUi.mjs    /topics and /new commands, creating topics at the agent's request
  diff.mjs        line diff for file-edit permission requests
  incoming.mjs    incoming messages: quotes, unsupported kinds, command typos
  widgets.mjs     HTML widgets: model picker, project sessions, Telegram limits, query parsing
  widgetHost.mjs  sending a widget with a fallback to the plain menu, memory of widget messages
  widgetsUi.mjs   widget queries: model and reasoning level choice, resuming a session
  db.mjs          SQLite: sessions, requests, tool calls, permissions, users, usage
test/             node:test tests and a fake ACP agent; adapter contract and common run of every engine
scripts/
  engine-smoke.mjs opt-in live check of installed engines (ENGINE_SMOKE=1)
Dockerfile        image: Node 24, eight engines (Gemini CLI, Claude Code, Codex, Antigravity CLI, OpenCode, Qwen Code, Grok, GitHub Copilot CLI; the set is chosen by ENGINES), git, ripgrep, tini
docker-compose.yml Docker run: .env, projects folder, volumes for the database and engine settings
.github/workflows CI (tests on Windows / Linux / macOS) and releases (archives, checksums, installer checks)
```

Releases are built by GitHub Actions on a version tag: tests on all three OSes, `.zip` / `.tar.gz` archives with `SHA256SUMS`, then both installers are verified on Windows, Linux and macOS against the published release. Installers can be tested against a local build with `ACPGRAM_RELEASE_URL=file:///path/to/dist`, `ACPGRAM_VERSION`, `ACPGRAM_NO_SETUP=1`, `ACPGRAM_YES=1`, `ACPGRAM_HOME`.

## Adding an engine

1. Create `src/engines/adapters/<id>.mjs` with `defineEngine({...})`: `id` matches the file name; required fields are `id`, `label`, `short`, `envVar`, `defaultCommand`, `install`, `apiKeys` (array or `null`), `modes` for `read`/`normal`/`full`, `adminMode`, `modeRank`, `cleanText`, `toolName`. Optional hooks (`skillInstallDir` — the skills folder for `acpgram skill install`, default `.agents/skills`; `proxyProvider`, `reverseRequests`, `setup`, `processArgs`, `formatError`, `configDirs`, `sandboxEnv`, `authEnv`, `authStatus`, `canFallbackToLogin` and others) are documented in `src/engines/contract.mjs`.
2. Describe the engine sign-in (for personal sign-in add `personal`: `{ env(who), status(who), login, logout(who), wipe(who)?, loginRequired? }` — `env` points the process at the teammate's folder in `data/homes/<id>/…` and creates it, `login` is the sign-in from the bot (`command` or `acp`, available to everyone; tokens are not captured: the CLI stores the sign-in itself), `logout` deletes only the sign-in data (history and settings stay), `wipe` — optional full cleanup of the personal folder when access is revoked; `keys` — personal API keys (`[{ name }]`: environment variable names a teammate sends in `/login`; stored in `engine_keys`, passed only to their process, `status` sees them in `who.auth.keys`); `defaultMode: 'shared'` — the engine is shared by default (for engines where the key itself turns personal mode on); an engine without `personal` works on the shared sign-in only): `authEnv` — secret sign-in variables it gets instead of all other engines (a name, `PREFIX*` or `*SUFFIX`; they also pass into the sandbox); `authStatus` — how it signs in right now (key, token, saved login, cloud, free models, "not detected") for the `/engine` line; `canFallbackToLogin` — whether a request can be retried after a key rejection without the key, using the saved login. Shared sign-in file checks live in `src/engines/helpers/auth.mjs`.
3. Add the adapter to the static list in `src/engines/index.mjs` — list order is the engine order in the UI.
4. Add i18n keys for en/ru/uk to the domain file in `src/i18n/messages/` and, for the terminal, `src/i18n/cli/messages/`: `install.<id>` (when `installKey` is set), notes and level labels — only if the engine overrides them (`chatNoteKey`, `authNoteKey`, `levelI18nPrefix`). A new sign-in status gets an `eng.auth.<status>` key. The `src/i18n.mjs` and `src/cli-i18n.mjs` facades do not grow: they only re-export the new layer.
5. Run `npm test` (contract, modes, catalog, common run through the fake ACP agent), `npm run lint` and `npm run typecheck`.
6. Live check of installed CLIs (opt-in, takes time; `ENGINE_SMOKE_PROMPT=1` adds a short model request): `ENGINE_SMOKE=1 npm run smoke:engines`. Exit code 0 means the default engine answered and no installed engine failed ACP; missing CLIs are skipped.

`src/engines.mjs` stays a facade: no `engine.id` checks or concrete engine lists should appear outside it — the adapter declares them.

## License

[MIT](LICENSE) © 2026 Alexey Seleznev
