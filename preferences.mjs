import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';

const configHome = process.env.XDG_CONFIG_HOME;
export const configDir = join(configHome && isAbsolute(configHome) ? configHome : join(homedir(), '.config'), 'secret-share');
const file = join(configDir, 'icons');

export const shieldIcon = '\u{f511}';

export function readIconPreference() {
  try {
    const preference = readFileSync(file, 'utf8').trim();
    if (preference === 'nerd-font' || preference === 'plain') return preference;
  } catch {
    // Missing or unreadable preferences use plain text.
  }
}

export function saveIconPreference(preference) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${preference}\n`);
}
