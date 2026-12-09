import fs from 'node:fs';

const lines = fs.readFileSync('README.md', 'utf8').split('\n');
const line = lines[232] || '';
fs.writeFileSync(
  process.env.TEMP + '\\opencode\\readme-line233.txt',
  [
    'length: ' + line.length,
    'codepoints: ' + [...line].map((c) => c.codePointAt(0)).join(','),
    'text: ' + line
  ].join('\n'),
  'utf8'
);
