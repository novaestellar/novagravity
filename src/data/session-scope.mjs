import crypto from 'node:crypto';

/**
 * Scopes the upstream session id to the Google account that serves it.
 *
 * Why: every account in the pool used to share one process-wide session id
 * (`-<uuid>`), so two different Google accounts could carry the very same
 * session identifier. That is exactly the kind of link a multi-account pool
 * should not create: a session id is a client-side conversation handle, and
 * one handle showing up under two accounts is a correlation signal for free.
 *
 * What this does not change:
 * - The session id stays stable for one conversation on one account, so
 *   upstream KV caching and thought-signature continuation keep working.
 * - The conversation key stays in the fourth segment, which is where the
 *   router reads it from, so conversation affinity keeps working.
 *
 * The scope is derived, not random: the same account always gets the same
 * scope inside one process, and a different process (different salt) gets a
 * different one. That keeps it a per-process handle instead of a permanent
 * identifier that follows the account around forever.
 */

const SCOPE_PREFIX = 'novagravity-session-v1:';

/** A per-process salt. It is random on every start, by design. */
export function newSessionScopeSalt() {
  return crypto.randomBytes(16).toString('hex');
}

/**
 * Derive a UUID-shaped scope for one account.
 *
 * The digest is turned into a RFC 4122 version 4 shaped string: the version
 * nibble and the variant bits are set explicitly, so the result is a
 * well-formed identifier rather than an arbitrary hex string.
 */
export function accountSessionScope(identity, salt = '') {
  const key = String(identity || '').trim();
  if (!key) return null;

  const hash = crypto
    .createHash('sha256')
    .update(SCOPE_PREFIX)
    .update(String(salt || ''))
    .update(':')
    .update(key)
    .digest();

  const hex = hash.subarray(0, 16).toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16) + hex.slice(17, 20),
    hex.slice(20, 32)
  ].join('-');
}

/**
 * Replace the leading session segment with the account's scope.
 *
 * The session id shape is `<session>:<model>:<project>:<conversationKey>`.
 * Only the first segment is replaced; everything after it is preserved, so
 * the conversation key stays exactly where the router expects it.
 */
export function scopeSessionIdToAccount(sessionId, scope) {
  const value = String(sessionId || '');
  if (!value || !scope) return value;

  const parts = value.split(':');
  if (parts.length < 4) return value;

  parts[0] = `-${scope}`;
  return parts.join(':');
}

/**
 * Replace the project segment of a session id.
 *
 * The project is resolved per account, so the session id has to follow it.
 * The conversation key in the fourth segment is left alone.
 */
export function sessionIdWithProject(sessionId, projectId) {
  const value = String(sessionId || '');
  const project = String(projectId || '').trim();
  if (!value || !project) return value;

  const parts = value.split(':');
  if (parts.length < 4) return value;

  parts[2] = project;
  return parts.join(':');
}
