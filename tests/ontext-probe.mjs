import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AcpProcessTransport } from '../src/data/acp-transport.mjs';
import { AcpSession } from '../src/data/acp-session.mjs';

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ontext-'));
const transport = AcpProcessTransport.start({ cwd: workDir });
const session = new AcpSession({ transport, timeoutMs: 60000 });
await session.start({ cwd: workDir, mcpServers: [] });
const chunks = [];
const result = await session.prompt('Count from 1 to 30, separated by spaces. Nothing else.', { onText: (t) => chunks.push(t) });
console.log('  onText calls :', chunks.length);
console.log('  chunks       :', JSON.stringify(chunks).slice(0, 200));
console.log('  final text   :', JSON.stringify(result.text).slice(0, 120));
