import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import pin from '../localnet/specifications-lock.json' with { type: 'json' };
import { verifyInputs } from '../localnet/verify-inputs.mjs';

export async function loadReleaseTools(source) {
  await verifyInputs(source);
  const fromSource = relative => import(pathToFileURL(resolve(source, relative)).href);
  const { parseJSONBytes } = await fromSource('chain/tools/canonical.mjs');
  const { roles, releaseHash, deploymentData, expectedRuntime } = await fromSource('chain/deploy/scripts/release.mjs');
  const release = parseJSONBytes(await readFile(resolve(source, 'review/v07-abi8-release/release.json')));
  if (release.abiGeneration !== pin.abiGeneration || releaseHash(release) !== pin.canonicalReleaseHash) {
    throw new Error('Unexpected canonical ABI8 bundle hash');
  }
  const require = createRequire(resolve(source, 'chain/package.json'));
  const { BrowserProvider, Contract, Interface, Transaction, getAddress, getCreateAddress, keccak256, version } = require('ethers');
  if (version !== '6.17.0') throw new Error('Install the pinned Specifications chain dependencies');
  return { fromSource, release, roles, deploymentData, expectedRuntime, BrowserProvider, Contract, Interface, Transaction, getAddress, getCreateAddress, keccak256 };
}

export async function planContracts(tools, { deployer, chainId, nonce }) {
  const plans = [];
  const { roles, release, deploymentData, expectedRuntime, getCreateAddress, keccak256 } = tools;
  for (const [name, role] of Object.entries(roles)) {
    const address = getCreateAddress({ from: deployer, nonce }).toLowerCase();
    const registry = plans[0]?.address;
    const creation = await deploymentData(release.contracts[name], role ? [registry] : []);
    const runtime = expectedRuntime(release.contracts[name], {
      registry, address, chainId: BigInt(chainId),
    });
    plans.push({
      name, role, address, nonce, registry: registry ?? null,
      creationDataHash: keccak256(creation), runtimeCodeHash: keccak256(runtime),
    });
    nonce++;
  }
  return plans;
}
