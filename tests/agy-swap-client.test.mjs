import test from 'node:test';
import assert from 'node:assert/strict';

import { agySwapRequest, classifyAgyFailure, isQuotaFailure } from '../src/data/agy-swap-client.mjs';

// The swap daemon is the piece that decides which account is active. novagravity
// asks it to switch, and it asks it to auto-swap when Google answers 429.
//
// The daemon needs a bearer token that it writes at boot, so the client has
// to read that file rather than invent a credential.

test('a_request_carries_the_swap_token_in_the_header', () => {
  const request = agySwapRequest({
    path: '/v1/snapshot',
    token: 'abc123',
    method: 'POST',
    body: { provider: 'agy', account: 'someone@example.test' }
  });

  assert.equal(request.url, 'http://127.0.0.1:37919/v1/snapshot');
  assert.equal(request.headers['X-Swap-Token'], 'abc123');
  assert.equal(request.method, 'POST');
  // The body goes over the wire as JSON text.
  assert.deepEqual(JSON.parse(request.body), { provider: 'agy', account: 'someone@example.test' });
});

test('a_get_request_has_no_body', () => {
  const request = agySwapRequest({ path: '/v1/health', token: 'abc123' });

  assert.equal(request.method, 'GET');
  assert.equal(request.body, undefined);
});

test('a_missing_token_is_reported_rather_than_requested_without_one', () => {
  // Without the token the daemon answers 401, and the request would look
  // like a broken daemon instead of a missing token file.
  let error = null;
  try {
    agySwapRequest({ path: '/v1/snapshot', token: null });
  } catch (e) {
    error = e;
  }

  assert.ok(error, 'a missing token must throw');
  assert.ok(String(error.message).includes('swapd.token'));
});

test('a_429_is_recognised_as_a_quota_failure', () => {
  assert.equal(isQuotaFailure({ status: 429, body: 'RESOURCE_EXHAUSTED' }), true);
  assert.equal(isQuotaFailure({ status: 429, body: 'quota exceeded' }), true);
});

test('a_403_with_a_TOS_reason_is_a_suspension_not_a_quota_failure', () => {
  // A ban and an exhausted quota need different handling: one rotates, the
  // other stops the account for good.
  assert.equal(isQuotaFailure({ status: 403, body: 'TOS_VIOLATION' }), false);
  assert.equal(isQuotaFailure({ status: 429, body: 'TOS_VIOLATION' }), false);
});

test('a_500_is_not_a_quota_failure', () => {
  assert.equal(isQuotaFailure({ status: 500, body: 'internal error' }), false);
});

test('a_TOS_violation_is_classified_as_a_suspension', () => {
  const verdict = classifyAgyFailure({ status: 403, body: 'TOS_VIOLATION' });
  assert.equal(verdict.kind, 'suspended');
  assert.equal(verdict.rotate, false);
});

test('a_quota_exhaustion_is_classified_as_something_to_rotate_away_from', () => {
  const verdict = classifyAgyFailure({ status: 429, body: 'RESOURCE_EXHAUSTED' });
  assert.equal(verdict.kind, 'quota');
  assert.equal(verdict.rotate, true);
});

test('a_verification_gate_is_classified_as_something_to_rotate_away_from', () => {
  // The owner can clear it, so the account stays usable; the request just
  // has to go elsewhere right now.
  const verdict = classifyAgyFailure({ status: 403, body: 'VALIDATION_REQUIRED' });
  assert.equal(verdict.kind, 'verify');
  assert.equal(verdict.rotate, true);
});

test('an_authentication_failure_is_classified_as_a_dead_credential', () => {
  const verdict = classifyAgyFailure({ status: 401, body: 'invalid_grant' });
  assert.equal(verdict.kind, 'credential-dead');
  assert.equal(verdict.rotate, true);
});

test('an_unknown_failure_is_classified_as_an_error', () => {
  const verdict = classifyAgyFailure({ status: 502, body: 'bad gateway' });
  assert.equal(verdict.kind, 'error');
  assert.equal(verdict.rotate, true);
});

test('a_successful_response_has_no_failure_kind', () => {
  const verdict = classifyAgyFailure({ status: 200, body: '' });
  assert.equal(verdict.kind, null);
  assert.equal(verdict.rotate, false);
});
