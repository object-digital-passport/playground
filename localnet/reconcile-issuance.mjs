import { openIssuanceStatus } from '../integrations/status.mjs';

async function main() {
  const [source, catalogPath, planPath, rpcUrl, option] = process.argv.slice(2);
  if (!source || !catalogPath || !planPath || !rpcUrl || (option && option !== '--preview')) {
    throw new Error('Usage: node localnet/reconcile-issuance.mjs SPECIFICATIONS CATALOG.json PLAN.json http://127.0.0.1:PORT [--preview]');
  }
  const status = await openIssuanceStatus(source, catalogPath, rpcUrl);
  const result = await status.reconcile(await status.readPlan(planPath), { preview: option === '--preview' });
  console.log(JSON.stringify(result, null, 2));
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
