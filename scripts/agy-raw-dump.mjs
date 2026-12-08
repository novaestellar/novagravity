// Dumps the raw NDJSON agy produces for a tool-calling prompt, so the shape
// of the tool frames is known rather than guessed.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { runAgy } from '../src/data/agy-runner.mjs';

const OUT = path.join(os.tmpdir(), 'opencode', 'agy-raw-dump.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const extra = process.argv[2] === 'auto'
  ? { mode: 'auto', skipPermissions: true }
  : {};

const result = await runAgy({
  prompt: 'Run the command: echo TOOL_BRIDGE_OK, then tell me what it printed.',
  model: 'gemini-4-hydrogen-low',
  timeoutMs: 180_000,
  ...extra
});

say('RAW NDJSON (' + result.lines.length + ' lines)');
say('='.repeat(70));
for (const [index, line] of result.lines.entries()) {
  say('[' + index + '] ' + line.slice(0, 900));
}
say('');
say('stderr: ' + String(result.stderr || '').slice(0, 600));
