import test from 'node:test';
import assert from 'node:assert/strict';
import { mcpConversationKey } from '../src/routes/openai.mjs';

test('two different chats do not share a key', () => {
  // Two conversations that declare the same tools still have different
  // first messages. They must not share one agent conversation: a word from
  // one chat was remembered while answering another.
  const a = mcpConversationKey({ messages: [{ role: 'user', content: 'Remember alpha' }] });
  const b = mcpConversationKey({ messages: [{ role: 'user', content: 'What is 2+2?' }] });
  assert.notEqual(a, b);
});

test('the key stays the same while the history grows', () => {
  // The second turn of a tool call must land on the conversation the first
  // turn started.
  const turn1 = mcpConversationKey({ messages: [{ role: 'user', content: 'list the files' }] });
  const turn2 = mcpConversationKey({
    messages: [
      { role: 'user', content: 'list the files' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call_0', type: 'function', function: { name: 'bash', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'call_0', content: 'a.txt' }
    ]
  });
  assert.equal(turn1, turn2);
});

test('a system message does not hide the first user message', () => {
  const a = mcpConversationKey({
    messages: [{ role: 'system', content: 'you are a helper' }, { role: 'user', content: 'first chat' }]
  });
  const b = mcpConversationKey({
    messages: [{ role: 'system', content: 'you are a helper' }, { role: 'user', content: 'second chat' }]
  });
  assert.notEqual(a, b);
});

test('the caller id still separates conversations that start the same', () => {
  const a = mcpConversationKey({ user: 'chat-1', messages: [{ role: 'user', content: 'hello' }] });
  const b = mcpConversationKey({ user: 'chat-2', messages: [{ role: 'user', content: 'hello' }] });
  assert.notEqual(a, b);
});

test('a tool change does not split the conversation', () => {
  // The caller's tools change between turns (an MCP server connects or
  // disconnects), and the conversation must stay one: its id and cursor are
  // stored under this key. The tool list is tracked by the MCP session and
  // the pool signature instead.
  const base = { messages: [{ role: 'user', content: 'hello' }] };
  const schemaA = { type: 'object', properties: { command: { type: 'string' } } };
  const schemaB = { type: 'object', properties: { script: { type: 'string' } } };
  const one = { ...base, tools: [{ type: 'function', function: { name: 'bash', parameters: schemaA } }] };
  const two = {
    ...base,
    tools: [
      { type: 'function', function: { name: 'bash', parameters: schemaB } },
      { type: 'function', function: { name: 'read' } }
    ]
  };

  assert.equal(mcpConversationKey(one), mcpConversationKey(two));
  assert.equal(mcpConversationKey(base), mcpConversationKey(one));
});
