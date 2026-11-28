import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseHubManifestVersion,
  isSupportedHubVersion,
  buildHubUserAgent,
  replaceHubVersion,
  resolveHubUserAgent,
  HubUserAgent
} from '../src/data/hub-version.mjs';

test('parses the version out of an electron-builder manifest', () => {
  const manifest = [
    'version: 2.36.0',
    'files:',
    '  - url: https://storage.googleapis.com/antigravity-public/antigravity-hub/2.36.0-5596661662220288/darwin-arm/Antigravity.zip',
    '    sha512: abc==',
    'path: Antigravity.zip',
    'version: 2.35.2'
  ].join('\n');

  // Only the first top-level `version:` line counts. An indented one belongs
  // to another YAML key and must not win.
  assert.equal(parseHubManifestVersion(manifest), '2.36.0');
});

test('rejects a manifest without a usable version', () => {
  assert.equal(parseHubManifestVersion('files:\n  - url: x\n'), null);
  assert.equal(parseHubManifestVersion('version: 2.36\n'), null);
  assert.equal(parseHubManifestVersion('version: 2.36.0-rc1\n'), null);
  assert.equal(parseHubManifestVersion(''), null);
});

test('accepts a strict version at or above the plugin minimum', () => {
  // The floor belongs to the official plugin, so it is passed in rather than
  // copied into this module. 2.23.0 is the plugin's own minimum today.
  const minimum = '2.23.0';
  assert.equal(isSupportedHubVersion('2.36.0', minimum), true);
  assert.equal(isSupportedHubVersion('2.24.0', minimum), true);
  assert.equal(isSupportedHubVersion('2.23.0', minimum), true);
  assert.equal(isSupportedHubVersion('2.22.0', minimum), false);
  assert.equal(isSupportedHubVersion('nope', minimum), false);
});

test('builds the Hub user agent in the official shape', () => {
  assert.equal(
    buildHubUserAgent('2.36.0', 'os_type=darwin; arch=arm64'),
    'antigravity/hub/2.36.0 (aidev_client; os_type=darwin; arch=arm64)'
  );
});

test('the official shape keeps the changelist segment when one is known', () => {
  assert.equal(
    buildHubUserAgent('2.24.0', 'os_type=darwin; arch=arm64', '1000335682'),
    'antigravity/hub/2.24.0 (aidev_client; os_type=darwin; arch=arm64; cl=1000335682)'
  );
});

test('a new version splices into the working agent and keeps its platform', () => {
  const current = 'antigravity/hub/2.24.0 (aidev_client; os_type=darwin; arch=arm64; cl=1000335682)';

  assert.equal(
    replaceHubVersion(current, '2.36.0'),
    'antigravity/hub/2.36.0 (aidev_client; os_type=darwin; arch=arm64)'
  );
});

test('a changelist never survives into a different version', () => {
  const current = 'antigravity/hub/2.24.0 (aidev_client; os_type=darwin; arch=arm64; cl=1000335682)';

  // The changelist describes one concrete build. Carrying 2.24.0's over to
  // 2.36.0 would describe a build that never existed.
  assert.ok(!replaceHubVersion(current, '2.36.0').includes('cl='));
  assert.ok(
    replaceHubVersion(current, '2.36.0', '5596661662220288')
      .includes('cl=5596661662220288')
  );
});

test('a remote version replaces the stale one and a fetch failure keeps it', () => {
  const fallback = 'antigravity/hub/2.24.0 (aidev_client; os_type=darwin; arch=arm64; cl=1000335682)';

  const resolved = resolveHubUserAgent({
    currentUserAgent: fallback,
    remoteVersion: '2.36.0',
    changelists: {},
    isSupported: () => true
  });

  assert.equal(resolved.userAgent, 'antigravity/hub/2.36.0 (aidev_client; os_type=darwin; arch=arm64)');
  assert.equal(resolved.source, 'remote');
});

test('a failed fetch keeps the current user agent instead of blanking it', () => {
  const current = 'antigravity/hub/2.24.0 (aidev_client; os_type=darwin; arch=arm64; cl=1000335682)';

  const resolved = resolveHubUserAgent({
    currentUserAgent: current,
    remoteVersion: null,
    changelists: {},
    isSupported: () => true
  });

  assert.equal(resolved.userAgent, current);
  assert.equal(resolved.source, 'current');
});

test('an unsupported remote version is ignored rather than sent', () => {
  const current = 'antigravity/hub/2.24.0 (aidev_client; os_type=darwin; arch=arm64; cl=1000335682)';

  const resolved = resolveHubUserAgent({
    currentUserAgent: current,
    remoteVersion: '1.5.0',
    changelists: {},
    isSupported: () => false
  });

  assert.equal(resolved.userAgent, current);
  assert.equal(resolved.source, 'current');
});

test('an older remote version never replaces a newer current one', () => {
  const current = 'antigravity/hub/2.36.0 (aidev_client; os_type=darwin; arch=arm64)';

  const resolved = resolveHubUserAgent({
    currentUserAgent: current,
    remoteVersion: '2.24.0',
    changelists: {},
    isSupported: () => true
  });

  assert.equal(resolved.userAgent, current);
  assert.equal(resolved.source, 'current');
});

test('a version without a known changelist does not invent one', () => {
  const resolved = resolveHubUserAgent({
    currentUserAgent: 'antigravity/hub/2.24.0 (aidev_client; os_type=darwin; arch=arm64; cl=1000335682)',
    remoteVersion: '2.36.0',
    changelists: { '2.24.0': '1000335682' },
    isSupported: () => true
  });

  assert.equal(
    resolved.userAgent,
    'antigravity/hub/2.36.0 (aidev_client; os_type=darwin; arch=arm64)'
  );
  assert.ok(!resolved.userAgent.includes('cl='));
});

test('the holder upgrades itself when the remote release is newer', async () => {
  const holder = new HubUserAgent({
    currentUserAgent: 'antigravity/hub/2.24.0 (aidev_client; os_type=darwin; arch=arm64; cl=1000335682)',
    changelists: {},
    isSupported: () => true,
    fetchImpl: async (url) => {
      if (String(url).includes('/releases')) {
        return new Response(JSON.stringify([{ version: '2.36.0', execution_id: '1' }]), { status: 200 });
      }
      return new Response('files:\n', { status: 404 });
    }
  });

  const state = await holder.refresh({ force: true });
  assert.equal(state.version, '2.36.0');
  assert.equal(holder.current(), 'antigravity/hub/2.36.0 (aidev_client; os_type=darwin; arch=arm64)');
});

test('the holder falls back to the manifest when the release list fails', async () => {
  const holder = new HubUserAgent({
    currentUserAgent: 'antigravity/hub/2.24.0 (aidev_client; os_type=darwin; arch=arm64)',
    changelists: {},
    isSupported: () => true,
    fetchImpl: async (url) => {
      if (String(url).includes('/releases')) return new Response('nope', { status: 500 });
      return new Response('version: 2.35.2\nfiles:\n', { status: 200 });
    }
  });

  const state = await holder.refresh({ force: true });
  assert.equal(state.version, '2.35.2');
});

test('a failing lookup keeps the current agent and never throws', async () => {
  const current = 'antigravity/hub/2.24.0 (aidev_client; os_type=darwin; arch=arm64; cl=1000335682)';
  const holder = new HubUserAgent({
    currentUserAgent: current,
    changelists: {},
    isSupported: () => true,
    fetchImpl: async () => { throw new Error('network down'); }
  });

  const state = await holder.refresh({ force: true });
  assert.equal(state.userAgent, current);
  assert.equal(holder.current(), current);
});

test('a refresh is throttled so it does not run on every request', async () => {
  let calls = 0;
  const holder = new HubUserAgent({
    currentUserAgent: 'antigravity/hub/2.24.0 (aidev_client; os_type=darwin; arch=arm64)',
    changelists: {},
    isSupported: () => true,
    fetchImpl: async () => {
      calls += 1;
      return new Response(JSON.stringify([{ version: '2.36.0' }]), { status: 200 });
    }
  });

  await holder.refresh();
  await holder.refresh();
  await holder.refresh();
  assert.equal(calls, 1, 'the second and third refresh must not hit the network');
});

test('ensure performs the first lookup once, so a fresh process is not stuck on the stale agent', async () => {
  let calls = 0;
  const holder = new HubUserAgent({
    currentUserAgent: 'antigravity/hub/2.24.0 (aidev_client; os_type=darwin; arch=arm64)',
    changelists: {},
    isSupported: () => true,
    fetchImpl: async () => {
      calls += 1;
      return new Response(JSON.stringify([{ version: '2.36.0' }]), { status: 200 });
    }
  });

  // Before any lookup the holder still reports the plugin's fallback.
  assert.equal(holder.current(), 'antigravity/hub/2.24.0 (aidev_client; os_type=darwin; arch=arm64)');

  await holder.ensure();
  assert.equal(holder.current(), 'antigravity/hub/2.36.0 (aidev_client; os_type=darwin; arch=arm64)');

  await holder.ensure();
  await holder.ensure();
  assert.equal(calls, 1, 'ensure must not repeat the lookup');
});

test('ensure swallows a failing lookup instead of rejecting', async () => {
  const current = 'antigravity/hub/2.24.0 (aidev_client; os_type=darwin; arch=arm64)';
  const holder = new HubUserAgent({
    currentUserAgent: current,
    changelists: {},
    isSupported: () => true,
    fetchImpl: async () => { throw new Error('network down'); }
  });

  await holder.ensure();
  assert.equal(holder.current(), current);
});
