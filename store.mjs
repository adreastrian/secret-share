// Where secrets live. The secret-share CLI uses the same folder, file names, and lifetime.
//
// Linux keeps them in /run/user/<uid>, a per-user tmpfs. macOS has no per-user tmpfs, so it uses the
// per-user temp folder (getconf DARWIN_USER_TEMP_DIR), which is on disk but readable only by this user.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const TTL_MS = 15 * 60 * 1000;

let base;
function baseDir() {
  if (base) return base;
  const uid = process.getuid();
  const dir = process.platform === 'darwin'
    ? execFileSync('getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8' }).trim().replace(/\/+$/, '')
    : `/run/user/${uid}`;
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat?.isDirectory() || stat.uid !== uid || stat.mode & 0o022) {
    throw new Error(`${dir} is missing or not private to this user, so there is nowhere safe to keep secrets.`);
  }
  return (base = dir);
}

export function secretDir() {
  const dir = join(baseDir(), 'agent-secrets');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid()) throw new Error(`${dir} is not a folder owned by this user.`);
  chmodSync(dir, 0o700);
  return dir;
}

export const savePath = (id) => join(secretDir(), `${id}.secret`);
export const requestPath = (id) => join(secretDir(), `${id}.request`);
export const declinedPath = (id) => join(secretDir(), `${id}.declined`);

export function writeSecret(id, value, dest = savePath(id)) {
  const tmp = `${dest}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, value, { mode: 0o600, flag: 'wx' });
  try {
    renameSync(tmp, dest);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
  return dest;
}

export function sweep(now = Date.now()) {
  let dir;
  try {
    dir = secretDir();
  } catch {
    return;
  }
  for (const name of readdirSync(dir)) {
    const file = join(dir, name);
    try {
      const stat = lstatSync(file, { throwIfNoEntry: false });
      if (stat && !stat.isDirectory() && now - stat.mtimeMs > TTL_MS) rmSync(file, { force: true });
    } catch {
      // One unreadable or stray entry should not stop expired secrets from being swept.
    }
  }
}
