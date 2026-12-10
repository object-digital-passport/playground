import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  ENVIRONMENT_IDS, EnvironmentError, assertSameEnvironment, environmentAvailability, getEnvironment,
  provenanceLabel, resolveWriteTarget, validateManifest,
} from '../web/environments.mjs';

const word = digit => '0x' + digit.repeat(64);
const addr = digit => '0x' + digit.repeat(40);
const registry = addr('a');

function entry(overrides = {}) {
  return {
    environment: 'amoy', chainId: '80002', generationId: 'amoy-gen-1', status: 'deployed', experimental: true,
    sourceCommit: '664455e981ccbbb62859ea5f78495fee316e32b5', abiDigest: 'sha256:' + '1'.repeat(64),
    registry: { address: registry, runtimeCodeHash: word('b') },
    satellites: [{ role: 'concerns', address: addr('c'), runtimeCodeHash: word('d'), registry }],
    ...overrides,
  };
}
const manifest = (...deployments) => ({ schemaVersion: 1, mainnetEnabled: false, deployments });
const refuses = (run, pattern) => assert.throws(run, error => error instanceof EnvironmentError && pattern.test(error.message));

test('the checked-in manifest is valid, empty and keeps Mainnet disabled', async () => {
  const checkedIn = JSON.parse(await readFile(new URL('../deployments/manifest.json', import.meta.url), 'utf8'));
  validateManifest(checkedIn);
  assert.equal(checkedIn.mainnetEnabled, false);
  assert.deepEqual(checkedIn.deployments, []);
});

test('four environments exist with distinct chain identities', () => {
  assert.deepEqual(ENVIRONMENT_IDS, ['demo', 'localnet', 'amoy', 'mainnet-pilot']);
  assert.deepEqual(ENVIRONMENT_IDS.map(id => getEnvironment(id).chainId), [null, '31337', '80002', '137']);
  refuses(() => getEnvironment('production'), /Unknown environment/);
  refuses(() => getEnvironment('__proto__'), /Unknown environment/);
});

test('remote environments stay unavailable until a deployed manifest entry exists', () => {
  const empty = manifest();
  assert.equal(environmentAvailability('demo', empty).available, true);
  assert.equal(environmentAvailability('localnet', empty).available, true);
  assert.equal(environmentAvailability('amoy', empty).available, false);
  assert.equal(environmentAvailability('mainnet-pilot', empty).available, false);
  assert.match(environmentAvailability('mainnet-pilot', empty).reason, /disabled by default/);
  assert.equal(environmentAvailability('amoy', manifest(entry({ status: 'prepared' }))).available, false);
  assert.equal(environmentAvailability('amoy', manifest(entry())).available, true);
  assert.equal(environmentAvailability('amoy', manifest(entry({ status: 'retired' }))).available, false);
});

test('Mainnet entries cannot make Mainnet available unless the manifest enables it', () => {
  const mainnet = entry({ environment: 'mainnet-pilot', chainId: '137', generationId: 'main-1' });
  refuses(() => validateManifest(manifest(mainnet)), /mainnetEnabled/);
  const enabled = { ...manifest(mainnet), mainnetEnabled: true };
  assert.equal(environmentAvailability('mainnet-pilot', enabled).available, true);
});

test('a mismatched chain ID, environment or label is refused', () => {
  refuses(() => validateManifest(manifest(entry({ chainId: '137' }))), /does not belong to Polygon Amoy/);
  refuses(() => validateManifest(manifest(entry({ environment: 'demo', chainId: null }))), /Demo has no deployments/);
  refuses(() => validateManifest(manifest(entry({ environment: 'staging' }))), /Unknown environment/);
  refuses(() => validateManifest(manifest(entry({ experimental: false }))), /experimental/);
  refuses(() => validateManifest(manifest(entry({ experimental: undefined }))), /experimental/);
  assertSameEnvironment('localnet', { environment: 'localnet', chainId: '31337' });
  refuses(() => assertSameEnvironment('localnet', { environment: 'amoy', chainId: '80002' }), /belongs to amoy/);
  refuses(() => assertSameEnvironment('amoy', { environment: 'amoy', chainId: '31337' }), /Chain ID 31337/);
  refuses(() => assertSameEnvironment('amoy', undefined), /belongs to undefined/);
});

test('malformed pins are refused', () => {
  refuses(() => validateManifest(manifest(entry({ sourceCommit: 'main' }))), /source commit/);
  refuses(() => validateManifest(manifest(entry({ abiDigest: '0x1234' }))), /abiDigest/);
  refuses(() => validateManifest(manifest(entry({ registry: { address: addr('0'), runtimeCodeHash: word('b') } }))), /registry/);
  refuses(() => validateManifest(manifest(entry({ registry: { address: registry, runtimeCodeHash: '0x12' } }))), /registry/);
  refuses(() => validateManifest(manifest(entry({ satellites: [] }))), /satellite roster/);
  refuses(() => validateManifest(manifest(entry({
    satellites: [{ role: 'concerns', address: addr('c'), runtimeCodeHash: word('d'), registry: addr('e') }],
  }))), /satellite binding/);
  refuses(() => validateManifest({ schemaVersion: 2, mainnetEnabled: false, deployments: [] }), /Unsupported/);
  refuses(() => validateManifest({ schemaVersion: 1, deployments: [] }), /Unsupported/);
  refuses(() => validateManifest(manifest(entry(), entry())), /Duplicate generation/);
  refuses(() => validateManifest(manifest(entry(), entry({ generationId: 'amoy-gen-2' }))), /Registry shared/);
});

test('writes resolve only to the exact deployed generation', () => {
  const deployed = manifest(entry());
  const target = { environment: 'amoy', chainId: '80002', generationId: 'amoy-gen-1', registry };
  assert.equal(resolveWriteTarget(deployed, target).generationId, 'amoy-gen-1');
  assert.equal(resolveWriteTarget(deployed, { ...target, chainId: 80002, registry: registry.toUpperCase().replace('0X', '0x') }).registry.address, registry);
  refuses(() => resolveWriteTarget(deployed, { ...target, generationId: 'amoy-gen' }), /Unknown or ambiguous/);
  refuses(() => resolveWriteTarget(deployed, { ...target, chainId: '137' }), /Unknown or ambiguous/);
  refuses(() => resolveWriteTarget(deployed, { ...target, environment: 'localnet' }), /Unknown or ambiguous/);
  refuses(() => resolveWriteTarget(deployed, { ...target, registry: addr('f') }), /Registry does not match/);
  refuses(() => resolveWriteTarget(deployed, { environment: 'amoy', generationId: 'amoy-gen-1' }), /complete generation/);
  refuses(() => resolveWriteTarget(deployed, { environment: 'demo' }), /never writes/);
  refuses(() => resolveWriteTarget(manifest(entry({ status: 'prepared' })), target), /not deployed/);
  refuses(() => resolveWriteTarget(manifest(entry({ status: 'retired' })), target), /retired/);
  refuses(() => resolveWriteTarget(manifest(), target), /Unknown or ambiguous/);
  refuses(() => resolveWriteTarget(manifest(), { ...target, environment: 'mainnet-pilot', chainId: '137' }), /disabled/);
});

test('every result carries a label that separates simulation from experimental chain records', () => {
  assert.match(provenanceLabel('demo'), /Simulated/);
  assert.match(provenanceLabel('demo'), /not registered/);
  for (const id of ['localnet', 'amoy', 'mainnet-pilot']) {
    assert.match(provenanceLabel(id), /Experimental/);
    assert.match(provenanceLabel(id), /not a production passport/);
  }
});
