import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveLocator, verifyGeneration } from './generation.mjs';
import pin from './specifications-lock.json' with { type: 'json' };
import { verifyInputs } from './verify-inputs.mjs';

const [source, catalogPath, locatorPath, rpcUrl] = process.argv.slice(2);

async function main() {
  if (!source || !catalogPath || !locatorPath || !rpcUrl) {
    throw new Error('Usage: node localnet/verify-locator.mjs SPECIFICATIONS CATALOG.json LOCATOR.json http://127.0.0.1:PORT');
  }
  const url = new URL(rpcUrl);
  if (url.hostname !== '127.0.0.1' || url.protocol !== 'http:' || !url.port ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Use an explicit HTTP loopback RPC endpoint at 127.0.0.1');
  }
  const wire = /^http:\/\/127\.0\.0\.1:[0-9]+\/?$/;
  if (!wire.test(rpcUrl)) throw new Error('Use the literal loopback RPC address');

  await verifyInputs(source);
  const require = createRequire(resolve(source, 'chain/package.json'));
  const { Interface, keccak256, toQuantity, version } = require('ethers');
  if (version !== '6.17.0') throw new Error('Install the pinned Specifications chain dependencies with npm ci');
  const fromSource = relative => import(pathToFileURL(resolve(source, relative)).href);
  const { expectedRuntime, releaseHash, roles } = await fromSource('chain/deploy/scripts/release.mjs');
  const { canonicalize, parseJSONBytes } = await fromSource('chain/tools/canonical.mjs');
  const readJSON = async file => parseJSONBytes(await readFile(file));
  const release = await readJSON(resolve(source, 'review/v07-abi8-release/release.json'));
  const abis = Object.fromEntries(Object.entries(release.contracts).map(([name, contract]) => [name, contract.abi]));
  const abiDigest = 'sha256:' + createHash('sha256').update(canonicalize(abis)).digest('hex');
  if (releaseHash(release) !== pin.canonicalReleaseHash || abiDigest !== pin.abiDigest) {
    throw new Error('Canonical release or ABI digest mismatch');
  }
  const generation = resolveLocator(await readJSON(catalogPath), await readJSON(locatorPath), 'read');

  let requestId = 0;
  async function readRpc(method, params) {
    const id = ++requestId;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`Localnet RPC returned HTTP ${response.status}`);
    const message = await response.json();
    if (message?.jsonrpc !== '2.0' || message.id !== id || message.error || !Object.hasOwn(message, 'result')) {
      throw new Error(`Localnet RPC failed to answer ${method}`);
    }
    return message.result;
  }

  const registryInterface = new Interface(abis.ODPEditionUnits);
  const roleToName = new Map(Object.entries(roles).map(([name, role]) => [role ?? 'registry', name]));
  await verifyGeneration(generation, {
    chainId: async () => BigInt(await readRpc('eth_chainId', [])),
    blockHash: async block => (await readRpc('eth_getBlockByNumber', [toQuantity(block), false]))?.hash,
    code: (address, block) => readRpc('eth_getCode', [address, toQuantity(block)]),
    registryBinding: async (to, block) => {
      const data = registryInterface.encodeFunctionData('odpRegistry');
      const result = await readRpc('eth_call', [{ to, data }, toQuantity(block)]);
      return registryInterface.decodeFunctionResult('odpRegistry', result)[0];
    },
  }, {
    expected: (role, args) => expectedRuntime(release.contracts[roleToName.get(role)], args),
    hash: keccak256,
  });

  console.log(`Verified Localnet deployment ${generation.generationId} at block ${generation.deploymentBlock}`);
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
