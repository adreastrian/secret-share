# Secret Share

Give a coding agent a password, token, or key without pasting it into chat.
You type the value into a masked field, and the agent gets the path to a
private file that holds it for 15 minutes.

Secret Share runs on macOS and Linux with Node.js 20.11 or later.

## Install

```sh
git clone https://github.com/adreastrian/secret-share.git
cd secret-share
./setup.mjs
```

Setup offers every installed app: Claude Code, Codex, Pi, and Antigravity.
Press Space to uncheck one and Enter to confirm. Setup links `secret-share`
into `~/.local/bin`, so keep the checkout in place and put that folder on your
`PATH`.

| Flag | What it does |
| --- | --- |
| `--claude`, `--codex`, `--pi`, `--agy` | Sets up one app. |
| `--yes` | Sets up every installed app without prompts, including the Codex approval change. |
| `--status` | Shows what is set up. |
| `--uninstall` | Removes what setup added. |
| `--font` | Turns Nerd Font icons on or off in terminal prompts. |

## What you see

To try it, ask your agent to call `request_secret` for a made-up value.

### Claude Code

A card appears above the prompt. Click the field, type or paste the value,
and press Enter.

![Claude Code card with a masked field, Save securely, and Decline](docs/images/claude-code-card.svg)

The terminal icons need a Nerd Font. To turn them on, run `./setup.mjs --font`.
Without them, the card shows a **Show** button in place of the eye.

The Claude desktop app shows the same card.

<img src="docs/images/claude-desktop-card.png" alt="Claude desktop card with an eye icon in the field and a lock beside the note" width="843">

The app runs its own copy of
Claude Code, which must be version 2.1.331 or later. To check it, run
`ls ~/Library/Application\ Support/Claude/claude-code/`. If it's older,
update the app and start a new session. If the window can't draw the card,
the agent gives you a `secret-share give <id>` command to run in the app's
Terminal panel.

### Pi

Pi asks in a masked prompt. To try it without the agent, run
`/secret-share-demo`.

![Pi prompt with the value masked as dots](docs/images/pi-prompt.svg)

### Codex

Codex asks in its inline form, which shows the value as you type.

![Codex inline form with the value visible](docs/images/codex-form.svg)

The Codex desktop app shows the same form.

<img src="docs/images/codex-desktop-form.png" alt="Codex desktop form with the request's reason, a text field, Deny, and Accept" width="843">

For masked input, ask the agent to use `via: "terminal"`, then run the
command it gives you in a terminal on the same machine. To refuse, run
`secret-share decline`.

![secret-share give reading the value with hidden input](docs/images/terminal-give.svg)

### Antigravity

The Antigravity desktop app renders a masked card inline in chat through MCP
Apps. Type or paste the value, use the eye button to show or hide it, and click
**Save securely** or **Decline**.

Antigravity CLI (`agy`) uses the terminal prompt. The agent gives you a
`secret-share give <id>` command to run in another terminal on the same
machine, and `secret-share decline` refuses it.

Setup registers the server in `~/.gemini/config/mcp_config.json`, which both
the desktop app and `agy` share. It sets `timeoutSeconds` to `630` so
`wait_secret` does not hit Antigravity's 3-minute default tool timeout, and
loads `request_secret` and `wait_secret` eagerly.

## Update

```sh
secret-share update
```

This pulls the latest release into your checkout and sets your apps up again.
For Codex, it adds settings that `config.toml` is missing, such as
`approvals_reviewer = "auto_review"`, and saves a backup at `config.toml.bak`.
It leaves values you set alone. Start a new agent session afterward.

Once a day, Secret Share checks your checkout's git remote for a newer
release. When one is out, the agent tells you the next time it asks for a
secret. To turn the check off, run
`touch ~/.config/secret-share/no-update-check`.

## Use the file

Pass the file to the command that needs it, then delete it:

```sh
sudo -S -p '' whoami < "$file"
rm -f "$file"
```

Secret Share keeps the value out of the chat, but any process running as your
user can read the file. Share values only with an agent you trust. Files
expire after 15 minutes, and `secret-share clear` removes every saved value
and pending request.

[MIT license](LICENSE)
