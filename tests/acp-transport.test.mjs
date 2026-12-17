import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { AcpProcessTransport } from '../src/data/acp-transport.mjs';

// The transport owns the agent process: it spawns `agy acp`, splits its
// output into lines, and writes the client's messages back to it.
//
// The process is injected, so the line splitting and the write path can be
// proved without the CLI installed.

class FakeProcess {
  // The listener arrays have to exist before the fields below use them:
  // class fields are initialised in order, and the transport subscribes to
  // stdout during its own construction.
  stdoutListeners = [];
  stderrListeners = [];
  written = [];
  killed = false;

  // The arrow functions keep `this` pointing at the instance. A method
  // shorthand inside an object literal would bind `this` to that literal
  // instead, and the listener arrays would be out of reach.
  stdout = {
    setEncoding: () => {},
    on: (event, listener) => {
      if (event === 'data') this.stdoutListeners.push(listener);
    }
  };

  stderr = {
    setEncoding: () => {},
    on: (event, listener) => {
      if (event === 'data') this.stderrListeners.push(listener);
    }
  };

  stdin = {
    write: (chunk) => {
      this.written.push(chunk);
      return true;
    }
  };

  on(event, listener) {
    if (event === 'close') this.closeListener = listener;
  }

  emitStdout(text) {
    for (const listener of this.stdoutListeners) listener(text);
  }

  emitStderr(text) {
    for (const listener of this.stderrListeners) listener(text);
  }

  kill() {
    this.killed = true;
    this.closeListener?.(0, null);
  }
}

test('a_line_is_delivered_only_once_it_is_complete', () => {
  const process = new FakeProcess();
  const transport = new AcpProcessTransport({ process });
  const lines = [];
  transport.onMessage((line) => lines.push(line));

  process.emitStdout('{"a":1}\n{"b":2');
  assert.equal(lines.length, 1);

  process.emitStdout('}\n');
  assert.equal(lines.length, 2);
  assert.equal(lines[1], '{"b":2}');
});

test('a_line_split_across_chunks_is_still_delivered_whole', () => {
  const process = new FakeProcess();
  const transport = new AcpProcessTransport({ process });
  const lines = [];
  transport.onMessage((line) => lines.push(line));

  process.emitStdout('{"met');
  process.emitStdout('hod":"session/update"');
  process.emitStdout('}\n');

  assert.equal(lines.length, 1);
  assert.match(lines[0], /session\/update/);
});

test('an_empty_line_is_skipped', () => {
  const process = new FakeProcess();
  const transport = new AcpProcessTransport({ process });
  const lines = [];
  transport.onMessage((line) => lines.push(line));

  process.emitStdout('\n\n{"a":1}\n');

  assert.deepEqual(lines, ['{"a":1}']);
});

test('a_message_is_written_as_one_json_line', () => {
  const process = new FakeProcess();
  const transport = new AcpProcessTransport({ process });

  transport.send({ jsonrpc: '2.0', id: 1, method: 'initialize' });

  assert.equal(process.written.length, 1);
  assert.ok(process.written[0].endsWith('\n'));
  assert.deepEqual(JSON.parse(process.written[0]).method, 'initialize');
});

test('the_stderr_is_kept_for_diagnosing_a_failed_start', () => {
  const process = new FakeProcess();
  const transport = new AcpProcessTransport({ process });

  process.emitStderr('agy: not logged in');

  assert.match(transport.stderrText(), /not logged in/);
});

test('closing_kills_the_process', () => {
  const process = new FakeProcess();
  const transport = new AcpProcessTransport({ process });

  transport.close();

  assert.equal(process.killed, true);
});

test('the_transport_reports_the_process_exit', () => {
  const process = new FakeProcess();
  const transport = new AcpProcessTransport({ process });
  let exit = null;
  transport.onExit((code) => { exit = code; });

  process.closeListener?.(1, null);

  assert.equal(exit, 1);
});

test('the_agy_binary_is_found_when_it_is_installed', () => {
  const found = AcpProcessTransport.resolveAgentPath();
  // The test does not fail when the CLI is absent: the path is what the
  // request path reports, not a requirement of the suite.
  if (found) {
    assert.ok(fs.existsSync(found));
  }
  assert.ok(found === null || path.isAbsolute(found));
});

test('a_write_to_a_dead_agent_is_not_a_crash', () => {
  // The agent died mid-turn. Writing to its stdin used to fail asynchronously
  // and take the whole server down with an uncaught "write EOF".
  const process = new FakeProcess();
  let written = false;
  process.stdin = {
    destroyed: true,
    on: () => {},
    write: () => { written = true; return true; }
  };

  const transport = new AcpProcessTransport({ process });
  transport.send({ jsonrpc: '2.0', id: 1, method: 'ping' });
  assert.equal(written, false, 'nothing is written to a dead agent');
});
