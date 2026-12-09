import fs from 'node:fs';
import path from 'node:path';

// The tree line quotes the suite's size. It is matched on the line and the
// number is replaced, so the text around it is never touched.
const file = path.resolve('README.md');
const count = process.argv[2];

const lines = fs.readFileSync(file, 'utf8').split('\n');

let changed = 0;
for (let index = 0; index < lines.length; index += 1) {
  const line = lines[index];
  if (!line.includes('tests/')) continue;

  const digits = line.match(/\d+/g);
  if (!digits || !digits.length) continue;

  const before = line;
  let seen = 0;
  lines[index] = line.replace(/\d+/g, (match) => {
    seen += 1;
    return seen === digits.length ? count : match;
  });
  if (lines[index] !== before) changed += 1;
}

fs.writeFileSync(file, lines.join('\n'), 'utf8');
console.log('changed lines: ' + changed);

const after = fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.includes('tests/'));
console.log('now: ' + (after[0] || '(none)'));
