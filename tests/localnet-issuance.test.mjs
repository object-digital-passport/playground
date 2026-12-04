import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { SATELLITE_ROLES } from '../localnet/generation.mjs';
import pin from '../localnet/specifications-lock.json' with { type: 'json' };

const source = process.env.ODP_SPECIFICATIONS;
const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../localnet/prepare-issuance.mjs', import.meta.url));
const fixture = name => fileURLToPath(new URL('../fixtures/' + name, import.meta.url));
const hex = (value, width) => '0x' + value.toString(16).padStart(width, '0');

test('prepare stable mint intents from both batch formats with the pinned ABI8', async t => {
  assert.ok(source, 'Set ODP_SPECIFICATIONS to the pinned checkout and install its chain dependencies first');
  const tmp = await mkdtemp(join(tmpdir(), 'odp-issuance-fixture-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const contextPath = join(tmp, 'context.json');
  const registry = hex(16, 40);
  const context = {
    generation: {
      format: 'odp-playground-generation-1',
      environment: 'localnet',
      chainId: '31337',
      status: 'active',
      generationId: 'localnet-4dbecd57-2a39-4902-9f86-0b02d7f9654c',
      genesisHash: hex(40, 64),
      deploymentBlock: 10,
      deploymentBlockHash: hex(41, 64),
      specificationsRevision: pin.revision,
      abiGeneration: pin.abiGeneration,
      releaseHash: pin.canonicalReleaseHash,
      abiDigest: pin.abiDigest,
      registry: { address: registry, runtimeCodeHash: hex(50, 64) },
      satellites: SATELLITE_ROLES.map((role, index) => ({
        role, registry, address: hex(index + 17, 40), runtimeCodeHash: hex(index + 51, 64),
      })),
    },
    issuer: hex(1, 40),
    issuerType: 'C',
    preparedAt: '2026-12-04T18:00:00Z',
  };
  const putContext = () => writeFile(contextPath, JSON.stringify(context));
  await putContext();
  const prepare = (batch, report = fixture('demo-report.txt')) =>
    exec(process.execPath, [cli, source, contextPath, batch, report]);
  const parse = async path => JSON.parse((await prepare(path)).stdout);

  const csv = await parse(fixture('demo-batch.csv'));
  assert.deepEqual(csv, await parse(fixture('demo-batch.json')));
  assert.equal(csv.transactionCount, 2);
  const [first, second, duplicate] = csv.items;
  assert.deepEqual(duplicate, { row: 3, duplicateOf: 1, status: 'duplicate-excluded' });
  assert.equal(first.input.serial, '0001');
  assert.notEqual(first.operationId, second.operationId);
  assert.notEqual(first.operationDigest, second.operationDigest);

  const release = JSON.parse(await readFile(resolve(source, 'review/v07-abi8-release/release.json'), 'utf8'));
  const { Interface } = createRequire(resolve(source, 'chain/package.json'))('ethers');
  const abi = new Interface(release.contracts.ObjectDigitalPassport.abi);
  const report = await readFile(fixture('demo-report.txt'));
  for (const item of [first, second]) {
    const passport = JSON.parse(item.passportJson);
    assert.equal(passport.passportId, null);
    assert.equal(passport.objectType, 'digital');
    assert.equal(passport.digital.fileSize, report.length);
    const hash = '0x' + createHash('sha256').update(item.passportJson).digest('hex');
    assert.equal(item.mint.dataHash, hash);
    const calldata = abi.encodeFunctionData(item.method, [item.mint, item.operationId]);
    const [mint, operationId] = abi.decodeFunctionData('mintDigital', calldata);
    assert.equal(mint.dataHash, hash);
    assert.equal(operationId, item.operationId);
  }

  const json = JSON.parse(await readFile(fixture('demo-batch.json'), 'utf8'));
  const changed = join(tmp, 'changed.json');
  const saveBatch = () => writeFile(changed, JSON.stringify(json));
  json.rows[0].expiry = '2031-06-30';
  await saveBatch();
  await assert.rejects(prepare(changed), /conflicts with repeated item in row 1/);
  json.rows = [json.rows[1], json.rows[0]];
  await saveBatch();
  const [reordered, modified] = (await parse(changed)).items;
  assert.equal(reordered.operationId, second.operationId);
  assert.equal(reordered.operationDigest, second.operationDigest);
  assert.equal(modified.operationId, first.operationId);
  assert.notEqual(modified.operationDigest, first.operationDigest);

  const wrongReport = join(tmp, 'demo-report.txt');
  await writeFile(wrongReport, Buffer.concat([report, Buffer.from('altered')]));
  await assert.rejects(prepare(fixture('demo-batch.csv'), wrongReport), /report filename or SHA-256 mismatch/);
  context.generation.status = 'retired';
  await putContext();
  await assert.rejects(prepare(fixture('demo-batch.csv')), /retired generation/);
  context.generation.status = 'active';
  context.generation.generationId = 'localnet-4dbecd57-2a39-4902-9f86-0b02d7f9654d';
  await putContext();
  assert.notEqual((await parse(fixture('demo-batch.csv'))).items[0].operationId, first.operationId);
});
