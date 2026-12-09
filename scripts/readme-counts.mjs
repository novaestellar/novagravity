import fs from 'node:fs';

const raw = fs.readFileSync('README.md', 'utf8');
const lines = [];
for (const m of raw.matchAll(/自动化测试套件 \((\d+) 项/g)) lines.push('tree says     : ' + m[1]);
for (const m of raw.matchAll(/预期输出：`(\d+) tests/g)) lines.push('expected says : ' + m[1]);
if (!lines.length) lines.push('(no counts found)');
fs.writeFileSync(process.env.TEMP + '\\opencode\\readme-counts.txt', lines.join('\n'), 'utf8');
