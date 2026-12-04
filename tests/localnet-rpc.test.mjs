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
import pin from '../localnet/specifications-lock.json' with { type: 'json' };

const exec = promisify(execFile);
const source = process.env.ODP_SPECIFICATIONS;
const verifier = fileURLToPath(new URL('../localnet/verify-locator.mjs', import.meta.url));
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
  const methods = [];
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
          assert.ok(['0x0', '0xa'].includes(params[0]));
          result = { hash: params[0] === '0x0' ? genesisHash : reset ? hex(42, 64) : deploymentBlockHash };
          break;
        case 'eth_getCode':
          assert.equal(params[1], '0xa');
          result = contracts.find(contract => contract.address === params[0]).code;
          break;
        case 'eth_call':
          assert.deepEqual(params, [{ to: params[0].to, data: iface.encodeFunctionData('odpRegistry') }, '0xa']);
          assert.ok(contracts.slice(1).some(contract => contract.address === params[0].to));
          result = iface.encodeFunctionResult('odpRegistry', [wrongBinding ? hex(255, 40) : registryAddress]);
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
});
