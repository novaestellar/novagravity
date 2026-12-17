/**
 * Where the agent has read up to in a conversation.
 *
 * The agent keeps its own memory of a conversation: its session is pooled and
 * resumed, so turn N already knows turns 1..N-1. The caller, though, sends
 * the whole conversation again on every turn. Forwarding all of it would show
 * the conversation twice - once as the agent's memory, once as text - and the
 * prompt would grow by the whole history every turn until it is cut off.
 *
 * So only the messages after the last one sent are forwarded. The cursor
 * records how many messages were sent and a fingerprint of the last one.
 *
 * When the caller rewrites its history (a compaction, an edit, a different
 * session with the same key), the fingerprint no longer matches. The caller
 * then starts a fresh agent session and sends the whole conversation once.
 */

import crypto from 'node:crypto';

/**
 * A short fingerprint of one message.
 */
export function messageFingerprint(message) {
  return crypto
    .createHash('sha1')
    .update(JSON.stringify(message ?? null))
    .digest('hex')
    .slice(0, 16);
}

/**
 * A short fingerprint of a block of text, such as the system prompt.
 */
export function textFingerprint(text) {
  return crypto
    .createHash('sha1')
    .update(String(text ?? ''))
    .digest('hex')
    .slice(0, 16);
}

/**
 * Whether the conversation still starts with what was sent before.
 *
 * The last sent message is the check: an append-only conversation keeps it at
 * the same place, and a rewritten one cannot.
 */
export function cursorIsValid(contents, cursor) {
  const seen = Number(cursor?.seen) || 0;
  if (seen <= 0) return false;

  const list = Array.isArray(contents) ? contents : [];
  if (list.length < seen) return false;

  // Nothing new: the caller sent the same conversation again (a retry of a
  // request that already reached the agent). There is no delta to send, and
  // an empty prompt is an error - so it is treated as a fresh start.
  if (list.length === seen) return false;

  return messageFingerprint(list[seen - 1]) === cursor?.lastHash;
}

/**
 * The messages the agent has not seen yet.
 *
 * An invalid cursor sends the whole conversation: a fresh session has no
 * memory, so it needs all of it.
 */
export function deltaContents(contents, cursor) {
  const list = Array.isArray(contents) ? contents : [];
  if (!cursorIsValid(list, cursor)) return list;
  return list.slice(Number(cursor.seen));
}

/**
 * The cursor to store after a turn was delivered.
 */
export function nextCursor(contents, { systemPrompt = null } = {}) {
  const list = Array.isArray(contents) ? contents : [];
  if (!list.length) return null;
  return {
    seen: list.length,
    lastHash: messageFingerprint(list[list.length - 1]),
    sysHash: textFingerprint(systemPrompt)
  };
}
