// What does the agent actually receive on the second turn?
//
// The tool result has to survive two conversions: the OpenAI request becomes
// a Gemini request, and that becomes the prompt the agent reads. This walks
// both and prints what the agent would see.

import { convertOpenAIChatRequest } from '../src/routes/openai-conversion.mjs';

const body = {
  model: 'claude-opus-5-5-high',
  messages: [
    { role: 'user', content: 'What is the weather in Jakarta? Use the tool.' },
    {
      role: 'assistant',
      content: null,
      tool_calls: [
        { id: 'call_1', type: 'function', function: { name: 'get_weather', arguments: '{"city":"Jakarta"}' } }
      ]
    },
    { role: 'tool', tool_call_id: 'call_1', content: 'Sunny, 24C in Jakarta' }
  ],
  tools: [
    {
      type: 'function',
      function: {
        name: 'get_weather',
        description: 'The weather in a city',
        parameters: {
          type: 'object',
          properties: { city: { type: 'string' } },
          required: ['city']
        }
      }
    }
  ]
};

const converted = convertOpenAIChatRequest(body);

const lines = [];
const say = (line) => lines.push(String(line));

say('=== the returned keys ===');
say('  ' + Object.keys(converted).join(', '));
say('');

const contents = converted.contents || converted.request?.contents || converted.payload?.contents || [];
say('=== the Gemini contents ===');
say(JSON.stringify(contents, null, 2));
say('');

// This is the same flatten the route does.
const prompt = contents
  .map((content) => {
    const parts = Array.isArray(content?.parts) ? content.parts : [];
    return parts
      .map((part) => {
        if (typeof part?.text === 'string' && part.text.trim()) return part.text.trim();
        if (part?.functionCall?.name) return `[tool call: ${part.functionCall.name}]`;
        if (part?.functionResponse?.name) {
          const response = part.functionResponse.response;
          const value = typeof response === 'string' ? response : JSON.stringify(response);
          return `[tool result: ${part.functionResponse.name} returned ${value}]`;
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');
  })
  .filter(Boolean)
  .join('\n\n');

say('=== the prompt the agent reads ===');
say(prompt);
say('');
say('=== does it carry the tool result? ===');
say('  contains "Sunny, 24C in Jakarta": ' + prompt.includes('Sunny, 24C in Jakarta'));
say('  contains "[tool result:": ' + prompt.includes('[tool result:'));

process.stdout.write(lines.join('\n') + '\n');
