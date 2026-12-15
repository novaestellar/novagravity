import test from 'node:test';
import assert from 'node:assert/strict';

import { callerCwdFromText, cleanPath, isAbsoluteFolder, resolveCallerCwd } from '../src/data/caller-cwd.mjs';

// The OpenAI request has no field for the caller's folder, but the caller's
// system prompt names it. The agent runs in the gateway's folder otherwise,
// so its own file tools would look in the wrong place.
//
// The text is not trusted: only an absolute path that is a real folder is
// used, and the fallback stays otherwise.

test('the_folder_named_in_the_environment_block_is_used', () => {
  const text = '<env>\n  Working directory: D:\\Labs\\novagravity\n  Platform: win32\n</env>';
  assert.equal(callerCwdFromText(text), 'D:\\Labs\\novagravity');
});

test('a_path_that_does_not_exist_is_ignored', () => {
  const text = 'Working directory: D:\\this\\folder\\does\\not\\exist';
  assert.equal(callerCwdFromText(text), null);
});

test('a_relative_path_is_ignored', () => {
  // Relative to what is exactly the question - it would resolve against the
  // agent's own folder, which is what this replaces.
  assert.equal(callerCwdFromText('Working directory: src/routes'), null);
  assert.equal(isAbsoluteFolder('src/routes'), false);
});

test('quotes_and_backticks_around_the_path_are_removed', () => {
  assert.equal(cleanPath('`D:\\Labs\\novagravity`'), 'D:\\Labs\\novagravity');
  assert.equal(cleanPath('"D:\\Labs\\novagravity"'), 'D:\\Labs\\novagravity');
  assert.equal(cleanPath("  'D:\\Labs\\novagravity' "), 'D:\\Labs\\novagravity');
});

test('an_explicit_request_value_wins_over_the_prompt', () => {
  const cwd = resolveCallerCwd({
    requested: 'D:\\Labs\\novagravity',
    systemPrompt: 'Working directory: D:\\OpenCodeV2\\OpenCode',
    isFolder: () => true
  });
  assert.equal(cwd, 'D:\\Labs\\novagravity');
});

test('the_prompt_is_searched_when_the_request_has_no_value', () => {
  const cwd = resolveCallerCwd({
    systemPrompt: 'Working directory: /some/project',
    fallback: 'D:\\fallback',
    isFolder: (candidate) => candidate === '/some/project'
  });
  assert.equal(cwd, '/some/project');
});

test('without_a_folder_anywhere_the_gateway_folder_stays', () => {
  const cwd = resolveCallerCwd({ systemPrompt: 'no folder here', fallback: 'D:\\fallback', isFolder: () => false });
  assert.equal(cwd, 'D:\\fallback');
});
