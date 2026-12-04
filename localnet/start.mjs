import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LOCALNET_CHAIN_ID } from './generation.mjs';
import pin from './specifications-lock.json' with { type: 'json' };
import { verifyInputs } from './verify-inputs.mjs';

const readMethods = new Set([
  'eth_accounts', 'eth_blockNumber', 'eth_call', 'eth_chainId', 'eth_estimateGas', 'eth_getBalance',
  'eth_getBlockByNumber', 'eth_getCode', 'eth_getTransactionByHash', 'eth_getTransactionCount',
  'eth_getTransactionReceipt',
]);

async function requestBody(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 64 * 1024) throw new Error('JSON-RPC request too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function createReadEndpoint(provider) {
  return createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/') {
      response.writeHead(404).end();
      return;
    }
    const reply = message => {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(message));
    };
    let message;
    try {
      message = await requestBody(request);
    } catch {
      reply({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON-RPC request body' } });
      return;
    }

    const { id, method, params = [] } = message ?? {};
    const validId = typeof id === 'string' || Number.isSafeInteger(id);
    if (message?.jsonrpc !== '2.0' || !validId || !Array.isArray(params)) {
      reply({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Expected a single JSON-RPC request' } });
      return;
    }
    if (!readMethods.has(method)) {
      reply({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method unavailable on read-only Localnet RPC' } });
      return;
    }
    try {
      reply({ jsonrpc: '2.0', id, result: await provider.request({ method, params }) });
    } catch {
      reply({ jsonrpc: '2.0', id, error: { code: -32000, message: 'Localnet could not complete the read' } });
    }
  });
}

export async function startLocalnet(source, directory, port = 0) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Expected a port from 0 to 65535');
  await verifyInputs(source);
  const project = resolve(source, 'chain');
  const require = createRequire(join(project, 'package.json'));
  if (require('hardhat/package.json').version !== '3.22.0') {
    throw new Error('Install the pinned Specifications chain dependencies with npm ci');
  }
  const { createHardhatRuntimeEnvironment } = await import(pathToFileURL(require.resolve('hardhat/hre')));
  await mkdir(directory, { mode: 0o700 });
  const generationId = 'localnet-' + randomUUID();
  const accounts = Array.from({ length: 2 }, () => ({
    privateKey: '0x' + randomBytes(32).toString('hex'),
    balance: 100n * 10n ** 18n,
  }));
  const hre = await createHardhatRuntimeEnvironment({
    networks: {
      playground: {
        type: 'edr-simulated', chainType: 'l1', chainId: Number(LOCALNET_CHAIN_ID),
        hardfork: 'shanghai', allowUnlimitedContractSize: false, accounts,
      },
    },
  }, {}, project);
  const network = await hre.network.create('playground');
  const server = createReadEndpoint(network.provider);
  async function close() {
    if (server.listening) await new Promise(resolveClose => server.close(resolveClose));
    await network.close();
  }
  try {
    const chain = await network.provider.request({ method: 'eth_chainId' });
    const genesis = await network.provider.request({ method: 'eth_getBlockByNumber', params: ['0x0', false] });
    const addresses = await network.provider.request({ method: 'eth_accounts' });
    if (BigInt(chain) !== BigInt(LOCALNET_CHAIN_ID) || genesis?.number !== '0x0' ||
        !/^0x[0-9a-f]{64}$/.test(genesis.hash) || addresses.length !== 2) {
      throw new Error('Unexpected isolated Localnet genesis');
    }
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
    const session = {
      format: 'odp-playground-localnet-session-1',
      status: 'ready-for-deployment',
      generationId,
      chainId: LOCALNET_CHAIN_ID,
      genesisHash: genesis.hash,
      specificationsRevision: pin.revision,
      releaseHash: pin.canonicalReleaseHash,
      rpc: `http://127.0.0.1:${server.address().port}`,
      accounts: addresses,
    };
    await writeFile(join(directory, 'session.json'), JSON.stringify(session, null, 2) + '\n', { flag: 'wx' });
    return { session, close, provider: network.provider };
  } catch (error) {
    await close();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [source, directory, port] = process.argv.slice(2);
    if (!source || !directory || (port !== undefined && !/^\d+$/.test(port))) {
      throw new Error('Usage: node localnet/start.mjs SPECIFICATIONS NEW_SESSION_DIRECTORY [PORT]');
    }
    const { session, close } = await startLocalnet(source, directory, port === undefined ? 0 : Number(port));
    let stopping = false;
    async function stop() {
      if (stopping) return;
      stopping = true;
      await close();
    }
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    console.log(JSON.stringify(session, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
