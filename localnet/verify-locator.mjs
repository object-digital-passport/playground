import { resolveLocator } from './generation.mjs';
import { openLocalnetReadClient } from './read-only-rpc.mjs';

const [source, catalogPath, locatorPath, rpcUrl] = process.argv.slice(2);

async function main() {
  if (!source || !catalogPath || !locatorPath || !rpcUrl) {
    throw new Error('Usage: node localnet/verify-locator.mjs SPECIFICATIONS CATALOG.json LOCATOR.json http://127.0.0.1:PORT');
  }
  const client = await openLocalnetReadClient(source, rpcUrl);
  const generation = resolveLocator(await client.readJSON(catalogPath), await client.readJSON(locatorPath), 'read');
  await client.checkDeployment(generation);

  console.log(`Verified Localnet deployment ${generation.generationId} at block ${generation.deploymentBlock}`);
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
