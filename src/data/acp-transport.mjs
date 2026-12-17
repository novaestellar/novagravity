/**
 * The transport that owns the agent process.
 *
 * `agy acp` speaks newline-delimited JSON-RPC over stdin and stdout. The
 * transport starts the process, splits its output into lines, and writes the
 * client's messages back to it.
 *
 * The process is injected, so the line splitting and the write path can be
 * proved without the CLI installed.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export class AcpProcessTransport {
  /**
   * @param {object} options
   * @param {object} options.process - the child process.
   */
  constructor({ process: childProcess } = {}) {
    this.process = childProcess;
    this.buffer = '';
    this.stderr = '';
    this.messageListeners = [];
    this.exitListeners = [];

    childProcess.stdout?.setEncoding('utf8');
    childProcess.stdout?.on('data', (chunk) => this.handleStdout(chunk));

    childProcess.stderr?.setEncoding('utf8');
    childProcess.stderr?.on('data', (chunk) => {
      this.stderr += chunk;
      // The diagnostics can grow long in a failing session, and only the
      // tail is ever read.
      if (this.stderr.length > 8000) this.stderr = this.stderr.slice(-8000);
    });

    childProcess.on?.('close', (code) => {
      for (const listener of this.exitListeners) listener(code);
    });

    // A write to a process that already died fails asynchronously. Without a
    // listener that failure is an uncaught exception that takes the whole
    // server down - the agent dying is normal and must stay local.
    childProcess.stdin?.on?.('error', () => {});
  }

  handleStdout(chunk) {
    this.buffer += chunk;
    let index;
    while ((index = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (!line) continue;
      for (const listener of this.messageListeners) listener(line);
    }
  }

  onMessage(listener) {
    this.messageListeners.push(listener);
  }

  onExit(listener) {
    this.exitListeners.push(listener);
  }

  send(message) {
    const stdin = this.process.stdin;
    // A dead agent has no reader left. Writing anyway is what produced the
    // uncaught "write EOF" - the turn that lost its process must fail on its
    // own timeout, not crash the server.
    if (!stdin || stdin.destroyed) return;
    stdin.write(JSON.stringify(message) + '\n');
  }

  stderrText() {
    return this.stderr;
  }

  close() {
    try {
      this.process.kill();
    } catch {}
  }

  /**
   * Where the Antigravity CLI lives.
   */
  static resolveAgentPath() {
    const override = process.env.NOVAGRAVITY_AGY_PATH;
    if (override) return override;

    const candidates = [
      path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy.exe'),
      path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy'),
      '/usr/local/bin/agy',
      '/usr/bin/agy',
      '/opt/homebrew/bin/agy'
    ];
    for (const candidate of candidates) {
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {}
    }
    return null;
  }

  /**
   * Start `agy acp`.
   */
  static start({ cwd = null, env = {} } = {}) {
    const agentPath = AcpProcessTransport.resolveAgentPath();
    if (!agentPath) {
      throw new Error('the Antigravity CLI (agy) was not found on this machine');
    }

    const child = spawn(agentPath, ['acp'], {
      cwd: cwd || process.cwd(),
      windowsHide: true,
      env: { ...process.env, NO_COLOR: '1', ...env }
    });

    return new AcpProcessTransport({ process: child });
  }
}
