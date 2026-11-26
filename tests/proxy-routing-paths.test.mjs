import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const actionsJs = await fs.readFile('src/routes/actions.mjs', 'utf8');
const openaiJs = await fs.readFile('src/routes/openai.mjs', 'utf8');
const antigravityJs = await fs.readFile('src/data/antigravity.mjs', 'utf8');

test('the_dashboard_chat_route_sends_a_proxy_target', () => {
  // This was missed once: the chat request went out directly while the
  // switch said the traffic was routed, so the switch did nothing for the
  // most used path in the dashboard.
  const chatStart = actionsJs.indexOf('const result = await requestChat({');
  assert.notEqual(chatStart, -1, 'the chat route must call requestChat');
  const chatEnd = actionsJs.indexOf('});', chatStart);
  const chatBody = actionsJs.slice(chatStart, chatEnd);
  assert.match(chatBody, /proxyTarget/, 'the chat route must pass a proxy target');
  assert.match(chatBody, /proxyTargetForAccount\(settings, account\)/, 'the target must come from the account that answers');
});

test('the_openai_route_sends_a_proxy_target', () => {
  const postStart = openaiJs.indexOf('response = await gatewayPost({');
  assert.notEqual(postStart, -1, 'the openai route must call gatewayPost');

  // The target is computed just above the call, so the region has to start
  // before it. The call itself has a nested body object, so the end is found
  // by the target property rather than by the first closing brace.
  const regionStart = openaiJs.lastIndexOf('proxyTargetForAccount(', postStart);
  assert.notEqual(regionStart, -1, 'the openai route must compute a proxy target');
  assert.ok(regionStart > postStart - 600, 'the target must be computed next to the call');

  const region = openaiJs.slice(regionStart, postStart + 600);
  assert.match(region, /proxyTargetForAccount\(settings,\s*creds\.account\)/, 'the target must belong to the account that answers');
  assert.match(openaiJs.slice(postStart, postStart + 600), /proxyTarget\s*\n\s*\}\s*\)/, 'the target must be handed to gatewayPost');
});

test('the_account_probe_sends_a_proxy_target', () => {
  const probeStart = actionsJs.indexOf('response = await gatewayPost({');
  const probeEnd = actionsJs.indexOf('});', probeStart);
  const probeBody = actionsJs.slice(probeStart, probeEnd);
  assert.match(probeBody, /proxyTarget/, 'the probe must pass a proxy target');
});

test('gatewayPost_only_uses_a_proxy_when_the_target_is_given', () => {
  const postStart = antigravityJs.indexOf('export function gatewayPost(');
  const postEnd = antigravityJs.indexOf('\n}', postStart);
  const postBody = antigravityJs.slice(postStart, postEnd);
  assert.match(postBody, /proxyTarget\s*=\s*null/, 'the target must default to nothing');
  assert.match(postBody, /isProxyRoutingEnabled\(\)/, 'the switch must be honoured');
  assert.match(postBody, /dispatcher: agent/, 'a proxied request must use the agent');
});

test('the_read_only_calls_stay_off_the_proxy', () => {
  // The catalog and the code-assist handshake are metadata reads, not model
  // usage, so they stay direct and cost nothing.
  for (const fn of ['loadCodeAssist', 'fetchAvailableModels']) {
    const start = antigravityJs.indexOf(`export async function ${fn}(`);
    const end = antigravityJs.indexOf('\n}', start);
    const body = antigravityJs.slice(start, end);
    assert.doesNotMatch(body, /proxyTarget/, `${fn} must stay direct`);
  }
});
