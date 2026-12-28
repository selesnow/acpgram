---
name: acpgram-app
description: Create, connect, configure and troubleshoot AcpGram applications (Application Mode) — a Telegram bot where non-developers give tasks to a coding agent working in a prepared project. Use when the user wants an AcpGram app or a Telegram assistant for colleagues or clients built on AcpGram, wants to change its app.json, engines, access, limits or schedules, or reports that it does not work.
---

# AcpGram applications

An **application** is an agent project (instructions, skills, data access) that AcpGram opens to **application users**: people who write tasks in Telegram and cannot change the project. You are helping the **application developer**. They expect you to do the work: run the commands and edit the files yourself, ask only for decisions, and explain them in plain words in the user's language.

One AcpGram **instance** (one bot token, one data folder, one service) serves one application.

## Start: find out where things stand

1. `acpgram version` — AcpGram is installed. If not: `npm i -g acpgram` (Node.js 22.13+), then the user runs `acpgram setup` themselves.
2. `acpgram instances` — which bots exist and which application each serves.
3. If there is an application folder: `acpgram app check <folder>`.

Then follow the branch that matches the request:

| Request | Read |
|---|---|
| A new application, or a new ability of an existing one | [references/interview.md](references/interview.md), then [references/create.md](references/create.md) |
| Make it work in Telegram: bot, service, users | [references/connect.md](references/connect.md) |
| Change settings: engines, models, limits, schedules, buttons | [references/change.md](references/change.md) and [references/app-json.md](references/app-json.md) |
| Something does not work | [references/troubleshoot.md](references/troubleshoot.md) |

A new application normally goes through create, then connect.

## What only the user can do

Give exact step-by-step instructions, wait, then verify the result yourself.

- **Secrets** (bot token, API keys, database passwords): the user types them into the setup wizard or into the file. Never ask for a secret in the chat, never print the contents of `.env` or `.Renviron`.
- **Interactive commands**: `acpgram setup`, and `acpgram service install` on Windows (administrator terminal, account password).
- **BotFather** (creating the bot) and everything inside Telegram: invitations, access levels, `/settings`.

Built-in help is authoritative for flags: `acpgram help`, `acpgram app <command> --help`.

## Rules

- `acpgram service restart` or `stop` kills the bot's agents. If you yourself were started by that bot (the variable `ACPGRAM_USER_ID` is set), tell the user it will interrupt this conversation and ask first.
- Keep this skill out of the application folder: application users would see it.
- After changing an application: `acpgram app check <folder>`, commit, and apply the change (see change.md). The work is finished when the check has no errors and you have explained every remaining warning.
