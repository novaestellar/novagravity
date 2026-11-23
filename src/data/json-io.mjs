import fs from 'node:fs/promises';

/**
 * A UTF-8 BOM is invisible in most editors but makes JSON.parse throw, which
 * looked exactly like a missing file: the caller silently fell back to
 * defaults. Notepad and Windows PowerShell's `-Encoding utf8` both add one.
 */
export function stripBom(text) {
  return typeof text === 'string' && text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** JSON.parse that tolerates a leading BOM. */
export function parseJsonText(text) {
  return JSON.parse(stripBom(text));
}

/** Read a JSON file from disk, tolerating a leading BOM. */
export async function readJsonFile(file) {
  return parseJsonText(await fs.readFile(file, 'utf-8'));
}
