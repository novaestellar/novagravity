import fs from 'node:fs/promises';
import path from 'node:path';
import { readJsonFile } from './json-io.mjs';

function activityFile() {
  const override = process.env.NOVAGRAVITY_ACTIVITY_FILE;
  return override ? path.resolve(override) : path.resolve('src/data/activity.json');
}

const FILE = activityFile();
const MAX_ENTRIES = 500;
// Upstream error bodies are kept whole (the gateway caps them at 4000 chars) so
// appeal_url and quotaResetTimeStamp survive in the audit log. The dashboard
// only reads the newest 200 entries, and the file is rewritten on every
// request, so a byte ceiling keeps that rewrite bounded. The ceiling is applied
// to the exact bytes that get written, pretty-printing included.
const MAX_ERROR_CHARS = 4_000;
const MAX_FILE_BYTES = 1_048_576;
const MIN_ENTRIES = 20;
let writeQueue = Promise.resolve();

export async function readActivity(limit = 100) {
  try {
    const parsed = await readJsonFile(FILE);
    const entries = Array.isArray(parsed) ? parsed : parsed?.entries || [];
    return entries.slice(-limit).reverse();
  } catch {
    return [];
  }
}

export async function clearActivity() {
  writeQueue = writeQueue.then(async () => {
    await fs.writeFile(FILE, JSON.stringify([], null, 2), 'utf-8');
    return [];
  }).catch(() => []);
  return writeQueue;
}

function serializeActivity(entries) {
  return JSON.stringify(entries, null, 2);
}

/**
 * Keep the log bounded by both entry count and serialized size.
 *
 * Entry count alone stopped being enough once error bodies are kept whole:
 * 500 entries carrying a few 4 KB upstream traces each is multiple megabytes,
 * and this file is read and rewritten on every single request. Dropping the
 * smallest number of oldest entries that brings the payload under the ceiling
 * keeps the rewrite cheap and preserves the newest history.
 *
 * The measurement uses the same pretty-printed form that is written to disk, so
 * the ceiling describes the real file and not a compacted estimate of it.
 */
function trimEntries(entries) {
  const kept = entries.slice(-MAX_ENTRIES);
  let payload = serializeActivity(kept);
  let bytes = Buffer.byteLength(payload, 'utf8');
  while (bytes > MAX_FILE_BYTES && kept.length > MIN_ENTRIES) {
    const avg = bytes / kept.length;
    const drop = Math.min(kept.length - MIN_ENTRIES, Math.max(1, Math.ceil((bytes - MAX_FILE_BYTES) / avg)));
    kept.splice(0, drop);
    payload = serializeActivity(kept);
    bytes = Buffer.byteLength(payload, 'utf8');
  }
  return { entries: kept, payload };
}

export function appendActivity(entry) {
  const record = {
    at: new Date().toISOString(),
    kind: entry.kind || 'chat',
    model: entry.model || null,
    account: entry.account || null,
    ok: Boolean(entry.ok),
    status: entry.status ?? null,
    ms: Number.isFinite(entry.ms) ? entry.ms : null,
    // How long the request budget held the request back. A throttled request
    // has to be visible as one, otherwise it looks like a normal request
    // that happened to be slow.
    ...(Number.isFinite(entry.budgetWaitedMs) && entry.budgetWaitedMs > 0
      ? { budgetWaitedMs: entry.budgetWaitedMs }
      : {}),
    // The moment the request was allowed to go out. The distance between two
    // claim times is the real distance between two upstream requests.
    ...(entry.budgetClaimedAt ? { budgetClaimedAt: entry.budgetClaimedAt } : {}),
    inputTokens: Number.isFinite(entry.inputTokens) ? entry.inputTokens : null,
    outputTokens: Number.isFinite(entry.outputTokens) ? entry.outputTokens : null,
    totalTokens: Number.isFinite(entry.totalTokens) ? entry.totalTokens : null,
    ...(entry.signatures ? { signatures: entry.signatures } : {}),
    ...(entry.upstreamTrace ? { upstreamTrace: entry.upstreamTrace } : {}),
    // The rotation's own record: which account refused, where it moved, and
    // the window the refusal named. Dropped fields made the moves invisible.
    ...(entry.quotaFallback ? { quotaFallback: entry.quotaFallback } : {}),
    error: entry.error ? String(entry.error).slice(0, MAX_ERROR_CHARS) : null
  };

  writeQueue = writeQueue.then(async () => {
    let entries = [];
    try {
      const parsed = await readJsonFile(FILE);
      entries = Array.isArray(parsed) ? parsed : parsed?.entries || [];
    } catch {
      entries = [];
    }
    entries.push(record);
    const trimmed = trimEntries(entries);
    await fs.writeFile(FILE, trimmed.payload, 'utf-8');
    return record;
  }).catch(() => record);

  return writeQueue;
}

/**
 * How many upstream calls an activity entry really produced.
 *
 * One client request is not one upstream request. When the gateway rotates to
 * another account - a 429, a 503, a blocked account - it sends another
 * request, and every rotation is recorded in the entry's upstream trace.
 *
 * This is the number that matters for judging request volume. Counting
 * client requests instead would understate the real cost, sometimes by a
 * factor of seven.
 */
export function countUpstreamCalls(entry) {
  if (!entry || typeof entry !== 'object') return 0;
  const retries = entry.upstreamTrace?.retries;
  const retryCount = Array.isArray(retries) ? retries.length : 0;
  return 1 + retryCount;
}

/**
 * The local day of a timestamp, as YYYY-MM-DD.
 *
 * The dashboard asks for the local day, so the bucket has to be the local
 * day too. Cutting the UTC part off the timestamp names a different day for
 * most of the day west of Greenwich, and the "today" card then reads a
 * bucket nobody wrote to.
 */
function localDayKey(at) {
  const stamp = at ? new Date(at) : null;
  if (!stamp || Number.isNaN(stamp.getTime())) return null;
  return [
    stamp.getFullYear(),
    String(stamp.getMonth() + 1).padStart(2, '0'),
    String(stamp.getDate()).padStart(2, '0')
  ].join('-');
}

export function summarizeActivity(entries) {
  const byModel = new Map();
  const byDay = new Map();
  const byAccount = new Map();
  let ok = 0;
  let fail = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let upstreamCalls = 0;
  let rotatedRequests = 0;

  for (const entry of entries) {
    if (!['chat', '9router-chat', '9router-stream'].includes(entry.kind)) continue;
    if (entry.ok) ok += 1;
    else fail += 1;
    inputTokens += Number(entry.inputTokens) || 0;
    outputTokens += Number(entry.outputTokens) || 0;
    totalTokens += Number(entry.totalTokens) || 0;

    const calls = countUpstreamCalls(entry);
    upstreamCalls += calls;
    if (calls > 1) rotatedRequests += 1;

    const account = typeof entry.account === 'string' ? entry.account.trim() : '';
    if (account) {
      const bucket = byAccount.get(account) || { account, requests: 0, upstreamCalls: 0, failed: 0 };
      bucket.requests += 1;
      bucket.upstreamCalls += calls;
      if (!entry.ok) bucket.failed += 1;
      byAccount.set(account, bucket);
    }

    const model = entry.model || 'unknown';
    byModel.set(model, (byModel.get(model) || 0) + 1);

    // The day bucket follows the local day, not the UTC one.
    //
    // The dashboard's "model checks today" card asks for the local day, and
    // the card read zero while the log held a day's worth of requests: the
    // bucket was cut from the UTC part of the timestamp, so west of Greenwich
    // the two names for the same day did not match.
    const day = localDayKey(entry.at);
    if (day) {
      const bucket = byDay.get(day) || { day, ok: 0, fail: 0 };
      if (entry.ok) bucket.ok += 1;
      else bucket.fail += 1;
      byDay.set(day, bucket);
    }
  }

  const accountRows = [...byAccount.values()].sort((a, b) => b.upstreamCalls - a.upstreamCalls);

  return {
    total: ok + fail,
    ok,
    fail,
    inputTokens,
    outputTokens,
    totalTokens,
    // The real cost of the traffic, in upstream calls, and how many of the
    // client requests needed a rotation to get there.
    upstreamCalls,
    rotatedRequests,
    accountCount: accountRows.length,
    byAccount: accountRows,
    busiestAccount: accountRows[0]?.account || null,
    busiestAccountUpstreamCalls: accountRows[0]?.upstreamCalls || 0,
    byModel: [...byModel.entries()]
      .map(([model, count]) => ({ model, count }))
      .sort((a, b) => b.count - a.count),
    byDay: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day))
  };
}
