import test from 'node:test';
import assert from 'node:assert/strict';

import { selectTransport, transportFor, TRANSPORT_MODES } from '../src/data/transport.mjs';

// Two transports reach the model, and the choice depends on what the request
// carries.
//
//   print  - agy -p --output-format stream-json. Proven for text, streaming,
//            resume and the agent's own tools. It cannot call the caller's
//            own functions.
//
//   acp    - an ACP session with the caller tools handed over as an MCP
//            server. That is what carries the caller's tools.
//
// So a request with tools goes one way and a request without tools the
// other. The mode can also be pinned, because the two have different
// latencies and the operator may want one for everything.

test('a_request_with_tools_needs_the_acp_transport', () => {
  assert.equal(selectTransport({ tools: [{ type: 'function', function: { name: 'x' } }] }), 'acp');
});

test('a_request_without_tools_also_uses_the_acp_transport', () => {
  // The print path starts a fresh agent process on every request, and
  // resuming one from disk costs more than it saves. The ACP path keeps the
  // process alive, so the second turn of a conversation is cheaper.
  assert.equal(selectTransport({ tools: [] }), 'acp');
  assert.equal(selectTransport({ tools: null }), 'acp');
  assert.equal(selectTransport({}), 'acp');
});

test('a_tool_that_is_not_a_function_does_not_change_the_transport', () => {
  assert.equal(selectTransport({ tools: [{ type: 'web_search' }] }), 'acp');
});

test('an_empty_function_is_not_a_reason_to_use_another_transport', () => {
  assert.equal(selectTransport({ tools: [{ type: 'function', function: {} }] }), 'acp');
});

test('the_print_transport_can_still_be_pinned', () => {
  // It stays reachable, because it is the simpler path and useful for
  // measuring what the session pool saves.
  assert.equal(selectTransport({ tools: [], mode: 'print' }), 'print');
});

test('a_pinned_mode_overrides_the_choice', () => {
  assert.equal(selectTransport({ tools: [], mode: 'acp' }), 'acp');
  assert.equal(selectTransport({ tools: [{ type: 'function', function: { name: 'x' } }], mode: 'print' }), 'print');
});

test('an_unknown_pinned_mode_is_ignored', () => {
  assert.equal(selectTransport({ tools: [], mode: 'nonsense' }), 'acp');
});

test('the_pinned_modes_are_the_known_ones', () => {
  assert.deepEqual(TRANSPORT_MODES, ['print', 'acp', 'legacy']);
});

test('the_transport_for_a_mode_is_the_one_that_implements_it', () => {
  const transports = {
    print: { name: 'print' },
    acp: { name: 'acp' },
    legacy: { name: 'legacy' }
  };

  assert.equal(transportFor(transports, 'acp').name, 'acp');
  assert.equal(transportFor(transports, 'print').name, 'print');
});

test('an_unknown_mode_falls_back_to_the_print_transport', () => {
  const transports = {
    print: { name: 'print' },
    acp: { name: 'acp' }
  };

  assert.equal(transportFor(transports, 'nonsense').name, 'print');
});

test('the_mode_can_be_read_from_the_environment', () => {
  assert.equal(selectTransport({ tools: [] }, { env: { NOVAGRAVITY_TRANSPORT: 'print' } }), 'print');
  assert.equal(selectTransport({ tools: [] }, { env: {} }), 'acp');
});
