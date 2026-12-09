import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AcpProcessTransport } from '../src/data/acp-transport.mjs';
import { AcpSession } from '../src/data/acp-session.mjs';

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-exit-'));
const transport = AcpProcessTransport.start({ cwd: workDir });
let exited = null;
transport.onExit((code) => { exited = code; console.log('  EXIT after', code); });
const session = new AcpSession({ transport, timeoutMs: 60000 });
await session.start({ cwd: workDir, mcpServers: [] });
console.log('  session id:', session.sessionId);
const first = await session.prompt('Reply with exactly: ONE');
console.log('  turn 1:', JSON.stringify(first.text));
await new Promise((r) => setTimeout(r, 1500));
console.log('  exited after turn 1:', exited);
try {
  const second = await session.prompt('Reply with exactly: TWO');
  console.log('  turn 2:', JSON.stringify(second.text));
} catch (error) {
  console.log('  turn 2 FAILED:', error.message.slice(0, 200));
}
