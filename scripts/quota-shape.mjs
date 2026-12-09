import fs from 'node:fs';

const cache = JSON.parse(fs.readFileSync('src/data/models-cache.json', 'utf8'));
const groups = cache.quotaGroups || [];
const byFamily = new Map();
for (const group of groups) {
  const family = group.family || '(none)';
  if (!byFamily.has(family)) byFamily.set(family, []);
  byFamily.get(family).push(group);
}

const out = [];
out.push('total groups: ' + groups.length);
out.push('');
out.push('families:');
for (const [family, list] of byFamily) {
  const fractions = list.map((g) => g.remainingFraction);
  out.push(`  ${family.padEnd(16)} ${String(list.length).padStart(3)} rows  remaining=${JSON.stringify(fractions.slice(0, 4))}${fractions.length > 4 ? '...' : ''}`);
}
out.push('');
out.push('weeklyQuota: ' + JSON.stringify(cache.weeklyQuota, null, 2));

fs.writeFileSync(process.env.TEMP + '/opencode/quota-shape.txt', out.join('\n'), 'utf8');
