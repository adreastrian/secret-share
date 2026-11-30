#!/usr/bin/env node
// MCP server with one job: get a secret from the user to the agent without the value entering the chat.
//
// request_secret asks the user for a secret and saves it to a file only this user can read (store.mjs picks the folder).
// The agent gets the file path, never the value. Clients that support MCP elicitation show an inline
// prompt. Other clients, or `via: "terminal"`, get a `secret-share give <id>` command for the user to run.
// In Claude Code, the card plugin in claude-plugin/ asks for `via: "terminal"` and answers that command itself,
// in a masked field above the prompt. Codex, and Claude Code without the card, still get the form.

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { readIconPreference } from './preferences.mjs';
import { updateNotice } from './update.mjs';
import { secretDir, sweep, savePath, requestPath, declinedPath, writeSecret, TTL_MS } from './store.mjs';

const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
let clientCapabilities = {};
let nextId = 1;
const pending = new Map();

function send(message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
}

function ask(method, params) {
  const id = `s${nextId++}`;
  send({ id, method, params });
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

function textResult(value, isError = false) {
  const update = isError ? undefined : updateNotice();
  if (update) value = { ...value, update };
  return { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value, isError };
}

const requestSecretTool = {
  name: 'request_secret',
  description:
    'Ask the user for a secret, such as a sudo password or an API token, without the value entering the conversation. ' +
    'Returns {status:"saved", file}: the private file holds the value and expires after 15 minutes. ' +
    'Read it only inside a command, for example `sudo -S -p "" <cmd> < "$file"` or `TOKEN="$(cat "$file")" <cmd>`, never print it, and `rm -f "$file"` when done. ' +
    'Returns {status:"waiting", id, command} when the user must enter it in a terminal: show the user the command, then call wait_secret with the id. ' +
    'Returns {status:"declined"} or {status:"canceled"} when the user refuses. ' +
    'When a result has an "update" field, pass that sentence on to the user.',
  inputSchema: {
    type: 'object',
    properties: {
      label: { type: 'string', description: 'What the secret is, for example "sudo password".' },
      reason: { type: 'string', description: 'One sentence on what you will do with it.' },
      delivery: { type: 'string', enum: ['file'], default: 'file', description: 'How the secret reaches you. Only "file" exists.' },
      via: {
        type: 'string',
        enum: ['auto', 'prompt', 'terminal'],
        default: 'auto',
        description: '"auto" uses the inline prompt when the client has one, else the terminal. "terminal" makes the user type it with hidden input in a shell.',
      },
    },
    required: ['label', 'reason'],
  },
};

const waitSecretTool = {
  name: 'wait_secret',
  description: 'Wait for the user to run `secret-share give <id>` for a request_secret call that returned status "waiting". Returns {status:"saved", file}, {status:"declined"}, or {status:"timeout"}.',
  inputSchema: {
    type: 'object',
    properties: {
      id: { type: 'string' },
      timeout_seconds: { type: 'number', default: 300, description: 'At most 600.' },
    },
    required: ['id'],
  },
};

// The Claude desktop app's Code tab runs the Claude Code CLI, which advertises elicitation, but the app answers
// every elicitation with "decline" and shows nothing. The app sets this variable on the CLI and its MCP servers.
const IN_CLAUDE_DESKTOP = process.env.CLAUDE_CODE_ENTRYPOINT === 'claude-desktop';

function supportsInlinePrompt() {
  if (IN_CLAUDE_DESKTOP) return false;
  const elicitation = clientCapabilities.elicitation;
  return Boolean(elicitation) && (elicitation.form !== undefined || Object.keys(elicitation).length === 0);
}

function newId() {
  return randomBytes(4).toString('hex');
}

async function requestSecret({ label, reason, via = 'auto' }) {
  if (typeof label !== 'string' || !label.trim() || typeof reason !== 'string' || !reason.trim()) {
    return textResult({ status: 'error', error: 'label and reason are required.' }, true);
  }
  sweep();
  const id = newId();

  if (via !== 'terminal' && supportsInlinePrompt()) {
    let response;
    try {
      response = await ask('elicitation/create', {
        mode: 'form',
        // Claude Code indents field descriptions. The note goes in the message so it lines up with the reason.
        // No Nerd Font icon: the client draws this message, and a GUI client such as the Codex app has no Nerd Font.
        message: `${reason}\n\nKept out of chat, in a private file this agent's commands can read for ${TTL_MS / 60000} minutes`,
        requestedSchema: {
          type: 'object',
          properties: { secret: { type: 'string', title: label } },
          required: ['secret'],
        },
      });
    } catch {
      response = null;
    }
    if (response === null) return terminalRequest(id, label, reason);
    if (response?.action === 'accept' && typeof response.content?.secret === 'string' && response.content.secret !== '') {
      const file = writeSecret(id, response.content.secret);
      return textResult({ status: 'saved', file });
    }
    return textResult({ status: response?.action === 'decline' ? 'declined' : 'canceled' });
  }

  if (via === 'prompt') {
    return textResult({ status: 'error', error: 'This client has no inline prompt. Use via "terminal".' }, true);
  }

  return terminalRequest(id, label, reason);
}

function terminalRequest(id, label, reason) {
  writeSecret(id, JSON.stringify({ label, reason }), requestPath(id));
  const result = { status: 'waiting', id, command: `secret-share give ${id}` };
  if (readIconPreference() === 'nerd-font') result.nerdFontIcons = true;
  if (IN_CLAUDE_DESKTOP) {
    result.hint = 'In the Claude desktop app, run the command in its Terminal panel so the user can type the secret there, then call wait_secret.';
  }
  return textResult(result);
}

async function waitSecret({ id, timeout_seconds: timeoutSeconds = 300 }) {
  if (typeof id !== 'string' || !/^[0-9a-f]{8}$/.test(id)) {
    return textResult({ status: 'error', error: 'Unknown id.' }, true);
  }
  const deadline = Date.now() + Math.min(Math.max(timeoutSeconds, 1), 600) * 1000;
  while (Date.now() < deadline) {
    if (existsSync(savePath(id))) return textResult({ status: 'saved', file: savePath(id) });
    if (existsSync(declinedPath(id))) {
      rmSync(declinedPath(id), { force: true });
      return textResult({ status: 'declined' });
    }
    if (!existsSync(requestPath(id))) return textResult({ status: 'error', error: 'No such request, or it expired.' }, true);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return textResult({ status: 'timeout', id, command: `secret-share give ${id}` });
}

async function handle(message) {
  const { id, method, params } = message;
  if (method === 'initialize') {
    clientCapabilities = params?.capabilities ?? {};
    return {
      protocolVersion: params?.protocolVersion ?? '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'secret-share', version: VERSION },
      instructions: `Use request_secret whenever you need a password, token, or key from the user. Secrets live in ${secretDir()} for ${TTL_MS / 60000} minutes.`,
    };
  }
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools: [requestSecretTool, waitSecretTool] };
  if (method === 'tools/call') {
    const args = params?.arguments ?? {};
    if (params?.name === 'request_secret') return requestSecret(args);
    if (params?.name === 'wait_secret') return waitSecret(args);
    throw Object.assign(new Error(`Unknown tool: ${params?.name}`), { code: -32602 });
  }
  if (id === undefined) return undefined;
  throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
}

const lines = createInterface({ input: process.stdin });
lines.on('line', async (line) => {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return send({ id: null, error: { code: -32700, message: 'Parse error' } });
  }
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    return send({ id: null, error: { code: -32600, message: 'Invalid request' } });
  }

  if (message.method === undefined && message.id !== undefined && pending.has(message.id)) {
    const waiter = pending.get(message.id);
    pending.delete(message.id);
    return message.error ? waiter.reject(new Error(message.error.message)) : waiter.resolve(message.result);
  }

  try {
    const result = await handle(message);
    if (message.id !== undefined && result !== undefined) send({ id: message.id, result });
  } catch (error) {
    if (message.id !== undefined) send({ id: message.id, error: { code: error.code ?? -32603, message: error.message } });
  }
});
lines.on('close', () => process.exit(0));

sweep();
setInterval(sweep, 60_000).unref();
updateNotice();
