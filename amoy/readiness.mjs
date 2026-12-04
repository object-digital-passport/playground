import { lstat, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { loadReleaseTools } from '../integrations/deployment-plan.mjs';
import { buildAmoyReview } from './prepare.mjs';

export const hash = /^0x[0-9a-f]{64}$/;
const readMethods = new Set([
  'eth_chainId', 'eth_blockNumber', 'eth_getBlockByNumber', 'eth_getTransactionCount', 'eth_getBalance', 'eth_getCode',
  'eth_getTransactionByHash', 'eth_getTransactionReceipt', 'eth_call',
]);

export function quantity(value) {
  if (typeof value !== 'string' || !/^0x(?:0|[1-9a-f][0-9a-f]*)$/.test(value)) {
    throw new Error('Malformed RPC quantity');
  }
  return BigInt(value);
}

export function commonBlock(before, after, expectedNumber) {
  if (!before || !after || !hash.test(before.hash ?? '') || before.hash !== after.hash ||
      quantity(before.number) !== expectedNumber || quantity(after.number) !== expectedNumber) {
    throw new Error('RPC operators disagree on the common block');
  }
}

export async function validatePacket(tools, packet) {
  const proposal = packet?.proposal;
  if (!proposal || proposal.status !== 'prepared-for-review' || packet.recoveryJournalTemplate?.status !== 'not-started') {
    throw new Error('Expected an unexecuted Amoy review packet');
  }
  const { canonicalize } = await tools.fromSource('chain/tools/canonical.mjs');
  const { budget, chainId, generationId, deployer, rpcOperators, confirmations } = proposal;
  const {
    gasLimits, maxFeePerGas, maxPriorityFeePerGas, maxTotalFeeWei,
  } = budget ?? {};
  const rebuilt = await buildAmoyReview(tools, {
    chainId, generationId, deployer, rpcOperators, confirmations,
    budget: { gasLimits, maxFeePerGas, maxPriorityFeePerGas, maxTotalFeeWei },
  });
  if (canonicalize(packet) !== canonicalize(rebuilt)) throw new Error('Amoy review packet was changed');
  return proposal;
}

export function amoyObservers(expectedGenesis, readers) {
  if (typeof expectedGenesis !== 'string' || !hash.test(expectedGenesis) || /^0x0+$/.test(expectedGenesis) ||
      !Array.isArray(readers) || readers.length !== 2 || new Set(readers).size !== 2) {
    throw new Error('Expected an independently pinned genesis and two RPC readers');
  }
  const both = async (method, params = []) => Promise.all(readers.map(reader => reader(method, params)));
  const blocks = tag => both('eth_getBlockByNumber', [tag, false]);
  const sameChainAndGenesis = async () => {
    const [chainIds, genesis] = await Promise.all([both('eth_chainId'), blocks('0x0')]);
    if (chainIds.some(id => quantity(id) !== 80002n)) throw new Error('Expected Amoy chain 80002 on both operators');
    if (genesis.some(block => block?.hash !== expectedGenesis || quantity(block.number) !== 0n)) {
      throw new Error('RPC genesis disagrees with the independent pin');
    }
  };

  return { both, blocks, sameChainAndGenesis };
}

export async function verifyAmoyReadiness(source, packet, expectedGenesis, readers) {
  const proposal = await validatePacket(await loadReleaseTools(source), packet);
  const { both, blocks, sameChainAndGenesis } = amoyObservers(expectedGenesis, readers);
  await sameChainAndGenesis();
  const [heightA, heightB] = (await both('eth_blockNumber')).map(quantity);
  const confirmations = BigInt(proposal.confirmations);
  const minHeight = heightA < heightB ? heightA : heightB;
  if (minHeight < confirmations) throw new Error('Not enough blocks to check the requested confirmations');
  const number = minHeight - confirmations + 1n;
  const tag = '0x' + number.toString(16);
  const [observationA, observationB] = await blocks(tag);
  commonBlock(observationA, observationB, number);
  const baseFee = quantity(observationA.baseFeePerGas);
  if (baseFee !== quantity(observationB.baseFeePerGas)) throw new Error('RPC base fees disagree at the common block');

  const nonce = BigInt(proposal.assumedStartNonce);
  const [observedNonce, minedNonce, pendingNonce, balances, pendingBalances] = await Promise.all([
    both('eth_getTransactionCount', [proposal.deployer, tag]),
    both('eth_getTransactionCount', [proposal.deployer, 'latest']),
    both('eth_getTransactionCount', [proposal.deployer, 'pending']),
    both('eth_getBalance', [proposal.deployer, tag]),
    both('eth_getBalance', [proposal.deployer, 'pending']),
  ]);
  if ([...observedNonce, ...minedNonce, ...pendingNonce].some(value => quantity(value) !== nonce)) {
    throw new Error('Deployer nonce contradicts the plan');
  }
  const [balanceA, balanceB] = balances.map(quantity);
  const reserve = BigInt(proposal.budget.maximumDeploymentFeeWei);
  if (balanceA !== balanceB) throw new Error('RPC balances disagree at the common block');
  if ([balanceA, ...pendingBalances.map(quantity)].some(value => value < reserve)) {
    throw new Error('Insufficient test balance for the bounded deployment');
  }

  const feeCap = BigInt(proposal.budget.maxFeePerGas);
  const fullTip = BigInt(proposal.budget.maxPriorityFeePerGas);
  const [latestA, latestB] = await blocks('latest');
  if ([baseFee, quantity(latestA?.baseFeePerGas), quantity(latestB?.baseFeePerGas)]
    .some(value => value + fullTip > feeCap)) {
    throw new Error('Observed base fee and planned priority fee exceed the transaction fee cap');
  }
  for (const contract of proposal.contracts) {
    const codes = await both('eth_getCode', [contract.address, 'latest']);
    if (codes.some(code => code !== '0x')) throw new Error(`Predicted address is already occupied: ${contract.name}`);
    const counts = await both('eth_getTransactionCount', [contract.address, 'latest']);
    if (counts.some(value => quantity(value) !== 0n)) {
      throw new Error(`Predicted address has a nonzero nonce: ${contract.name}`);
    }
  }

  await sameChainAndGenesis();
  for (const current of await blocks(tag)) commonBlock(observationA, current, number);
  const finalNonces = await both('eth_getTransactionCount', [proposal.deployer, 'pending']);
  if (finalNonces.some(value => quantity(value) !== nonce)) throw new Error('Deployer nonce changed during the check');

  return {
    format: 'odp-playground-amoy-readiness-1',
    status: 'read-only-observation',
    proposalDigest: packet.proposalDigest,
    chainId: proposal.chainId,
    generationId: proposal.generationId,
    rpcOperators: proposal.rpcOperators,
    operatorIndependence: 'requires-separate-review',
    genesisHash: expectedGenesis,
    commonBlock: { number: String(number), hash: observationA.hash, baseFeeWei: String(baseFee) },
    deployerBalanceWei: String(balanceA),
    deploymentFeeBoundWei: String(reserve),
    predictedAddressesObservedClear: proposal.contracts.length,
    signedOrSent: false,
  };
}

function endpoint(variable) {
  const input = process.env[variable];
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error(`Configure ${variable} with its HTTPS RPC endpoint`);
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
    throw new Error(`Expected an HTTPS RPC endpoint in ${variable}`);
  }
  return url;
}

function rpcReader(url, operator) {
  let sequence = 0;
  return async (method, params) => {
    if (!readMethods.has(method)) throw new Error('Unsupported Amoy read method');
    const id = ++sequence;
    try {
      const response = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        redirect: 'error', signal: AbortSignal.timeout(6000),
      });
      if (!response.ok) throw new Error();
      const value = await response.json();
      if (value?.jsonrpc !== '2.0' || value.id !== id || value.error || !Object.hasOwn(value, 'result')) throw new Error();
      return value.result;
    } catch {
      throw new Error(`Amoy RPC ${operator} did not complete ${method}`);
    }
  };
}

export function configuredAmoyReaders() {
  const [a, b] = ['ODP_AMOY_RPC_A', 'ODP_AMOY_RPC_B'].map(endpoint);
  if (a.origin === b.origin) throw new Error('Configure different RPC origins');
  return [rpcReader(a, 'A'), rpcReader(b, 'B')];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [source, packetPath, genesis, authorization] = process.argv.slice(2);
    if (!source || !packetPath || !genesis || authorization !== '--authorize-read-only-amoy-rpc') {
      throw new Error('Usage: node amoy/readiness.mjs SPECIFICATIONS REVIEW.json GENESIS_HASH --authorize-read-only-amoy-rpc');
    }
    const readers = configuredAmoyReaders();
    const info = await lstat(packetPath);
    if (!info.isFile() || info.size > 128 * 1024) throw new Error('Expected an Amoy review file of up to 128 KiB');
    const tools = await loadReleaseTools(source);
    const { parseJSONBytes } = await tools.fromSource('chain/tools/canonical.mjs');
    const packet = parseJSONBytes(await readFile(packetPath));
    const report = await verifyAmoyReadiness(source, packet, genesis, readers);
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
