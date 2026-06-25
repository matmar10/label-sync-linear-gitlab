import { existsSync, readFileSync } from 'node:fs';
import { log } from './logger.js';

/**
 * Load a .env file into process.env, WITHOUT overriding variables that are
 * already set (real environment / CI variables win over the file).
 * No-op if the file is absent. Returns the keys that were applied.
 */
export function loadDotEnv(path = '.env'): string[] {
  if (!existsSync(path)) return [];

  const applied: string[] = [];
  const lines = readFileSync(path, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;

    const eq = line.indexOf('=');
    if (eq === -1) continue;

    const key = line.slice(0, eq).trim();
    if (!key) continue;

    let value = line.slice(eq + 1).trim();
    // Strip matching surrounding quotes.
    if (value.length >= 2 && ((value[0] === '"' && value.at(-1) === '"') || (value[0] === "'" && value.at(-1) === "'"))) {
      value = value.slice(1, -1);
    }

    if (process.env[key] === undefined) {
      process.env[key] = value;
      applied.push(key);
    }
  }

  if (applied.length) log.info(`Loaded ${applied.length} var(s) from ${path}: ${applied.join(', ')}`);
  return applied;
}
