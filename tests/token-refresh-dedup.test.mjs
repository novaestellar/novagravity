import test from 'node:test';
import assert from 'node:assert/strict';
import { coalesceByKey } from '../src/data/antigravity.mjs';

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

test('concurrent calls for one key share a single in-flight run', async () => {
  const map = new Map();
  let runs = 0;
  const work = async () => { runs += 1; await tick(); return { token: 'value-' + runs }; };

  const results = await Promise.all([
    coalesceByKey(map, 'same', work),
    coalesceByKey(map, 'same', work),
    coalesceByKey(map, 'same', work)
  ]);

  assert.equal(runs, 1, 'one OAuth exchange, not three');
  assert.equal(results[0].token, 'value-1');
  assert.equal(results[1].token, 'value-1');
  assert.equal(results[2].token, 'value-1');
});

test('different keys are not serialized together', async () => {
  const map = new Map();
  const seen = [];
  const work = (name) => async () => { seen.push(name); await tick(); return name; };

  const [a, b] = await Promise.all([
    coalesceByKey(map, 'account-a', work('a')),
    coalesceByKey(map, 'account-b', work('b'))
  ]);

  assert.equal(seen.length, 2);
  assert.equal(a, 'a');
  assert.equal(b, 'b');
});

test('a failure reaches every waiter and the key is cleared for a retry', async () => {
  const map = new Map();
  let runs = 0;
  const failing = async () => { runs += 1; await tick(); throw new Error('refresh failed'); };

  const settled = await Promise.allSettled([
    coalesceByKey(map, 'k', failing),
    coalesceByKey(map, 'k', failing)
  ]);
  assert.equal(runs, 1);
  assert.equal(settled[0].status, 'rejected');
  assert.equal(settled[1].status, 'rejected');
  assert.equal(settled[0].reason.message, 'refresh failed');

  // A later call must be able to try again instead of reusing a dead promise.
  const recovered = await coalesceByKey(map, 'k', async () => 'second-attempt');
  assert.equal(recovered, 'second-attempt');
  assert.equal(runs, 1, 'the retry used a fresh run, not the failed one');
});

test('a successful run is not cached, so a later call runs again', async () => {
  const map = new Map();
  let runs = 0;
  const work = async () => { runs += 1; return runs; };

  assert.equal(await coalesceByKey(map, 'k', work), 1);
  assert.equal(await coalesceByKey(map, 'k', work), 2);
  assert.equal(map.size, 0, 'no entry survives a completed run');
});
