import { pathToFileURL } from 'node:url';
import { isPassportId } from './generation.mjs';
import { openLocalnetReadClient } from './read-only-rpc.mjs';
import { loadSavedIssuance } from './saved-issuance.mjs';

const hash = /^0x[0-9a-f]{64}$/;
const quantity = /^0x(?:0|[1-9a-f][0-9a-f]*)$/;
const sameAddress = (actual, expected) => typeof actual === 'string' && actual.toLowerCase() === expected;

function checkTransaction(tx, receipt, plan, transactionHash, expectedInput) {
  if (!tx || !receipt) throw new Error('Transaction or receipt unavailable');
  if (tx.hash !== transactionHash || receipt.transactionHash !== transactionHash ||
      !sameAddress(tx.from, plan.issuer) || !sameAddress(tx.to, plan.registry) ||
      !sameAddress(receipt.from, plan.issuer) || !sameAddress(receipt.to, plan.registry) ||
      tx.input !== expectedInput || tx.value !== '0x0' || receipt.status !== '0x1') {
    throw new Error('Transaction or receipt contradicts the saved mint intent');
  }
  if (!hash.test(receipt.blockHash ?? '') || !quantity.test(receipt.blockNumber ?? '') ||
      tx.blockHash !== receipt.blockHash || tx.blockNumber !== receipt.blockNumber) {
    throw new Error('Transaction and receipt inclusion mismatch');
  }
}

function checkEvents(receipt, plan, item, parseRegistryLog) {
  if (!Array.isArray(receipt.logs)) throw new Error('Missing receipt logs');
  const events = [];
  for (const log of receipt.logs) {
    if (!sameAddress(log?.address, plan.registry)) continue;
    if (log.removed || log.transactionHash !== receipt.transactionHash ||
        log.blockHash !== receipt.blockHash || log.blockNumber !== receipt.blockNumber) {
      throw new Error('Registry log contradicts receipt block or transaction');
    }
    const parsed = parseRegistryLog(log);
    if (parsed && (parsed.name === 'MintOperationCommitted' || parsed.name === 'PassportMinted')) events.push(parsed);
  }
  const committed = events.filter(event => event.name === 'MintOperationCommitted');
  const minted = events.filter(event => event.name === 'PassportMinted');
  if (committed.length !== 1 || minted.length !== 1) throw new Error('Missing or ambiguous ABI8 mint events');
  const operation = committed[0].args;
  const passport = minted[0].args;
  if (!isPassportId(operation.passportId) || operation.operationId !== item.operationId ||
      operation.digest !== item.operationDigest || !sameAddress(operation.issuer, plan.issuer) ||
      passport.passportIdText !== operation.passportId || !sameAddress(passport.creator, plan.issuer) ||
      passport.operationId !== item.operationId || passport.objectType !== 'digital' ||
      passport.dataHash !== item.mint.dataHash || passport.anchorsHash !== item.mint.anchorsHash ||
      passport.anchorTypesMask !== BigInt(item.mint.anchorTypesMask)) {
    throw new Error('ABI8 mint events contradict the saved operation');
  }
  return operation.passportId;
}

async function main() {
  const [source, catalogPath, planPath, rowText, transactionHash, rpcUrl] = process.argv.slice(2);
  if (!source || !catalogPath || !planPath || !/^[1-9][0-9]{0,3}$/.test(rowText ?? '') ||
      !hash.test(transactionHash ?? '') || !rpcUrl) {
    throw new Error('Usage: node localnet/verify-mint-receipt.mjs SPECIFICATIONS CATALOG.json PLAN.json ROW TX_HASH http://127.0.0.1:PORT');
  }
  const client = await openLocalnetReadClient(source, rpcUrl);
  const { plan, generation } = await loadSavedIssuance(client, catalogPath, planPath);
  const item = plan.items[Number(rowText) - 1];
  if (item?.status !== 'prepared') throw new Error('Choose a prepared issuance row');

  await client.checkDeployment(generation);
  const verified = await observeMintReceipt(client, generation, plan, item, transactionHash);
  console.log(JSON.stringify(verified, null, 2));
}

export async function observeMintReceipt(client, generation, plan, item, transactionHash) {
  const expectedInput = client.encodeDigitalMint(item.mint, item.operationId);
  const [tx, receipt] = await Promise.all([client.readTransaction(transactionHash), client.readReceipt(transactionHash)]);
  checkTransaction(tx, receipt, plan, transactionHash, expectedInput);
  const passportId = checkEvents(receipt, plan, item, client.parseRegistryLog);
  const blockNumber = BigInt(receipt.blockNumber);
  if (blockNumber < BigInt(generation.deploymentBlock)) throw new Error('Mint predates the selected generation');
  const [operation, block] = await Promise.all([
    client.readMintOperation(plan.registry, plan.issuer, item.operationId, blockNumber),
    client.readBlock(blockNumber),
  ]);
  if (operation.digest !== item.operationDigest || operation.passportId !== passportId) {
    throw new Error('Registry mint operation disagrees with the receipt at its block');
  }
  if (block?.hash !== receipt.blockHash || !Array.isArray(block.transactions) ||
      !block.transactions.includes(transactionHash) ||
      (await client.readBlock(generation.deploymentBlock))?.hash !== generation.deploymentBlockHash ||
      (await client.readBlock(0))?.hash !== generation.genesisHash ||
      String(await client.readChainId()) !== generation.chainId ||
      (await client.readBlock(blockNumber))?.hash !== block.hash) {
    throw new Error('Canonical mint inclusion or generation identity changed');
  }

  return {
    format: 'odp-bundle-receipt-0.7',
    generationId: generation.generationId,
    chainId: generation.chainId,
    registry: generation.registry.address,
    passportId,
    transactionHash,
    blockNumber: String(blockNumber),
    blockHash: receipt.blockHash,
    operationId: item.operationId,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
