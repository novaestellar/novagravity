import test from 'node:test';
import assert from 'node:assert/strict';
import { requestChat, setGatewayPostForTests, normalizeGeneration } from '../src/data/antigravity.mjs';
import { resolveChatOptions } from '../src/routes/actions.mjs';

const savedSettings = {
  defaultModel: 'gemini-4-hydrogen-sonar',
  temperature: 0.65,
  maxOutputTokens: 4096
};

test('resolveChatOptions_uses_saved_settings_when_request_is_bare', () => {
  const options = resolveChatOptions(savedSettings, { prompt: 'hi' });

  assert.equal(options.model, 'gemini-4-hydrogen-sonar');
  assert.equal(options.temperature, 0.65);
  assert.equal(options.maxOutputTokens, 4096);
});

test('resolveChatOptions_lets_an_explicit_request_value_win', () => {
  const options = resolveChatOptions(savedSettings, {
    model: 'gemini-3-flash',
    temperature: 0.1,
    maxOutputTokens: 1024
  });

  assert.equal(options.model, 'gemini-3-flash');
  assert.equal(options.temperature, 0.1);
  assert.equal(options.maxOutputTokens, 1024);
});

test('resolveChatOptions_falls_back_to_shipped_defaults_without_settings', () => {
  const options = resolveChatOptions({}, {});

  assert.equal(options.model, 'gemini-3.8-flash-high');
  assert.equal(options.temperature, 0.4);
  assert.equal(options.maxOutputTokens, 2048);
});

test('resolveChatOptions_clamps_out_of_range_generation_values', () => {
  const high = resolveChatOptions({ temperature: 9, maxOutputTokens: 999999 }, {});
  const low = resolveChatOptions({ temperature: -3, maxOutputTokens: 0 }, {});

  assert.equal(high.temperature, 2);
  assert.equal(high.maxOutputTokens, 65536);
  assert.equal(low.temperature, 0);
  assert.equal(low.maxOutputTokens, 1);
});

test('normalizeGeneration_ignores_non_numeric_input', () => {
  assert.deepEqual(normalizeGeneration({ temperature: 'hot', maxOutputTokens: null }), {
    temperature: 0.4,
    maxOutputTokens: 2048
  });
});

const okResponse = () =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });

test('requestChat_forwards_the_resolved_generation_config_upstream', async () => {
  let captured = null;
  setGatewayPostForTests(async ({ body }) => {
    captured = body;
    return okResponse();
  });
  try {
    const result = await requestChat({
      accessToken: 'tok',
      projectId: 'proj',
      model: 'gemini-3-flash',
      prompt: 'say OK',
      temperature: 0.65,
      maxOutputTokens: 4096
    });

    assert.equal(result.ok, true);
    assert.deepEqual(captured.request.generationConfig, { temperature: 0.65, maxOutputTokens: 4096 });
  } finally {
    setGatewayPostForTests(null);
  }
});

test('requestChat_keeps_old_defaults_when_generation_is_not_supplied', async () => {
  let captured = null;
  setGatewayPostForTests(async ({ body }) => {
    captured = body;
    return okResponse();
  });
  try {
    await requestChat({ accessToken: 'tok', projectId: 'proj', model: 'gemini-3-flash', prompt: 'say OK' });

    assert.deepEqual(captured.request.generationConfig, { temperature: 0.4, maxOutputTokens: 2048 });
  } finally {
    setGatewayPostForTests(null);
  }
});
