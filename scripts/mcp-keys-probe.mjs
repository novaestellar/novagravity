import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = path.join(os.tmpdir(), 'opencode', 'mcp-404.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

const body = JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} });

for (const key of ['tools:get_weather', 'tools%3Aget_weather', 'default']) {
  try {
    const response = await fetch(`http://127.0.0.1:7155/mcp?conversation=${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body
    });
    const text = await response.text();
    say(`  ${key} -> HTTP ${response.status}: ${text.slice(0, 220)}`);
  } catch (error) {
    say(`  ${key} -> FAILED ${String(error?.message || error).slice(0, 150)}`);
  }
}
