import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { serveIssuancePreparation } from '../integrations/serve.mjs';
import { openIssuanceStatus } from '../integrations/status.mjs';
import pin from '../localnet/specifications-lock.json' with { type: 'json' };

const exec = promisify(execFile);
const source = process.env.ODP_SPECIFICATIONS;
const localFile = path => fileURLToPath(new URL(path, import.meta.url));
const verifier = localFile('../localnet/verify-locator.mjs');
const preparer = localFile('../localnet/prepare-issuance.mjs');
const reconciler = localFile('../localnet/reconcile-issuance.mjs');
const receiptVerifier = localFile('../localnet/verify-mint-receipt.mjs');
const hex = (value, width) => '0x' + value.toString(16).padStart(width, '0');

test('locator CLI checks the pinned ABI8 roster through read-only JSON-RPC', { timeout: 20000 }, async t => {
  assert.ok(source, 'Set ODP_SPECIFICATIONS to the pinned checkout and install its chain dependencies first');
  const require = createRequire(resolve(source, 'chain/package.json'));
  const { Interface, keccak256 } = require('ethers');
  const { roles, expectedRuntime } = await import(pathToFileURL(resolve(source, 'chain/deploy/scripts/release.mjs')));
  const release = JSON.parse(await readFile(resolve(source, 'review/v07-abi8-release/release.json'), 'utf8'));
  const genesisHash = hex(40, 64);
  const deploymentBlockHash = hex(41, 64);
  const registryAddress = hex(16, 40);
  const contracts = Object.entries(roles).map(([name, role], index) => {
    const address = hex(16 + index, 40);
    const code = expectedRuntime(release.contracts[name], { registry: registryAddress, address, chainId: 31337n });
    return { role, address, code, runtimeCodeHash: keccak256(code) };
  });
  const toManifestContract = ({ address, runtimeCodeHash }) => ({ address, runtimeCodeHash });
  const generation = {
    format: 'odp-playground-generation-1',
    environment: 'localnet',
    chainId: '31337',
    generationId: 'localnet-4dbecd57-2a39-4902-9f86-0b02d7f9654c',
    genesisHash,
    deploymentBlock: 10,
    deploymentBlockHash,
    status: 'active',
    specificationsRevision: pin.revision,
    abiGeneration: pin.abiGeneration,
    releaseHash: pin.canonicalReleaseHash,
    abiDigest: pin.abiDigest,
    registry: toManifestContract(contracts[0]),
    satellites: contracts.slice(1).map(contract => ({
      ...toManifestContract(contract), role: contract.role, registry: registryAddress,
    })),
  };
  const temporary = await mkdtemp(join(tmpdir(), 'odp-localnet-rpc-test-'));
  t.after(() => rm(temporary, { recursive: true }));
  const catalog = join(temporary, 'catalog.json');
  const locator = join(temporary, 'locator.json');
  await writeFile(catalog, JSON.stringify({ format: 'odp-playground-catalog-1', generations: [generation] }));
  await writeFile(locator, JSON.stringify({
    chainId: '31337', generationId: generation.generationId, registry: registryAddress,
    passportId: 'ODP-2026-12-000000001',
  }));

  const iface = new Interface(release.contracts.ODPEditionUnits.abi);
  const registryAbi = new Interface(release.contracts.ObjectDigitalPassport.abi);
  const methods = [];
  const snapshotHash = hex(43, 64);
  const operationStates = new Map();
  const noOperation = [hex(0, 64), ''];
  let snapshotChanged = false;
  const transactionHash = hex(80, 64);
  let transaction;
  let receipt;
  let reset = false;
  let wrongBinding = false;
  const server = createServer(async (request, response) => {
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const { id, method, params } = JSON.parse(Buffer.concat(chunks));
      methods.push(method);
      let result;
      switch (method) {
        case 'eth_chainId':
          result = '0x7a69';
          break;
        case 'eth_getBlockByNumber':
          if (params[0] === 'latest' || params[0] === '0xc') {
            result = {
              number: '0xc', hash: snapshotChanged && params[0] === '0xc' ? hex(44, 64) : snapshotHash,
              transactions: [transactionHash],
            };
          } else {
            assert.ok(['0x0', '0xa'].includes(params[0]));
            result = { hash: params[0] === '0x0' ? genesisHash : reset ? hex(42, 64) : deploymentBlockHash };
          }
          break;
        case 'eth_getTransactionByHash':
          assert.deepEqual(params, [transactionHash]);
          result = transaction ?? null;
          break;
        case 'eth_getTransactionReceipt':
          assert.deepEqual(params, [transactionHash]);
          result = receipt ?? null;
          break;
        case 'eth_getCode':
          assert.equal(params[1], '0xa');
          result = contracts.find(contract => contract.address === params[0]).code;
          break;
        case 'eth_call':
          if (params[0].to === registryAddress) {
            assert.equal(params[1], '0xc');
            const [issuer, operationId] = registryAbi.decodeFunctionData('getMintOperation', params[0].data);
            assert.equal(issuer, hex(1, 40));
            result = registryAbi.encodeFunctionResult('getMintOperation', operationStates.get(operationId) ?? noOperation);
          } else {
            assert.deepEqual(params, [{ to: params[0].to, data: iface.encodeFunctionData('odpRegistry') }, '0xa']);
            assert.ok(contracts.slice(1).some(contract => contract.address === params[0].to));
            result = iface.encodeFunctionResult('odpRegistry', [wrongBinding ? hex(255, 40) : registryAddress]);
          }
          break;
        default:
          throw new Error('Unexpected RPC method: ' + method);
      }
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
    } catch (error) {
      response.writeHead(500).end(error.message);
    }
  });
  await new Promise((accept, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', accept);
  });
  t.after(() => new Promise(accept => server.close(accept)));

  const endpoint = `http://127.0.0.1:${server.address().port}`;
  const verify = () => exec(process.execPath, [verifier, source, catalog, locator, endpoint], { timeout: 8000 });
  assert.match((await verify()).stdout, /Verified Localnet deployment .* at block 10/);
  assert.equal(methods.filter(method => method === 'eth_getCode').length, 10);
  assert.equal(methods.filter(method => method === 'eth_call').length, 9);
  wrongBinding = true;
  await assert.rejects(verify(), /Live registry binding mismatch/);
  reset = true;
  methods.length = 0;
  await assert.rejects(verify(), /Deployment block changed/);
  assert.deepEqual(methods, ['eth_chainId', 'eth_getBlockByNumber', 'eth_getBlockByNumber']);

  reset = false;
  wrongBinding = false;
  const context = join(temporary, 'context.json');
  const planPath = join(temporary, 'plan.json');
  await writeFile(context, JSON.stringify({
    generation, issuer: hex(1, 40), issuerType: 'C', preparedAt: '2026-12-04T18:00:00Z',
  }));
  const plan = JSON.parse((await exec(process.execPath, [preparer, source, context,
    localFile('../fixtures/demo-batch.csv'), localFile('../fixtures/demo-report.txt')])).stdout);
  await writeFile(planPath, JSON.stringify(plan));
  const [first, second] = plan.items;
  const reconcile = () => exec(process.execPath, [reconciler, source, catalog, planPath, endpoint], { timeout: 8000 });
  const passportId = 'ODP-2026-12-000000001';
  operationStates.set(first.operationId, [first.operationDigest, passportId]);
  const view = JSON.parse((await reconcile()).stdout);
  assert.equal(view.receiptVerification, 'not-performed');
  const sdk = await openIssuanceStatus(source, catalog, endpoint);
  assert.deepEqual(await sdk.reconcile(plan), view);
  const service = await serveIssuancePreparation(source, { catalog, rpc: endpoint });
  await new Promise((accept, reject) => {
    service.once('error', reject);
    service.listen(0, '127.0.0.1', accept);
  });
  t.after(() => new Promise(accept => service.close(accept)));
  const statusRequest = (action, input = plan) =>
    fetch(`http://127.0.0.1:${service.address().port}/v1/issuance/${action}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    });
  const statusResponse = await statusRequest('status');
  assert.equal(statusResponse.status, 200);
  assert.deepEqual(await statusResponse.json(), view);
  const exported = await statusRequest('export');
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('Content-Disposition'), /attachment/);
  assert.deepEqual(await exported.json(), view);
  methods.length = 0;
  assert.equal((await statusRequest('status', { ...plan, chainId: '137' })).status, 422);
  assert.deepEqual(methods, []);
  assert.deepEqual(view.rows, [
    { row: 1, operationId: first.operationId, observedDigest: first.operationDigest, passportId, status: 'commit-matches' },
    { row: 2, operationId: second.operationId, passportId: null, status: 'no-commit-observed' },
    { row: 3, duplicateOf: 1, status: 'duplicate-excluded' },
  ]);

  operationStates.set(second.operationId, [hex(98, 64), 'ODP-2026-12-000000002']);
  assert.equal(JSON.parse((await reconcile()).stdout).rows[1].status, 'digest-conflict');
  snapshotChanged = true;
  await assert.rejects(reconcile(), /snapshot changed/);
  const changed = await statusRequest('status');
  assert.equal(changed.status, 503);
  assert.deepEqual(await changed.json(), { error: 'Could not establish a consistent Localnet snapshot' });
  snapshotChanged = false;
  const checkReceipt = () => exec(process.execPath, [receiptVerifier, source, catalog, planPath,
    '1', transactionHash, endpoint], { timeout: 8000 });
  await assert.rejects(checkReceipt(), /Transaction or receipt unavailable/);
  const inclusion = { blockHash: snapshotHash, blockNumber: '0xc' };
  const actor = { from: plan.issuer, to: registryAddress };
  transaction = {
    ...inclusion, ...actor, hash: transactionHash, value: '0x0',
    input: registryAbi.encodeFunctionData('mintDigital', [first.mint, first.operationId]),
  };
  const event = (name, args) => ({
    ...inclusion, address: registryAddress, transactionHash, removed: false,
    ...registryAbi.encodeEventLog(registryAbi.getEvent(name), args),
  });
  const core = first.mint.core;
  const commit = event('MintOperationCommitted', [plan.issuer, first.operationId, first.operationDigest, passportId]);
  const minted = event('PassportMinted', [passportId, passportId, plan.issuer, 'C-fixture', core.title, core.authorName,
    core.domain, 'digital', core.contentClass, core.year, core.month, first.mint.dataHash, first.mint.anchorsHash,
    first.mint.anchorTypesMask, 1796407200, first.operationId]);
  receipt = { ...inclusion, ...actor, transactionHash, status: '0x1', logs: [commit, minted] };
  const output = JSON.parse((await checkReceipt()).stdout);
  const Ajv = require('ajv/dist/2020.js').default;
  const schema = JSON.parse(await readFile(resolve(source, 'schema/bundle-0.7/receipt.schema.json'), 'utf8'));
  const validate = new Ajv().compile(schema);
  assert.equal(validate(output), true, JSON.stringify(validate.errors));
  assert.equal(output.passportId, passportId);
  assert.equal(output.operationId, first.operationId);
  assert.equal(output.blockHash, snapshotHash);
  receipt.status = '0x0';
  await assert.rejects(checkReceipt(), /receipt contradicts/);
  receipt.status = '0x1';
  receipt.logs = [commit];
  await assert.rejects(checkReceipt(), /Missing or ambiguous ABI8 mint events/);
  receipt.logs = [commit, minted];
  snapshotChanged = true;
  await assert.rejects(checkReceipt(), /Canonical mint inclusion/);
  snapshotChanged = false;
  plan.items[0].operationDigest = hex(99, 64);
  await writeFile(planPath, JSON.stringify(plan));
  methods.length = 0;
  await assert.rejects(reconcile(), /Saved intent does not match/);
  assert.deepEqual(methods, []);
});
