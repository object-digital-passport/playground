// Environment registry and isolation rules shared by the browser UI, the Node tools and the tests.
// Pure data and functions: no network, no wallet, no filesystem.

export const ENVIRONMENTS = Object.freeze({
  demo: Object.freeze({
    id: 'demo',
    label: 'Demo',
    chainId: null,
    writes: 'none',
    summary: 'Synthetic data in this browser. No blockchain reads or writes.',
  }),
  localnet: Object.freeze({
    id: 'localnet',
    label: 'Localnet',
    chainId: '31337',
    writes: 'disposable-local-chain',
    summary: 'A disposable local chain on this computer. State is lost when it stops.',
  }),
  amoy: Object.freeze({
    id: 'amoy',
    label: 'Polygon Amoy',
    chainId: '80002',
    writes: 'public-testnet',
    summary: 'Public Polygon testnet. Records are public and may disappear.',
    requirement: 'Needs a separately approved deployment and a verified manifest entry.',
  }),
  'mainnet-pilot': Object.freeze({
    id: 'mainnet-pilot',
    label: 'Mainnet Pilot',
    chainId: '137',
    writes: 'real-funds',
    summary: 'Separate experimental contracts on Polygon Mainnet. Real fees.',
    requirement: 'Disabled by default. Needs a named approval, budget and reviewed artifacts (docs/MAINNET_PILOT.md).',
  }),
});

export const ENVIRONMENT_IDS = Object.freeze(Object.keys(ENVIRONMENTS));
export const DEPLOYMENT_STATUSES = Object.freeze(['prepared', 'deployed', 'retired']);

const address = /^0x[0-9a-f]{40}$/;
const hash = /^0x[0-9a-f]{64}$/;
const commit = /^[0-9a-f]{40}$/;
const isNonzero = value => /[1-9a-f]/.test(value.slice(2));

export class EnvironmentError extends Error {}

export function getEnvironment(id) {
  const environment = Object.hasOwn(ENVIRONMENTS, id) ? ENVIRONMENTS[id] : undefined;
  if (!environment) throw new EnvironmentError(`Unknown environment: ${String(id).slice(0, 40)}`);
  return environment;
}

function contract(entry, where) {
  if (typeof entry?.address !== 'string' || !address.test(entry.address) || !isNonzero(entry.address) ||
      typeof entry.runtimeCodeHash !== 'string' || !hash.test(entry.runtimeCodeHash) || !isNonzero(entry.runtimeCodeHash)) {
    throw new EnvironmentError(`${where}: invalid address or runtime code hash`);
  }
}

function checkDeployment(entry, index, mainnetEnabled) {
  const where = `deployments[${index}]`;
  if (!entry || typeof entry !== 'object') throw new EnvironmentError(`${where}: expected an object`);
  if (entry.environment === 'demo') throw new EnvironmentError(`${where}: Demo has no deployments`);
  const environment = getEnvironment(entry.environment);
  if (entry.chainId !== environment.chainId) {
    throw new EnvironmentError(`${where}: chain ID ${String(entry.chainId)} does not belong to ${environment.label}`);
  }
  if (entry.environment === 'mainnet-pilot' && mainnetEnabled !== true) {
    throw new EnvironmentError(`${where}: Mainnet Pilot entries need mainnetEnabled`);
  }
  if (entry.experimental !== true) throw new EnvironmentError(`${where}: deployments must be labelled experimental`);
  if (!DEPLOYMENT_STATUSES.includes(entry.status)) throw new EnvironmentError(`${where}: unknown status`);
  if (typeof entry.generationId !== 'string' || !entry.generationId) {
    throw new EnvironmentError(`${where}: generationId is required`);
  }
  if (typeof entry.sourceCommit !== 'string' || !commit.test(entry.sourceCommit)) {
    throw new EnvironmentError(`${where}: a full source commit is required`);
  }
  if (typeof entry.abiDigest !== 'string' || !entry.abiDigest.startsWith('sha256:')) {
    throw new EnvironmentError(`${where}: abiDigest is required`);
  }
  contract(entry.registry, `${where}.registry`);
  if (!Array.isArray(entry.satellites) || entry.satellites.length === 0) {
    throw new EnvironmentError(`${where}: the satellite roster is required`);
  }
  const seen = new Set([entry.registry.address]);
  for (const satellite of entry.satellites) {
    contract(satellite, `${where}.satellites`);
    if (satellite.registry !== entry.registry.address || seen.has(satellite.address)) {
      throw new EnvironmentError(`${where}: invalid satellite binding`);
    }
    seen.add(satellite.address);
  }
}

// Throws on any malformed manifest. An empty manifest is valid and means nothing is deployed.
export function validateManifest(manifest) {
  if (manifest?.schemaVersion !== 1 || !Array.isArray(manifest.deployments) ||
      typeof manifest.mainnetEnabled !== 'boolean') {
    throw new EnvironmentError('Unsupported deployment manifest');
  }
  manifest.deployments.forEach((entry, index) => checkDeployment(entry, index, manifest.mainnetEnabled));
  const keys = manifest.deployments.map(entry => `${entry.chainId}/${entry.generationId}`);
  if (new Set(keys).size !== keys.length) throw new EnvironmentError('Duplicate generation in the manifest');
  const registries = manifest.deployments.map(entry => `${entry.chainId}/${entry.registry.address}`);
  if (new Set(registries).size !== registries.length) throw new EnvironmentError('Registry shared by two generations');
  return manifest;
}

// What the UI may offer for an environment. Remote environments stay unavailable until a deployed,
// non-retired entry exists in a valid manifest. Demo and Localnet need no manifest.
export function environmentAvailability(id, manifest) {
  const environment = getEnvironment(id);
  if (id === 'demo' || id === 'localnet') return { available: true, reason: null };
  validateManifest(manifest);
  if (id === 'mainnet-pilot' && !manifest.mainnetEnabled) {
    return { available: false, reason: 'Mainnet Pilot is disabled by default.' };
  }
  const live = manifest.deployments.some(entry => entry.environment === id && entry.status === 'deployed');
  return live ? { available: true, reason: null } : { available: false, reason: environment.requirement };
}

// A comparison that never coerces or substitutes: any difference is refused.
export function assertSameEnvironment(expected, observed) {
  getEnvironment(expected);
  if (observed?.environment !== expected) {
    throw new EnvironmentError(`This record belongs to ${String(observed?.environment)}, not ${expected}`);
  }
  const environment = ENVIRONMENTS[expected];
  if (String(observed.chainId ?? null) !== String(environment.chainId)) {
    throw new EnvironmentError(`Chain ID ${String(observed.chainId)} does not belong to ${environment.label}`);
  }
}

// Resolve the exact deployment a write may target. Short or partial identifiers are refused.
export function resolveWriteTarget(manifest, target) {
  validateManifest(manifest);
  const environment = getEnvironment(target?.environment);
  if (environment.writes === 'none') throw new EnvironmentError(`${environment.label} never writes to a chain`);
  if (target.environment === 'mainnet-pilot' && !manifest.mainnetEnabled) {
    throw new EnvironmentError('Mainnet Pilot is disabled');
  }
  if (typeof target.generationId !== 'string' || typeof target.registry !== 'string' || target.chainId === undefined) {
    throw new EnvironmentError('A complete generation, chain ID and registry are required');
  }
  const matches = manifest.deployments.filter(entry => entry.environment === target.environment &&
    entry.chainId === String(target.chainId) && entry.generationId === target.generationId);
  if (matches.length !== 1) throw new EnvironmentError('Unknown or ambiguous deployment');
  const [entry] = matches;
  if (entry.registry.address !== target.registry.toLowerCase()) throw new EnvironmentError('Registry does not match');
  if (entry.status === 'prepared') throw new EnvironmentError('This deployment was prepared but is not deployed');
  if (entry.status === 'retired') throw new EnvironmentError('This generation is retired for writes');
  return entry;
}

// Text that every screen and export for a result must carry.
export function provenanceLabel(id) {
  const environment = getEnvironment(id);
  if (id === 'demo') return 'Simulated · not registered on any chain';
  return `Experimental · ${environment.label} · not a production passport`;
}
