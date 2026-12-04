import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runDemoIssuance } from './issue-demo.mjs';
import { checkGeneration, LOCALNET_CHAIN_ID } from './generation.mjs';
import { openLocalnetReadClient } from './read-only-rpc.mjs';
import pin from './specifications-lock.json' with { type: 'json' };
import { startLocalnet } from './start.mjs';

const writeJSON = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const journalName = 'deployment.json';

async function loadReleaseTools(source) {
  const fromSource = relative => import(pathToFileURL(resolve(source, relative)).href);
  const { parseJSONBytes } = await fromSource('chain/tools/canonical.mjs');
  const { roles, releaseHash, deploymentData, expectedRuntime } = await fromSource('chain/deploy/scripts/release.mjs');
  const release = parseJSONBytes(await readFile(resolve(source, 'review/v07-abi8-release/release.json')));
  if (release.abiGeneration !== pin.abiGeneration || releaseHash(release) !== pin.canonicalReleaseHash) {
    throw new Error('Unexpected canonical ABI8 bundle hash');
  }
  const require = createRequire(resolve(source, 'chain/package.json'));
  const { BrowserProvider, Contract, getCreateAddress, keccak256, version } = require('ethers');
  if (version !== '6.17.0') throw new Error('Install the pinned Specifications chain dependencies');
  return { fromSource, release, roles, deploymentData, expectedRuntime, BrowserProvider, Contract, getCreateAddress, keccak256 };
}

async function planContracts(tools, session, nonce) {
  const plans = [];
  const { roles, release, deploymentData, expectedRuntime, getCreateAddress, keccak256 } = tools;
  const [deployer] = session.accounts;
  for (const [name, role] of Object.entries(roles)) {
    const address = getCreateAddress({ from: deployer, nonce }).toLowerCase();
    const registry = plans[0]?.address;
    const creation = await deploymentData(release.contracts[name], role ? [registry] : []);
    const runtime = expectedRuntime(release.contracts[name], {
      registry, address, chainId: BigInt(session.chainId),
    });
    plans.push({
      name, role, address, nonce, registry: registry ?? null,
      creationDataHash: keccak256(creation), runtimeCodeHash: keccak256(runtime),
    });
    nonce++;
  }
  return plans;
}

function buildCatalog(bundleGeneration, journal, session, plans) {
  if (journal.status !== 'complete' || bundleGeneration.generationId !== session.generationId ||
      bundleGeneration.chainId !== session.chainId || bundleGeneration.registry !== plans[0].address ||
      bundleGeneration.registryRuntimeCodeHash !== plans[0].runtimeCodeHash) {
    throw new Error('Canonical deployment result contradicts the local plan');
  }
  for (const planned of plans) {
    const deployed = journal.contracts[planned.name];
    if (!deployed || deployed.address.toLowerCase() !== planned.address || deployed.nonce !== planned.nonce ||
        deployed.runtimeHash !== planned.runtimeCodeHash) {
      throw new Error(`Deployed identity contradicts the local plan: ${planned.name}`);
    }
  }
  const last = journal.contracts[plans.at(-1).name];
  const generation = {
    format: 'odp-playground-generation-1',
    environment: 'localnet',
    generationId: session.generationId,
    chainId: session.chainId,
    status: 'active',
    genesisHash: session.genesisHash,
    deploymentBlock: last.blockNumber,
    deploymentBlockHash: last.blockHash,
    specificationsRevision: pin.revision,
    abiGeneration: pin.abiGeneration,
    releaseHash: pin.canonicalReleaseHash,
    abiDigest: pin.abiDigest,
    registry: { address: bundleGeneration.registry, runtimeCodeHash: bundleGeneration.registryRuntimeCodeHash },
    satellites: bundleGeneration.satellites.map(item => ({
      role: item.role, address: item.address, runtimeCodeHash: item.runtimeCodeHash, registry: bundleGeneration.registry,
    })),
  };
  checkGeneration(generation);
  return generation;
}

async function main() {
  const [mode, source, directory, authorization, action, ...extra] = process.argv.slice(2);
  if (!source || !directory || extra.length || (mode === '--plan' ? authorization !== undefined :
    mode !== '--deploy' || authorization !== '--authorize-local-transactions' ||
    (action !== undefined && !['--issue-demo', '--replay-demo'].includes(action)))) {
    throw new Error('Usage: node localnet/deploy.mjs --plan SPECIFICATIONS NEW_SESSION_DIRECTORY\n' +
      '       node localnet/deploy.mjs --deploy SPECIFICATIONS NEW_SESSION_DIRECTORY --authorize-local-transactions [--issue-demo|--replay-demo]');
  }
  const local = await startLocalnet(source, directory);
  const { session } = local;
  let keepOpen = false;
  let chain;
  try {
    const tools = await loadReleaseTools(source);
    chain = new tools.BrowserProvider(local.provider, Number(LOCALNET_CHAIN_ID), { cacheTimeout: -1 });
    const [deployer] = session.accounts;
    const [identity, genesis, nonce, height] = await Promise.all([
      chain.getNetwork(), chain.getBlock(0), chain.getTransactionCount(deployer, 'pending'), chain.getBlockNumber(),
    ]);
    if (String(identity.chainId) !== LOCALNET_CHAIN_ID || genesis?.hash !== session.genesisHash || nonce !== 0 || height !== 0) {
      throw new Error('Expected a fresh, isolated Localnet before planning a deployment');
    }
    const plans = await planContracts(tools, session, nonce);
    await writeJSON(join(directory, 'deployment-plan.json'), {
      format: 'odp-playground-localnet-deployment-plan-1',
      status: 'planned',
      chainId: session.chainId, genesisHash: session.genesisHash, generationId: session.generationId,
      releaseHash: session.releaseHash, deployer, contracts: plans,
    });
    if (mode === '--plan') {
      console.log(`Prepared ${plans.length} ABI8 contract deployments at block ${height}`);
      return;
    }

    const signer = await chain.getSigner(deployer);
    if ((await signer.getAddress()).toLowerCase() !== deployer) throw new Error('Localnet deployer mismatch');
    const { deployGeneration } = await tools.fromSource('chain/deploy/scripts/deploy-generation.mjs');
    const { manifest, generation: bundleGeneration } = await deployGeneration({
      provider: chain, signer, release: tools.release, approvedHash: pin.canonicalReleaseHash,
      chainId: LOCALNET_CHAIN_ID, generationId: session.generationId,
      manifestPath: resolve(directory, journalName), confirmations: 1,
    });
    const generation = buildCatalog(bundleGeneration, manifest, session, plans);
    const reader = await openLocalnetReadClient(source, session.rpc);
    await reader.checkDeployment(generation);
    await writeJSON(join(directory, 'catalog.json'), { format: 'odp-playground-catalog-1', generations: [generation] });
    if (action) {
      const result = await runDemoIssuance({
        source, directory, session, generation, chain, Contract: tools.Contract,
        abi: tools.release.contracts.ObjectDigitalPassport.abi,
      });
      console.log(`Verified ${result.issuedCount} demo passports; evidence: ${result.directory}`);
      if (action === '--replay-demo') return;
    }
    keepOpen = true;
    console.log(`Verified ${generation.generationId} at ${session.rpc}; catalog: ${join(directory, 'catalog.json')}`);
    let stopping = false;
    const stop = async () => {
      if (stopping) return;
      stopping = true;
      chain?.destroy();
      await local.close();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  } finally {
    if (!keepOpen) {
      chain?.destroy();
      await local.close();
    }
  }
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
