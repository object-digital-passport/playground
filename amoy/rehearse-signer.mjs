import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadReleaseTools } from '../integrations/deployment-plan.mjs';
import { buildAmoyReview } from './prepare.mjs';
import { checkSignedDeployments, unsignedDeployments } from './signer-handoff.mjs';
import { verifyAmoyDeployment } from './verify-deployment.mjs';
import { verifyAmoyPassport } from './verify-passport.mjs';

const [source, authorize] = process.argv.slice(2);
if (!source || authorize !== '--authorize-local-transactions') {
  throw new Error('Usage: node amoy/rehearse-signer.mjs SPECIFICATIONS --authorize-local-transactions');
}
const tools = await loadReleaseTools(source);
const project = resolve(source, 'chain');
const require = createRequire(resolve(project, 'package.json'));
const { createHardhatRuntimeEnvironment } = await import(pathToFileURL(require.resolve('hardhat/hre')));
const { BrowserProvider, Wallet, Transaction, parseEther } = require('ethers');
const signer = Wallet.createRandom();
const hre = await createHardhatRuntimeEnvironment({
  networks: { fixture: {
    type: 'edr-simulated', chainType: 'l1', chainId: 80002, hardfork: 'shanghai',
    accounts: [{ privateKey: signer.privateKey, balance: parseEther('20') }],
  } },
}, {}, project);
const network = await hre.network.create('fixture');
const provider = new BrowserProvider(network.provider, 80002, { cacheTimeout: -1 });
try {
  const [genesis, chainId] = await Promise.all([
    provider.send('eth_getBlockByNumber', ['0x0', false]), provider.send('eth_chainId', []),
  ]);
  assert.equal(chainId, '0x13882');
  const packet = await buildAmoyReview(tools, {
    chainId: '80002', generationId: 'amoy-local-signer-fixture', deployer: signer.address,
    rpcOperators: ['Local reader A', 'Local reader B'], confirmations: 2,
    budget: {
      gasLimits: Object.fromEntries(Object.keys(tools.roles).map(name => [name, '8000000'])),
      maxFeePerGas: '50000000000', maxPriorityFeePerGas: '1000000000', maxTotalFeeWei: '4000000000000000000',
    },
  });
  const { requests } = await unsignedDeployments(tools, packet);
  const sign = (request, overrides = {}) => {
    const tx = Transaction.from(request.unsignedTransaction);
    return signer.signTransaction({ type: tx.type, chainId: tx.chainId, nonce: tx.nonce, data: tx.data,
      gasLimit: tx.gasLimit, maxFeePerGas: tx.maxFeePerGas, maxPriorityFeePerGas: tx.maxPriorityFeePerGas,
      ...overrides });
  };
  const signed = await Promise.all(requests.map(request => sign(request)));
  const mismatched = [...signed];
  mismatched[0] = await sign(requests[0], { chainId: 137 });
  await assert.rejects(checkSignedDeployments(tools, packet, mismatched), /differs from the reviewed intent/);
  mismatched[0] = await sign(requests[0], { maxFeePerGas: 51_000_000_000n });
  await assert.rejects(checkSignedDeployments(tools, packet, mismatched), /differs from the reviewed intent/);
  const journal = await checkSignedDeployments(tools, packet, signed);
  for (const [index, raw] of signed.entries()) {
    const transaction = await provider.broadcastTransaction(raw);
    assert.equal(transaction.hash, journal.entries[index].transactionHash);
    assert.equal((await transaction.wait(1, 120000)).status, 1);
  }
  const readers = Array.from({ length: 2 }, () => (method, params) =>
    network.provider.request({ method, params }));
  const mineConfirmation = () => network.provider.request({ method: 'evm_mine', params: [] });
  await assert.rejects(verifyAmoyDeployment(source, packet, journal, genesis.hash, readers),
    /Deployment lacks requested confirmations/);
  await mineConfirmation();
  const result = await verifyAmoyDeployment(source, packet, journal, genesis.hash, readers);
  const schema = JSON.parse(await readFile(resolve(source, 'schema/bundle-0.7/generation.schema.json'), 'utf8'));
  const Ajv = require('ajv/dist/2020.js').default;
  const validate = new Ajv().compile(schema);
  const candidate = result.bundleGenerationCandidate;
  assert.equal(validate(candidate), true, JSON.stringify(validate.errors));
  assert.equal(candidate.registry, result.deployments[0].address);
  assert.equal(candidate.satellites.length, 9);
  assert.equal(result.publication, 'pending-separate-review');
  const registry = new tools.Contract(candidate.registry, tools.release.contracts.ObjectDigitalPassport.abi, signer.connect(provider));
  const { prepareIssuance } = await tools.fromSource('chain/tools/passport.mjs');
  const { canonicalHash, sha256 } = await tools.fromSource('chain/tools/canonical.mjs');
  const payload = await readFile(new URL('../fixtures/demo-report.txt', import.meta.url));
  const fileHash = 'sha256:' + sha256(payload).slice(2);
  const issuedAt = new Date((await provider.getBlock('latest')).timestamp * 1000);
  const utcIso8601 = issuedAt.toISOString().replace('.000Z', 'Z');
  const document = {
    version: '0.7', passportId: null, title: 'Synthetic Amoy fixture', authorName: 'ODP Playground fixture',
    shortDescription: 'Isolated development network passport', description: 'Synthetic verification fixture',
    domain: 'odp_playground', objectType: 'digital', contentClass: 'static', status: 'produced_object',
    aiStatus: 'none', verificationMethod: 'self_asserted', edition: { model: 'unique' }, idGranularity: 'item',
    anchors: [{ type: 'file_hash', hash: fileHash }], year: issuedAt.getUTCFullYear(), month: issuedAt.getUTCMonth() + 1, registeredAt: issuedAt.getTime() / 1000,
    registration: { ianaTimeZone: 'UTC', localIso8601: utcIso8601.replace('Z', '+00:00'), utcIso8601 },
    digital: { subtype: 'document', format: 'text/plain', fileHash, fileSize: payload.length },
  };
  const { mint } = await prepareIssuance(document, { issuer: signer.address, issuerType: 'B' });
  const operationId = canonicalHash(['odp-playground-amoy-signer-fixture', candidate.registry]);
  assert.equal((await (await registry.registerCreator('0x42')).wait(1, 120000)).status, 1);
  assert.equal((await (await registry.mintDigital(mint, operationId)).wait(1, 120000)).status, 1);
  const { passportId } = await registry.getMintOperation(signer.address, operationId);
  const locator = { chainId: candidate.chainId, generationId: candidate.generationId, registry: candidate.registry, passportId };
  await mineConfirmation();
  const passport = await verifyAmoyPassport(source, locator, result, document, genesis.hash, readers);
  assert.equal(passport.integrity, true);
  assert.equal(passport.issuer, signer.address.toLowerCase());
  assert.equal(passport.revoked, false);
  await assert.rejects(verifyAmoyPassport(source, { ...locator, generationId: 'wrong' }, result,
    document, genesis.hash, readers), /trusted Amoy deployment observation/);
  await assert.rejects(verifyAmoyPassport(source, locator, result, { ...document, title: 'Changed title' },
    genesis.hash, readers), /Hash mismatch/);
  const divergentReader = async (method, params) => method === 'eth_call' ? '0x' : readers[1](method, params);
  await assert.rejects(verifyAmoyPassport(source, locator, result, document, genesis.hash,
    [readers[0], divergentReader]), /RPC readers disagree/);
  const wrongAnchor = {
    ...result, commonBlock: { ...result.commonBlock, hash: canonicalHash('different deployment block') },
  };
  await assert.rejects(verifyAmoyPassport(source, locator, wrongAnchor, document, genesis.hash, readers),
    /Trusted deployment block hash has changed/);

  const revocation = await (await registry.revokePassport(passportId, canonicalHash('synthetic recall'))).wait(1, 120000);
  assert.equal(revocation.status, 1);
  const beforeConfirmation = await verifyAmoyPassport(source, locator, result, document, genesis.hash, readers);
  assert.equal(beforeConfirmation.revoked, false);
  assert.equal(BigInt(beforeConfirmation.snapshot.number), BigInt(revocation.blockNumber) - 1n);
  await mineConfirmation();
  const revokedPassport = await verifyAmoyPassport(source, locator, result, document, genesis.hash, readers);
  assert.equal(revokedPassport.revoked, true);
  assert.equal(revokedPassport.integrity, true);
  assert.equal(revokedPassport.registeredOnChainAt, passport.registeredOnChainAt);
  assert.ok(BigInt(revokedPassport.snapshot.number) > BigInt(passport.snapshot.number));
  console.log(JSON.stringify({ environment: 'isolated-hardhat', readerTopology: 'two-adapters-one-local-node', ...result, passport, beforeConfirmation, revokedPassport }, null, 2));
} finally {
  provider.destroy();
  await network.close();
}
