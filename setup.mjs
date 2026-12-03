#!/usr/bin/env node
// Set up secret-share for Claude Code, Codex, Pi, and Antigravity on this machine.
//
//   setup.mjs                                 select installed apps from a checklist
//   setup.mjs --claude --codex --pi --agy     set up only these
//   setup.mjs --yes                           set up every installed harness, and change Codex settings, without asking
//   setup.mjs --status                        show what is set up
//   setup.mjs --uninstall [harnesses]         remove it again
//   setup.mjs --font                          change the terminal icon preference
//   setup.mjs --refresh                       set up again the apps already set up from this folder, without asking
//
// Claude Code, Codex, and Antigravity get the MCP server. Claude Code also gets the card in claude-plugin/, which
// asks in a masked field in the terminal and in the desktop app's Code tab. Antigravity App shows an inline masked
// card via MCP Apps, while Antigravity CLI uses the terminal CLI. Pi gets its own extension, which asks in a masked
// prompt. ~/.local/bin/secret-share links to the CLI, which answers from any terminal.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { emitKeypressEvents } from 'node:readline';
import { createInterface } from 'node:readline/promises';
import { readIconPreference, saveIconPreference, shieldIcon } from './preferences.mjs';

export const NAME = 'secret-share';
export const root = fs.realpathSync(import.meta.dirname);
export const server = { command: 'node', args: [path.join(root, 'server.mjs')] };

const home = os.homedir();
const readJson = (file) => {
  if (!fs.existsSync(file)) return {};
  const text = fs.readFileSync(file, 'utf8').trim();
  return text ? JSON.parse(text) : {};
};
const agyConfig = () => path.join(home, '.gemini/config/mcp_config.json');

export function which(name) {
  const found = spawnSync('sh', ['-c', 'command -v "$1"', 'sh', name], { encoding: 'utf8' });
  return found.status === 0 ? found.stdout.trim() : null;
}

// How each harness CLI reads, adds, and removes an MCP server. get returns {command, args} or undefined.
export const mcp = {
  claude: {
    get: (name) => readJson(path.join(home, '.claude.json')).mcpServers?.[name],
    add: (name, s) => ['mcp', 'add', '--scope', 'user', name, '--', s.command, ...s.args],
    remove: (name) => ['mcp', 'remove', '--scope', 'user', name],
  },
  codex: {
    get: (name) => {
      const bin = which('codex');
      if (!bin) return undefined;
      const result = spawnSync(bin, ['mcp', 'get', name, '--json'], { encoding: 'utf8' });
      return result.status === 0 ? JSON.parse(result.stdout).transport : undefined;
    },
    add: (name, s) => ['mcp', 'add', name, '--', s.command, ...s.args],
    remove: (name) => ['mcp', 'remove', name],
  },
  // Pi uses the extension instead. An MCP entry beside it would give Pi two request_secret tools.
  pi: {
    get: (name) => readJson(path.join(home, '.pi/agent/mcp.json')).mcpServers?.[name],
    remove: (name) => ['mcp', 'remove', name],
  },
  agy: {
    get: (name) => readJson(agyConfig()).mcpServers?.[name],
    add: (name, s) => ['mcp', 'add', name, '--', s.command, ...s.args],
    remove: (name) => ['mcp', 'remove', name],
  },
};

// Give wait_secret room beyond Antigravity's 180-second default tool timeout, and load its two tools
// eagerly so the agent can call request_secret without an extra schema read.
export function agySettings(config) {
  const entry = config?.mcpServers?.[NAME];
  if (!entry || typeof entry !== 'object') return { config, changed: false };
  const next = { ...entry };
  let changed = false;
  if (next.timeoutSeconds === undefined || next.timeoutSeconds === 0) {
    next.timeoutSeconds = 630;
    changed = true;
  }
  const tools = next.tools && typeof next.tools === 'object' ? { ...next.tools } : {};
  for (const tool of ['request_secret', 'wait_secret']) {
    if (tools[tool]?.eager === undefined) {
      tools[tool] = { ...tools[tool], eager: true };
      changed = true;
    }
  }
  if (!changed) return { config, changed: false };
  next.tools = tools;
  return {
    config: { ...config, mcpServers: { ...config.mcpServers, [NAME]: next } },
    changed: true,
  };
}

const sameServer = (live) => live?.command === server.command && JSON.stringify(live.args) === JSON.stringify(server.args);

// Allow MCP forms while leaving the other configurable approval categories disabled.
const formsPolicy = '{ granular = { mcp_elicitations = true, sandbox_approval = false, rules = false, request_permissions = false, skill_approval = false } }';
const toolTable = `[mcp_servers.${NAME}.tools.request_secret]`;

// Returns the new config.toml text and the list of changes it makes. With refresh, which secret-share update runs
// without asking, it only adds settings that are missing and leaves the user's own values alone.
export function codexSettings(text, { refresh = false } = {}) {
  const lines = text.split('\n');
  const changes = [];
  const firstTable = lines.findIndex((line) => /^\s*\[/.test(line));
  const rootLines = firstTable < 0 ? lines.length : firstTable;
  const never = lines.slice(0, rootLines).findIndex((line) => /^\s*approval_policy\s*=\s*["']never["']\s*(#.*)?$/.test(line));
  if (never >= 0 && !refresh) {
    lines[never] = `approval_policy = ${formsPolicy}`;
    changes.push('show its form under approval_policy = "never"');
  }
  const reviewerKey = /^\s*(?:approvals_reviewer|"approvals_reviewer"|'approvals_reviewer')\s*=\s*/;
  const reviewer = lines.slice(0, rootLines).findIndex((line) => reviewerKey.test(line));
  if (reviewer < 0) {
    lines.unshift('approvals_reviewer = "auto_review"');
    changes.push('use auto-review for eligible approvals');
  } else if (!refresh) {
    const key = lines[reviewer].match(reviewerKey)[0];
    const value = lines[reviewer].slice(key.length);
    const updated = value.replace(/^(?:"user"|'user')(?=\s*(?:#.*)?$)/, '"auto_review"');
    if (updated !== value) {
      lines[reviewer] = key + updated;
      changes.push('use auto-review for eligible approvals');
    }
  }
  let out = lines.join('\n');
  if (!lines.some((line) => line.trim() === toolTable)) {
    out = `${out.replace(/\n*$/, '\n')}\n${toolTable}\napproval_mode = "approve"\n`;
    changes.push('run request_secret without an approval prompt');
  }
  return { text: out, changes };
}

const codexConfig = () => path.join(process.env.CODEX_HOME || path.join(home, '.codex'), 'config.toml');

// Pi stores a local package path relative to ~/.pi/agent, so compare resolved paths.
function piInstalled() {
  const agent = path.join(home, '.pi/agent');
  const packages = readJson(path.join(agent, 'settings.json')).packages || [];
  return packages.some((p) => {
    const source = typeof p === 'string' ? p : p?.source;
    return typeof source === 'string' && !/^[a-z]+:/i.test(source) && path.resolve(agent, source.replace(/^~(?=\/)/, home)) === root;
  });
}

const linkPath = path.join(home, '.local/bin', NAME);
const cliTarget = path.join(root, NAME);
function linkState() {
  const stat = fs.lstatSync(linkPath, { throwIfNoEntry: false });
  if (!stat) return 'missing';
  if (!stat.isSymbolicLink()) return 'conflict';
  return path.resolve(path.dirname(linkPath), fs.readlinkSync(linkPath)) === cliTarget ? 'ok' : 'conflict';
}

// The card shows a request above the prompt, with a masked field, in the terminal and in the desktop app. The
// desktop app's Code tab can't show the MCP form, so there, without the card, the user answers in a terminal. This folder is the card's marketplace, and
// Claude Code runs a folder marketplace's plugin from the folder itself, so an edit loads on /reload-plugins.
// marketplace add and install also record the card in ~/.claude/settings.json; bin/sync declares it there itself.
export const card = { id: `${NAME}@${NAME}`, marketplace: NAME, source: { source: 'directory', path: root } };
// The card's plugin was called secret-card before v0.1.1. Setup removes that install and adds the renamed one.
const oldCardId = `secret-card@${NAME}`;
const pluginsDir = path.join(home, '.claude/plugins');
const cardMarketplace = () => readJson(path.join(pluginsDir, 'known_marketplaces.json'))[NAME]?.source;
const isInstalled = (id) => id in (readJson(path.join(pluginsDir, 'installed_plugins.json')).plugins || {});
const cardInstalled = () => isInstalled(card.id);

function cardState() {
  const source = cardMarketplace();
  if (source && source.path !== root) return `marketplace ${NAME} points to ${source.path ?? source.repo}`;
  return source && cardInstalled() ? 'set up' : 'not set up';
}

function installCard() {
  const source = cardMarketplace();
  if (source && source.path !== root) run('claude', ['plugin', 'marketplace', 'remove', NAME]);
  if (source?.path !== root) run('claude', ['plugin', 'marketplace', 'add', root]);
  if (isInstalled(oldCardId)) run('claude', ['plugin', 'uninstall', oldCardId, '--scope', 'user']);
  if (!cardInstalled()) run('claude', ['plugin', 'install', card.id, '--scope', 'user']);
}

function uninstallCard() {
  if (isInstalled(oldCardId)) run('claude', ['plugin', 'uninstall', oldCardId, '--scope', 'user']);
  if (cardInstalled()) run('claude', ['plugin', 'uninstall', card.id, '--scope', 'user']);
  if (cardMarketplace()?.path === root) run('claude', ['plugin', 'marketplace', 'remove', NAME]);
}

const labels = { claude: 'Claude Code', codex: 'Codex', pi: 'Pi', agy: 'Antigravity' };

async function chooseHarnesses(found, removing) {
  const { stdin, stdout } = process;
  const selected = new Set(found);
  const names = Object.keys(labels);
  let cursor = 0;

  function draw() {
    for (const name of names) {
      const marker = name === found[cursor] ? '>' : ' ';
      const available = found.includes(name);
      const state = selected.has(name) ? '[x]' : available ? '[ ]' : '[-]';
      const suffix = available ? '' : ' (unavailable)';
      stdout.write(`${marker} ${state} ${labels[name]}${suffix}\n`);
    }
  }

  console.log(removing ? 'Choose which apps to remove Secret Share from.' : 'Choose which apps to set up.');
  console.log('Up/Down to move, Space to toggle, Enter to confirm, Esc to cancel.');
  draw();
  const wasRaw = stdin.isRaw;
  emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  stdin.resume();
  try {
    return await new Promise((resolve) => {
      function finish(result) {
        stdin.off('keypress', keypress);
        stdin.off('end', end);
        resolve(result);
      }
      const end = () => finish(null);
      function keypress(_text, key) {
        if (!key) return;
        if (key.name === 'escape' || (key.ctrl && ['c', 'd'].includes(key.name))) return finish(null);
        if (key.name === 'return' || key.name === 'enter') return finish(found.filter((name) => selected.has(name)));
        if (key.name === 'up') cursor = (cursor + found.length - 1) % found.length;
        else if (key.name === 'down') cursor = (cursor + 1) % found.length;
        else if (key.name === 'space') {
          const name = found[cursor];
          if (selected.has(name)) selected.delete(name);
          else selected.add(name);
        } else return;
        stdout.moveCursor(0, -names.length);
        stdout.cursorTo(0);
        stdout.clearScreenDown();
        draw();
      }
      stdin.on('keypress', keypress);
      stdin.once('end', end);
    });
  } finally {
    stdin.setRawMode(wasRaw);
    stdin.pause();
  }
}

async function configureIcons(prompt) {
  const answer = await prompt.question(`Can you see a shield here? ${shieldIcon} [y/N] `);
  const preference = /^y(es)?$/i.test(answer.trim()) ? 'nerd-font' : 'plain';
  saveIconPreference(preference);
  if (preference === 'nerd-font') console.log('Nerd Font icons enabled.');
  else console.log('Using plain text. If you select a Nerd Font later, run ./setup.mjs --font again.');
}

// One line per harness, plus one for the Claude Code card.
function report(harness) {
  console.log(`${labels[harness]}: ${harnessState(harness)}`);
  if (harness === 'claude' && which('claude')) console.log(`Claude Code card: ${cardState()}`);
}

function harnessState(harness) {
  if (!which(harness)) return 'not installed';
  if (harness === 'pi') return piInstalled() ? 'set up' : 'not set up';
  const live = mcp[harness].get(NAME);
  if (!live) return 'not set up';
  if (!sameServer(live)) return `registered to ${[live.command, ...(live.args || [])].join(' ')}`;
  if (harness === 'agy' && live.disabled) return 'disabled';
  return 'set up';
}

function run(harness, args) {
  const result = spawnSync(which(harness), args, { stdio: ['ignore', 'inherit', 'inherit'] });
  if (result.status !== 0) throw new Error(`${harness} ${args.join(' ')} failed`);
}

async function install(harness, ask, refresh) {
  if (harness === 'pi') {
    if (mcp.pi.get(NAME)) run('pi', mcp.pi.remove(NAME));
    if (!piInstalled()) run('pi', ['install', root]);
    return;
  }
  const live = mcp[harness].get(NAME);
  if (live && !sameServer(live)) run(harness, mcp[harness].remove(NAME));
  if (!sameServer(live)) run(harness, mcp[harness].add(NAME, server));
  if (harness === 'agy') {
    if (sameServer(live) && live.disabled) run('agy', ['mcp', 'enable', NAME]);
    const file = agyConfig();
    const { config, changed } = agySettings(readJson(file));
    if (changed) fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
    return;
  }
  if (harness === 'claude') installCard();
  if (harness !== 'codex') return;
  const file = codexConfig();
  const { text, changes } = codexSettings(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '', { refresh });
  if (!changes.length) return;
  if (await ask(`Change ${file} so Codex will ${changes.join(' and ')}?`)) {
    fs.copyFileSync(file, `${file}.bak`);
    fs.writeFileSync(file, text);
    console.log(`  updated ${file} (backup at ${file}.bak)`);
    console.log('  Start a new Codex session to load the updated settings.');
  } else {
    console.log(`  left ${file} alone. If Codex skips the form, ask the agent to use via: "terminal".`);
  }
}

function uninstall(harness) {
  if (harness === 'pi') {
    if (piInstalled()) run('pi', ['remove', root]);
    if (mcp.pi.get(NAME)) run('pi', mcp.pi.remove(NAME));
    return;
  }
  // codex mcp remove drops the tool table too. User-level approval settings stay.
  if (mcp[harness].get(NAME)) run(harness, mcp[harness].remove(NAME));
  if (harness === 'claude') uninstallCard();
}

async function main(argv) {
  const flags = new Set(argv);
  const picked = Object.keys(labels).filter((h) => flags.delete(`--${h}`));
  const yes = flags.delete('--yes');
  const removing = flags.delete('--uninstall');
  const statusOnly = flags.delete('--status');
  const fontOnly = flags.delete('--font');
  const refresh = flags.delete('--refresh');
  const allNames = Object.keys(labels);
  const flagList = allNames.map((h) => `[--${h}]`).join(' ');
  const listWords = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')}, or ${items.at(-1)}` : items[0]);
  if (flags.size || ((fontOnly || refresh) && (picked.length || yes || removing || statusOnly)) || (fontOnly && refresh)) {
    if (flags.size) console.error(`unknown argument: ${[...flags].join(' ')}`);
    console.error(`usage: setup.mjs ${flagList} [--yes] [--status | --uninstall]\n       setup.mjs --font\n       setup.mjs --refresh`);
    return 2;
  }

  if (statusOnly) {
    for (const harness of allNames) report(harness);
    console.log(`${linkPath}: ${linkState()}`);
    console.log(`Terminal icons: ${readIconPreference() === 'nerd-font' ? 'Nerd Font' : 'plain text'}`);
    return 0;
  }

  const tty = process.stdin.isTTY && process.stdout.isTTY;
  if (fontOnly && !tty) {
    console.error('Run ./setup.mjs --font in the terminal where you want to preview the shield.');
    return 2;
  }

  // secret-share update runs this after a pull, in case a release changed how an app is wired.
  let chosen = refresh ? allNames.filter((harness) => which(harness) && harnessState(harness) === 'set up') : picked;
  if (refresh && !chosen.length) return 0;
  if (!fontOnly && !refresh && !picked.length) {
    const found = allNames.filter((name) => which(name));
    if (!found.length) {
      console.error(`Found none of ${listWords(allNames)} on the PATH.`);
      return 1;
    }
    if (!yes && !tty) {
      console.error(`Pass --yes, or name apps with ${listWords(allNames.map((h) => `--${h}`))} when there is no terminal.`);
      return 2;
    }
    chosen = yes ? found : await chooseHarnesses(found, removing);
    if (!chosen?.length) return 0;
  }

  const prompt = tty && !yes && !refresh ? createInterface({ input: process.stdin, output: process.stdout }) : null;
  const confirm = async (question) => {
    if (yes || refresh) return true;
    if (!prompt) return false;
    return !/^n/i.test((await prompt.question(`${question} [Y/n] `)).trim());
  };

  try {
    if (fontOnly) {
      await configureIcons(prompt);
      return 0;
    }
    if (prompt && !removing && !readIconPreference()) await configureIcons(prompt);

    let failed = false;
    for (const harness of chosen) {
      if (!which(harness)) {
        console.log(`${labels[harness]}: not installed, skipped`);
        continue;
      }
      try {
        if (removing) uninstall(harness);
        else await install(harness, confirm, refresh);
        report(harness);
      } catch (error) {
        console.error(`${labels[harness]}: ${error.message}`);
        failed = true;
      }
    }

    const link = linkState();
    const anyLeft = allNames.some((h) => which(h) && harnessState(h) === 'set up');
    if (removing) {
      if (link === 'ok' && !anyLeft) fs.unlinkSync(linkPath);
    } else if (link === 'missing') {
      fs.mkdirSync(path.dirname(linkPath), { recursive: true });
      fs.symlinkSync(cliTarget, linkPath);
    } else if (link === 'conflict') {
      console.error(`${linkPath} exists and is not a link to ${cliTarget}. Move it aside and run setup again.`);
      failed = true;
    }
    const pathEntries = (process.env.PATH || '').split(':').map((entry) => entry.replace(/\/+$/, ''));
    if (!removing && !pathEntries.includes(path.dirname(linkPath))) {
      console.log(`Add ${path.dirname(linkPath)} to your PATH so the secret-share command works.`);
    }
    return failed ? 1 : 0;
  } finally {
    prompt?.close();
  }
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename)) {
  process.exitCode = await main(process.argv.slice(2));
}
