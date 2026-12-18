import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// The permission decision.
//
// The agent asks before it uses a tool, and the CLI's default is to ask
// ("request-review"). Nobody is at the keyboard on the other end of a
// gateway request, so the gateway has to answer.
//
// The rule: the caller's own tools are allowed, the agent's read-only tools
// are allowed (it runs in the caller's folder), everything else is refused.
// Refusing the caller's tools breaks the tool call, and it breaks it
// intermittently - the agent sometimes asks and sometimes does not, so
// the tool call failed maybe half the time with no visible pattern.

const runtime = fs.readFileSync(
  path.resolve(import.meta.dirname, '..', 'src', 'data', 'agent-runtime.mjs'),
  'utf8'
);

test('the_caller_tools_are_allowed', async () => {
  const { allowCallerTools } = await import(
    new URL('../src/data/agent-runtime.mjs', import.meta.url).href
  );

  const options = [
    { optionId: 'allow_once', name: 'Allow once' },
    { optionId: 'reject_once', name: 'Reject' }
  ];

  const decision = allowCallerTools({ toolName: 'call_mcp_tool', options });

  assert.equal(decision.allowed, true, 'the caller asked for this tool');
  assert.equal(decision.optionId, 'allow_once', 'the answer names a real option');
});

test('the_agent_read_only_tools_are_allowed', async () => {
  // The agent runs in the caller's folder, so a read sees the same
  // workspace. Reading changes nothing - a model that reaches for a file
  // directly should not be denied while the caller's tools are the only
  // alternative.
  const { allowCallerTools } = await import(
    new URL('../src/data/agent-runtime.mjs', import.meta.url).href
  );

  const options = [
    { optionId: 'allow_once', name: 'Allow once' },
    { optionId: 'reject_once', name: 'Reject' }
  ];

  for (const toolName of ['read_file', 'list_directory', 'grep']) {
    const decision = allowCallerTools({ toolName, options });
    assert.equal(decision.allowed, true, `${toolName} only reads and must be allowed`);
    assert.equal(decision.optionId, 'allow_once');
  }
});

test('anything_else_is_refused', async () => {
  const { allowCallerTools } = await import(
    new URL('../src/data/agent-runtime.mjs', import.meta.url).href
  );

  const options = [{ optionId: 'allow_once', name: 'Allow once' }];

  for (const toolName of ['write_file', 'run_command', 'run_terminal_command', 'web_search', '']) {
    const decision = allowCallerTools({ toolName, options });
    assert.equal(decision.allowed, false, `${toolName} must not be allowed`);
    assert.equal(decision.optionId, null);
  }
});

test('a_request_with_no_options_is_refused_rather_than_invented', async () => {
  const { allowCallerTools } = await import(
    new URL('../src/data/agent-runtime.mjs', import.meta.url).href
  );

  // An option id that the agent did not offer is not an answer. Picking
  // one would be guessing, and the agent would reject the whole request.
  const decision = allowCallerTools({ toolName: 'call_mcp_tool', options: [] });

  assert.equal(decision.allowed, false, 'there is nothing to allow with');
  assert.equal(decision.optionId, null);
});

test('the_session_is_given_the_decision', () => {
  // The decision has to reach the session. A session with no handler
  // refuses everything, which is what the flakiness was.
  assert.match(runtime, /permissionHandler: decide/, 'the session gets the decision');
  assert.match(runtime, /const decide = permissionHandler \|\| allowCallerTools/, 'the default is the caller tool rule');
});

test('the_caller_tools_travel_through_one_mcp_tool', () => {
  // The agent calls one MCP tool with the server and the tool in its
  // arguments. That is the tool the decision has to allow.
  const protocol = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'src', 'data', 'acp-protocol.mjs'),
    'utf8'
  );

  assert.match(protocol, /toolName !== 'call_mcp_tool'/, 'the caller tool has one name');
  assert.match(protocol, /server !== 'novagravity'/, 'a foreign server is told apart');
});

test('the_agent_commands_are_the_operator_s_switch', async () => {
  // A command the agent runs is a command nobody approved: the caller's
  // approval flow covers the caller's tools, not the agent's own. It stays
  // refused until the operator turns it on.
  const { allowCallerTools } = await import(
    new URL('../src/data/agent-runtime.mjs', import.meta.url).href
  );
  const options = [{ optionId: 'allow_once', name: 'Allow once' }];
  const saved = process.env.NOVAGRAVITY_ALLOW_AGENT_COMMANDS;

  try {
    delete process.env.NOVAGRAVITY_ALLOW_AGENT_COMMANDS;
    assert.equal(allowCallerTools({ toolName: 'run_command', options }).allowed, false, 'refused by default');

    process.env.NOVAGRAVITY_ALLOW_AGENT_COMMANDS = '1';
    assert.equal(allowCallerTools({ toolName: 'run_command', options }).allowed, true, 'allowed when the operator says so');
    assert.equal(allowCallerTools({ toolName: 'write_file', options }).allowed, false, 'writes stay refused');
  } finally {
    if (saved === undefined) delete process.env.NOVAGRAVITY_ALLOW_AGENT_COMMANDS;
    else process.env.NOVAGRAVITY_ALLOW_AGENT_COMMANDS = saved;
  }
});
