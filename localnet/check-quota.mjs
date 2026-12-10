import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openIssuancePlanner } from '../integrations/issuance.mjs';

const fixture = name => readFile(new URL('../fixtures/' + name, import.meta.url));
const zero = '0x' + '0'.repeat(64);

export async function checkLocalnetQuota({ source, directory, session, generation, chain, tools }) {
  const issuer = session.accounts[1];
  const registry = new tools.Contract(generation.registry.address,
    tools.release.contracts.ObjectDigitalPassport.abi, await chain.getSigner(issuer));
  const planner = await openIssuancePlanner(source);
  const sample = JSON.parse(await fixture('demo-batch.json')).rows[0];
  const report = await fixture('demo-report.txt');
  const preparedAt = new Date((await chain.getBlock('latest')).timestamp * 1000).toISOString().replace('.000Z', 'Z');
  const context = { generation, issuer, issuerType: 'C', preparedAt };
  const rows = Array.from({ length: 1001 }, (_, index) => ({
    ...sample, lot: 'QUOTA-1001', serial: String(index + 1).padStart(4, '0'),
  }));
  const prepare = async items => (await planner.prepare({
    context, batchBytes: Buffer.from(JSON.stringify({ scenarioVersion: 1, rows: items })),
    format: 'json', reportName: sample.document, report,
  })).items;
  const allowed = await prepare(rows.slice(0, 1000));
  const [overQuota] = await prepare(rows.slice(1000));
  const registration = await (await registry.registerCreator('0x43')).wait();
  assert.equal(registration.status, 1);
  const receipts = [];
  const submit = async item => {
    const receipt = await (await registry.mintDigital(item.mint, item.operationId)).wait(1, 120000);
    assert.equal(receipt.status, 1);
    receipts.push({ operationId: item.operationId, transactionHash: receipt.hash, gasUsed: String(receipt.gasUsed) });
  };
  const checkRejected = (pending, name, code) => assert.rejects(pending, error => {
    assert.equal(error.revert?.name, name, error.message);
    if (code !== undefined) assert.equal(error.revert.args[0], code);
    return true;
  });
  const [, before] = await registry.getPassportsByCreatorPaged(issuer, 0, 1);
  assert.equal(before, 0n);
  for (const item of allowed.slice(0, -1)) await submit(item);

  const final = allowed.at(-1);
  const corrupt = { ...final.mint, fileHash: zero };
  await checkRejected(registry.mintDigital.staticCall(corrupt, final.operationId), 'EC', 29n);
  const [, partial] = await registry.getPassportsByCreatorPaged(issuer, 0, 1);
  assert.equal(partial, 999n);
  assert.equal((await registry.getMintOperation(issuer, final.operationId))[1], '');
  await submit(final);

  await checkRejected(registry.mintDigital.staticCall(overQuota.mint, overQuota.operationId), 'EC', 1n);
  const first = allowed[0];
  await checkRejected(registry.mintDigital.staticCall(first.mint, first.operationId), 'AlreadyCommitted');
  const [, total] = await registry.getPassportsByCreatorPaged(issuer, 0, 1);
  assert.equal(total, 1000n);
  assert.equal((await registry.getMintOperation(issuer, overQuota.operationId))[1], '');
  const evidence = {
    chainId: generation.chainId, generationId: generation.generationId, releaseHash: generation.releaseHash,
    profile: 'C', accepted: Number(total), receipts,
    rejectedPreflights: [
      { step: 'invalid-1000th', revert: 'EC(29)', previouslyCommitted: Number(partial) },
      { step: 'valid-1001st', revert: 'EC(1)' },
      { step: 'exact-replay', revert: 'AlreadyCommitted' },
    ],
  };
  await writeFile(join(directory, 'quota.json'), JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
  console.log('Verified 1,000 live mints, recovery after an invalid row, quota refusal and exact replay refusal');
}
