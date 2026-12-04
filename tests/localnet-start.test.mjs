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
