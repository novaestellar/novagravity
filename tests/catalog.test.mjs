import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCatalog,
  buildQuotaGroups,
  collectNotices,
  mergeRateLimitBuckets,
  extractVerificationUrl,
  classifyFamily,
  parseWeeklyQuotaSummary
} from '../src/data/antigravity.mjs';

const payload = {
  models: {
    'gemini-3.8-flash-high': {
      displayName: 'Gemini 3.8 Flash (High)',
      maxTokens: 1048576,
      maxOutputTokens: 65536,
      quotaInfo: { remainingFraction: 1, resetTime: '2026-11-09T06:38:26Z' }
    },
    'gemini-3.8-flash-medium': {
      displayName: 'Gemini 3.8 Flash (Medium)',
      quotaInfo: { remainingFraction: 1 }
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

test('parseWeeklyQuotaSummary_extracts_live_Gemini_and_third_party_weekly_buckets', () => {
  const data = {
    groups: [
      {
        displayName: 'Gemini Models',
        buckets: [
          { bucketId: 'gemini-weekly', displayName: 'Weekly Limit Remaining', window: 'weekly', resetTime: '2026-11-28T09:17:12Z', remainingFraction: 0.75 },
          { bucketId: 'gemini-5h', displayName: 'Five Hour Limit Remaining', window: '5h', resetTime: '2026-11-21T19:17:12Z', remainingFraction: 0.5 }
        ]
      },
      {
        displayName: 'Claude and GPT models',
        buckets: [
          { bucketId: '3p-weekly', displayName: 'Weekly Limit Remaining', window: 'weekly', resetTime: '2026-11-28T05:27:47Z', remainingFraction: 0.9 },
          { bucketId: '3p-5h', displayName: 'Five Hour Limit Remaining', window: '5h', resetTime: '2026-11-21T19:39:48Z', remainingFraction: 0.8 }
        ]
      }
    ]
  };
  const result = parseWeeklyQuotaSummary(data);
  assert.deepEqual(result.gemini_weekly, { remainingFraction: 0.75, resetTime: '2026-11-28T09:17:12.000Z', displayName: 'Gemini Models' });
  assert.deepEqual(result.third_party_weekly, { remainingFraction: 0.9, resetTime: '2026-11-28T05:27:47.000Z', displayName: 'Claude and GPT models' });
  assert.equal(result.gemini_5h, undefined, 'per-model five-hour data is already provided by the existing catalog path');
});

test('parseWeeklyQuotaSummary_accepts_nested_shapes_and_skips_disabled_or_unknown_buckets', () => {
  assert.deepEqual(parseWeeklyQuotaSummary({ quotaSummary: { groups: [
    { displayName: 'Gemini Models', buckets: [
      { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.4, resetTime: 1_800_000_000 },
      { bucketId: 'disabled', window: 'weekly', remainingFraction: 0.3, disabled: true },
      { bucketId: 'unknown', window: 'monthly', remainingFraction: 0.2 }
    ] }
  ] } }), {
    gemini_weekly: { remainingFraction: 0.4, resetTime: new Date(1_800_000_000_000).toISOString(), displayName: 'Gemini Models' }
  });
});

test('parseWeeklyQuotaSummary_unknown_or_malformed_payload_fails_closed', () => {
  assert.deepEqual(parseWeeklyQuotaSummary(null), {});
  assert.deepEqual(parseWeeklyQuotaSummary({}), {});
  assert.deepEqual(parseWeeklyQuotaSummary({ groups: 'not-an-array' }), {});
  assert.deepEqual(parseWeeklyQuotaSummary({ groups: [{ displayName: 'Unmapped family', buckets: [{ window: 'weekly', remainingFraction: 0.5 }] }] }), {});
});

test('buildCatalog_drops_internal_gateway_ids', () => {
  const catalog = buildCatalog(payload);
  const ids = catalog.map((m) => m.id);
  assert.equal(ids.includes('chat_23310'), false);
  assert.equal(ids.includes('tab_flash_lite_preview'), false);
  assert.equal(ids.includes('gemini-3.8-flash-tiered'), false);
  assert.equal(ids.length, 5);
});

test('buildCatalog_preserves_hydrogen_neon_disabled_and_selectability_as_separate_flags', () => {
  const payloadWithFlags = {
    models: {
      'gemini-4-hydrogen-sonar': { displayName: 'Hydrogen Sonar', disabled: false },
      'gemini-4-hydrogen-disabled': { displayName: 'Gemini 4 Hydrogen', disabled: true, tagTitle: 'Unavailable', tagDescription: 'Plan required' },
      'gemini-4-neon-disabled': { displayName: 'Gemini 4 Neon', disabled: true, tagTitle: 'Unavailable', tagDescription: 'Plan required' },
      'gemini-selectable-false': { displayName: 'Listed but not selectable', disabled: false }
    },
    agentModelSorts: [{ groups: [{ modelIds: ['gemini-4-hydrogen-sonar'] }] }]
  };
  const catalog = buildCatalog(payloadWithFlags);
  const sonar = catalog.find((m) => m.id === 'gemini-4-hydrogen-sonar');
  const hydrogen = catalog.find((m) => m.id === 'gemini-4-hydrogen-disabled');
  const neon = catalog.find((m) => m.id === 'gemini-4-neon-disabled');
  const notSelectable = catalog.find((m) => m.id === 'gemini-selectable-false');
  assert.equal(sonar.disabled, false);
  assert.equal(sonar.selectable, true);
  assert.equal(hydrogen.disabled, true);
  assert.equal(hydrogen.selectable, false);
  assert.equal(hydrogen.notice, 'Plan required');
  assert.equal(neon.disabled, true);
  assert.equal(neon.selectable, false);
  assert.equal(notSelectable.disabled, false);
  assert.equal(notSelectable.selectable, false);
});

test('buildCatalog_maps_quota_family_and_notice', () => {
  const catalog = buildCatalog(payload);
  const claude = catalog.find((m) => m.id === 'claude-opus-4-6-thinking');
  assert.equal(claude.family, 'claude');
  assert.equal(claude.displayName, 'Claude Opus 4.6 (Thinking)');
  assert.equal(claude.quotaPercent, 40);
  assert.equal(claude.resetTime, '2026-11-09T05:00:00Z');
  assert.ok(claude.notice.includes('November 18, 2026'));

  const pro = catalog.find((m) => m.id === 'gemini-2.5-pro');
  assert.equal(pro.family, 'gemini-pro');
  assert.equal(classifyFamily('gemini-3.8-flash-low'), 'gemini-flash');
});

test('buildQuotaGroups_keeps_per_model_buckets_and_one_shared_claude_bucket', () => {
  const catalog = buildCatalog(payload);
  const groups = buildQuotaGroups(catalog);
  const claude = groups.find((g) => g.family === 'claude');
  assert.equal(claude.modelCount, 1);
  assert.equal(claude.remainingFraction, 0.4);

  const gemini = groups.filter((g) => g.family === 'gemini-flash');
  assert.ok(gemini.length >= 2);
  assert.ok(gemini.every((g) => g.modelId));

  const pro = groups.find((g) => g.modelId === 'gemini-2.5-pro');
  assert.equal(pro.remainingFraction, 0.9);

  // disabled models never create a quota window
  assert.equal(groups.some((g) => g.modelId === 'gemini-4-argon-disabled'), false);
});

test('mergeRateLimitBuckets_overrides_live_gemini_quota', () => {
  const models = buildCatalog(payload);
  const merged = mergeRateLimitBuckets(models, [{
    modelId: 'gemini-3.8-flash-high',
    remainingFraction: 0.73,
    resetTime: '2026-11-09T06:00:00Z'
  }]);
  const target = merged.find((m) => m.id === 'gemini-3.8-flash-high');
  assert.equal(target.quotaPercent, 73);
  assert.equal(target.resetTime, '2026-11-09T06:00:00Z');
});

test('catalog_uses_googles_display_name_verbatim_and_never_invents_a_version', () => {
  const claude = buildCatalog(payload).find((m) => m.id === 'claude-opus-4-6-thinking');
  // Live catalog returns "Claude Opus 4.6 (Thinking)". Inventing "5.5" showed a
  // model name Google never serves, so the API display name is authoritative.
  assert.equal(claude.displayName, 'Claude Opus 4.6 (Thinking)');
  assert.equal(claude.id, 'claude-opus-4-6-thinking');
  assert.ok(claude.notice.includes('November 18, 2026'));
});

test('catalog_keeps_google_display_name_and_disambiguates_duplicate_names_with_real_id', () => {
  const catalog = buildCatalog({
    models: {
      'gemini-3.5-flash-lite': { displayName: 'Gemini 3.5 Flash Lite' },
      'gemini-2.5-flash-lite': { displayName: 'Gemini 3.5 Flash Lite' },
      'gemini-3.8-flash-low': { displayName: 'Gemini 3.8 Flash (Low)' }
    }
  });
  const lite = catalog.filter((m) => m.displayName.startsWith('Gemini 3.5 Flash Lite'));
  assert.equal(lite.length, 2);
  assert.deepEqual(lite.map((m) => m.displayName).sort(), [
    'Gemini 3.5 Flash Lite · gemini-2.5-flash-lite',
    'Gemini 3.5 Flash Lite · gemini-3.5-flash-lite'
  ]);
  const low = catalog.find((m) => m.id === 'gemini-3.8-flash-low');
  assert.equal(low.displayName, 'Gemini 3.8 Flash (Low)', 'a unique name must stay untouched');
});

test('catalog_derives_a_readable_name_when_google_sends_none', () => {
  const sonar = buildCatalog({ models: { 'gemini-4-hydrogen-sonar': {} } })
    .find((m) => m.id === 'gemini-4-hydrogen-sonar');
  assert.equal(sonar.displayName, 'Gemini 4 Hydrogen Sonar');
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
