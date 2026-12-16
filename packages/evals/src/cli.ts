import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { formatScorecardMarkdown, runFullEvalPipeline } from './runner.js';

const scorecard = runFullEvalPipeline();
const md = formatScorecardMarkdown(scorecard);
console.log(md);

const outArgIdx = process.argv.indexOf('--out');
if (outArgIdx >= 0 && process.argv[outArgIdx + 1]) {
  const outPath = resolve(process.argv[outArgIdx + 1]);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, md, 'utf8');
  writeFileSync(outPath.replace(/\.md$/, '.json'), JSON.stringify(scorecard, null, 2), 'utf8');
  console.error(`Saved eval scorecard to ${outPath}`);
}

process.exit(scorecard.overallPassed ? 0 : 1);
