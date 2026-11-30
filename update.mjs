// Tells the agent when a newer Secret Share release is out, so it can pass that on to the user.
//
// At most once a day, `git ls-remote` reads the release tags (v1.2.3) from this checkout's origin, in the
// background, and saves the newest one to the config folder. updateNotice() compares that tag with the version
// in package.json on disk, so the notice stops once `secret-share update` pulls the release.
// To turn the check off, create the file no-update-check in the config folder.
//
// To release, bump the version in package.json and claude-plugin/.claude-plugin/plugin.json, merge to main, then
// push a tag vX.Y.Z on that commit.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { configDir } from './preferences.mjs';

const root = import.meta.dirname;
const cacheFile = join(configDir, 'update-check');
const DAY_MS = 24 * 60 * 60 * 1000;
let checking = false;

function parseVersion(text) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(text).trim());
  return match ? match.slice(1).map(Number) : null;
}

export function isNewer(a, b) {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

function refresh() {
  if (checking) return;
  checking = true;
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  execFile('git', ['-C', root, 'ls-remote', '--tags', '--refs', 'origin', 'v*'], { env, timeout: 10_000 }, (error, stdout) => {
    checking = false;
    // Offline or not a git checkout: keep the last answer and try again tomorrow.
    const tags = error ? [] : stdout.split('\n').map((line) => line.split('refs/tags/')[1]).filter((tag) => parseVersion(tag));
    const latest = tags.reduce((best, tag) => (best && !isNewer(tag, best) ? best : tag), undefined);
    try {
      mkdirSync(configDir, { recursive: true });
      writeFileSync(cacheFile, `${JSON.stringify({ checkedAt: Date.now(), latest: error ? readJson(cacheFile).latest : latest })}\n`);
    } catch {
      // An unwritable config folder only means checking again next time.
    }
  });
}

// Returns a sentence for the agent when a newer release is out, and starts a check when the last one is a day old.
export function updateNotice() {
  if (existsSync(join(configDir, 'no-update-check'))) return undefined;
  const cache = readJson(cacheFile);
  if (!(Date.now() - (cache.checkedAt ?? 0) < DAY_MS)) refresh();
  const current = readJson(join(root, 'package.json')).version;
  if (!isNewer(cache.latest, current)) return undefined;
  return `Secret Share ${cache.latest} is out (this is v${current}). Tell the user to run \`secret-share update\`.`;
}
