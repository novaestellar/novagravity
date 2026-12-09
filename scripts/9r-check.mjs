import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OUT = path.join(os.tmpdir(), 'opencode', '9r-check.txt');
const lines = [];
const say = (line) => {
  lines.push(String(line));
  fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
};

say('9ROUTER CHECK - ' + new Date().toISOString());
say('='.repeat(60));

try {
  const response = await fetch('http://127.0.0.1:7155/api/action/9router-status', {
    signal: AbortSignal.timeout(20000)
  });
  say('status route: HTTP ' + response.status);
  say('  ' + (await response.text()).slice(0, 900));
} catch (error) {
  say('status route: FAILED ' + String(error?.message || error).slice(0, 200));
}

say('');
say('--- the models 9router offers for the novagravity node ---');
try {
  const response = await fetch('http://127.0.0.1:20128/v1/models', {
    headers: { Authorization: 'Bearer sk-novagravity-local' },
    signal: AbortSignal.timeout(20000)
  });
  say('models: HTTP ' + response.status);
  const payload = await response.json();
  const ids = (payload.data || []).map((m) => m.id);
  say('  total: ' + ids.length);
  say('  grav ones: ' + ids.filter((id) => String(id).startsWith('grav')).join(', ') || '(none)');
} catch (error) {
  say('models: FAILED ' + String(error?.message || error).slice(0, 200));
}
