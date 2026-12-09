import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AcpProcessTransport } from '../src/data/acp-transport.mjs';
import { AcpSession } from '../src/data/acp-session.mjs';

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-timing-'));
let t0 = Date.now();
const transport = AcpProcessTransport.start({ cwd: workDir });
const session = new AcpSession({ transport, timeoutMs: 120000 });
await session.start({ cwd: workDir, mcpServers: [] });
console.log('  session start : ' + (Date.now() - t0) + 'ms');

t0 = Date.now();
const first = await session.prompt('Reply with exactly: ONE');
console.log('  turn 1        : ' + (Date.now() - t0) + 'ms  ' + JSON.stringify(first.text));

t0 = Date.now();
const second = await session.prompt('Reply with exactly: TWO');
console.log('  turn 2        : ' + (Date.now() - t0) + 'ms  ' + JSON.stringify(second.text));

t0 = Date.now();
const third = await session.prompt('Reply with exactly: THREE');
console.log('  turn 3        : ' + (Date.now() - t0) + 'ms  ' + JSON.stringify(third.text));
