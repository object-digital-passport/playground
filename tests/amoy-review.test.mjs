import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { prepareAmoyReview } from '../amoy/prepare.mjs';
import { verifyAmoyReadiness } from '../amoy/readiness.mjs';

test('validates the Amoy review packet and two read-only RPC observations', async t => {
  const source = process.env.ODP_SPECIFICATIONS;
  assert.ok(source, 'Set ODP_SPECIFICATIONS to the pinned checkout and install its chain dependencies first');
  const directory = await mkdtemp(join(tmpdir(), 'odp-amoy-review-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const input = join(directory, 'review.json');
  const raw = JSON.parse(await readFile(resolve(source, 'review/v07-abi8-release/release.json'), 'utf8'));
  const { canonicalHash } = await import(pathToFileURL(resolve(source, 'chain/tools/canonical.mjs')));
  const request = {
    chainId: '80002',
    generationId: 'amoy-synthetic-review',
    deployer: '0x1111111111111111111111111111111111111111',
    rpcOperators: ['Operator A', 'Operator B'],
    confirmations: 12,
    budget: {
      gasLimits: Object.fromEntries(Object.keys(raw.contracts).map(name => [name, '5000000'])),
      maxFeePerGas: '50000000000', maxPriorityFeePerGas: '10000000000', maxTotalFeeWei: '3000000000000000000',
    },
  };
  const prepare = async value => {
    await writeFile(input, JSON.stringify(value));
    return prepareAmoyReview(source, input);
  };
  const result = await prepare(request);
  const { proposal, proposalDigest, recoveryJournalTemplate } = result;
  assert.equal(proposalDigest, canonicalHash(proposal));
  assert.deepEqual(await prepare(request), result);
  assert.equal(proposal.status, 'prepared-for-review');
  assert.equal(proposal.chainId, '80002');
  assert.equal(proposal.budget.maximumDeploymentFeeWei, '2500000000000000000');
  assert.equal(proposal.contracts.length, 10);
  const [registry, ...satellites] = proposal.contracts;
  assert.equal(registry.name, 'ObjectDigitalPassport');
  assert.ok(satellites.every(satellite => satellite.registry === registry.address));
  assert.equal(new Set(proposal.contracts.map(item => item.address)).size, 10);
  assert.equal(proposal.evidence.deployerBalance, 'not-verified');
  assert.equal(proposal.evidence.deployment, 'not-started');
  assert.equal(recoveryJournalTemplate.proposalDigest, proposalDigest);
  assert.ok(recoveryJournalTemplate.entries.every(entry => entry.status === 'planned' && entry.transactionHash === null));

  await assert.rejects(prepare({ ...request, chainId: '137' }), /chain 80002/);
  await assert.rejects(prepare({ ...request, rpcOperators: ['Label', 'label'] }), /two distinct/);
  await assert.rejects(prepare({ ...request, budget: { ...request.budget, maxTotalFeeWei: '1000' } }), /exceeds approved budget/);
  await assert.rejects(prepare({ ...request, budget: { ...request.budget, gasLimits: {} } }), /roster mismatch/);

  const genesisHash = '0x' + '1'.repeat(64);
  const commonHash = '0x' + '2'.repeat(64);
  const tag = '0x59';
  const asHex = value => '0x' + BigInt(value).toString(16);
  let override = {};
  let commonReads = 0;
  const query = (index, method, params) => {
    switch (method) {
      case 'eth_chainId': return asHex(index === 1 && override.wrongChain ? 137 : 80002);
      case 'eth_blockNumber': return asHex(index === 0 ? 102 : 100);
      case 'eth_getBlockByNumber':
        if (params[0] === '0x0') return { number: '0x0', hash: genesisHash };
        if (params[0] === 'latest') return { baseFeePerGas: asHex(override.latestFee ?? 15000000000) };
        assert.equal(params[0], tag);
        if (index === 1) ++commonReads;
        return {
          number: tag,
          hash: index === 1 && (override.divergent || override.reorg && commonReads > 1) ?
            '0x' + '3'.repeat(64) : commonHash,
          baseFeePerGas: asHex(15000000000),
        };
      case 'eth_getTransactionCount':
        if (params[0] === proposal.deployer && params[1] === 'pending' && override.pendingNonce) return '0x1';
        return '0x0';
      case 'eth_getBalance':
        assert.equal(params[0], proposal.deployer);
        return asHex(override.lowBalance ? 500 : proposal.budget.maxTotalFeeWei);
      case 'eth_getCode':
        assert.ok(proposal.contracts.some(entry => entry.address === params[0]));
        return override.occupied ? '0x60' : '0x';
      default:
        throw new Error('Unexpected RPC method');
    }
  };
  const readers = [0, 1].map(index => async (method, params) => query(index, method, params));
  const check = (packet = result, genesis = genesisHash) => {
    commonReads = 0;
    return verifyAmoyReadiness(source, packet, genesis, readers);
  };
  const observation = await check();
  assert.deepEqual(observation.commonBlock, { number: '89', hash: commonHash, baseFeeWei: '15000000000' });
  assert.equal(observation.predictedAddressesObservedClear, 10);
  assert.equal(observation.signedOrSent, false);
  assert.equal(observation.operatorIndependence, 'requires-separate-review');
  for (const [change, expected] of [
    [{ wrongChain: true }, /chain 80002/],
    [{ divergent: true }, /common block/],
    [{ lowBalance: true }, /Insufficient test balance/],
    [{ pendingNonce: true }, /nonce contradicts/],
    [{ latestFee: 49000000000 }, /fee cap/],
    [{ occupied: true }, /already occupied/],
    [{ reorg: true }, /common block/],
  ]) {
    override = change;
    await assert.rejects(check(), expected);
  }
  override = {};
  await assert.rejects(check(result, '0x' + '4'.repeat(64)), /genesis disagrees/);
  await assert.rejects(check({ ...result, proposal: { ...proposal, assumedStartNonce: 1 } }), /packet was changed/);
});
