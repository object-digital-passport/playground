import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startLocalnet } from '../localnet/start.mjs';

const source = process.env.ODP_SPECIFICATIONS;
const call = async (session, method, params = []) => {
  const response = await fetch(session.rpc, {
    method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return response.json();
};

test('two fresh Localnet runs have different genesis and accounts with a read-only loopback RPC', async t => {
  assert.ok(source, 'Set ODP_SPECIFICATIONS to the pinned checkout and install its chain dependencies first');
  const root = await mkdtemp(join(tmpdir(), 'odp-start-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const firstDir = join(root, 'first');
  const first = await startLocalnet(source, firstDir);
  t.after(first.close);
  const second = await startLocalnet(source, join(root, 'second'));
  t.after(second.close);
  assert.notEqual(first.session.generationId, second.session.generationId);
  assert.notEqual(first.session.genesisHash, second.session.genesisHash);
  assert.notDeepEqual(first.session.accounts, second.session.accounts);
  assert.notEqual(first.session.rpc, second.session.rpc);
  assert.deepEqual(JSON.parse(await readFile(join(firstDir, 'session.json'), 'utf8')), first.session);
  for (const { session } of [first, second]) {
    assert.match(session.rpc, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal((await call(session, 'eth_chainId')).result, '0x7a69');
    assert.equal((await call(session, 'eth_accounts')).result.length, 2);
    assert.equal((await call(session, 'eth_getBlockByNumber', ['0x0', false])).result.hash, session.genesisHash);
    assert.equal((await call(session, 'eth_getBalance', [session.accounts[0], 'latest'])).result,
      '0x56bc75e2d63100000');
    assert.equal((await call(session, 'eth_blockNumber')).result, '0x0');
    const refused = await call(session, 'eth_sendTransaction', []);
    assert.equal(refused.error.code, -32601);
    assert.equal((await call(session, 'eth_blockNumber')).result, '0x0');
  }
  await assert.rejects(startLocalnet(source, firstDir), /EEXIST/);
});

test('deployment planning uses the pinned ABI8 roster and cannot deploy without authorization', async t => {
  assert.ok(source, 'Set ODP_SPECIFICATIONS to the pinned checkout and install its chain dependencies first');
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { fileURLToPath } = await import('node:url');
  const cmd = fileURLToPath(new URL('../localnet/deploy.mjs', import.meta.url));
  const execute = (...args) => promisify(execFile)(process.execPath, [cmd, ...args], { timeout: 8000 });
  const root = await mkdtemp(join(tmpdir(), 'odp-plan-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const denied = join(root, 'denied');
  await assert.rejects(execute('--deploy', source, denied), /authorize-local-transactions/);
  await assert.rejects(readFile(join(denied, 'session.json')), /ENOENT/);

  const directory = join(root, 'plan');
  assert.match((await execute('--plan', source, directory)).stdout, /10 ABI8 contract deployments at block 0/);
  const session = JSON.parse(await readFile(join(directory, 'session.json'), 'utf8'));
  const plan = JSON.parse(await readFile(join(directory, 'deployment-plan.json'), 'utf8'));
  assert.equal(plan.genesisHash, session.genesisHash);
  assert.equal(plan.releaseHash, session.releaseHash);
  assert.equal(plan.deployer, session.accounts[0]);
  assert.equal(plan.chainId, '31337');
  assert.equal(plan.status, 'planned');
  const [registry, ...satellites] = plan.contracts;
  assert.equal(registry.name, 'ObjectDigitalPassport');
  assert.equal(registry.nonce, 0);
  assert.equal(registry.registry, null);
  assert.equal(satellites.length, 9);
  assert.deepEqual(satellites.map(item => item.nonce), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.ok(satellites.every(item => item.registry === registry.address && item.creationDataHash !== item.runtimeCodeHash));
  assert.equal(new Set(plan.contracts.map(item => item.address)).size, 10);
  await assert.rejects(readFile(join(directory, 'deployment.json')), /ENOENT/);
  await assert.rejects(readFile(join(directory, 'catalog.json')), /ENOENT/);
});
