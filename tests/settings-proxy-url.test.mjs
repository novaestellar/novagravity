import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveSubmittedProxyUrl } from '../src/routes/actions.mjs';

test('an_untouched_masked_url_keeps_the_real_stored_address', () => {
  // The form shows the mask, so saving without editing must not replace the
  // real address (and its credentials) with an unusable string.
  const result = resolveSubmittedProxyUrl('http://***@proxy.example:8080', 'http://user:secret@proxy.example:8080');

  assert.equal(result, 'http://user:secret@proxy.example:8080');
});

test('an_edited_url_is_stored_as_typed', () => {
  assert.equal(resolveSubmittedProxyUrl('http://127.0.0.1:9000', 'http://user:secret@proxy.example:8080'), 'http://127.0.0.1:9000');
});

test('an_edited_url_may_carry_new_credentials', () => {
  assert.equal(resolveSubmittedProxyUrl('http://new:pw@other.example:1', 'http://old:pw@proxy.example:8080'), 'http://new:pw@other.example:1');
});

test('an_empty_submission_falls_back_to_the_stored_address', () => {
  assert.equal(resolveSubmittedProxyUrl('', 'http://127.0.0.1:8128'), 'http://127.0.0.1:8128');
});

test('a_masked_submission_that_matches_nothing_stored_is_kept_as_typed', () => {
  // Without a stored address there is no mask to recognise, so the value is
  // what the user typed.
  assert.equal(resolveSubmittedProxyUrl('http://***@proxy.example:8080', ''), 'http://***@proxy.example:8080');
});

test('an_empty_submission_without_a_stored_address_falls_back_to_the_default', () => {
  assert.equal(resolveSubmittedProxyUrl('', ''), 'http://127.0.0.1:8128');
});
