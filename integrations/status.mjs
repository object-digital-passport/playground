import { isPassportId } from '../localnet/generation.mjs';
import { openLocalnetReadClient } from '../localnet/read-only-rpc.mjs';
import { validateSavedIssuance } from '../localnet/saved-issuance.mjs';
import { observeMintReceipt } from '../localnet/verify-mint-receipt.mjs';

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

async function readIssuanceStatus(client, plan, generation, preview) {
  await client.checkDeployment(generation);
  const block = await client.readBlock('latest');
  if (!hash.test(block?.hash ?? '') || typeof block.number !== 'string' || !/^0x[0-9a-f]+$/.test(block.number) ||
      BigInt(block.number) < BigInt(generation.deploymentBlock)) {
    throw new Error('Invalid Localnet snapshot block');
  }
  const number = BigInt(block.number);
  const baseFee = /^0x(?:0|[1-9a-f][0-9a-f]*)$/.test(block.baseFeePerGas) ? BigInt(block.baseFeePerGas) : null;
  const rows = [];
  for (const item of plan.items) {
    if (item.status === 'duplicate-excluded') {
      rows.push({ row: item.row, status: item.status, duplicateOf: item.duplicateOf });
      continue;
    }
    const observed = await client.readMintOperation(plan.registry, plan.issuer, item.operationId, number);
    const row = { row: item.row, operationId: item.operationId, ...outcome(item, observed) };
    if (preview) {
      row.publicMint = item.mint;
      row.unsignedTransaction = null;
      row.gasEstimate = null;
      row.baseFeeComponentWei = null;
      if (row.status === 'no-commit-observed') {
        row.unsignedTransaction = {
          chainId: generation.chainId, from: plan.issuer, to: plan.registry, value: '0x0',
          data: client.encodeDigitalMint(item.mint, item.operationId),
        };
        try {
          const gas = await client.estimateDigitalMint(plan.issuer, plan.registry, item.mint, item.operationId, number);
          row.gasEstimate = String(gas);
          if (baseFee !== null) row.baseFeeComponentWei = String(gas * baseFee);
          row.estimateStatus = 'estimated';
        } catch {
          row.estimateStatus = 'unavailable';
        }
      }
    }
    rows.push(row);
  }
  if ((await client.readBlock(number))?.hash !== block.hash ||
      (await client.readBlock(generation.deploymentBlock))?.hash !== generation.deploymentBlockHash ||
      (await client.readBlock(0))?.hash !== generation.genesisHash ||
      String(await client.readChainId()) !== generation.chainId) {
    throw new Error('Localnet snapshot changed during issuance reconciliation');
  }

  return {
    format: preview ? 'odp-playground-localnet-issuance-preview-1' : 'odp-playground-localnet-reconciliation-1',
    ...(preview && { estimateMode: 'independent-per-row', baseFeePerGasWei: baseFee === null ? null : String(baseFee) }),
    generationId: generation.generationId, chainId: generation.chainId, registry: plan.registry, issuer: plan.issuer,
    savedBatchDigest: plan.batchDigest, snapshot: { blockNumber: String(number), blockHash: block.hash },
    receiptVerification: 'not-performed',
    rows,
  };
}

export async function openIssuanceStatus(source, catalogPath, rpcUrl) {
  const client = await openLocalnetReadClient(source, rpcUrl);
  const catalog = await client.readJSON(catalogPath);
  async function validate(input) {
    try {
      return await validateSavedIssuance(client, catalog, input);
    } catch (error) {
      throw new InvalidIssuancePlan(error.message, { cause: error });
    }
  }

  return {
    readPlan: client.readJSON,
    async reconcile(input, { preview = false } = {}) {
      const { plan, generation } = await validate(input);
      return readIssuanceStatus(client, plan, generation, preview);
    },
    async verifyReceipt(input) {
      const { plan: savedPlan, row, transactionHash } = input ?? {};
      if (!Number.isSafeInteger(row) || row < 1 || typeof transactionHash !== 'string' || !hash.test(transactionHash)) {
        throw new InvalidIssuancePlan('Expected a positive saved row number and a transaction hash');
      }
      const { plan, generation } = await validate(savedPlan);
      const item = plan.items[row - 1];
      if (item?.status !== 'prepared') throw new InvalidIssuancePlan('Choose a prepared issuance row');
      await client.checkDeployment(generation);
      return observeMintReceipt(client, generation, plan, item, transactionHash);
    },
  };
}
