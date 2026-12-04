import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkGeneration, resolveLocator, SATELLITE_ROLES, verifyGeneration } from '../localnet/generation.mjs';
import pin from '../localnet/specifications-lock.json' with { type: 'json' };

const address = value => '0x' + value.toString(16).padStart(40, '0');
const hash = value => '0x' + value.toString(16).padStart(64, '0');
const contract = index => ({ address: address(index), runtimeCodeHash: hash(100 + index) });
const manifest = () => ({
  format: 'odp-playground-generation-1',
  environment: 'localnet',
  chainId: '31337',
  generationId: 'localnet-e30cc09a-5788-41d2-9aef-8402a462bb08',
  genesisHash: hash(20),
  deploymentBlock: 10,
  deploymentBlockHash: hash(21),
  status: 'active',
  specificationsRevision: pin.revision,
  abiGeneration: pin.abiGeneration,
  releaseHash: pin.canonicalReleaseHash,
  abiDigest: pin.abiDigest,
  registry: contract(1),
  satellites: SATELLITE_ROLES.map((role, index) => ({ ...contract(index + 2), role, registry: address(1) })),
});
const catalog = (...generations) => ({ format: 'odp-playground-catalog-1', generations });
const locate = generation => ({
  generationId: generation.generationId,
  chainId: generation.chainId,
  registry: generation.registry.address,
  passportId: 'ODP-2026-12-000000001',
});

test('rejects unknown, ambiguous, incomplete and wrong-chain locators', () => {
  const generation = manifest();
  const locator = locate(generation);
  assert.equal(resolveLocator(catalog(generation), locator, 'write'), generation);
  assert.throws(() => resolveLocator(catalog(generation, generation), locator, 'read'), /ambiguous/);
  assert.throws(() => resolveLocator(catalog(), locator, 'read'), /unknown/i);
  assert.throws(() => resolveLocator({}, locator, 'read'), /catalog/);
  assert.throws(() => resolveLocator(catalog(generation), { ...locator, registry: address(11) }, 'read'), /registry mismatch/);
  assert.throws(() => resolveLocator(catalog(generation), { ...locator, chainId: '137' }, 'write'), /complete/);
  assert.throws(() => resolveLocator(catalog(generation), { ...locator, passportId: '000000001' }, 'read'), /complete/);
});

test('same registry address after a reset does not authorize a write through a retired locator', () => {
  const retired = { ...manifest(), status: 'retired' };
  const reset = {
    ...manifest(),
    generationId: 'localnet-defab477-92ab-4fd2-98d1-d34f6c87eddb',
    deploymentBlockHash: hash(22),
  };
  const entries = catalog(retired, reset);
  assert.throws(() => resolveLocator(entries, locate(retired), 'write'), /retired/);
  assert.equal(resolveLocator(entries, locate(retired), 'read'), retired);
  assert.equal(resolveLocator(entries, locate(reset), 'write'), reset);
});

test('rejects an unpinned ABI, bad satellite binding and a missing or duplicate satellite', () => {
  const generation = manifest();
  assert.throws(() => checkGeneration({ ...generation, abiDigest: 'sha256:wrong' }), /pinned ABI8/);
  assert.throws(() => checkGeneration({ ...generation, satellites: generation.satellites.slice(1) }), /roster/);
  const [first, ...rest] = generation.satellites;
  assert.throws(() => checkGeneration({ ...generation, satellites: [{ ...first, role: rest[0].role }, ...rest] }), /roster/);
  assert.throws(() => checkGeneration({ ...generation, satellites: [{ ...first, registry: address(11) }, ...rest] }), /binding/);
});

function fakeChain(generation) {
  const codeBytes = value => '0x60' + value.slice(-2);
  const rpc = {
    chainId: async () => 31337n,
    blockHash: async number => number === 0 ? generation.genesisHash : generation.deploymentBlockHash,
    code: async (target, block) => {
      assert.equal(block, generation.deploymentBlock);
      return codeBytes(target);
    },
    registryBinding: async (target, block) => {
      assert.equal(block, generation.deploymentBlock);
      return generation.registry.address;
    },
  };
  const runtime = {
    expected(role, args) {
      assert.equal(args.chainId, 31337n);
      assert.equal(args.registry, generation.registry.address);
      assert.equal(args.address, role === 'registry' ? generation.registry.address :
        generation.satellites.find(satellite => satellite.role === role).address);
      return codeBytes(args.address);
    },
    hash: expected => hash(100 + parseInt(expected.slice(-2), 16)),
  };
  return { rpc, runtime };
}

test('verifies pinned runtimes and bindings at the deployment block', async () => {
  const generation = manifest();
  const { rpc, runtime } = fakeChain(generation);
  await verifyGeneration(generation, rpc, runtime);
  await assert.rejects(verifyGeneration(generation, { ...rpc, chainId: async () => 80002n }, runtime), /chain ID/);
  await assert.rejects(verifyGeneration(generation, { ...rpc, blockHash: async () => hash(90) }, runtime), /genesis/);
  await assert.rejects(verifyGeneration(generation, {
    ...rpc, blockHash: async n => n === 0 ? generation.genesisHash : hash(90),
  }, runtime), /Deployment block changed/);
  await assert.rejects(verifyGeneration(generation, { ...rpc, code: async () => '0x6000' }, runtime), /Runtime code/);
  await assert.rejects(verifyGeneration(generation, { ...rpc, registryBinding: async () => address(11) }, runtime),
    /Live registry binding/);
  await assert.rejects(verifyGeneration(generation, rpc, { ...runtime, hash: () => hash(1) }), /Runtime code/);
});

test('detects a reset during multi-read generation verification', async () => {
  const generation = manifest();
  const { rpc, runtime } = fakeChain(generation);
  let deploymentReads = 0;
  const racingRpc = {
    ...rpc,
    blockHash: async n => n === 0 ? generation.genesisHash :
      ++deploymentReads === 1 ? generation.deploymentBlockHash : hash(99),
  };
  await assert.rejects(verifyGeneration(generation, racingRpc, runtime), /changed during verification/);
});
