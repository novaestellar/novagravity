import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { handleAction } from '../src/routes/actions.mjs';
import { setGatewayPostForTests } from '../src/data/antigravity.mjs';
import { createIsolatedRateGuard, setRateGuardForTests } from '../src/data/account-rate-budget.mjs';

/**
 * The playground route is the path that produced the ban: it had no rate
 * guard, no jitter and no concurrency slot, so a client could drive it as
 * fast as the round trip allowed. The activity log shows that route making
 * 133 requests in one hour on one account.
 *
 * The route reads the real vault, so the account it picks is whatever the
 * live vault holds. That is fine here: the point is the throttle, not which
 * account answers. The stubbed gateway means no request reaches Google.
 */
async function run(t, { requests = 4 } = {}) {
  const calls = { at: [], bodies: [] };

  // An isolated guard, so this test spends its own budget and never inherits
  // or steals one from another test.
  setRateGuardForTests(createIsolatedRateGuard({ maxPerMinute: 30, minGapMs: 1_000 }));

  setGatewayPostForTests(async (input) => {
    calls.at.push(Date.now());
    calls.bodies.push(input);
    const frame = { response: { candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] } };
    return new Response(`data: ${JSON.stringify(frame)}\n\n`, {
      status: 200,
      headers: { 'content-type': 'text/event-stream' }
    });
  });

  const server = http.createServer((req, res) => handleAction(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
    setGatewayPostForTests(null);
    setRateGuardForTests(null);
  }));

  for (let i = 0; i < requests; i += 1) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/action/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gemini-test', prompt: 'hello' })
    });
    await response.text();
  }

  return calls;
}

test('the playground route throttles instead of bursting', async (t) => {
  const calls = await run(t, { requests: 4 });

  assert.ok(calls.at.length >= 2, `expected several upstream calls, got ${calls.at.length}`);

  const gaps = calls.at.slice(1).map((at, i) => at - calls.at[i]);
  for (const gap of gaps) {
    assert.ok(gap >= 900, `playground requests must be spaced, got gaps: ${gaps.join(', ')}`);
  }
});
