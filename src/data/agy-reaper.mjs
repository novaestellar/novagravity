/**
 * Cleaning up `agy acp` processes that no session owns any more.
 *
 * A failed start, a crash of the server, or a process that outlived its
 * parent leaves an agent process behind. Each one holds a session and a few
 * hundred MB, so they add up. The reaper only touches processes that are
 * clearly ours or clearly orphaned; anything else is left alone.
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Whether a command line starts the agent ACP process.
 */
export function isAgyAcpCommand(commandLine) {
  const value = String(commandLine || '').trim();
  if (!value) return false;
  return /(?:^|[\\/\s"'`])agy(?:\.exe)?["']?\s+acp(?:\s|$)/i.test(value);
}

function defaultIsAlive(pid) {
  const id = Number(pid);
  if (!Number.isInteger(id) || id <= 0) return false;
  try {
    process.kill(id, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to someone else.
    return error?.code === 'EPERM';
  }
}

function defaultKill(pid) {
  process.kill(Number(pid), 'SIGTERM');
}

async function listWindowsProcesses() {
  const script = "Get-CimInstance Win32_Process -Filter \"Name='agy.exe'\" "
    + '| Select-Object ProcessId,ParentProcessId,CommandLine '
    + '| ConvertTo-Json -Compress';
  let stdout = '';
  try {
    ({ stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      timeout: 15_000,
      maxBuffer: 4 * 1024 * 1024
    }));
  } catch (error) {
    // No matching process is an empty answer, not a failure to sweep.
    if (error?.stdout && String(error.stdout).trim()) {
      stdout = error.stdout;
    } else {
      return [];
    }
  }
  const text = String(stdout || '').trim();
  if (!text) return [];
  let parsed;
  try { parsed = JSON.parse(text); } catch { return []; }
  const list = Array.isArray(parsed) ? parsed : [parsed];
  return list.map((item) => ({
    pid: Number(item.ProcessId ?? item.pid),
    parentPid: Number(item.ParentProcessId ?? item.parentPid),
    commandLine: String(item.CommandLine ?? item.commandLine ?? '')
  }));
}

async function listUnixProcesses() {
  let stdout = '';
  try {
    ({ stdout } = await execFileAsync('ps', ['-eo', 'pid=,ppid=,args='], {
      timeout: 15_000,
      maxBuffer: 4 * 1024 * 1024
    }));
  } catch {
    return [];
  }
  const processes = [];
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/);
    if (!match) continue;
    processes.push({
      pid: Number(match[1]),
      parentPid: Number(match[2]),
      commandLine: match[3]
    });
  }
  return processes;
}

function defaultListProcesses() {
  return process.platform === 'win32' ? listWindowsProcesses() : listUnixProcesses();
}

/**
 * Reap agent ACP processes that no live session owns.
 *
 * Only two kinds are killed:
 *   - an untracked child of this server (its session failed or was lost)
 *   - a process whose parent is no longer alive
 *
 * Tracked children and processes with another live parent are kept.
 */
export async function reapOrphanAgyProcesses({
  selfPid = process.pid,
  livePids = [],
  getLivePids = null,
  listProcesses = defaultListProcesses,
  isAlive = defaultIsAlive,
  kill = defaultKill
} = {}) {
  const self = Number(selfPid);
  const tracked = new Set((Array.isArray(livePids) ? livePids : []).map(Number).filter(Number.isInteger));
  const isTracked = (pid) => {
    if (tracked.has(pid)) return true;
    if (typeof getLivePids !== 'function') return false;
    for (const live of getLivePids() || []) {
      if (Number(live) === pid) return true;
    }
    return false;
  };
  const listed = await listProcesses();
  const candidates = (Array.isArray(listed) ? listed : [])
    .filter((entry) => entry && isAgyAcpCommand(entry.commandLine));

  const result = { killed: [], kept: [], failed: [], scanned: candidates.length };

  for (const entry of candidates) {
    const pid = Number(entry.pid);
    const parentPid = Number(entry.parentPid);

    if (!Number.isInteger(pid) || pid <= 0 || pid === self || isTracked(pid)) {
      result.kept.push(pid);
      continue;
    }

    const ownUntrackedChild = parentPid === self;
    const orphan = !ownUntrackedChild && !(await isAlive(parentPid));
    if (!ownUntrackedChild && !orphan) {
      result.kept.push(pid);
      continue;
    }

    // Re-check ownership right before killing: a new session may have
    // registered this PID while listing or checking its parent.
    if (isTracked(pid)) {
      result.kept.push(pid);
      continue;
    }

    try {
      await kill(pid);
      result.killed.push(pid);
    } catch (error) {
      result.failed.push({ pid, error: String(error?.message || error) });
    }
  }

  return result;
}

/**
 * Run the reaper at startup and then on a timer.
 */
export function startAgyOrphanReaper({
  getLivePids = () => [],
  intervalMs = Number(process.env.NOVAGRAVITY_AGY_REAP_INTERVAL_MS || 30_000),
  selfPid = process.pid,
  listProcesses,
  isAlive,
  kill,
  log = console
} = {}) {
  let running = false;
  const run = async () => {
    if (running) return null;
    running = true;
    try {
      const result = await reapOrphanAgyProcesses({
        selfPid,
        getLivePids,
        ...(listProcesses ? { listProcesses } : {}),
        ...(isAlive ? { isAlive } : {}),
        ...(kill ? { kill } : {})
      });
      if (result.killed.length && typeof log?.log === 'function') {
        log.log(`[novagravity] reaped ${result.killed.length} orphan agy acp process(es): ${result.killed.join(', ')}`);
      }
      return result;
    } catch (error) {
      if (typeof log?.error === 'function') {
        log.error('[novagravity] orphan reaper failed:', error?.message || error);
      }
      return null;
    } finally {
      running = false;
    }
  };

  void run();
  const interval = Number(intervalMs) > 0 ? Number(intervalMs) : 30_000;
  const timer = setInterval(() => { void run(); }, interval);
  timer.unref?.();

  return {
    run,
    stop() {
      clearInterval(timer);
    }
  };
}
