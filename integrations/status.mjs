import { isPassportId } from '../localnet/generation.mjs';
import { openLocalnetReadClient } from '../localnet/read-only-rpc.mjs';
import { validateSavedIssuance } from '../localnet/saved-issuance.mjs';

export class InvalidIssuancePlan extends Error {}

const hash = /^0x[0-9a-f]{64}$/;
const zeroHash = '0x' + '0'.repeat(64);

function outcome(saved, observed) {
  const { digest, passportId } = observed;
  if (digest === zeroHash && passportId === '') return { status: 'no-commit-observed', passportId: null };
  if (!isPassportId(passportId) || digest === zeroHash || !hash.test(digest)) {
    throw new Error(`Inconsistent registry operation state at row ${saved.row}`);
  }
  if (digest !== saved.operationDigest) return { status: 'digest-conflict', observedDigest: digest, passportId };
  return { status: 'commit-matches', observedDigest: digest, passportId };
}

async function readIssuanceStatus(client, plan, generation) {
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

  return {
    format: 'odp-playground-localnet-reconciliation-1',
    generationId: generation.generationId, chainId: generation.chainId, registry: plan.registry, issuer: plan.issuer,
    savedBatchDigest: plan.batchDigest, snapshot: { blockNumber: String(number), blockHash: block.hash },
    receiptVerification: 'not-performed',
    rows,
  };
}

export async function openIssuanceStatus(source, catalogPath, rpcUrl) {
  const client = await openLocalnetReadClient(source, rpcUrl);
  const catalog = await client.readJSON(catalogPath);
  return {
    readPlan: client.readJSON,
    async reconcile(input) {
      let saved;
      try {
        saved = await validateSavedIssuance(client, catalog, input);
      } catch (error) {
        throw new InvalidIssuancePlan(error.message, { cause: error });
      }
      return readIssuanceStatus(client, saved.plan, saved.generation);
    },
  };
}
