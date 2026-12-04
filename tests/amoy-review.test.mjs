import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { prepareAmoyReview } from '../amoy/prepare.mjs';

test('builds an Amoy-only, budgeted offline packet and refuses bad inputs', async t => {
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
});
