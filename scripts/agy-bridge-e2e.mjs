// End-to-end proof that the agy bridge works against the real CLI.
//
// This is a manual check, not part of the unit suite: it needs the agy
// binary, a signed-in account, and it spends a generation.
//
// It proves the three things the bridge depends on:
//   1. agy answers with the NDJSON stream the parser expects.
//   2. A system prompt written into the run directory is honoured.
//   3. The usage in the result frame is real.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { runAgy } from '../src/data/agy-runner.mjs';
import { agyStreamToChunks } from '../src/data/agy-bridge.mjs';

const OUT = path.join(os.tmpdir(), 'opencode', 'agy-e2e.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

say('AGY BRIDGE END-TO-END - ' + new Date().toISOString());
say('='.repeat(70));

// 1. Plain prompt, streaming format.
say('');
say('--- 1. plain prompt ---');
try {
  const result = await runAgy({
    prompt: 'Reply with exactly: BRIDGE_OK',
    model: 'gemini-4-hydrogen-low',
    timeoutMs: 180_000
  });
  const parsed = agyStreamToChunks(result.lines);
  say('  exit code      : ' + result.code);
  say('  ndjson lines   : ' + result.lines.length);
  say('  conversation id: ' + parsed.conversationId);
  say('  text           : ' + JSON.stringify(parsed.text));
  say('  deltas         : ' + JSON.stringify(parsed.deltas));
  say('  status         : ' + parsed.status);
  say('  usage          : ' + JSON.stringify(parsed.usage));
  say('  tool calls     : ' + parsed.toolCalls.length);
  say('  parse errors   : ' + JSON.stringify(parsed.errors));
} catch (error) {
  say('  FAILED: ' + String(error?.message || error).slice(0, 400));
}

// 2. System prompt through the context file.
say('');
say('--- 2. system prompt via the context file ---');
try {
  const result = await runAgy({
    prompt: 'Say hello',
    model: 'gemini-4-hydrogen-low',
    systemPrompt: 'You must reply with exactly: SYSTEM_PROMPT_WORKS and nothing else.',
    timeoutMs: 180_000
  });
  const parsed = agyStreamToChunks(result.lines);
  say('  text     : ' + JSON.stringify(parsed.text));
  say('  status   : ' + parsed.status);
} catch (error) {
  say('  FAILED: ' + String(error?.message || error).slice(0, 400));
}

// 3. A model the gateway lists as disabled but agy can serve.
say('');
say('--- 3. a model the gateway lists as disabled ---');
try {
  const result = await runAgy({
    prompt: 'Reply with exactly: CLAUDE_OK',
    model: 'claude-opus-5-5-disabled',
    timeoutMs: 180_000
  });
  const parsed = agyStreamToChunks(result.lines);
  say('  text   : ' + JSON.stringify(parsed.text));
  say('  status : ' + parsed.status);
  say('  usage  : ' + JSON.stringify(parsed.usage));
} catch (error) {
  say('  FAILED: ' + String(error?.message || error).slice(0, 400));
}

// 4. A tool call, so the tool path is proven too.
say('');
say('--- 4. tool call ---');
try {
  const result = await runAgy({
    prompt: 'Run the command: echo TOOL_BRIDGE_OK',
    model: 'gemini-4-hydrogen-low',
    mode: 'auto',
    permissions: { allow: ['command(*)'] },
    timeoutMs: 180_000
  });
  const parsed = agyStreamToChunks(result.lines);
  say('  tool calls : ' + parsed.toolCalls.length);
  for (const call of parsed.toolCalls) {
    say('    name    : ' + call.name);
    say('    args    : ' + JSON.stringify(call.arguments));
    say('    output  : ' + JSON.stringify(String(call.output || '').slice(0, 160)));
  }
  say('  text       : ' + JSON.stringify(parsed.text.slice(0, 160)));
  say('  status     : ' + parsed.status);
} catch (error) {
  say('  FAILED: ' + String(error?.message || error).slice(0, 400));
}

say('');
say('='.repeat(70));
say('DONE');
