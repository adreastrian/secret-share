# Secret Share

Give a coding agent a password, token, or key without pasting it into chat.
The agent receives the path to a private temporary file and can pass the file
to the command that needs the value.

Secret Share runs on macOS and Linux with Node.js 20.11 or later. On Linux it
uses the per-user runtime directory at `/run/user/<uid>`.

## Install

```sh
git clone https://github.com/adreastrian/secret-share.git
cd secret-share
./setup.mjs
```

Select Claude Code, Codex, or Pi when prompted. Setup links `secret-share` into
`~/.local/bin`. Keep the checkout in place and add that directory to your
`PATH` if needed.

To select an app directly, pass `--claude`, `--codex`, or `--pi`. Use
`./setup.mjs --status` to check the installation or `./setup.mjs --uninstall`
to remove it. Setup asks before changing Codex's approval policy. You can
decline and use the terminal prompt.

## Try it

Ask your agent to call `request_secret` for a made-up value. In Claude Code
with the Secret Share card and in interactive Pi, enter the value in the masked
field. In Pi, you can also run `/secret-share-demo` to test the prompt and
delete the demo file immediately.

In Codex, ask for `via: "terminal"` when you want masked input. Run the
`secret-share give <id>` command the agent gives you in a terminal on the same
machine. To decline a terminal request, run `secret-share decline <id>`.

## Use the file

Pass the file to the command that needs it and delete it when the command
finishes. For example, an agent can give a password file to `sudo` without
printing the password.

```sh
sudo -S -p '' whoami < "$file"
rm -f "$file"
```

Only share a value with an agent you trust to use it. Secret Share keeps the
value out of chat, but processes running as your user can read the temporary
file. The MCP server sweeps expired files while it runs. If it exits first, the
next Secret Share command cleans up files older than 15 minutes. Use
`secret-share clear` to remove all saved values and pending requests.

[MIT license](LICENSE)
