import { isPassportId, LOCALNET_CHAIN_ID, resolveDeployment } from './generation.mjs';
import { openLocalnetReadClient } from './read-only-rpc.mjs';

const hash = /^0x[0-9a-f]{64}$/;
const address = /^0x[0-9a-f]{40}$/;
const zeroHash = '0x' + '0'.repeat(64);

function checkPlan(plan, generation, { canonicalHash, parseJSON, preparePassport, mintDigest }) {
  if (!Array.isArray(plan.items) || plan.items.length < 1 || plan.items.length > 1000 ||
      typeof plan.issuer !== 'string' || !address.test(plan.issuer) || !/[1-9a-f]/.test(plan.issuer.slice(2)) ||
      !['C', 'B'].includes(plan.issuerType) ||
      plan.genesisHash !== generation.genesisHash || plan.deploymentBlockHash !== generation.deploymentBlockHash) {
    throw new Error('Invalid issuer or generation binding in saved plan');
  }

  const preparedRows = new Set();
  const operations = new Set();
  for (const [index, item] of plan.items.entries()) {
    if (item?.row !== index + 1) throw new Error('Invalid saved plan row order');
    if (item.status === 'duplicate-excluded' && preparedRows.has(item.duplicateOf)) continue;
    if (item.status !== 'prepared' || !item.input || item.method !== 'mintDigital' ||
        typeof item.passportJson !== 'string' ||
        ![item.input.issuer, item.input.lot, item.input.serial].every(value => typeof value === 'string' && value.length) ||
        operations.has(item.operationId)) {
      throw new Error(`Invalid saved intent at row ${item.row}`);
    }

    const { chainId, generationId, registry, issuer } = plan;
    const expectedId = canonicalHash([
      'odp-playground-localnet-item-1', chainId, generationId, registry, issuer,
      item.input.issuer, item.input.lot, item.input.serial,
    ]);
    const passport = parseJSON(item.passportJson);
    const { canonical, mint } = preparePassport(passport, { issuer, issuerType: plan.issuerType });
    const domain = { chainId, registry, issuer, objectType: 'digital' };
    const expectedDigest = mintDigest({ ...domain, mint });
    if (item.operationId !== expectedId || item.operationDigest !== expectedDigest ||
        mintDigest({ ...domain, mint: item.mint }) !== expectedDigest ||
        passport.objectType !== 'digital' || passport.passportId !== null || canonical !== item.passportJson) {
      throw new Error(`Saved intent does not match passport or digest at row ${item.row}`);
    }
    preparedRows.add(item.row);
    operations.add(item.operationId);
  }
  if (!operations.size || operations.size !== plan.transactionCount) {
    throw new Error('Invalid saved transaction count');
  }
}

function outcome(saved, observed) {
  const { digest, passportId } = observed;
  if (digest === zeroHash && passportId === '') return { status: 'no-commit-observed', passportId: null };
  if (!isPassportId(passportId) || digest === zeroHash || !hash.test(digest)) {
    throw new Error(`Inconsistent registry operation state at row ${saved.row}`);
  }
  if (digest !== saved.operationDigest) return { status: 'digest-conflict', observedDigest: digest, passportId };
  return { status: 'commit-matches', observedDigest: digest, passportId };
}

async function main() {
  const [source, catalogPath, planPath, rpcUrl] = process.argv.slice(2);
  if (!source || !catalogPath || !planPath || !rpcUrl) {
    throw new Error('Usage: node localnet/reconcile-issuance.mjs SPECIFICATIONS CATALOG.json PLAN.json http://127.0.0.1:PORT');
  }
  const client = await openLocalnetReadClient(source, rpcUrl);
  const plan = await client.readJSON(planPath);
  if (plan?.format !== 'odp-playground-localnet-issuance-plan-1' ||
      plan.origin !== 'synthetic-playground' || plan.chainId !== LOCALNET_CHAIN_ID) {
    throw new Error('Expected a saved synthetic Localnet issuance plan');
  }
  const generation = resolveDeployment(await client.readJSON(catalogPath), plan, 'read');
  const { canonicalHash, parseJSON } = await client.fromSource('chain/tools/canonical.mjs');
  const { preparePassport } = await client.fromSource('chain/tools/passport.mjs');
  const { mintDigest } = await client.fromSource('chain/tools/operations.mjs');
  checkPlan(plan, generation, { canonicalHash, parseJSON, preparePassport, mintDigest });

  await client.checkDeployment(generation);
  const block = await client.readBlock('latest');
  if (!hash.test(block?.hash ?? '') || typeof block.number !== 'string' || !/^0x[0-9a-f]+$/.test(block.number) ||
      BigInt(block.number) < BigInt(generation.deploymentBlock)) {
    throw new Error('Invalid Localnet snapshot block');
  }
  const number = BigInt(block.number);
  const rows = [];
  for (const item of plan.items) {
    if (item.status === 'duplicate-excluded') {
      rows.push({ row: item.row, status: item.status, duplicateOf: item.duplicateOf });
      continue;
    }
    const observed = await client.readMintOperation(plan.registry, plan.issuer, item.operationId, number);
    rows.push({ row: item.row, operationId: item.operationId, ...outcome(item, observed) });
  }
  if ((await client.readBlock(number))?.hash !== block.hash ||
      (await client.readBlock(generation.deploymentBlock))?.hash !== generation.deploymentBlockHash ||
      (await client.readBlock(0))?.hash !== generation.genesisHash ||
      String(await client.readChainId()) !== generation.chainId) {
    throw new Error('Localnet snapshot changed during issuance reconciliation');
  }

  console.log(JSON.stringify({
    format: 'odp-playground-localnet-reconciliation-1',
    generationId: generation.generationId, chainId: generation.chainId, registry: plan.registry, issuer: plan.issuer,
    snapshot: { blockNumber: String(number), blockHash: block.hash },
    receiptVerification: 'not-performed',
    rows,
  }, null, 2));
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
