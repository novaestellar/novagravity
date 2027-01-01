import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Who is serving, and who takes over.
//
// The daemon moves between accounts on its own, and until now the only way
// to see that was the log. The panel states the three things that make it
// legible: the account that is serving, how far it is from the line where
// the daemon moves, and the account it would move to.
//
// The standby has to be the account the daemon would actually pick, so it
// is worked out from the daemon's own rule rather than guessed.

const runtime = fs.readFileSync(
  path.resolve(import.meta.dirname, '..', 'src', 'data', 'rotation-state.mjs'),
  'utf8'
);

test('the_switch_line_comes_from_the_daemons_policy', () => {
  // The policy is the daemon's own file, so the panel says the line the
  // daemon actually uses and not a hardcoded one.
  assert.match(runtime, /config\.json/, 'the policy file is read');
  assert.match(runtime, /switch_out_pct/, 'the switch-out line is read');
  assert.match(runtime, /switch_in_pct/, 'the switch-in line is read');
  assert.match(runtime, /tier_policy/, 'the tier rule is read');
});

test('the_standby_is_an_account_the_daemon_would_pick', () => {
  // The rule is the daemon's: the same tier first, and only an account
  // with enough quota left.
  assert.match(runtime, /sameGroup\.find\(qualifies\)/, 'the same group is preferred');
  assert.match(runtime, /otherGroup\.find\(qualifies\)/, 'another group is the fallback');
  assert.match(runtime, /remaining >= policy\.switchInPct/, 'the standby needs quota left');
});

test('a_paid_account_is_recognised_by_its_pool', () => {
  // The pool ids are gemini-* and 3p-*, which say nothing on their own;
  // the label is what names the group.
  assert.match(runtime, /3p-/, 'the third-party pool id is recognised');
  assert.match(runtime, /claude\|gpt/i, 'the label is matched');
});

test('the_route_answers_the_rotation_endpoint', () => {
  const source = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'src', 'routes', 'actions.mjs'),
    'utf8'
  );

  assert.match(source, /\/api\/action\/rotation-state/, 'the endpoint exists');
  assert.match(source, /describeRotation/, 'it goes through the state reader');
});

test('the_dashboard_shows_who_is_serving', () => {
  const app = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'public', 'assets', 'app.js'),
    'utf8'
  );

  assert.match(app, /\/api\/action\/rotation-state/, 'the panel reads the state');
  assert.match(app, /renderRotation/, 'the panel renders it');
  assert.match(app, /rotation_serving/, 'it says who is serving');
  assert.match(app, /rotation_standby/, 'it says who takes over');
  // A move that is already due has to be said in words, not as a number.
  assert.match(app, /rotation_due/, 'a due move is stated');
});

test('a_due_move_is_said_out_loud', () => {
  const notice = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'src', 'data', 'rotation-notice.mjs'),
    'utf8'
  );

  assert.match(notice, /pollRotationState/, 'the state is polled');
  assert.match(notice, /switchedTo/, 'a move is told apart from a state');
  assert.match(notice, /previous\?\.active\?\.email/, 'the move is worked out by comparison');
});

test('a_stuck_keyring_pin_is_detected_and_carried_in_the_state', () => {
  // A sticky unified pin freezes rotation whatever the daemon swaps to, so the
  // state reader has to look for it and pass it through to the panel.
  assert.match(runtime, /agy-keyring\.mjs/, 'the keyring check is imported');
  assert.match(runtime, /checkAgyKeyring/, 'the keyring is checked');
  assert.match(runtime, /keyring\b/, 'the result is returned in the state');
});

test('the_panel_warns_when_a_pin_freezes_rotation', () => {
  const app = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'public', 'assets', 'app.js'),
    'utf8'
  );

  assert.match(app, /keyring\?\.stuck/, 'the panel reads the stuck flag');
  assert.match(app, /rotation_keyring_stuck/, 'it names the frozen state');
  assert.match(app, /keyring\.hint/, 'it shows the one-line remedy');
});

test('the_banner_is_at_the_top_and_the_page_polls_for_it', () => {
  const app = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'public', 'assets', 'app.js'),
    'utf8'
  );

  assert.match(app, /function rotationBanner/, 'the banner exists');
  assert.match(app, /rotationBanner\(\)/, 'it is placed on the page');
  // The banner is a warning, so it wears the warning colours.
  assert.match(app, /verify-panel/, 'the banner uses the warning panel');
  assert.match(app, /badge-warn/, 'the banner uses the warning badge');
  // It is polled, so a move that happens while nobody looks is still seen.
  assert.match(app, /\/api\/action\/rotation-notice/, 'the page polls the notice');
  assert.match(app, /60000\)/, 'the poll is on a timer');
});
