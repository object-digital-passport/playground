import { lstat, readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { MAX_BATCH_BYTES, MAX_CONTEXT_BYTES, MAX_REPORT_BYTES, openIssuancePlanner } from '../integrations/issuance.mjs';

async function readRegularFile(path, maximumSize) {
  const file = await lstat(path);
  if (!file.isFile() || file.size > maximumSize) throw new Error(`Invalid input file: ${basename(path)}`);
  const bytes = await readFile(path);
  if (bytes.length !== file.size) throw new Error(`Input size changed: ${basename(path)}`);
  return bytes;
}

async function main() {
  const [source, contextPath, batchPath, reportPath] = process.argv.slice(2);
  if (!source || !contextPath || !batchPath || !reportPath) {
    throw new Error('Usage: node localnet/prepare-issuance.mjs SPECIFICATIONS CONTEXT.json BATCH.csv|json REPORT.txt');
  }
  const planner = await openIssuancePlanner(source);
  const plan = await planner.prepare({
    context: planner.parseJSONBytes(await readRegularFile(contextPath, MAX_CONTEXT_BYTES)),
    batchBytes: await readRegularFile(batchPath, MAX_BATCH_BYTES),
    format: extname(batchPath).slice(1).toLowerCase(),
    reportName: basename(reportPath),
    report: await readRegularFile(reportPath, MAX_REPORT_BYTES),
  });
  console.log(JSON.stringify(plan, null, 2));
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
