import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCatalog,
  buildQuotaGroups,
  collectNotices,
  extractVerificationUrl,
  classifyFamily
} from '../src/data/antigravity.mjs';

const payload = {
  models: {
    'gemini-3.8-flash-high': {
      displayName: 'Gemini 3.8 Flash (High)',
      maxTokens: 1048576,
      maxOutputTokens: 65536,
      quotaInfo: { remainingFraction: 1, resetTime: '2026-11-09T06:38:26Z' }
    },
    'claude-opus-4-6-thinking': {
      displayName: 'Claude Opus 4.6 (Thinking)',
      maxTokens: 250000,
      maxOutputTokens: 64000,
      quotaInfo: { remainingFraction: 0.4, resetTime: '2026-11-09T05:00:00Z' },
      tagTitle: 'Notice',
      tagDescription: 'Third-party model access ends on November 18, 2026.'
    },
    'gemini-2.5-pro': {
      displayName: 'Gemini 2.5 Pro',
      maxTokens: 1048576,
      maxOutputTokens: 65535,
      quotaInfo: { remainingFraction: 0.9, resetTime: '2026-11-09T07:00:00Z' }
    },
    'gemini-4-argon-disabled': {
      displayName: 'Gemini 4 Argon',
      disabled: true
    },
    chat_23310: { displayName: 'chat_23310' },
    tab_flash_lite_preview: { displayName: 'tab_flash_lite_preview' },
    'gemini-3.8-flash-tiered': { displayName: 'tiered', quotaInfo: { remainingFraction: 1 } }
  },
  agentModelSorts: [{ groups: [{ modelIds: ['gemini-3.8-flash-high', 'claude-opus-4-6-thinking'] }] }]
};

test('buildCatalog_drops_internal_gateway_ids', () => {
  const catalog = buildCatalog(payload);
  const ids = catalog.map((m) => m.id);
  assert.equal(ids.includes('chat_23310'), false);
  assert.equal(ids.includes('tab_flash_lite_preview'), false);
  assert.equal(ids.includes('gemini-3.8-flash-tiered'), false);
  assert.equal(ids.length, 4);
});

test('buildCatalog_maps_quota_family_and_notice', () => {
  const catalog = buildCatalog(payload);
  const claude = catalog.find((m) => m.id === 'claude-opus-4-6-thinking');
  assert.equal(claude.family, 'claude');
  assert.equal(claude.quotaPercent, 40);
  assert.equal(claude.resetTime, '2026-11-09T05:00:00Z');
  assert.ok(claude.notice.includes('November 18, 2026'));

  const pro = catalog.find((m) => m.id === 'gemini-2.5-pro');
  assert.equal(pro.family, 'gemini-pro');
  assert.equal(classifyFamily('gemini-3.8-flash-low'), 'gemini-flash');
});

test('buildQuotaGroups_uses_lowest_remaining_per_family', () => {
  const groups = buildQuotaGroups(buildCatalog(payload));
  const claude = groups.find((g) => g.family === 'claude');
  assert.equal(claude.modelCount, 1);
  assert.equal(claude.remainingFraction, 0.4);

  const flash = groups.find((g) => g.family === 'gemini-flash');
  assert.equal(flash.remainingFraction, 1);

  const pro = groups.find((g) => g.family === 'gemini-pro');
  assert.equal(pro.remainingFraction, 0.9);

  // disabled models never create a quota window
  assert.equal(groups.some((g) => g.family === 'other'), false);
});

test('collectNotices_deduplicates_policy_text', () => {
  const notices = collectNotices(buildCatalog(payload));
  assert.equal(notices.length, 1);
  assert.deepEqual(notices[0].models, ['claude-opus-4-6-thinking']);
});

test('extractVerificationUrl_reads_metadata_and_help_links', () => {
  const fromMetadata = extractVerificationUrl({
    error: {
      details: [{ metadata: { validation_url: 'https://accounts.google.com/v3/signin/continue?x=1' } }]
    }
  });
  assert.equal(fromMetadata, 'https://accounts.google.com/v3/signin/continue?x=1');

  const fromLinks = extractVerificationUrl({
    error: { details: [{ links: [{ url: 'https://support.google.com/a' }, { url: 'https://accounts.google.com/x' }] }] }
  });
  assert.equal(fromLinks, 'https://accounts.google.com/x');

  assert.equal(extractVerificationUrl({ error: { details: [] } }), null);
  assert.equal(extractVerificationUrl(null), null);
});
