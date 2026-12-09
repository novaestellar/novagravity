import fs from 'node:fs';
import path from 'node:path';

const file = path.resolve('src/data/activity.json');
if (!fs.existsSync(file)) {
  console.log('(no activity file)');
  process.exit(0);
}

const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
const entries = Array.isArray(raw) ? raw : (raw.entries || raw.log || []);
console.log('entries: ' + entries.length);
for (const entry of entries.slice(0, 6)) {
  console.log('  ' + JSON.stringify({
    at: entry.at,
    model: entry.model,
    status: entry.status,
    account: entry.account,
    upstreamCalls: entry.upstreamCalls,
    error: entry.error
  }).slice(0, 200));
}
