import fs from 'node:fs';

const count = process.argv[2];
if (!count) {
  console.error('usage: node scripts/readme-count.mjs <count>');
  process.exit(1);
}

let readme = fs.readFileSync('README.md', 'utf8');
readme = readme.replace(/`\d+ tests, \d+ pass, 0 fail`/, '`' + count + ' tests, ' + count + ' pass, 0 fail`');
// The tree line has no parentheses around the number in the same shape on
// every edit, so the number is matched on its own.
readme = readme.replace(/tests\/[^\n]*# [^\n]*?\(\d+\) 项测试全覆盖/, (match) => match.replace(/\(\d+\)/, '(' + count + ')'));
fs.writeFileSync('README.md', readme, 'utf8');

const claimed = /`(\d+) tests, \d+ pass, 0 fail`/.exec(readme);
// The tree line reads "(809 项测试全覆盖)", so the number is followed by a
// space and the Chinese text. Matching the parentheses alone finds nothing.
const tree = /项测试全覆盖/.test(readme) ? /tests\/[^\n]*\((\d+)\s*项/.exec(readme) : null;
console.log('claimed: ' + (claimed ? claimed[1] : 'NOT FOUND') + '   tree: ' + (tree ? tree[1] : 'NOT FOUND'));
