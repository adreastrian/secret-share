# Secret Share

Give a coding agent a sensitive value (sudo password, API token, or database URL) without pasting it into chat. Type it into a masked field. The agent gets only the path to a private `0600` file that expires in 15 minutes.

Runs on macOS and Linux with Node.js 20.11 or later. [Interactive demo](https://15k8zc0gfmsk.exhibits.page)

## Install

```sh
git clone https://github.com/adreastrian/secret-share.git
cd secret-share
./setup.mjs
```

Setup detects Claude Code, Codex, Pi, and Antigravity, and links `secret-share` into `~/.local/bin` (keep the checkout in place and `~/.local/bin` on your `PATH`).

| Flag | What it does |
| --- | --- |
| `--claude`, `--codex`, `--pi`, `--agy` | Set up one app. |
| `--yes` | Set up every installed app without prompts. |
| `--status` | Show what is set up. |
| `--uninstall` | Remove what setup added. |
| `--font` | Toggle Nerd Font icons in terminal prompts. |

## What you see

Ask your agent to call `request_secret` for a made-up value.

### Claude Code

A masked card appears above the prompt in both the terminal (`./setup.mjs --font` enables Nerd Font icons) and the Claude desktop app (v2.1.331+).

![Claude Code card with a masked field, Save securely, and Decline](docs/images/claude-code-card.svg)

<img src="docs/images/claude-desktop-card.png" alt="Claude desktop card with an eye icon in the field and a lock beside the note" width="843">

### Codex

Codex shows an inline form in the CLI and desktop app (input is visible as you type).

![Codex inline form with the value visible](docs/images/codex-form.svg)

<img src="docs/images/codex-desktop-form.png" alt="Codex desktop form with the request's reason, a text field, Deny, and Accept" width="843">

For hidden input, ask the agent to use `via: "terminal"`, then run the `secret-share give <id>` command in a shell (`secret-share decline` refuses it).

![secret-share give reading the value with hidden input](docs/images/terminal-give.svg)

### Pi

Pi asks in a masked TUI prompt. Try it without the agent via `/secret-share-demo`.

![Pi prompt with the value masked as dots](docs/images/pi-prompt.svg)

### Antigravity

The Antigravity desktop app renders a masked card inline in chat. Antigravity CLI (`agy`) uses `secret-share give <id>` in another terminal.

<img src="docs/images/antigravity-desktop-card.png" alt="Antigravity desktop card with a masked field, eye icon, Save securely, Decline, and a lock note" width="843">

## Usage

Read the file inside the command that needs it, then delete it:

```sh
sudo -S -p '' whoami < "$file"
rm -f "$file"
```

Files expire after 15 minutes. Run `secret-share clear` to remove every saved value and pending request. Any process running as your user can read the file, so share values only with an agent you trust.

## Update

```sh
secret-share update
```

Pulls the latest release and refreshes configured apps (start a new session afterward). Secret Share checks for newer releases once a day. Run `touch ~/.config/secret-share/no-update-check` to disable the check.

[MIT license](LICENSE)
