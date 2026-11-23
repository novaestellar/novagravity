import fs from 'node:fs';
import path from 'node:path';

/**
 * Loads `.env` into `process.env` before anything reads the configuration.
 *
 * The README tells the user that `cp .env.example .env` works, but nothing
 * in the server ever read that file: `process.env` was only populated by the
 * shell, so every value in `.env` was silently ignored. `node --env-file`
 * cannot be used because the launcher is `novagravity.vbs`, which runs a
 * bare `node server.mjs`.
 *
 * Rules that keep this predictable:
 * - A value already present in the real environment wins. A shell export is
 *   a deliberate override; a file should not silently beat it.
 * - The file is optional. A missing `.env` is the normal case and must not
 *   stop the server.
 * - Parsing follows the same shape as `node --env-file`: `KEY=VALUE`,
 *   `#` comments, optional `export ` prefix, and single or double quotes.
 */

const ENV_FILE = '.env';

function parseEnv(text) {
  const out = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const withoutExport = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eq = withoutExport.indexOf('=');
    if (eq <= 0) continue;

    const key = withoutExport.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    let value = withoutExport.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length > 1) ||
      (value.startsWith("'") && value.endsWith("'") && value.length > 1)
    ) {
      const quote = value[0];
      value = value.slice(1, -1);
      if (quote === '"') value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r');
    } else {
      // An unquoted value ends at the first inline comment.
      const hash = value.indexOf(' #');
      if (hash !== -1) value = value.slice(0, hash).trimEnd();
    }

    out[key] = value;
  }
  return out;
}

export function loadEnvFile(dir = process.cwd(), file = ENV_FILE) {
  const full = path.resolve(dir, file);
  let text;
  try {
    text = fs.readFileSync(full, 'utf-8');
  } catch {
    return { loaded: false, applied: [], skipped: [], path: full };
  }

  const parsed = parseEnv(text);
  const applied = [];
  const skipped = [];
  for (const [key, value] of Object.entries(parsed)) {
    if (process.env[key] !== undefined) {
      skipped.push(key);
      continue;
    }
    process.env[key] = value;
    applied.push(key);
  }
  return { loaded: true, applied, skipped, path: full };
}
