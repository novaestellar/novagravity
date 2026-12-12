/**
 * Saying out loud that a move is due.
 *
 * The panel shows the distance to the switch line. That is only useful if
 * it is looked at, and a quota running out is not something the owner
 * watches a page for. So the state is polled, and when the daemon is due
 * to move, the panel says so at the top rather than only inside a block
 * that may be below the fold.
 *
 * The poll is deliberately narrow: one endpoint, one number, and it stops
 * when the page is not looking at the accounts page.
 */

import { describeRotation } from './rotation-state.mjs';

/**
 * How often the rotation state is checked.
 *
 * The daemon moves at a turn boundary, so a move is never more urgent
 * than the turn that is running. A minute is often enough to see it and
 * slow enough not to matter.
 */
const POLL_MS = 60_000;

/**
 * The last state the poll saw.
 *
 * It is kept so the panel can tell the difference between "the move is
 * due" and "the move just happened". A move that is due is a warning; a
 * move that happened is news.
 */
let last = null;

/**
 * The state to show, and whether it changed since the last look.
 */
export function rotationNotice() {
  if (!last) return null;

  const now = last;

  return {
    ok: now.ok !== false,
    // The daemon is below the line and should move.
    switchDue: now.switchDue === true,
    // The account it moved to, when it moved since the last look.
    switchedTo: now.switchedTo || null,
    active: now.active?.email || null,
    activeRemainingPct: now.active?.remainingPct ?? null,
    standby: now.standby?.email || null,
    standbyRemainingPct: now.standby?.remainingPct ?? null,
    switchAtPct: now.switchAtPct ?? null,
    gapToSwitchPct: now.gapToSwitchPct ?? null,
    checkedAt: now.checkedAt || null
  };
}

/**
 * Check the rotation state and remember what it said.
 *
 * The account the daemon moved to is worked out by comparing the active
 * account with the one from the last check. That is the only way to tell
 * a move from a state that was already like that.
 */
export async function pollRotationState() {
  const previous = last;
  const state = await describeRotation().catch(() => null);

  if (!state || state.ok === false) {
    last = null;
    return rotationNotice();
  }

  const active = state.active?.email || null;
  const movedTo = previous?.active?.email && active && previous.active.email !== active
    ? active
    : null;

  last = {
    ok: true,
    active: state.active,
    standby: state.standby,
    switchAtPct: state.switchAtPct,
    gapToSwitchPct: state.gapToSwitchPct,
    switchDue: state.switchDue,
    switchedTo: movedTo,
    checkedAt: new Date().toISOString()
  };

  return rotationNotice();
}
