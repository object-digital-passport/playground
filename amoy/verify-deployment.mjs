import { readFile, lstat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { loadReleaseTools } from '../integrations/deployment-plan.mjs';
import { amoyObservers, commonBlock, configuredAmoyReaders, hash, quantity, validatePacket } from './readiness.mjs';

function checkJournal(proposal, proposalDigest, journal) {
  if (journal?.format !== 'odp-playground-amoy-journal-1' || journal.proposalDigest !== proposalDigest ||
      journal.generationId !== proposal.generationId || journal.chainId !== proposal.chainId ||
      journal.deployer !== proposal.deployer || !Array.isArray(journal.entries) ||
      journal.entries.length !== proposal.contracts.length) {
    throw new Error('Deployment journal does not match the reviewed plan');
  }
  const seen = new Set();
  for (const [index, contract] of proposal.contracts.entries()) {
    const entry = journal.entries[index];
    if (!entry || entry.contract !== contract.name || entry.nonce !== contract.nonce ||
        entry.expectedAddress !== contract.address || typeof entry.transactionHash !== 'string' ||
        !hash.test(entry.transactionHash) || /^0x0+$/.test(entry.transactionHash) || seen.has(entry.transactionHash)) {
      throw new Error(`Missing or conflicting transaction hash for ${contract.name}`);
    }
    seen.add(entry.transactionHash);
  }
}

function evidenceFor(tx, receipt, contract, proposal, transactionHash, keccak256) {
  if (!tx || !receipt || tx.hash !== transactionHash || receipt.transactionHash !== transactionHash ||
      tx.from?.toLowerCase() !== proposal.deployer || tx.to !== null || tx.value !== '0x0' ||
      receipt.from?.toLowerCase() !== proposal.deployer || receipt.to !== null ||
      tx.chainId !== '0x13882' || tx.type !== '0x2' || receipt.status !== '0x1' ||
      receipt.contractAddress?.toLowerCase() !== contract.address || quantity(tx.nonce) !== BigInt(contract.nonce) ||
      typeof tx.input !== 'string' || keccak256(tx.input) !== contract.creationDataHash) {
    throw new Error(`Deployment transaction mismatch for ${contract.name}`);
  }
  if (tx.blockHash !== receipt.blockHash || tx.blockNumber !== receipt.blockNumber || !hash.test(receipt.blockHash ?? '')) {
    throw new Error(`Deployment inclusion mismatch for ${contract.name}`);
  }
  const gasLimit = quantity(tx.gas);
  const gasUsed = quantity(receipt.gasUsed);
  const feeCap = quantity(tx.maxFeePerGas);
  const priorityFee = quantity(tx.maxPriorityFeePerGas);
  const effectiveGasPrice = quantity(receipt.effectiveGasPrice);
  if (gasLimit > BigInt(proposal.budget.gasLimits[contract.name]) || gasUsed > gasLimit ||
      feeCap > BigInt(proposal.budget.maxFeePerGas) || priorityFee > BigInt(proposal.budget.maxPriorityFeePerGas) ||
      priorityFee > feeCap || effectiveGasPrice > feeCap) {
    throw new Error(`Deployment exceeded planned fee bounds for ${contract.name}`);
  }
  return {
    name: contract.name,
    transactionHash,
    blockNumber: String(quantity(receipt.blockNumber)),
    blockHash: receipt.blockHash,
    gasUsed: String(gasUsed),
    effectiveGasPriceWei: String(effectiveGasPrice),
    feeWei: String(effectiveGasPrice * gasUsed),
    address: contract.address,
    runtimeCodeHash: contract.runtimeCodeHash,
  };
}

export async function verifyAmoyDeployment(source, packet, journal, expectedGenesis, readers) {
  const tools = await loadReleaseTools(source);
  const proposal = await validatePacket(tools, packet);
  const { canonicalize } = await tools.fromSource('chain/tools/canonical.mjs');
  checkJournal(proposal, packet.proposalDigest, journal);
  const { both, blocks, sameChainAndGenesis } = amoyObservers(expectedGenesis, readers);
  await sameChainAndGenesis();
  const heights = (await both('eth_blockNumber')).map(quantity);
  const minHeight = heights[0] < heights[1] ? heights[0] : heights[1];
  const confirmations = BigInt(proposal.confirmations);
  if (minHeight < confirmations) throw new Error('Not enough blocks for the requested confirmations');
  const snapshot = minHeight - confirmations + 1n;
  const tag = '0x' + snapshot.toString(16);
  const [snapshotA, snapshotB] = await blocks(tag);
  commonBlock(snapshotA, snapshotB, snapshot);
  const registryAddress = proposal.contracts[0].address;
  const bindingAbi = new tools.Interface(tools.release.contracts.ODPEditionUnits.abi);
  const bindingData = bindingAbi.encodeFunctionData('odpRegistry');

  const deployments = [];
  let observedFeeWei = 0n;
  for (const [index, planned] of proposal.contracts.entries()) {
    const { transactionHash } = journal.entries[index];
    const [transactions, receipts] = await Promise.all([
      both('eth_getTransactionByHash', [transactionHash]), both('eth_getTransactionReceipt', [transactionHash]),
    ]);
    const [a, b] = transactions.map((tx, observer) =>
      evidenceFor(tx, receipts[observer], planned, proposal, transactionHash, tools.keccak256));
    if (canonicalize(a) !== canonicalize(b)) throw new Error(`RPC receipts disagree for ${planned.name}`);
    if (BigInt(a.blockNumber) > snapshot) throw new Error(`Deployment lacks requested confirmations: ${planned.name}`);
    const deploymentBlock = '0x' + BigInt(a.blockNumber).toString(16);
    const [first, second] = await blocks(deploymentBlock);
    commonBlock(first, second, BigInt(a.blockNumber));
    if (first.hash !== a.blockHash || [first, second].some(block =>
      !Array.isArray(block.transactions) || !block.transactions.includes(transactionHash))) {
      throw new Error(`Receipt is absent from the common canonical block: ${planned.name}`);
    }
    const codes = await both('eth_getCode', [planned.address, tag]);
    if (codes.some(code => typeof code !== 'string' || code === '0x' ||
        tools.keccak256(code) !== planned.runtimeCodeHash)) {
      throw new Error(`Runtime code mismatch for ${planned.name}`);
    }
    if (planned.role) {
      const bindings = await both('eth_call', [{ to: planned.address, data: bindingData }, tag]);
      if (bindings.some(binding => bindingAbi.decodeFunctionResult('odpRegistry', binding)[0].toLowerCase() !== registryAddress)) {
        throw new Error(`Satellite registry binding mismatch for ${planned.name}`);
      }
    }
    observedFeeWei += BigInt(a.feeWei);
    deployments.push(a);
  }
  if (observedFeeWei > BigInt(proposal.budget.maximumDeploymentFeeWei) ||
      observedFeeWei > BigInt(proposal.budget.maxTotalFeeWei)) {
    throw new Error('Observed deployment fees exceed the approved budget');
  }
  await sameChainAndGenesis();
  for (const current of await blocks(tag)) commonBlock(snapshotA, current, snapshot);

  const { generationFromManifest } = await tools.fromSource('chain/deploy/scripts/release.mjs');
  const bundleGenerationCandidate = generationFromManifest({
    status: 'complete',
    chainId: proposal.chainId,
    generationId: proposal.generationId,
    releaseHash: proposal.releaseHash,
    contracts: Object.fromEntries(deployments.map(contract => [contract.name, {
      status: 'deployed',
      address: contract.address,
      runtimeHash: contract.runtimeCodeHash,
      blockNumber: contract.blockNumber,
    }])),
  }, tools.release);

  return {
    format: 'odp-playground-amoy-deployment-observation-1',
    status: 'verified-on-two-rpc-observations',
    proposalDigest: packet.proposalDigest,
    chainId: proposal.chainId,
    generationId: proposal.generationId,
    rpcOperators: proposal.rpcOperators,
    operatorIndependence: 'requires-separate-review',
    genesisHash: expectedGenesis,
    confirmations: proposal.confirmations,
    commonBlock: { number: String(snapshot), hash: snapshotA.hash },
    observedFeeWei: String(observedFeeWei),
    deployments,
    bundleGenerationCandidate,
    publication: 'pending-separate-review',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [source, packetPath, journalPath, genesis, authorization] = process.argv.slice(2);
    if (!source || !packetPath || !journalPath || !genesis || authorization !== '--authorize-read-only-amoy-rpc') {
      throw new Error('Usage: node amoy/verify-deployment.mjs SPECIFICATIONS REVIEW.json JOURNAL.json GENESIS_HASH --authorize-read-only-amoy-rpc');
    }
    const readers = configuredAmoyReaders();
    const tools = await loadReleaseTools(source);
    const { parseJSONBytes } = await tools.fromSource('chain/tools/canonical.mjs');
    const readJSON = async path => {
      const info = await lstat(path);
      if (!info.isFile() || info.size > 128 * 1024) throw new Error('Expected an Amoy JSON input of up to 128 KiB');
      return parseJSONBytes(await readFile(path));
    };
    const report = await verifyAmoyDeployment(source, await readJSON(packetPath), await readJSON(journalPath), genesis, readers);
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
