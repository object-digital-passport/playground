import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { inspectBatch, prepareBatch, sha256 } from '../integrations/demo/batch.mjs';
import { buildTestReport } from '../web/report.mjs';

test('the test report states the facts and leaves the participant lines empty', async () => {
  const fixture = name => readFile(new URL('../fixtures/' + name, import.meta.url));
  const batch = await prepareBatch((await fixture('scenarios/expired.json')).toString(), 'json');
  const attachment = { name: 'demo-report.txt', sha256: await sha256(await fixture('demo-report.txt')) };
  const text = buildTestReport({ caseId: 'expired', locale: 'ru', result: inspectBatch(batch, { attachment, issued: true }),
    issued: true, date: '2026-12-10' });
  assert.match(text, /ready-made case "expired"/);
  assert.match(text, /rows 3, repeated 0, report fingerprint mismatches 0, stated expiry passed 1/);
  assert.match(text, /simulate issuance/);
  assert.match(text, /^- Role \(not personal name\):$/m);
  assert.doesNotMatch(text, /example-pharma|PH-2026/); // no row contents
});
