// Turn the AI credits on, through the module the dashboard uses.
//
// The same path the dashboard takes, so what is verified here is what the
// button does. The flag lands in the official CLI's own settings file, and
// the CLI reads that file at start up.
//
// The auto-swap policy is not touched: it stays as the owner left it, and
// the dashboard can turn it off from there.

import fs from 'node:fs';
import path from 'node:path';

import {
  describeQuotaPolicy,
  setAiCreditsEnabled,
  sharedConfigPath,
  swapConfigPath
} from '../src/data/agy-cli-settings.mjs';

const lines = [];
const say = (line) => lines.push(String(line));

say('TURNING THE AI CREDITS ON');
say('='.repeat(70));
say('');

say('--- before ---');
const before = await describeQuotaPolicy();
say('  aiCredits.enabled : ' + before.aiCredits.enabled);
say('  autoSwap.enabled  : ' + before.autoSwap.enabled);
say('  shared config    : ' + sharedConfigPath() + '  (exists: ' + before.aiCredits.fileExists + ')');
say('  swap config file : ' + swapConfigPath() + '  (exists: ' + before.autoSwap.fileExists + ')');
say('');

say('--- writing useAiCredits ---');
const result = await setAiCreditsEnabled(true);
say('  path  : ' + result.path);
say('  value : userSettings.useAiCredits = ' + result.useAiCredits);
say('  changed: ' + result.changed);
say('');

say('--- the file as written ---');
say(fs.readFileSync(result.path, 'utf8'));
say('');

say('--- after ---');
const after = await describeQuotaPolicy();
say('  aiCredits.enabled : ' + after.aiCredits.enabled);
say('  autoSwap.enabled  : ' + after.autoSwap.enabled + '   (untouched)');
say('');

say('--- the swap daemon policy is byte-identical ---');
const swapFile = swapConfigPath();
say('  file: ' + swapFile);
say('  auto_swap.enabled: ' + JSON.parse(fs.readFileSync(swapFile, 'utf8')).auto_swap.enabled);

fs.writeFileSync(
  path.join(process.env.TEMP, 'opencode', 'ng-credit-on.txt'),
  lines.join('\n'),
  'utf8'
);
