import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { openIssuancePlanner } from '../integrations/issuance.mjs';

const fixture = name => readFile(new URL('../fixtures/' + name, import.meta.url));

async function measure(run) {
  const start = performance.now();
  const gas = [];
  await run(async transaction => {
    const receipt = await (await transaction).wait(1, 120000);
    assert.equal(receipt?.status, 1);
    gas.push(Number(receipt.gasUsed));
    return receipt;
  });
  return { transactions: gas.length, gas, totalGas: gas.reduce((sum, value) => sum + value, 0),
    elapsedMs: Math.round(performance.now() - start) };
}

export async function runBatchBenchmark({ source, directory, session, generation, chain, tools }) {
  const issuer = session.accounts[1];
  const signer = await chain.getSigner(issuer);
  const contract = name => {
    const address = name === 'ObjectDigitalPassport' ? generation.registry.address :
      generation.satellites.find(item => item.role === tools.roles[name]).address;
    return new tools.Contract(address, tools.release.contracts[name].abi, signer);
  };
  const core = contract('ObjectDigitalPassport');
  const editions = contract('ODPEditionUnits');
  const anchors = contract('ODPWalletDocumentAnchor');
  const require = createRequire(resolve(source, 'chain/package.json'));
  const { ZeroAddress, getBytes } = require('ethers');
  const { canonicalHash, sha256 } = await tools.fromSource('chain/tools/canonical.mjs');
  const { prepareIssuance } = await tools.fromSource('chain/tools/passport.mjs');
  const { deriveUnit, editionContext, leafOf, treeOf } = await tools.fromSource('chain/tools/edition.mjs');
  const planner = await openIssuancePlanner(source);
  const sample = JSON.parse(await fixture('demo-batch.json')).rows[0];
  const report = await fixture('demo-report.txt');
  const preparedAt = new Date((await chain.getBlock('latest')).timestamp * 1000).toISOString().replace('.000Z', 'Z');
  const context = { generation, issuer, issuerType: 'B', preparedAt };
  const registration = await measure(async confirm => confirm(core.registerCreator('0x42')));
  const results = [];
  for (const count of [1, 100, 1000]) {
    const rows = Array.from({ length: count }, (_, index) => ({
      ...sample, lot: 'BENCH-' + count, serial: String(index + 1).padStart(4, '0'),
    }));
    const plan = await planner.prepare({
      context, batchBytes: Buffer.from(JSON.stringify({ scenarioVersion: 1, rows })),
      format: 'json', reportName: sample.document, report,
    });
    const individual = await measure(async confirm => {
      for (const item of plan.items) await confirm(core.mintDigital(item.mint, item.operationId));
    });
    const editionNonce = canonicalHash(['odp-playground-benchmark-edition', generation.generationId, count]);
    const ctx = editionContext(generation.chainId, generation.registry.address, editionNonce);
    const seed = randomBytes(32);
    const wallets = rows.map((_, index) => deriveUnit(seed, ctx, index).wallet);
    const addresses = wallets.map(wallet => wallet.address.toLowerCase());
    const addressListBytes = Buffer.from(addresses.join('\n') + '\n');
    const tree = treeOf(addresses.map((address, index) => leafOf(index, address)));
    const document = JSON.parse(plan.items[0].passportJson);
    document.edition = { model: 'limited', total: count };
    document.idGranularity = 'batch';
    document.anchors.push({
      type: 'unit_key_set',
      data: {
        merkleRoot: 'sha256:' + tree.root.slice(2), unitCount: count, hashAlg: 'sha256',
        leafFormat: 'sha256(uint32be(index) || address20)', addressListHash: 'sha256:' + sha256(addressListBytes).slice(2),
        editionNonce, satellite: (await editions.getAddress()).toLowerCase(), registry: generation.registry.address,
        chainId: generation.chainId, keyDerivation: 'odp-unit-v2',
      },
    });
    const { mint } = await prepareIssuance(document, { issuer, issuerType: 'B', addressListBytes });
    const operationId = canonicalHash(['odp-playground-benchmark-mint', editionNonce]);
    let editionId;
    const editionOpen = await measure(async confirm => {
      await confirm(core.mintDigital(mint, operationId));
      [, editionId] = await core.getMintOperation(issuer, operationId);
      await confirm(editions.openEdition(editionId, tree.root, count, ZeroAddress, editionNonce));
    });
    const activations = await measure(async confirm => {
      for (const [index, wallet] of wallets.entries()) {
        const payload = await editions.activationPayloadHash(editionId, index);
        const signature = await wallet.signMessage(getBytes(payload));
        await confirm(editions.activate(editionId, index, tree.proof(index), signature));
      }
    });
    for (const index of [0, count - 1]) assert.equal(await editions.isActivated(editionId, index), true);

    const lotTree = treeOf(rows.map((row, index) => canonicalHash(['odp-playground-lot-leaf-1', index, row])));
    const commitment = canonicalHash({
      format: 'odp-playground-lot-experiment-1', issuer: sample.issuer, lot: rows[0].lot, count, treeRoot: lotTree.root,
    });
    const lot = await measure(async confirm => confirm(anchors.attestExternalDocument(commitment, '')));
    const [firstRow] = plan.items;
    const [, passportId] = await core.getMintOperation(issuer, firstRow.operationId);
    assert.ok(passportId.startsWith('ODP-'));
    results.push({ count, individual, editionOpen, activations, lot, editionId, commitment });
    await writeFile(join(directory, `benchmark-${count}.json`), JSON.stringify(results.at(-1), null, 2) + '\n', { flag: 'wx' });
    console.log(`Measured ${count} units: individual ${individual.totalGas}, edition ${editionOpen.totalGas} + activations ${activations.totalGas}, lot ${lot.totalGas} gas`);
  }
  const [, records] = await core.getPassportsByCreatorPaged(issuer, 0, 1);
  assert.equal(records, 1104n);
  await writeFile(join(directory, 'benchmark.json'), JSON.stringify({
    generationId: generation.generationId, releaseHash: generation.releaseHash, chainId: generation.chainId,
    runtime: process.version, registration, records: Number(records), results,
  }, null, 2) + '\n', { flag: 'wx' });
}
