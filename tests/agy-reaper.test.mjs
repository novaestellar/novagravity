import test from 'node:test';
import assert from 'node:assert/strict';

import { isAgyAcpCommand, reapOrphanAgyProcesses } from '../src/data/agy-reaper.mjs';

// The server can leave `agy acp` processes behind when a session start fails
// or a previous server process goes away. They are only ever children of this
// server or children of a dead parent; anything else is left alone.

test('only_the_acp_command_is_recognized_as_an_agent_process', () => {
  assert.equal(isAgyAcpCommand('C:\\Users\\Design\\AppData\\Local\\agy\\bin\\agy.exe acp'), true);
  assert.equal(isAgyAcpCommand('"C:\\Program Files\\agy\\agy.exe" acp'), true);
  assert.equal(isAgyAcpCommand('/usr/local/bin/agy acp'), true);
  assert.equal(isAgyAcpCommand('C:\\Users\\Design\\AppData\\Local\\agy\\bin\\agy.exe -p hello'), false);
  assert.equal(isAgyAcpCommand('node server.mjs'), false);
  assert.equal(isAgyAcpCommand(''), false);
  assert.equal(isAgyAcpCommand(null), false);
});

test('reaps_own_untracked_children_and_orphans_with_dead_parents_only', async () => {
  const self = 500;
  const processes = [
    { pid: 100, parentPid: self, commandLine: 'C:\\agy.exe acp' },
    { pid: 101, parentPid: self, commandLine: 'C:\\agy.exe acp' },
    { pid: 102, parentPid: 999999, commandLine: '/usr/local/bin/agy acp' },
    { pid: 103, parentPid: 4242, commandLine: '/usr/local/bin/agy acp' },
    { pid: 104, parentPid: 999999, commandLine: 'C:\\agy.exe -p hello' }
  ];
  const killed = [];

  const result = await reapOrphanAgyProcesses({
    selfPid: self,
    livePids: [101],
    listProcesses: async () => processes,
    isAlive: (pid) => pid === 4242 || pid === self,
    kill: (pid) => killed.push(pid)
  });

  assert.deepEqual(killed.sort((a, b) => a - b), [100, 102]);
  assert.deepEqual(result.killed.sort((a, b) => a - b), [100, 102]);
  assert.equal(result.scanned, 4, 'only agy acp processes are considered');
  assert.ok(result.kept.includes(103), 'a foreign process with a live parent is left alone');
  assert.ok(result.kept.includes(101), 'a tracked live child is left alone');
});

test('a_failed_kill_is_recorded_and_does_not_stop_the_sweep', async () => {
  const processes = [
    { pid: 100, parentPid: 500, commandLine: 'C:\\agy.exe acp' },
    { pid: 102, parentPid: 999999, commandLine: 'C:\\agy.exe acp' }
  ];
  const killed = [];

  const result = await reapOrphanAgyProcesses({
    selfPid: 500,
    livePids: [],
    listProcesses: async () => processes,
    isAlive: () => false,
    kill: (pid) => {
      if (pid === 100) throw new Error('access denied');
      killed.push(pid);
    }
  });

  assert.deepEqual(killed, [102]);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].pid, 100);
});

test('a_child_spawned_during_process_listing_is_not_reaped', async () => {
  const self = 500;
  const live = new Set([101]);
  const killed = [];

  const result = await reapOrphanAgyProcesses({
    selfPid: self,
    getLivePids: () => [...live],
    listProcesses: async () => {
      // Simulate a new request spawning PID 102 while Get-CimInstance is running.
      live.add(102);
      return [
        { pid: 101, parentPid: self, commandLine: 'C:\\agy.exe acp' },
        { pid: 102, parentPid: self, commandLine: 'C:\\agy.exe acp' },
        { pid: 103, parentPid: self, commandLine: 'C:\\agy.exe acp' }
      ];
    },
    isAlive: () => true,
    kill: (pid) => killed.push(pid)
  });

  assert.deepEqual(killed, [103], 'only the truly untracked child is reaped');
  assert.ok(result.kept.includes(102), 'a child registered while listing must be kept');
});
