# Interview before building

Grill the developer about the application until every topic below is settled. Nothing is created before they confirm the summary.

## How

- First find out what you can yourself: `acpgram version`, `acpgram instances`, installed engines, and the existing skills, scripts and MCP servers in the developer's project. Ask only for decisions and for what you cannot see.
- One question at a time, in the user's language, each with your recommended answer and a short reason.
- Go down every branch an answer opens ("users write to a spreadsheet" → which one, with whose access, what if a row already exists).
- Challenge vague or conflicting answers: ask for a concrete example, or name the conflict.
- If the user says to take your recommendations, apply them to the remaining topics, mark them as assumed in the summary, and still ask what only they know (purpose, data, access).

## Topics

Each one ends up decided or explicitly "not needed".

**Purpose and users**
- Three to five real requests, the expected result of each, and what "done correctly" looks like.
- Who the users are, their language, how much they can be trusted, whether they may see each other's data and results.

**Data and actions**
- Which systems and files are read, and how access works today.
- What is changed in external systems, and what needs a person's confirmation.

**Agent instructions** (the system prompt: `AGENTS.md`)
- Role, tone and format of answers.
- What to refuse, what to do with an unclear or off-topic request, what must never be shown.
- Domain terms and rules the agent cannot guess.

**Skills and MCP**
- Which recurring tasks become skills; which existing skills and scripts to reuse.
- Which MCP servers are needed, which already exist, and who holds their credentials.
- Secrets the user will have to fill in (names only).

**AcpGram settings** (fields: [app-json.md](app-json.md))
- Engine or engines, models, shared or personal sign-in.
- Result folders, personal folders, how long files are kept.
- Limits per user, schedules.
- Quick prompt buttons, user templates, working groups.
- Text of the welcome and help messages.
- Where feedback and `/support` requests go, whether users' email is needed.

**Deployment**
- Own bot or an existing one, the folder of the application.
- The server, the account the bot runs under, and whether an OS sandbox is available.

## Summary

Show the result as one short list: tasks, `AGENTS.md` points, skills, MCP servers, `app.json` settings, deployment, and what the user still has to do themselves. The interview is done when the user confirms it.
