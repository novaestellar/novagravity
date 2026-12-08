/**
 * Running the official Antigravity CLI.
 *
 * novagravity used to hold the OAuth tokens and call Google's gateway
 * directly, spoofing the User-Agent so the request looked like it came from
 * the Hub client. That is the shape Google warns about: an entitlement used
 * as a raw model proxy outside the official runtime.
 *
 * `agy` is Google's own CLI. Running it unmodified in headless mode is the
 * supported way to use the entitlement, and it holds the credential itself.
 * novagravity keeps the orchestration it already had - which account, which
 * model, how fast, how many - and delegates the request.
 *
 * Two details drive the shape of this module:
 *
 *   - agy has no system-prompt flag. It reads its instructions from a file
 *     in the working directory (GEMINI.md or AGENTS.md). So the system prompt
 *     is written to that file and the run happens in its own directory. That
 *     also keeps a long system prompt off the command line, where it would
 *     hit the command length limit.
 *   - agy rejects a model it does not know. The gateway lists some models
 *     with a "-disabled" suffix, and lists image models the CLI has no
 *     counterpart for, so the model name is translated before it is passed.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * The models the gateway lists that agy can serve under another name.
 *
 * The gateway marks a row "disabled" by suffixing the id. agy knows the
 * real model with an effort suffix.
 */
export const AGY_MODEL_MAP = {
  'claude-opus-5-5-disabled': 'claude-opus-5-5-high',
  'claude-sonnet-5-5-disabled': 'claude-sonnet-5-5-high',
  'gemini-4-carbon-disabled': 'gemini-4-carbon-high',
  'gemini-4-neon-disabled': 'gemini-4-neon-high'
};

/**
 * The models agy knows that the gateway lists under the same name.
 */
const AGY_DIRECT_MODELS = new Set([
  'gemini-4-hydrogen-high',
  'gemini-4-hydrogen-xhigh',
  'gemini-4-hydrogen-medium',
  'gemini-4-hydrogen-low',
  'gemini-4-neon-high',
  'gemini-4-neon-xhigh',
  'gemini-4-neon-medium',
  'gemini-4-neon-low',
  'gemini-4-carbon-high',
  'gemini-4-carbon-medium',
  'gemini-4-carbon-low',
  'claude-opus-5-5-high',
  'claude-opus-5-5-medium',
  'claude-opus-5-5-low',
  'claude-sonnet-5-5-high',
  'claude-sonnet-5-5-medium',
  'claude-sonnet-5-5-low'
]);

const AGY_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

const AGY_MODES = new Set(['accept-edits', 'auto', 'plan']);

/**
 * Translate a gateway model id into the name agy accepts.
 *
 * Returns null when agy has no counterpart, so the caller can leave the
 * model unset and let agy pick its default instead of failing the request.
 */
export function toAgyModel(model) {
  if (!model) return null;
  const id = String(model);
  if (AGY_MODEL_MAP[id]) return AGY_MODEL_MAP[id];
  if (AGY_DIRECT_MODELS.has(id)) return id;
  return null;
}

/**
 * Build the argument list for one agy run.
 *
 * The prompt goes right after --print. agy reads the value that follows
 * --print as the prompt, so a flag between --print and the prompt would be
 * taken as the prompt instead. Every other flag comes after the prompt.
 */
export function buildAgyArgs({ prompt, model = null, conversationId = null, effort = null, systemPrompt = null, mode = null, settingsPath = null } = {}) {
  const args = ['--print', String(prompt ?? ''), '--output-format', 'stream-json'];

  const agyModel = toAgyModel(model);
  if (agyModel) {
    args.push('--model', agyModel);
  }

  if (effort && AGY_EFFORTS.has(String(effort).toLowerCase())) {
    args.push('--effort', String(effort).toLowerCase());
  }

  if (conversationId) {
    args.push('--conversation', String(conversationId));
  }

  // Headless mode has no prompt to ask at, so a tool that needs approval is
  // soft-denied: the run exits 0 and the tool output is empty. `auto` lets
  // the reversible actions run while the risky ones still need permission.
  if (mode && AGY_MODES.has(String(mode).toLowerCase())) {
    args.push('--mode', String(mode).toLowerCase());
  }

  // Scoped allow rules, the documented way to grant a tool ahead of time.
  if (settingsPath) {
    args.push('--settings', String(settingsPath));
  }

  // The system prompt needs no flag: agy reads its instructions from a file
  // in the working directory, and the run happens in its own directory with
  // that file written into it. A flag would only make agy reject the call.

  return args;
}

/**
 * Where the agy CLI lives.
 */
export function resolveAgyPath() {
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
 * Run agy once and collect its NDJSON output.
 *
 * `onLine` is called for every NDJSON line as it arrives, so a caller that
 * wants to stream does not have to wait for the process to end.
 *
 * The spawn is separate from the parsing so the parsing stays testable
 * without the CLI installed.
 */
export function runAgy({ prompt, model = null, conversationId = null, effort = null, systemPrompt = null, mode = null, permissions = null, cwd = null, onLine = null, timeoutMs = 600_000, signal = null } = {}) {
  const agyPath = resolveAgyPath();
  if (!agyPath) {
    return Promise.reject(new Error('the Antigravity CLI (agy) was not found on this machine'));
  }

  // The instructions file has to sit in the working directory, because that
  // is where agy looks for it.
  let runDir = cwd;
  let cleanup = null;

  if (systemPrompt || permissions) {
    runDir = runDir || fs.mkdtempSync(path.join(os.tmpdir(), 'novagravity-agy-'));
    if (!cwd) {
      cleanup = () => {
        try { fs.rmSync(runDir, { recursive: true, force: true }); } catch {}
      };
    }
  }

  if (systemPrompt) {
    fs.writeFileSync(path.join(runDir, 'GEMINI.md'), String(systemPrompt), 'utf8');
  }

  // Scoped allow rules. Headless mode has nobody to ask, so a tool that
  // needs approval is soft-denied and its output comes back empty.
  let settingsPath = null;
  if (permissions && Array.isArray(permissions.allow) && permissions.allow.length) {
    settingsPath = path.join(runDir, 'settings.json');
    fs.writeFileSync(settingsPath, JSON.stringify({ permissions: { allow: permissions.allow } }, null, 2), 'utf8');
  }

  const args = buildAgyArgs({ prompt, model, conversationId, effort, systemPrompt, mode, settingsPath });

  return new Promise((resolve, reject) => {
    const child = spawn(agyPath, args, {
      cwd: runDir || process.cwd(),
      windowsHide: true,
      env: { ...process.env, NO_COLOR: '1' }
    });

    const lines = [];
    let stdoutBuffer = '';
    let stderr = '';
    let settled = false;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (cleanup) cleanup();
      fn(value);
    };

    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish(reject, new Error(`agy did not finish within ${timeoutMs}ms`));
    }, timeoutMs);

    if (signal) {
      const onAbort = () => {
        try { child.kill(); } catch {}
        finish(reject, new Error('the request was cancelled'));
      };
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdoutBuffer += chunk;
      let index;
      while ((index = stdoutBuffer.indexOf('\n')) !== -1) {
        const line = stdoutBuffer.slice(0, index).trim();
        stdoutBuffer = stdoutBuffer.slice(index + 1);
        if (!line) continue;
        lines.push(line);
        if (onLine) {
          try { onLine(line); } catch {}
        }
      }
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });

    child.on('error', (error) => finish(reject, error));

    child.on('close', (code) => {
      const last = stdoutBuffer.trim();
      if (last) {
        lines.push(last);
        if (onLine) {
          try { onLine(last); } catch {}
        }
      }
      if (code === 0) {
        finish(resolve, { lines, stderr, code });
      } else {
        finish(reject, new Error(`agy exited with code ${code}${stderr ? `: ${stderr.trim().slice(0, 400)}` : ''}`));
      }
    });
  });
}
