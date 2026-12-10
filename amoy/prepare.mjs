import { lstat, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { loadReleaseTools, planContracts } from '../integrations/deployment-plan.mjs';
import pin from '../localnet/specifications-lock.json' with { type: 'json' };

const chainId = '80002';
const inputFields = ['chainId', 'generationId', 'deployer', 'rpcOperators', 'confirmations', 'budget'];
const budgetFields = ['gasLimits', 'maxFeePerGas', 'maxPriorityFeePerGas', 'maxTotalFeeWei'];

function checkRequest(input) {
  if (!input || Object.keys(input).some(key => !inputFields.includes(key)) || input.chainId !== chainId ||
      typeof input.generationId !== 'string' || !/^amoy-[a-z0-9][a-z0-9-]{1,86}[a-z0-9]$/.test(input.generationId)) {
    throw new Error('Expected an Amoy deployment request for chain 80002 and an amoy-* generation ID');
  }
  if (typeof input.deployer !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(input.deployer) ||
      !/[1-9a-f]/i.test(input.deployer.slice(2))) {
    throw new Error('Expected the dedicated test account public address');
  }
  if (!Array.isArray(input.rpcOperators) || input.rpcOperators.length !== 2 ||
      input.rpcOperators.some(label => typeof label !== 'string' || !/^[a-z0-9][a-z0-9 ._-]{0,63}$/i.test(label)) ||
      input.rpcOperators[0].trim().toLowerCase() === input.rpcOperators[1].trim().toLowerCase()) {
    throw new Error('Provide two distinct RPC operator labels without endpoint URLs or credentials');
  }
  if (!Number.isSafeInteger(input.confirmations) || input.confirmations < 1) {
    throw new Error('Provide a positive confirmation count');
  }
  if (!input.budget?.gasLimits || Object.keys(input.budget).some(key => !budgetFields.includes(key))) {
    throw new Error('Provide only the ABI8 gas limits and fee caps');
  }
}

export async function prepareAmoyReview(source, requestPath) {
  const file = await lstat(requestPath);
  if (!file.isFile() || file.size > 64 * 1024) throw new Error('Expected an Amoy request file of up to 64 KiB');
  const tools = await loadReleaseTools(source);
  const { parseJSONBytes } = await tools.fromSource('chain/tools/canonical.mjs');
  return buildAmoyReview(tools, parseJSONBytes(await readFile(requestPath)));
}

export async function buildAmoyReview(tools, request) {
  const { canonicalHash } = await tools.fromSource('chain/tools/canonical.mjs');
  checkRequest(request);
  const deployer = tools.getAddress(request.deployer).toLowerCase();
  const { validateSpendPolicy } = await tools.fromSource('chain/deploy/scripts/spend-policy.mjs');
  const budget = validateSpendPolicy(request.budget);
  const contracts = await planContracts(tools, { deployer, chainId, nonce: 0 });
  const maximumDeploymentFeeWei = contracts
    .reduce((sum, contract) => sum + BigInt(budget.gasLimits[contract.name]), 0n) * BigInt(budget.maxFeePerGas);
  const proposal = {
    format: 'odp-playground-amoy-deployment-review-1',
    environment: 'amoy',
    chainId,
    status: 'prepared-for-review',
    generationId: request.generationId,
    deployer,
    assumedStartNonce: 0,
    confirmations: request.confirmations,
    rpcOperators: request.rpcOperators,
    specificationsRevision: pin.revision,
    releaseHash: pin.canonicalReleaseHash,
    abiGeneration: pin.abiGeneration,
    abiDigest: pin.abiDigest,
    budget: { ...budget, maximumDeploymentFeeWei: String(maximumDeploymentFeeWei) },
    contracts,
    evidence: {
      operatorIndependence: 'not-verified',
      commonBlock: 'not-verified',
      deployerBalance: 'not-verified',
      deployerNonce: 'not-verified',
      deployment: 'not-started',
    },
  };
  const proposalDigest = canonicalHash(proposal);
  return {
    proposal,
    proposalDigest,
    recoveryJournalTemplate: {
      format: 'odp-playground-amoy-journal-1',
      proposalDigest,
      chainId,
      generationId: proposal.generationId,
      deployer,
      status: 'not-started',
      entries: contracts.map(contract => ({
        contract: contract.name, nonce: contract.nonce, expectedAddress: contract.address, status: 'planned',
        transactionHash: null, observedBlockNumber: null, observedBlockHash: null,
      })),
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [source, request] = process.argv.slice(2);
    if (!source || !request) throw new Error('Usage: node amoy/prepare.mjs SPECIFICATIONS REQUEST.json');
    console.log(JSON.stringify(await prepareAmoyReview(source, request), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
