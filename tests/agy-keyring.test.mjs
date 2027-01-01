import test from 'node:test';
import assert from 'node:assert/strict';

import {
  STUCK_PIN_TARGET,
  detectStuckAgyPin,
  parseKeyringTargets,
  readAgyKeyringTargets,
  checkAgyKeyring
} from '../src/data/agy-keyring.mjs';

// A pinned agy session freezes rotation.
//
// On Windows the Antigravity CLI keeps its active credential in the Credential
// Manager. agy-swap rotates the `gemini:antigravity` entry, but an interactive
// `agy login` (or the IDE) also writes `gemini:antigravity-unified` - a sticky
// session that agy prefers. While that pin is present every request stays on the
// account it holds, whatever the daemon swaps to, so the pool can sit on an
// exhausted account forever. The panel has to say so, with the one-line remedy.

test('a_unified_pin_on_windows_is_flagged_with_a_remedy', () => {
  const result = detectStuckAgyPin({
    targets: ['LegacyGeneric:target=gemini:antigravity', 'LegacyGeneric:target=gemini:antigravity-unified'],
    platform: 'win32'
  });

  assert.equal(result.stuck, true);
  assert.equal(result.target, STUCK_PIN_TARGET);
  assert.match(result.hint, /agy logout/);
});

test('the_swappable_entry_alone_is_not_a_stuck_pin', () => {
  // `gemini:antigravity` is the entry the daemon rotates. On its own it is the
  // healthy state, not a warning.
  const result = detectStuckAgyPin({
    targets: ['LegacyGeneric:target=gemini:antigravity'],
    platform: 'win32'
  });

  assert.equal(result.stuck, false);
  assert.equal(result.hint, null);
});

test('the_pin_concept_is_windows_only_so_other_platforms_never_warn', () => {
  // The Credential Manager is a Windows store. On macOS or Linux the same name
  // does not carry the same meaning, and warning there would be a false alarm.
  const result = detectStuckAgyPin({
    targets: ['LegacyGeneric:target=gemini:antigravity-unified'],
    platform: 'linux'
  });

  assert.equal(result.stuck, false);
  assert.equal(result.hint, null);
});

test('no_entries_is_not_a_stuck_pin', () => {
  const result = detectStuckAgyPin({ targets: [], platform: 'win32' });
  assert.equal(result.stuck, false);
});

test('cmdkey_output_is_parsed_into_target_names', () => {
  const text = [
    'Currently stored credentials:',
    '',
    '    Target: LegacyGeneric:target=gemini:antigravity-unified',
    '    Type: Generic',
    '    User: antigravity-unified',
    '',
    '    Target: LegacyGeneric:target=gemini:antigravity',
    '    Type: Generic'
  ].join('\r\n');

  const targets = parseKeyringTargets(text);

  assert.ok(targets.some((t) => t.includes('gemini:antigravity-unified')));
  assert.ok(targets.some((t) => /gemini:antigravity$/.test(t)));
});

test('the_keyring_is_read_through_an_injected_command', async () => {
  const targets = await readAgyKeyringTargets({
    platform: 'win32',
    run: async () => '    Target: LegacyGeneric:target=gemini:antigravity-unified\n'
  });

  assert.ok(targets.some((t) => t.includes('gemini:antigravity-unified')));
});

test('a_non_windows_platform_never_runs_the_command', async () => {
  let ran = false;
  const targets = await readAgyKeyringTargets({
    platform: 'darwin',
    run: async () => {
      ran = true;
      return '';
    }
  });

  assert.equal(ran, false);
  assert.deepEqual(targets, []);
});

test('a_failing_command_reads_as_no_entries_rather_than_throwing', async () => {
  // cmdkey can be absent or refuse; a read failure must not take the panel down.
  const targets = await readAgyKeyringTargets({
    platform: 'win32',
    run: async () => {
      throw new Error('cmdkey not found');
    }
  });

  assert.deepEqual(targets, []);
});

test('the_check_reads_then_detects_in_one_call', async () => {
  const result = await checkAgyKeyring({
    platform: 'win32',
    run: async () => '    Target: LegacyGeneric:target=gemini:antigravity-unified\n'
  });

  assert.equal(result.stuck, true);
  assert.match(result.hint, /agy logout/);
});
