import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareBatchModels } from '../integrations/compare-batch-models.mjs';

test('reproduces counts, storage sizes and membership for three synthetic batch sizes', async () => {
  const source = process.env.ODP_SPECIFICATIONS;
  assert.ok(source, 'Set ODP_SPECIFICATIONS to the pinned checkout and install its chain dependencies first');
  const report = await compareBatchModels(source);
  assert.deepEqual(await compareBatchModels(source), report);
  assert.equal(report.liveGasAndThroughput, 'not-measured');
  assert.deepEqual(report.cases.map(item => item.units), [1, 100, 1000]);
  assert.deepEqual(report.cases.map(item => item.edition.sampleProofSiblingBytes), [0, 224, 320]);
  for (const item of report.cases) {
    assert.equal(item.individual.issuerMintTransactions, item.units);
    assert.equal(item.individual.canonicalPassportDocumentBytes, 1150 * item.units);
    assert.equal(item.edition.issuerMintAndOpenTransactions, 2);
    assert.equal(item.edition.publicAddressListBytes, 43 * item.units);
    assert.equal(item.edition.unitActivationTransactionsIfAllActivated, item.units);
    assert.equal(item.experimentalLot.documentAnchorTransactionsIfPublished, 1);
    assert.equal(item.experimentalLot.sampleMembership, 'verified-offline');
    assert.equal(item.experimentalLot.changedRowMembership, 'rejected');
    assert.equal(item.edition.individualPassportRecords, 0);
    assert.equal(item.experimentalLot.individualPassportRecords, 0);
  }
});
