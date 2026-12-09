import fs from 'node:fs';

const readme = fs.readFileSync('README.md', 'utf8');
const lines = readme.split('\n');
const hits = lines
  .map((line, index) => [index + 1, line])
  .filter(([, line]) => line.includes('项测试'));
fs.writeFileSync(
  process.env.TEMP + '\\opencode\\readme-tree-line.txt',
  hits.map(([n, l]) => n + ': ' + l).join('\n') || '(none)',
  'utf8'
);
