import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

// The dashboard was reviewed in a browser, and six real defects came out of
// it. Each one is a thing a person reads wrong, so each one gets a test.
//
// The tests read the markup and the stylesheet, because that is where the
// defect lives. A browser measurement cannot run in the suite, so the rule
// is written as something the markup has to say.

const appJs = await fs.readFile('public/assets/app.js', 'utf8');
const appCss = await fs.readFile('public/assets/app.css', 'utf8');
const antigravity = await fs.readFile('src/data/antigravity.mjs', 'utf8');

// --- 1. the time column wraps every row ---------------------------------

test('the_time_column_does_not_wrap_its_stamp', () => {
  // The stamp is "11:25:04 AM". It broke into two lines in every row, which
  // doubled the height of a two-hundred-row table.
  const cell = appJs.match(/<td class="small nowrap">[^]*?<\/td>/);

  assert.ok(cell, 'the time cell must exist');
  assert.match(cell[0], /nowrap/, 'the time cell must not wrap');
});

// --- 2. the event column breaks a model name in the middle ---------------

test('the_event_column_keeps_a_model_name_in_one_piece', () => {
  // "9router-chat · gemini-4-hydrogen-low" broke after the hyphen.
  const cell = appJs.match(/<td class="nowrap">[^]*?<\/td>/);

  assert.ok(cell, 'the event cell must exist');
  assert.match(cell[0], /nowrap/, 'the event cell must not wrap');
  assert.match(cell[0], /class="tiny nowrap"/, 'the model name must not wrap either');
});

// --- 3. the error note mixes two languages --------------------------------

test('the_error_note_is_in_the_language_of_the_page', () => {
  // The activity page is English, and the note in it read "Google token
  // refresh gagal (400)".
  assert.doesNotMatch(antigravity, /refresh gagal/, 'the note must not be in Indonesian');
  assert.match(antigravity, /token refresh failed/, 'the note must be in English');
});

// --- 4. the slider is a native blue control --------------------------------

test('the_temperature_slider_uses_the_product_colour', () => {
  // The native slider was the only blue element in the app, with a
  // near-white track on a dark card.
  assert.match(appCss, /input\[type='range'\]/, 'the slider must be styled');
  assert.match(appCss, /accent-color:\s*var\(--primary\)/, 'the slider must use the primary token');
});

// --- 5. the callout is split in two ----------------------------------------

test('the_callout_and_its_note_stay_in_one_box', () => {
  // "Reads Google metadata only..." sat outside the bordered box, orphaned
  // in the gap under it.
  //
  // The note has to appear before the notice box closes, otherwise it is a
  // sibling of the box rather than a part of it.
  const box = appJs.match(/<div class="notice-panel-inline">[\s\S]*?<\/div>\s*<\/div>/);

  assert.ok(box, 'the notice box must exist');
  assert.match(box[0], /status_check_note/, 'the note must be inside the box');
});

// --- 6. the two accounts are both called "active" --------------------------

test('the_daemon_account_is_not_called_the_active_account', () => {
  // The account table says "Active Primary" for the vault's account. The swap
  // log said "Active account" for the daemon's account. Two different
  // accounts, two different names.
  const label = appJs.match(/swap_active_label:\s*'([^']*)'/);

  assert.ok(label, 'the swap label must exist');
  assert.doesNotMatch(label[1], /^Active account$/i, 'the daemon account must not claim the plain name');
  assert.match(label[1], /daemon/i, 'the daemon account must say what it is');
});

// --- 7. the button sizes are one size --------------------------------------

test('a_button_in_a_form_row_is_as_tall_as_the_field_it_belongs_to', () => {
  // "Check proxy" was 27px tall next to a 41px input, so it read as a
  // footnote rather than as the control for that field.
  //
  // The rule cannot be the shared .small-btn: every panel toolbar uses it,
  // and a toolbar button has to stay small. The button in a form row gets
  // its own row class.
  assert.match(appCss, /\.form-row/, 'the form row must have its own class');
  assert.match(appCss, /\.form-row \.btn\s*\{[\s\S]{0,200}?\}/, 'the row button must be styled');

  const row = appJs.match(/<div class="form-row">[\s\S]{0,400}?egress_check_proxy[\s\S]{0,200}?<\/div>/);

  assert.ok(row, 'the proxy row must use the form row');
  assert.doesNotMatch(row[0], /small-btn/, 'the row button must not shrink the type');
});

// --- 8. the playground button waits for the consent ------------------------

test('the_playground_button_waits_for_the_consent', () => {
  // The button was a filled violet pill that did nothing when the consent
  // box was empty. It looked ready and was not.
  const button = appJs.match(/<button class="btn" id="pgRun"[^>]*>/);

  assert.ok(button, 'the run button must exist');
  assert.match(button[0], /disabled/, 'the run button must start disabled');
  assert.match(appJs, /id="pgConsent"[^>]*onchange="syncConsentButton\(\)"/, 'the consent must drive the button');
  assert.match(appJs, /function syncConsentButton\(\)/, 'the button must follow the consent');
});

// --- 9. the checkbox is painted, not native --------------------------------

test('the_checkbox_is_painted_in_the_product_colours', () => {
  // It was a native white square - the one bright control on a dark card.
  assert.match(appCss, /input\[type='checkbox'\]/, 'the checkbox must be styled');
  assert.match(appCss, /accent-color|background:\s*var\(--primary\)/, 'the checkbox must use the token');
});

// --- 10. a destructive button wears the danger colour ----------------------

test('a_destructive_button_wears_the_danger_colour', () => {
  // "Clear Activity Logs" and "Remove from 9Router" looked like the
  // ordinary buttons next to them.
  assert.match(appCss, /\.btn\.btn-danger/, 'the danger button must exist');
  assert.match(appCss, /\.btn\.btn-danger\s*\{[\s\S]{0,200}?color:\s*var\(--fail\)/, 'it must use the danger colour');

  assert.match(appJs, /btn-danger[^>]*onclick="handleClearLogs\(\)"/, 'clearing the logs must be a danger button');
});
