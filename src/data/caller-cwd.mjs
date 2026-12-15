/**
 * The folder the caller works in.
 *
 * The OpenAI request has no field for it, but the caller's system prompt
 * names it: OpenCode writes its environment as text (`Working directory:
 * D:\...`). Without it the agent runs in the gateway's own folder, so its
 * file tools would look in the wrong place and relative paths would mean
 * something else.
 *
 * The text is not trusted. A candidate is used only when it is an absolute
 * path and a folder that really exists - a path the model made up, or one
 * from a pasted log, is ignored and the fallback stays.
 */

import fs from 'node:fs';

// The lines the environment block uses. The first one that yields a real
// folder wins.
const ENV_PATTERNS = [
  /working directory:\s*([^\r\n<>]+)/i,
  /workspace root folder:\s*([^\r\n<>]+)/i,
  /cwd:\s*([^\r\n<>]+)/i
];

/**
 * A path as written in prose: trimmed, without the quotes or backticks it was
 * wrapped in.
 */
export function cleanPath(candidate) {
  return String(candidate || '')
    .trim()
    .replace(/^[`"']+/, '')
    .replace(/[`"']+$/, '')
    .trim();
}

/**
 * An absolute path that is a folder on this machine.
 *
 * Relative paths are refused on purpose: the agent's own folder is the
 * starting point for those, and that is exactly what this replaces.
 */
export function isAbsoluteFolder(value) {
  const candidate = cleanPath(value);
  if (!candidate) return false;
  if (!/^(?:[A-Za-z]:[\\/]|[\\/]{1,2}[^\\/])/.test(candidate)) return false;
  try {
    return fs.statSync(candidate).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The folder named in a block of text, if any.
 */
export function callerCwdFromText(text, { isFolder = isAbsoluteFolder } = {}) {
  const source = String(text || '');
  for (const pattern of ENV_PATTERNS) {
    const match = source.match(pattern);
    if (!match) continue;
    const candidate = cleanPath(match[1]);
    if (isFolder(candidate)) return candidate;
  }
  return null;
}

/**
 * The folder the agent should run in.
 *
 * `requested` is an explicit value from the request when the caller sent
 * one; otherwise the system prompt is searched. Everything falls back to the
 * gateway's own folder, which was the only behavior before.
 */
export function resolveCallerCwd({
  requested = null,
  systemPrompt = null,
  fallback = process.cwd(),
  isFolder = isAbsoluteFolder
} = {}) {
  const explicit = cleanPath(requested);
  if (explicit && isFolder(explicit)) return explicit;

  const fromPrompt = callerCwdFromText(systemPrompt, { isFolder });
  if (fromPrompt) return fromPrompt;

  return fallback;
}
