import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { inspectBatch, parseBatch, prepareBatch, sha256 } from '../integrations/demo/batch.mjs';

const fixture = name => readFile(new URL('../fixtures/' + name, import.meta.url));
const csv = (await fixture('demo-batch.csv')).toString();
const source = (await fixture('demo-batch.json')).toString();

test('both formats give the same job and preserve leading zeroes and duplicate position', async () => {
  const batch = await prepareBatch(csv, 'csv');
  assert.deepEqual(batch, await prepareBatch(source, 'json'));
  assert.deepEqual(batch.items.map(({ input, duplicateOf }) => [input.serial, duplicateOf]),
    [['0001', null], ['0002', null], ['0001', 1]]);
});

test('duplicate scope includes the issuer and lot', async () => {
  const fixture = await readFile(new URL('../scenarios/brands/issuer-namespaces.json', import.meta.url), 'utf8');
  const batch = await prepareBatch(fixture, 'json');
  assert.deepEqual(batch.items.map(item => item.duplicateOf), [null, null, null, 1]);
});

test('parsing handles CSV quoting and refuses lossy or incompatible input', () => {
  const quoted = csv.replace('Example Batch Lab (fictional)', '"Example, ""Lab"""').replaceAll('\n', '\r\n');
  assert.equal(parseBatch('\uFEFF' + quoted, 'csv')[0].claimant, 'Example, "Lab"');
  assert.throws(() => parseBatch(csv.replace('DEMO-042', '"unfinished'), 'csv'), /quoted field/);
  assert.throws(() => parseBatch(source.replace('"0001"', '1'), 'json'), /requires serial/);
  assert.throws(() => parseBatch(source.replace('2030-06-30', '2030-06-31'), 'json'), /invalid expiry/);
  assert.throws(() => parseBatch(source.replace('"scenarioVersion": 1', '"scenarioVersion": 2'), 'json'),
    /version 1/);
  const absentDate = parseBatch(source.replace('"2030-06-30"', 'null'), 'json');
  assert.equal(absentDate[0].expiry, null);
});

test('evidence states and simulation remain independent in the result', async () => {
  const batch = await prepareBatch(source, 'json');
  const report = await fixture('demo-report.txt');
  const observed = await sha256(report);
  const tampered = await sha256(Buffer.concat([report, Buffer.from('altered')]));
  const result = inspectBatch(batch, { attachment: { name: 'demo-report.txt', sha256: observed }, issued: true });
  assert.deepEqual(result.origin, { environment: 'demo', simulated: true });
  assert.deepEqual(result.items.map(item => item.issuance), ['simulated', 'simulated', 'duplicate-excluded']);
  for (const item of result.items) {
    assert.equal(item.attachment.integrity, 'match');
    assert.equal(item.registration, 'not-checked');
    assert.equal(item.finality, 'not-checked');
    assert.equal(item.claim.identity, 'not-checked');
    assert.equal(item.physicalObservation, 'not-performed');
  }
  const expiry = (day, digest) => inspectBatch(batch, {
    now: new Date(day), attachment: { name: 'demo-report.txt', sha256: digest },
  }).items[0];
  assert.equal(expiry('2030-06-30T23:59:59Z', observed).expiryAdvisory.status, 'within-stated-date');
  const expired = expiry('2030-07-01T00:00:00Z', observed);
  assert.deepEqual(expired.expiryAdvisory, { status: 'expired', checkedOnUtc: '2030-07-01' });
  assert.equal(expired.attachment.integrity, 'match');
  assert.equal(expired.registration, 'not-checked');
  const wrong = inspectBatch(batch, { attachment: { name: 'demo-report.txt', sha256: tampered } });
  assert.equal(wrong.items[0].attachment.integrity, 'mismatch');
  const missing = inspectBatch(batch);
  assert.equal(missing.items[0].attachment.availability, 'missing');
  assert.equal(missing.items[0].attachment.integrity, 'not-checked');
});

test('every ready-made case loads and shows the outcome it is named for', async () => {
  const cases = JSON.parse((await fixture('scenarios.json')).toString());
  const report = await sha256(await fixture('demo-report.txt'));
  const outcomes = {};
  for (const { id, batch, report: reportName } of cases) {
    const prepared = await prepareBatch((await fixture(batch)).toString(), 'json');
    const { items } = inspectBatch(prepared, { attachment: { name: reportName, sha256: report }, issued: false });
    outcomes[id] = {
      duplicates: items.filter(item => item.duplicateOf !== null).length,
      mismatches: items.filter(item => item.attachment.integrity === 'mismatch').length,
      expired: items.filter(item => item.expiryAdvisory.status === 'expired').length,
    };
  }
  assert.deepEqual(outcomes, {
    duplicate: { duplicates: 1, mismatches: 0, expired: 0 },
    clean: { duplicates: 0, mismatches: 0, expired: 0 },
    expired: { duplicates: 0, mismatches: 0, expired: 1 },
    tampered: { duplicates: 0, mismatches: 1, expired: 0 },
  });
});
