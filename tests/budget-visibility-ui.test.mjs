import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const appJs = await fs.readFile('public/assets/app.js', 'utf8');

function extract(fnName) {
  const start = appJs.indexOf(`function ${fnName}()`);
  const end = appJs.indexOf('\nfunction ', start + 10);
  const source = appJs.slice(start, end);
  return source.replace(`function ${fnName}()`, `globalThis.${fnName} = function ${fnName}()`);
}

// The playground is paced now. A user who clicks twice in a row sees the
// second request wait, and without a note that looks like a random stall
// rather than the guard doing its job.
test('the playground explains that requests are paced', () => {
  const renderer = extract('renderPlayground');
  const TEXT = {
    playground_title: 'Model Check', quota_warning: 'Quota notice.', target_model: 'model',
    prompt: 'prompt', consent: 'consent', send_test: 'send', refresh_models: 'refresh',
    result_placeholder: 'result', chat_empty: 'empty', chat_clear: 'clear',
    playground_pacing_note: 'PACING_NOTE'
  };

  const context = {
    state: { status: { models: [] }, settings: { defaultModel: '' } },
    document: { documentElement: { getAttribute: () => 'en' }, getElementById: () => null },
    Date,
    Number,
    escapeHtml: (value) => String(value ?? '').replace(/[&<>"']/g, ''),
    t: (key) => TEXT[key] || key,
    requestBanner: () => '',
    modelOptionsFor: () => ''
  };
  vm.createContext(context);
  vm.runInContext(renderer, context);
  const html = context.renderPlayground();

  assert.ok(html.includes('PACING_NOTE'), 'the playground must explain the pacing');
});

// The budget numbers belong in Settings, where the other runtime
// configuration lives.
test('the settings panel shows the request budget in force', () => {
  const renderer = extract('renderSettings');
  const TEXT = {
    settings_title: 'Settings', app_name: 'name', local_binding: 'bind', integration: 'integration',
    plugin: 'plugin', gateway: 'gateway', settings_primary_acc: 'primary',
    settings_default_model: 'model', settings_temp: 'temp', settings_max_tokens: 'max',
    settings_rot_strat: 'rotation', settings_sched_mode: 'sched', settings_sched_balance: 'balance',
    settings_sched_wait: 'wait', settings_soft_quota: 'soft', settings_clear_logs: 'clear',
    egress_proxy_title: 'egress', egress_proxy_sub: 'sub', egress_proxy_source: 'source',
    egress_proxy_url: 'url', egress_source_sticky: 'sticky', egress_source_rotating: 'rotating',
    egress_source_per_account: 'per', egress_hint_sticky: 'hs', egress_hint_rotating: 'hr',
    egress_hint_per_account: 'hp', egress_active_source: 'active', egress_check_proxy: 'check',
    egress_checking_proxy: 'checking', egress_proxy_ready: 'ready', egress_proxy_unreachable: 'down',
    egress_routing_label: 'routing', egress_routing_on: 'on', egress_routing_off: 'off',
    egress_routing_state: 'state',
    settings_budget_title: 'BUDGET_TITLE',
    settings_budget_note: 'BUDGET_NOTE'
  };

  const context = {
    state: {
      status: { models: [] },
      settings: {
        egressProxySource: 'sticky-session',
        egressProxyUrl: 'http://127.0.0.1:8128',
        egressProxyRouting: false
      },
      plugin: { config: {}, status: {} },
      nineRouter: null
    },
    document: { documentElement: { getAttribute: () => 'en' }, getElementById: () => null },
    Date,
    Number,
    escapeHtml: (value) => String(value ?? '').replace(/[&<>"']/g, ''),
    t: (key) => TEXT[key] || key,
    egressProxySourceLabel: () => 'sticky',
    // The proxy source table lives outside the extracted function, so it has
    // to be supplied for the panel to render at all.
    EGRESS_PROXY_SOURCES: [
      { id: 'sticky-session', labelKey: 'egress_source_sticky', hintKey: 'egress_hint_sticky' }
    ],
    egressProxySource: () => 'sticky-session',
    egressProxyHint: () => 'hint',
    // The gap formatter lives outside the extracted function.
    formatGapMs: (ms) => (Number(ms) % 1000 === 0 ? `${Number(ms) / 1000} s` : `${ms} ms`),
    renderClientIdentity: () => ''
  };
  vm.createContext(context);
  vm.runInContext(renderer, context);
  const html = context.renderSettings();

  assert.ok(html.includes('BUDGET_TITLE'), 'the settings panel must name the request budget');
  assert.ok(html.includes('BUDGET_NOTE'), 'the settings panel must explain it');
});

test('the gap is shown in seconds when it is a whole second', () => {
  // "1000 ms" is harder to read at a glance than "1 s", and the panel is
  // meant to be scannable.
  const renderer = extract('renderSettings');
  const source = appJs.slice(
    appJs.indexOf('function formatGapMs('),
    appJs.indexOf('\nfunction ', appJs.indexOf('function formatGapMs(') + 10)
  ).replace('function formatGapMs(', 'globalThis.formatGapMs = function formatGapMs(');

  const context = { Number };
  vm.createContext(context);
  vm.runInContext(source, context);

  assert.equal(context.formatGapMs(1000), '1 s');
  assert.equal(context.formatGapMs(2500), '2500 ms');
  assert.equal(context.formatGapMs(0), '—');
});
