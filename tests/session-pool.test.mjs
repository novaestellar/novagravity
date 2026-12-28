import test from 'node:test';
import assert from 'node:assert/strict';

import { SessionPool, describePool } from '../src/data/session-pool.mjs';

// Every request used to start a fresh agent process, which costs a couple of
// seconds before the first token. A pool keeps a session per conversation
// alive, so a conversation's second turn reuses the process that already
// knows the context.
//
// The pool has to be careful: a session that dies, a session that goes idle
// and a session that is asked for a different set of tools all have to be
// handled without handing a caller a broken session.

test('a_session_is_reused_for_the_same_key', async () => {
  const pool = new SessionPool({ create: async () => ({ id: 's1' }), maxIdleMs: 60_000 });

  const first = await pool.acquire('a', { tools: ['x'] });
  const second = await pool.acquire('a', { tools: ['x'] });

  assert.equal(first, second);
  assert.equal(pool.size, 1);
});

test('a_different_key_gets_a_different_session', async () => {
  const pool = new SessionPool({ create: async () => ({ id: 's1' }), maxIdleMs: 60_000 });

  await pool.acquire('a', { tools: ['x'] });
  await pool.acquire('b', { tools: ['x'] });

  assert.equal(pool.size, 2);
});

test('a_session_whose_tools_changed_is_not_reused', async () => {
  // The agent reads the tool list when the session starts. A session that
  // was started with a different list would call a tool the caller no
  // longer has.
  let created = 0;
  const pool = new SessionPool({
    create: async () => ({ id: `s${++created}` }),
    maxIdleMs: 60_000
  });

  const first = await pool.acquire('a', { tools: ['x'] });
  const second = await pool.acquire('a', { tools: ['x', 'y'] });

  assert.notEqual(second, first, 'the session with the old tools must not be reused');
  assert.equal(created, 2);
});

test('a_session_whose_model_changed_is_not_reused', async () => {
  // The session answers with the model it was told to use. A session started
  // for one model cannot serve a request for another, and it cannot be told
  // to change afterwards without losing the conversation it holds.
  let created = 0;
  const pool = new SessionPool({
    create: async () => ({ id: `s${++created}` }),
    maxIdleMs: 60_000
  });

  const first = await pool.acquire('a', { tools: ['x'], model: 'claude-opus-5-5-high' });
  const second = await pool.acquire('a', { tools: ['x'], model: 'gemini-4-hydrogen-low' });

  assert.notEqual(second, first, 'the session with the old model must not be reused');
  assert.equal(created, 2);
});

test('the_same_model_and_tools_reuses_the_session', async () => {
  let created = 0;
  const pool = new SessionPool({
    create: async () => ({ id: `s${++created}` }),
    maxIdleMs: 60_000
  });

  const first = await pool.acquire('a', { tools: ['x'], model: 'gemini-4-hydrogen-low' });
  const second = await pool.acquire('a', { tools: ['x'], model: 'gemini-4-hydrogen-low' });

  assert.equal(second, first, 'the same model must reuse the session');
  assert.equal(created, 1);
});

test('a_dead_session_is_replaced', async () => {
  let created = 0;
  const pool = new SessionPool({
    create: async () => ({ id: `s${++created}`, dead: false }),
    maxIdleMs: 60_000
  });

  const first = await pool.acquire('a', { tools: ['x'] });
  first.dead = true;

  const second = await pool.acquire('a', { tools: ['x'] });

  assert.notEqual(second, first, 'a dead session must not be handed out again');
  assert.equal(created, 2);
});

test('an_idle_session_is_dropped', async () => {
  const pool = new SessionPool({ create: async () => ({ id: 's1' }), maxIdleMs: 1 });

  await pool.acquire('a', { tools: ['x'] });
  await new Promise((resolve) => setTimeout(resolve, 20));
  pool.sweep();

  assert.equal(pool.size, 0, 'an idle session must not be kept forever');
});

test('the_pool_never_grows_past_its_limit', async () => {
  const pool = new SessionPool({ create: async () => ({ id: 's' }), maxIdleMs: 60_000, maxSessions: 3 });

  for (let index = 0; index < 6; index += 1) {
    await pool.acquire(`key-${index}`, { tools: ['x'] });
  }
  pool.sweep();

  assert.ok(pool.size <= 3, `the pool held ${pool.size} sessions`);
});

test('an_idle_session_is_swept_without_a_new_request', async () => {
  const closed = [];
  const pool = new SessionPool({
    create: async () => ({ id: 's1', close: () => closed.push('s1') }),
    maxIdleMs: 10,
    sweepIntervalMs: 15
  });
  await pool.acquire('a', { tools: ['x'] });

  await new Promise((resolve) => setTimeout(resolve, 90));

  assert.equal(pool.size, 0, 'the periodic sweep drops the idle session');
  assert.equal(closed.length, 1);
  pool.closeAll();
});

test('closing_the_pool_stops_the_sweeper', () => {
  const pool = new SessionPool({ create: async () => ({ id: 's' }), sweepIntervalMs: 10 });
  assert.ok(pool.sweepTimer, 'the sweeper timer starts with the pool');
  pool.closeAll();
  assert.equal(pool.sweepTimer, null);
});

test('the_pool_reports_what_it_holds', async () => {
  const pool = new SessionPool({ create: async () => ({ id: 's1' }), maxIdleMs: 60_000 });
  await pool.acquire('a', { tools: ['x'] });

  const described = describePool(pool);

  assert.equal(described.sessions, 1);
  assert.equal(described.maxSessions, pool.maxSessions);
});

test('closing_the_pool_closes_every_session', async () => {
  const closed = [];
  const pool = new SessionPool({
    create: async () => ({ id: 's1', close: () => closed.push('s1') }),
    maxIdleMs: 60_000
  });
  await pool.acquire('a', { tools: ['x'] });

  pool.closeAll();

  assert.equal(closed.length, 1);
  assert.equal(pool.size, 0);
});

test('a_session_that_cannot_be_created_is_reported', async () => {
  const pool = new SessionPool({
    create: async () => { throw new Error('the agent is not installed'); },
    maxIdleMs: 60_000
  });

  await assert.rejects(pool.acquire('a', { tools: ['x'] }), /not installed/);
});

test('a_session_whose_tool_schema_changed_is_not_reused', async () => {
  // The agent read the schema when the session started. The same tool name
  // with another schema is another tool to it.
  let created = 0;
  const pool = new SessionPool({
    create: async () => ({ id: `s${++created}` }),
    maxIdleMs: 60_000
  });
  const tool = (parameters) => [{ type: 'function', function: { name: 'bash', parameters } }];

  const first = await pool.acquire('a', { tools: tool({ properties: { command: { type: 'string' } } }) });
  const second = await pool.acquire('a', { tools: tool({ properties: { script: { type: 'string' } } }) });

  assert.notEqual(second, first, 'the session with the old schema must not be reused');
  assert.equal(created, 2);
});
