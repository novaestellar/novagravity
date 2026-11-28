/**
 * Keeps the outbound User-Agent on the current official Antigravity Hub
 * release.
 *
 * Why this exists: the official plugin resolves its User-Agent from a runtime
 * version constant that it refreshes from the Hub update manifest at
 * startup (`refreshAntigravityVersion()` in the plugin's `plugin/version.js`).
 * novagravity calls the plugin's `getAntigravityUserAgent()` directly, so it
 * inherited the plugin's hardcoded fallback (2.24.0) and never moved, even
 * though the Hub had released newer versions. A stale client version is a
 * free signal: upstream may answer 404/429 for segmented models when the
 * reported version is below the supported floor.
 *
 * The rule is simple and deliberately conservative: a newer version only
 * replaces the current one when it is strictly newer, passes the plugin's own
 * minimum-version check, and a fetch failure never blanks the agent.
 */

const HUB_RELEASES_URL =
  'https://antigravity-hub-auto-updater-974169037036.us-central1.run.app/releases';

const HUB_MANIFEST_URL =
  'https://antigravity-hub-auto-updater-974169037036.us-central1.run.app/manifest/latest-arm64-mac.yml';

const FETCH_TIMEOUT_MS = 5_000;
const MAX_MANIFEST_BYTES = 4_096;
const MAX_RELEASE_BODY_BYTES = 16_384;
const VERSION_REFRESH_INTERVAL_MS = 3 * 60 * 60 * 1000;

const STRICT_VERSION_RE = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;

/**
 * Parse the top-level `version:` value out of an electron-builder manifest.
 *
 * Only an unindented line counts. An indented `version:` belongs to a nested
 * key and must never win, otherwise the manifest would report an old version
 * that happens to appear further down.
 */
export function parseHubManifestVersion(text) {
  const source = String(text || '');
  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('version:')) {
      const value = line.slice('version:'.length).trim();
      const withoutComment = value.split('#')[0].trim();
      const cleaned = withoutComment.replace(/^['"]/, '').replace(/['"]$/, '').trim();
      if (STRICT_VERSION_RE.test(cleaned)) return cleaned;
      return null;
    }
    // A top-level key ends the search: the version must come before it.
    if (line && !line.startsWith('#') && !line.startsWith('-') && !/^\s/.test(rawLine)) {
      const key = line.split(':')[0];
      if (key && key !== 'version') return null;
    }
  }
  return null;
}

/** Compare two strict `major.minor.patch` versions. */
export function compareHubVersions(a, b) {
  const left = String(a).split('.').map(Number);
  const right = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * A version is usable when it is strict and at or above the plugin's own
 * minimum. The plugin owns that constant, so the caller passes the check in
 * rather than this module hardcoding a second copy of the floor.
 */
export function isSupportedHubVersion(version, minimum = null) {
  if (!STRICT_VERSION_RE.test(String(version || ''))) return false;
  if (!minimum) return true;
  return compareHubVersions(version, minimum) >= 0;
}

/**
 * Build the official Hub User-Agent.
 *
 * The changelist segment is only included when the changelist for that exact
 * version is known. A version without a known changelist must not inherit
 * another version's changelist: the pair has to describe one real build.
 */
export function buildHubUserAgent(version, platform = 'os_type=darwin; arch=arm64', changelist = null) {
  const clPart = changelist ? `; cl=${changelist}` : '';
  return `antigravity/hub/${version} (aidev_client; ${platform}${clPart})`;
}

/**
 * Replace only the version segment of an existing Hub User-Agent.
 *
 * The platform segment (`os_type=...; arch=...`) is copied verbatim from the
 * agent that is already in use. Splicing a new version into a known-good
 * agent is safer than assembling a new one from parts: it guarantees the
 * outbound agent differs from the working one only in the version, never in
 * the platform the official client reports.
 *
 * The changelist is version-specific. When the new version has no known
 * changelist the old one is dropped, because a changelist describes one
 * concrete build and must not be carried over to another version.
 */
export function replaceHubVersion(userAgent, version, changelist = null) {
  const current = String(userAgent || '');
  const withoutCl = current.replace(/;\s*cl=[0-9]+/g, '');
  const base = withoutCl.replace(/antigravity\/hub\/\d+\.\d+\.\d+/i, `antigravity/hub/${version}`);
  if (!changelist) return base;
  return base.replace(/\)\s*$/, `; cl=${changelist})`);
}

/**
 * Decide which User-Agent to send.
 *
 * `remoteVersion` wins only when it is strictly newer than the version behind
 * `currentUserAgent`. Anything else - an older release, an unsupported
 * release, a failed fetch - keeps the current agent untouched.
 */
export function resolveHubUserAgent({
  currentUserAgent = '',
  remoteVersion = null,
  changelists = {},
  isSupported = () => true
} = {}) {
  const current = String(currentUserAgent || '');
  const keep = { userAgent: current, version: null, source: 'current' };

  if (!remoteVersion || !isSupported(remoteVersion)) return keep;

  const currentVersion = extractHubVersion(current);
  if (currentVersion && compareHubVersions(remoteVersion, currentVersion) <= 0) return keep;

  const changelist = changelists && typeof changelists === 'object'
    ? changelists[remoteVersion] || null
    : null;

  return {
    userAgent: replaceHubVersion(current, remoteVersion, changelist),
    version: remoteVersion,
    source: 'remote'
  };
}

/** Pull the version out of a Hub User-Agent string. */
export function extractHubVersion(userAgent) {
  const match = /antigravity\/hub\/(\d+\.\d+\.\d+)/i.exec(String(userAgent || ''));
  return match ? match[1] : null;
}

async function readBoundedText(response, maxBytes) {
  const reader = response.body?.getReader?.();
  if (!reader) {
    const text = await response.text();
    return text.length > maxBytes ? text.slice(0, maxBytes) : text;
  }
  const decoder = new TextDecoder();
  let received = 0;
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    text += decoder.decode(value, { stream: true });
    if (received >= maxBytes) {
      await reader.cancel().catch(() => undefined);
      break;
    }
  }
  text += decoder.decode();
  return text.length > maxBytes ? text.slice(0, maxBytes) : text;
}

/** Fetch the newest Hub release. `/releases` is the authoritative list. */
export async function fetchRemoteHubVersion({ fetchImpl = fetch } = {}) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetchImpl(HUB_RELEASES_URL, {
        method: 'GET',
        headers: { 'User-Agent': 'electron-builder', 'Cache-Control': 'no-cache' },
        signal: controller.signal
      });
      if (!response.ok) return null;
      const text = await readBoundedText(response, MAX_RELEASE_BODY_BYTES);
      const releases = JSON.parse(text);
      if (!Array.isArray(releases)) return null;
      for (const entry of releases) {
        const version = entry?.version;
        if (STRICT_VERSION_RE.test(String(version || ''))) return version;
      }
      return null;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

/** Fetch the version out of the update manifest. Used when `/releases` fails. */
export async function fetchManifestHubVersion({ fetchImpl = fetch } = {}) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetchImpl(HUB_MANIFEST_URL, {
        method: 'GET',
        headers: { 'User-Agent': 'electron-builder', 'Cache-Control': 'no-cache' },
        signal: controller.signal
      });
      if (!response.ok) return null;
      const text = await readBoundedText(response, MAX_MANIFEST_BYTES);
      return parseHubManifestVersion(text);
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

/**
 * The live User-Agent holder.
 *
 * `current()` is what the request path sends. It starts at the plugin's
 * resolved value and is upgraded in place once a newer release is confirmed.
 */
export class HubUserAgent {
  constructor({ currentUserAgent = '', changelists = {}, platform, isSupported, fetchImpl } = {}) {
    this.currentUserAgent = currentUserAgent;
    this.changelists = changelists || {};
    this.platform = platform || { os: 'windows', arch: 'amd64' };
    this.isSupported = isSupported || (() => true);
    this.fetchImpl = fetchImpl;
    this.state = { userAgent: currentUserAgent, version: extractHubVersion(currentUserAgent), source: 'current' };
    this.lastCheckAt = 0;
    this.inFlight = null;
  }

  /** The User-Agent to send right now. */
  current() {
    return this.state.userAgent;
  }

  /** A short description for the dashboard. */
  describe() {
    return {
      userAgent: this.state.userAgent,
      version: this.state.version,
      source: this.state.source,
      lastCheckAt: this.lastCheckAt || null
    };
  }

  /**
   * Look for a newer release. Never throws and never blanks the agent: a
   * failed fetch keeps the current value.
   */
  async refresh({ force = false } = {}) {
    if (this.inFlight) return this.inFlight;
    const now = Date.now();
    if (!force && this.lastCheckAt && now - this.lastCheckAt < VERSION_REFRESH_INTERVAL_MS) {
      return this.state;
    }

    this.inFlight = (async () => {
      let remoteVersion = await fetchRemoteHubVersion({ fetchImpl: this.fetchImpl });
      if (!remoteVersion) {
        remoteVersion = await fetchManifestHubVersion({ fetchImpl: this.fetchImpl });
      }
      this.lastCheckAt = Date.now();
      if (!remoteVersion) return this.state;

      const resolved = resolveHubUserAgent({
        currentUserAgent: this.state.userAgent,
        remoteVersion,
        changelists: this.changelists,
        isSupported: this.isSupported
      });
      this.state = { userAgent: resolved.userAgent, version: resolved.version, source: resolved.source };
      return this.state;
    })().finally(() => {
      this.inFlight = null;
    });

    return this.inFlight;
  }

  /**
   * Make sure the lookup has happened at least once.
   *
   * The first request a process makes has to trigger the lookup itself. If the
   * lookup only ran from a boot timer, any process that started later - a
   * script, a test, a second worker - would keep reporting the plugin's
   * fallback version for its whole lifetime.
   *
   * Never rejects: the request path must not depend on the network.
   */
  async ensure() {
    if (this.lastCheckAt) return this.state;
    try {
      return await this.refresh();
    } catch {
      // A failed lookup is recorded, so this is not retried on every request.
      this.lastCheckAt = Date.now();
      return this.state;
    }
  }
}
