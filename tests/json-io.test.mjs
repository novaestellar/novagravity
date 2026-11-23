import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { stripBom, parseJsonText, readJsonFile } from '../src/data/json-io.mjs';

const BOM = '\uFEFF';

test('stripBom_removes_a_leading_byte_order_mark', () => {
  assert.equal(stripBom(`${BOM}{"a":1}`), '{"a":1}');
});

test('stripBom_leaves_clean_text_untouched', () => {
  assert.equal(stripBom('{"a":1}'), '{"a":1}');
  assert.equal(stripBom(''), '');
});

test('stripBom_only_strips_the_leading_mark_not_inner_ones', () => {
  assert.equal(stripBom(`{"a":"${BOM}x"}`), `{"a":"${BOM}x"}`);
});

test('parseJsonText_parses_a_bom_prefixed_document', () => {
  assert.deepEqual(parseJsonText(`${BOM}{"defaultModel":"m","temperature":0.9}`), {
    defaultModel: 'm',
    temperature: 0.9
  });
});

test('parseJsonText_still_throws_on_genuinely_invalid_json', () => {
  assert.throws(() => parseJsonText(`${BOM}{ not json`), SyntaxError);
});

test('readJsonFile_reads_a_bom_written_file_from_disk', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'novagravity-jsonio-'));
  const file = path.join(dir, 'settings.json');
  await fs.writeFile(file, `${BOM}{"defaultModel":"gemini-3-flash","temperature":0.9}`, 'utf-8');

  const parsed = await readJsonFile(file);

  assert.equal(parsed.defaultModel, 'gemini-3-flash');
  assert.equal(parsed.temperature, 0.9);
});

test('readJsonFile_still_rejects_a_missing_file_so_fallbacks_apply', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'novagravity-jsonio-'));
  await assert.rejects(() => readJsonFile(path.join(dir, 'nope.json')), { code: 'ENOENT' });
});
