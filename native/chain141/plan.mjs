import {readFile, writeFile} from 'node:fs/promises';
import {designChainCad141} from '../../mcp/vision/chain-cad-plan141.mjs';

const [reportPath, planPath] = process.argv.slice(2);
if (!reportPath || !planPath) {
  throw Error('node native/chain141/plan.mjs reviewed-report.json new-plan.json');
}
const report = JSON.parse((await readFile(reportPath, 'utf8')).replace(/^\uFEFF/, ''));
const plan = designChainCad141(report);
await writeFile(planPath, JSON.stringify(plan, null, 2) + '\n', {flag:'wx'});
