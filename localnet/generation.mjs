import pin from './specifications-lock.json' with { type: 'json' };

export const LOCALNET_CHAIN_ID = '31337';
export const SATELLITE_ROLES = Object.freeze([
  'edition-units',
  'author-attestation',
  'concerns',
  'hosting',
  'profile-directory',
  'relations',
  'institutional-proofs',
  'wallet-document-anchor',
  'statement-journal',
]);

const address = /^0x[0-9a-f]{40}$/;
const hash = /^0x[0-9a-f]{64}$/;
export const isPassportId = value => typeof value === 'string' && /^ODP-[0-9]{4}-(0[1-9]|1[0-2])-[0-9]{9}$/.test(value);
const nonzero = value => /[1-9a-f]/.test(value.slice(2));
const validAddress = value => typeof value === 'string' && address.test(value) && nonzero(value);
const validHash = value => typeof value === 'string' && hash.test(value) && nonzero(value);

function checkContract(contract) {
  if (!validAddress(contract?.address) || !validHash(contract.runtimeCodeHash)) {
    throw new Error('Invalid contract address or runtime hash');
  }
}

export function checkGeneration(generation) {
  if (generation?.format !== 'odp-playground-generation-1' || generation.environment !== 'localnet' ||
      generation.chainId !== LOCALNET_CHAIN_ID) {
    throw new Error('Expected a Localnet generation on chain 31337');
  }
  if (typeof generation.generationId !== 'string' ||
      !/^localnet-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(generation.generationId) ||
      !validHash(generation.genesisHash) || !validHash(generation.deploymentBlockHash) ||
      !Number.isSafeInteger(generation.deploymentBlock) || generation.deploymentBlock < 1 ||
      !['active', 'retired'].includes(generation.status)) {
    throw new Error('Invalid Localnet generation identity');
  }
  if (generation.specificationsRevision !== pin.revision || generation.abiGeneration !== pin.abiGeneration ||
      generation.releaseHash !== pin.canonicalReleaseHash || generation.abiDigest !== pin.abiDigest) {
    throw new Error('Generation is incompatible with the pinned ABI8 release');
  }
  checkContract(generation.registry);
  const satellites = generation.satellites;
  if (!Array.isArray(satellites) || satellites.length !== SATELLITE_ROLES.length ||
      new Set(satellites.map(entry => entry?.role)).size !== SATELLITE_ROLES.length ||
      satellites.some(entry => !SATELLITE_ROLES.includes(entry?.role))) {
    throw new Error('Invalid satellite roster');
  }
  const addresses = new Set([generation.registry.address]);
  for (const satellite of satellites) {
    checkContract(satellite);
    if (addresses.has(satellite.address) || satellite.registry !== generation.registry.address) {
      throw new Error('Invalid satellite address or registry binding');
    }
    addresses.add(satellite.address);
  }
}

export function resolveLocator(catalog, locator, access) {
  if (!isPassportId(locator?.passportId)) throw new Error('A complete Localnet passport locator is required');
  return resolveDeployment(catalog, locator, access);
}

export function resolveDeployment(catalog, locator, access) {
  if (access !== 'read' && access !== 'write') throw new Error('Explicit access mode required');
  if (catalog?.format !== 'odp-playground-catalog-1' || !Array.isArray(catalog.generations)) {
    throw new Error('Unknown experimental catalog format');
  }
  if (locator?.chainId !== LOCALNET_CHAIN_ID || typeof locator.generationId !== 'string' ||
      !validAddress(locator.registry)) {
    throw new Error('A complete Localnet deployment identity is required');
  }
  const candidates = catalog.generations.filter(generation => generation?.generationId === locator.generationId);
  if (candidates.length !== 1) throw new Error('Unknown or ambiguous generation');
  const generation = candidates[0];
  checkGeneration(generation);
  if (generation.registry.address !== locator.registry) throw new Error('Passport locator registry mismatch');
  if (access === 'write' && generation.status !== 'active') throw new Error('Generation has retired from writes');
  return generation;
}

// rpc is a read-only adapter. runtime holds functions backed by the pinned release and Keccak-256.
export async function verifyGeneration(generation, rpc, runtime) {
  checkGeneration(generation);
  if (String(await rpc.chainId()) !== generation.chainId) throw new Error('Live chain ID mismatch');
  const block = generation.deploymentBlock;
  if (await rpc.blockHash(0) !== generation.genesisHash) throw new Error('Live genesis hash mismatch');
  if (await rpc.blockHash(block) !== generation.deploymentBlockHash) throw new Error('Deployment block changed');

  const contracts = [{ ...generation.registry, role: 'registry' }, ...generation.satellites];
  for (const contract of contracts) {
    const expected = runtime.expected(contract.role, {
      chainId: BigInt(generation.chainId),
      registry: generation.registry.address,
      address: contract.address,
    });
    const deployed = await rpc.code(contract.address, block);
    if (typeof deployed !== 'string' || deployed.toLowerCase() !== expected ||
        runtime.hash(expected) !== contract.runtimeCodeHash) {
      throw new Error(`Runtime code mismatch for ${contract.role}`);
    }
    if (contract.role !== 'registry' &&
        (await rpc.registryBinding(contract.address, block))?.toLowerCase() !== generation.registry.address) {
      throw new Error(`Live registry binding mismatch for ${contract.role}`);
    }
  }

  if (await rpc.blockHash(block) !== generation.deploymentBlockHash ||
      await rpc.blockHash(0) !== generation.genesisHash ||
      String(await rpc.chainId()) !== generation.chainId) {
    throw new Error('Localnet changed during verification');
  }
}
