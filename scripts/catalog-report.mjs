import fs from 'node:fs';

const j = JSON.parse(fs.readFileSync('src/data/models-cache.json', 'utf8'));
const lines = [];
lines.push('account : ' + j.account);
lines.push('total   : ' + j.models.length + '   enabled: ' + j.models.filter((m) => !m.disabled).length);
lines.push('--- every model ---');
for (const m of j.models) {
  lines.push('  ' + (m.disabled ? '[x] ' : '[ ] ') + m.id.padEnd(30) + ' family=' + String(m.family).padEnd(12) + ' servedBy=' + (m.servedBy || '-'));
}
lines.push('--- quota groups ---');
for (const g of j.quotaGroups || []) {
  lines.push('  ' + String(g.id || g.label).padEnd(30) + ' remaining=' + g.remainingFraction + ' reset=' + (g.resetTime || '-'));
}

fs.writeFileSync(process.env.TEMP + '\\opencode\\catalog-report.txt', lines.join('\n'), 'utf8');
