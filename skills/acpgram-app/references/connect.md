# Connect an application to Telegram

## 1. Choose the instance

Run `acpgram instances`.

- The application gets **its own bot** (usual when the developer already uses AcpGram for development): the user creates a bot in @BotFather (`/newbot`), then runs in their terminal `acpgram --home <data folder> setup`. The wizard asks for the token and a name of the instance. The data folder is separate from the application folder: by default the `bot` folder next to the project (see [create.md](create.md)).
- The only bot becomes the application bot: use the existing instance. The developer keeps full access as the administrator.

One token serves one running bot, and one application folder serves one instance.

In the commands below add `--instance <name>` (or `--home <folder>`) for a non-default instance.

## 2. Link

```sh
acpgram --instance <name> app link <folder> --dry-run
acpgram --instance <name> app link <folder> --yes
```

It checks the project and writes `APP_PROJECT` into the instance's `.env`, keeping a backup.

## 3. Run

- New instance: `acpgram --instance <name> service install`. On Windows the user runs it in an administrator terminal (needs `nssm`); on Linux and macOS you may run it.
- Existing service: `acpgram --instance <name> service restart` (read the restart rule in SKILL.md first).
- To try without a service: `acpgram --instance <name> start`.

Verify with `acpgram --instance <name> service status` and the log `<data folder>/data/service.log` (Linux: `journalctl --user -u acpgram-<name>`): the bot started and the application has no errors.

## 4. Give access

Users appear only through the administrator, in Telegram:

1. `/invite` → level **Application user** → send the link to the person. Or approve their access request with this level.
2. `/users` — engines, models and limits of each person.

The level exists only while `APP_PROJECT` is set. For a working group, set `groups.enabled` and add the bot to the group.

Ask the user to send one of the example requests from a non-administrator account and confirm the result.

## 5. Protect the server

Users' requests run commands on this machine. Ask the user to open `/settings` → Application → server protection and go through the checklist with them:

- the bot runs without administrator rights, under a dedicated OS account;
- Linux: `AGENT_SANDBOX=bwrap`; alternative: the Docker template `docker/app` of the AcpGram repository;
- the instance data folder is closed to other accounts.

Without an OS sandbox the project guard protects against agent mistakes, not against a user who deliberately asks the shell to read other files. Say this plainly when the users are not trusted.
