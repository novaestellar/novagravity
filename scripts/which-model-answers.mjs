// Is the requested model actually the one that answers?
//
// "OK" from every model proves nothing - a wrong model also says OK. So
// the models are asked something that separates them: each model is asked
// to name itself, and the answer is checked.
//
// The models differ in what they are. A Gemini model and a Claude model
// describe themselves differently, and neither one describes itself as the
// other. If the answer says the model that was asked for, the request went
// to that model.

const BASE = 'http://127.0.0.1:7155';

const MODELS = [
  'claude-opus-5-5-high',
  'claude-sonnet-5-5-high',
  'gemini-4-hydrogen-low',
  'gemini-4-hydrogen-medium'
];

const PROMPT = 'In one short sentence, which company made you? Name only the company.';

console.log('WHICH MODEL ANSWERS');
console.log('='.repeat(70));
console.log('');

for (const model of MODELS) {
  const started = Date.now();
  const response = await fetch(BASE + '/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      messages: [{ role: 'user', content: PROMPT }]
    })
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  const answer = json?.choices?.[0]?.message?.content?.replace(/\s+/g, ' ').trim().slice(0, 90) || text.slice(0, 90);
  const ms = Date.now() - started;
  console.log('  ' + model.padEnd(26) + ' ' + (ms + 'ms').padStart(7) + '  ' + answer);
}

console.log('');
console.log('  A Gemini model says Google or Google DeepMind. A Claude model says');
console.log('  Anthropic. If every answer names the same company, the requested');
console.log('  model is not the one answering.');
