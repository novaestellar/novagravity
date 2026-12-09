import fs from 'node:fs';

const readme = fs.readFileSync('README.md', 'utf8');
const claimed = /`(\d+) tests, \d+ pass, 0 fail`/.exec(readme);
const lines = readme.split('\n').filter((l) => l.includes('tests,') || l.includes('项测试'));
fs.writeFileSync(
  process.env.TEMP + '\\opencode\\readme-claimed.txt',
  ['claimed: ' + (claimed ? claimed[1] : 'NOT FOUND'), '---', ...lines].join('\n'),
  'utf8'
);
