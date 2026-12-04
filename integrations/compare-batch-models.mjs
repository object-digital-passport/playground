import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openIssuancePlanner } from './issuance.mjs';
import { SATELLITE_ROLES } from '../localnet/generation.mjs';
import pin from '../localnet/specifications-lock.json' with { type: 'json' };

const fixture = name => readFile(new URL('../fixtures/' + name, import.meta.url));
const hex = (value, width) => '0x' + value.toString(16).padStart(width, '0');
const sizes = [1, 100, 1000];

function fixtureContext() {
  const registry = hex(16, 40);
  return {
    generation: {
      format: 'odp-playground-generation-1', environment: 'localnet', chainId: '31337', status: 'active',
      generationId: 'localnet-9061cb07-8a3e-4d2d-b24f-81a033cc192f',
      genesisHash: hex(40, 64), deploymentBlock: 10, deploymentBlockHash: hex(41, 64),
      specificationsRevision: pin.revision, abiGeneration: pin.abiGeneration,
      releaseHash: pin.canonicalReleaseHash, abiDigest: pin.abiDigest,
      registry: { address: registry, runtimeCodeHash: hex(50, 64) },
      satellites: SATELLITE_ROLES.map((role, index) => ({
        role, registry, address: hex(index + 17, 40), runtimeCodeHash: hex(index + 51, 64),
      })),
    },
    issuer: hex(1, 40), issuerType: 'B', preparedAt: '2026-12-04T18:00:00Z',
  };
}

function inclusionRoot(leaf, siblings, index, sha256) {
  let current = leaf;
  for (const sibling of siblings) {
    const pair = index % 2 ? [sibling, current] : [current, sibling];
    current = sha256(Buffer.from(pair.map(hex => hex.slice(2)).join(''), 'hex'));
    index = Math.floor(index / 2);
  }
  return current;
}

export async function compareBatchModels(source) {
  const planner = await openIssuancePlanner(source);
  const fromSource = relative => import(pathToFileURL(resolve(source, relative)).href);
  const { canonicalHash, canonicalize, sha256 } = await fromSource('chain/tools/canonical.mjs');
  const { treeOf, leafOf, verifyAddressList } = await fromSource('chain/tools/edition.mjs');

  const [mock, template] = await Promise.all([fixture('demo-report.txt'), fixture('demo-batch.json')]);
  const model = planner.parseJSONBytes(template).rows[0];
  const context = fixtureContext();
  const cases = [];
  for (const count of sizes) {
    const rows = Array.from({ length: count }, (_, index) => ({
      ...model, serial: String(index + 1).padStart(4, '0'),
    }));
    const batch = { scenarioVersion: 1, rows };
    const issuance = await planner.prepare({
      context, batchBytes: Buffer.from(canonicalize(batch)), format: 'json',
      reportName: model.document, report: mock,
    });
    assert.equal(new Set(issuance.items.map(item => item.operationId)).size, count);
    const documentBytes = issuance.items.reduce((sum, item) => sum + Buffer.byteLength(item.passportJson), 0);

    const addresses = rows.map((row, index) =>
      '0x' + canonicalHash(['odp-playground-edition-fixture-1', index, row.serial]).slice(-40));
    const addressList = Buffer.from(addresses.join('\n') + '\n');
    const editionTree = treeOf(addresses.map((address, index) => leafOf(index, address)));
    const edition = verifyAddressList(addressList, {
      addressListHash: 'sha256:' + sha256(addressList).slice(2),
      merkleRoot: 'sha256:' + editionTree.root.slice(2),
      unitCount: count,
    });
    const lotLeaf = (row, position) => canonicalHash(['odp-playground-lot-leaf-1', position, row]);
    const lotTree = treeOf(rows.map(lotLeaf));
    const lotManifest = {
      format: 'odp-playground-lot-experiment-1', issuer: model.issuer,
      lot: model.lot, count, treeRoot: lotTree.root,
    };
    const commitment = canonicalHash(lotManifest);
    const last = count - 1;
    const lotProof = lotTree.proof(last);
    const leaf = lotLeaf(rows[last], last);
    assert.equal(inclusionRoot(leaf, lotProof, last, sha256), lotTree.root);
    const changed = lotLeaf({ ...rows[last], serial: 'altered' }, last);
    assert.notEqual(inclusionRoot(changed, lotProof, last, sha256), lotTree.root);

    cases.push({
      units: count,
      individual: {
        issuerMintTransactions: issuance.transactionCount,
        canonicalPassportDocumentBytes: documentBytes,
        batchDigest: issuance.batchDigest,
        individualPassportRecords: count,
      },
      edition: {
        issuerMintAndOpenTransactions: 2,
        unitActivationTransactionsIfAllActivated: count,
        publicAddressListBytes: addressList.length,
        sampleProofSiblingBytes: 32 * editionTree.proof(last).length,
        editionRoot: edition.merkleRoot,
        individualPassportRecords: 0,
      },
      experimentalLot: {
        documentAnchorTransactionsIfPublished: 1,
        canonicalRowSetBytes: Buffer.byteLength(canonicalize(batch)),
        canonicalManifestBytes: Buffer.byteLength(canonicalize(lotManifest)),
        sampleProofSiblingBytes: 32 * lotProof.length,
        commitment,
        sampleMembership: 'verified-offline',
        changedRowMembership: 'rejected',
        individualPassportRecords: 0,
      },
    });
  }
  return {
    format: 'odp-playground-offline-batch-comparison-1',
    origin: 'synthetic-playground', specificationsRevision: pin.revision, abiGeneration: pin.abiGeneration,
    liveGasAndThroughput: 'not-measured',
    cases,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (!process.argv[2]) throw new Error('Usage: node integrations/compare-batch-models.mjs SPECIFICATIONS');
    console.log(JSON.stringify(await compareBatchModels(process.argv[2]), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
