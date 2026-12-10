import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyGeneration } from './generation.mjs';
import pin from './specifications-lock.json' with { type: 'json' };
import { verifyInputs } from './verify-inputs.mjs';

export async function openLocalnetReadClient(source, rpcUrl) {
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
  const registryAbi = new Interface(abis.ObjectDigitalPassport);
  const readBlock = async block => readRpc('eth_getBlockByNumber', [block === 'latest' ? block : toQuantity(block), false]);
  const readContract = (to, data, block) => readRpc('eth_call', [{ to, data }, toQuantity(block)]);
  const rpc = {
    chainId: async () => BigInt(await readRpc('eth_chainId', [])),
    blockHash: async block => (await readBlock(block))?.hash,
    code: (address, block) => readRpc('eth_getCode', [address, toQuantity(block)]),
    registryBinding: async (to, block) => {
      const data = registryInterface.encodeFunctionData('odpRegistry');
      const result = await readContract(to, data, block);
      return registryInterface.decodeFunctionResult('odpRegistry', result)[0];
    },
  };
  const runtime = {
    expected: (role, args) => expectedRuntime(release.contracts[roleToName.get(role)], args),
    hash: keccak256,
  };

  return {
    readJSON,
    fromSource,
    build: {
      sourceCommit: release.sourceCommit, compilerVersion: release.compilerVersion, buildInfoHash: release.buildInfoHash,
    },
    checkDeployment: generation => verifyGeneration(generation, rpc, runtime),
    readChainId: rpc.chainId,
    readBlock,
    readTransaction: hash => readRpc('eth_getTransactionByHash', [hash]),
    readReceipt: hash => readRpc('eth_getTransactionReceipt', [hash]),
    encodeDigitalMint: (mint, operationId) => registryAbi.encodeFunctionData('mintDigital', [mint, operationId]),
    async estimateDigitalMint(from, to, mint, operationId, block) {
      const data = registryAbi.encodeFunctionData('mintDigital', [mint, operationId]);
      const result = await readRpc('eth_estimateGas', [{ from, to, data }, toQuantity(block)]);
      if (typeof result !== 'string' || !/^0x[1-9a-f][0-9a-f]*$/.test(result)) {
        throw new Error('Invalid gas estimate');
      }
      return BigInt(result);
    },
    parseRegistryLog: log => registryAbi.parseLog(log),
    async readPassport(registry, passportId, block) {
      const methods = ['getPassportHeader', 'getPassportMedia', 'getPassportClassification'];
      return Promise.all(methods.map(async method => {
        const data = registryAbi.encodeFunctionData(method, [passportId]);
        const value = await readContract(registry, data, block);
        return registryAbi.decodeFunctionResult(method, value)[0];
      }));
    },
    async readMintOperation(registry, issuer, operationId, block) {
      const data = registryAbi.encodeFunctionData('getMintOperation', [issuer, operationId]);
      const result = await readContract(registry, data, block);
      const [digest, passportId] = registryAbi.decodeFunctionResult('getMintOperation', result);
      return { digest, passportId };
    },
  };
}
