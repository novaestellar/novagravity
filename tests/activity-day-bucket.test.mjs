import test from 'node:test';
import assert from 'node:assert/strict';

import { summarizeActivity } from '../src/data/activity.mjs';

// The dashboard's "model checks today" card counted zero while the activity
// log held 196 requests for the same day.
//
// The day bucket was built from the UTC part of the timestamp, and the card
// asked for the local day. West of Greenwich the two differ for most of the
// day, so the card read the wrong bucket and showed nothing.
//
// The bucket has to be the local day, because that is the day the person
// looking at the dashboard means.

test('a_request_is_bucketed_into_the_local_day', () => {
  // 2026-12-09T17:30:00Z is 2026-12-10 00:30 in GMT+7.
  const entry = {
    at: '2026-12-09T17:30:00.000Z',
    kind: 'chat',
    ok: true
  };

  const summary = summarizeActivity([entry]);

  // The local day of the machine running the test is what the bucket must
  // follow. On a machine in GMT+7 this is 2026-12-10.
  const local = new Date(entry.at);
  const expected = [
    local.getFullYear(),
    String(local.getMonth() + 1).padStart(2, '0'),
    String(local.getDate()).padStart(2, '0')
  ].join('-');

  assert.deepEqual(summary.byDay.map((row) => row.day), [expected]);
});

test('the_day_bucket_matches_the_day_the_dashboard_asks_for', () => {
  // The dashboard asks for the local day with the same three parts, so the
  // bucket it reads has to be the one it wrote.
  //
  // The entries are the last 24 hours, not fixed dates: a fixed date covers
  // today only on the day it was written, and this test has to keep meaning
  // something on any date it runs.
  const entries = [];
  const now = Date.now();
  for (let hour = 23; hour >= 0; hour -= 1) {
    entries.push({
      at: new Date(now - hour * 3_600_000).toISOString(),
      kind: 'chat',
      ok: true
    });
  }

  const summary = summarizeActivity(entries);
  const local = new Date();
  const today = [
    local.getFullYear(),
    String(local.getMonth() + 1).padStart(2, '0'),
    String(local.getDate()).padStart(2, '0')
  ].join('-');

  const todayRow = summary.byDay.find((row) => row.day === today);

  assert.ok(todayRow, `there must be a bucket for today (${today})`);
  assert.ok(todayRow.ok > 0, 'the requests made today must land in it');
});

test('the_bucket_key_has_the_shape_the_dashboard_expects', () => {
  const summary = summarizeActivity([{ at: new Date().toISOString(), kind: 'chat', ok: true }]);

  assert.equal(summary.byDay.length, 1);
  assert.match(summary.byDay[0].day, /^\d{4}-\d{2}-\d{2}$/);
});
