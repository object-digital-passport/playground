import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { prepareBatch, sha256 } from './demo/batch.mjs';
import { checkGeneration } from '../localnet/generation.mjs';
import { verifyInputs } from '../localnet/verify-inputs.mjs';

export const MAX_CONTEXT_BYTES = 1024 ** 2;
export const MAX_BATCH_BYTES = 2 * MAX_CONTEXT_BYTES;
export const MAX_REPORT_BYTES = 20 * MAX_CONTEXT_BYTES;

function checkContext({ generation, issuer, issuerType, preparedAt }) {
  checkGeneration(generation);
  if (generation.status !== 'active') throw new Error('Cannot prepare mint intents for a retired generation');
  if (typeof issuer !== 'string' || !/^0x[0-9a-f]{40}$/.test(issuer) || !/[1-9a-f]/.test(issuer.slice(2)) ||
      !['C', 'B'].includes(issuerType)) {
    throw new Error('Set a nonzero lowercase issuer address and profile type C or B');
  }
  if (typeof preparedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(preparedAt)) {
    throw new Error('Set preparedAt to the fixed preparation time in UTC');
  }
  const at = new Date(preparedAt);
  if (!Number.isFinite(at.getTime()) || at.toISOString().replace('.000Z', 'Z') !== preparedAt ||
      at.getUTCFullYear() < 2000) {
    throw new Error('Invalid UTC preparation time');
  }
  return at;
}

function makePassport(row, evidenceLength, preparedAt, at) {
  const fileHash = 'sha256:' + row.sha256;
  const shortDescription = 'Digital record for a unit in a fictional Playground batch';
  return {
    version: '0.7',
    passportId: null,
    title: 'Synthetic batch record',
    authorName: 'ODP Playground fixture',
    shortDescription,
    description: 'Synthetic issuer-supplied batch metadata: ' + JSON.stringify(row),
    domain: 'odp_playground',
    objectType: 'digital',
    contentClass: 'static',
    status: 'produced_object',
    aiStatus: 'none',
    verificationMethod: 'self_asserted',
    edition: { model: 'unique' },
    idGranularity: 'item',
    anchors: [{ type: 'file_hash', hash: fileHash }],
    year: at.getUTCFullYear(),
    month: at.getUTCMonth() + 1,
    registeredAt: at.getTime() / 1000,
    registration: {
      ianaTimeZone: 'UTC',
      localIso8601: preparedAt.replace('Z', '+00:00'),
      utcIso8601: preparedAt,
    },
    digital: { subtype: 'document', format: 'text/plain', fileHash, fileSize: evidenceLength },
  };
}

export async function openIssuancePlanner(source) {
  await verifyInputs(source);
  const fromSource = relative => import(pathToFileURL(resolve(source, relative)).href);
  const { parseJSONBytes, canonicalHash, canonicalize } = await fromSource('chain/tools/canonical.mjs');
  const { prepareIssuance } = await fromSource('chain/tools/passport.mjs');
  const { mintDigest } = await fromSource('chain/tools/operations.mjs');

  async function prepare({ context, batchBytes, format, reportName, report }) {
    const at = checkContext(context);
    const { generation, issuer, issuerType, preparedAt } = context;
    const { chainId, generationId } = generation;
    const registry = generation.registry.address;
    if (!(batchBytes instanceof Uint8Array) || batchBytes.length > MAX_BATCH_BYTES) {
      throw new Error('Expected a batch of at most 2 MiB');
    }
    if (typeof reportName !== 'string' || !reportName || /[\\/]/.test(reportName) ||
        !(report instanceof Uint8Array) || !report.length || report.length > MAX_REPORT_BYTES) {
      throw new Error('Expected a report filename and 1 byte to 20 MiB of report data');
    }
    const batch = await prepareBatch(new TextDecoder('utf-8', { fatal: true }).decode(batchBytes), format);
    const reportDigest = await sha256(report);

    const items = [];
    for (const { row, duplicateOf, input } of batch.items) {
      if (reportName !== input.document || input.sha256 !== reportDigest) {
        throw new Error(`Row ${row} report filename or SHA-256 mismatch`);
      }
      if (duplicateOf !== null) {
        if (canonicalize(batch.items[duplicateOf - 1].input) !== canonicalize(input)) {
          throw new Error(`Row ${row} conflicts with repeated item in row ${duplicateOf}`);
        }
        items.push({ row, duplicateOf, status: 'duplicate-excluded' });
        continue;
      }
      const operationId = canonicalHash([
        'odp-playground-localnet-item-1', chainId, generationId, registry, issuer, input.issuer, input.lot, input.serial,
      ]);
      const passport = makePassport(input, report.length, preparedAt, at);
      const { canonical, mint } = await prepareIssuance(passport, { issuer, issuerType });
      const digest = mintDigest({ chainId, registry, issuer, objectType: passport.objectType, mint });
      items.push({
        row, input, operationId, operationDigest: digest, status: 'prepared', method: 'mintDigital',
        passportJson: canonical,
        payload: { path: 'files/' + reportDigest, sha256: 'sha256:' + reportDigest, byteLength: String(report.length) },
        mint,
      });
    }
    return {
      format: 'odp-playground-localnet-issuance-plan-1',
      origin: 'synthetic-playground',
      chainId, generationId, registry, genesisHash: generation.genesisHash,
      deploymentBlockHash: generation.deploymentBlockHash, issuer, issuerType, preparedAt, batchDigest: batch.digest,
      transactionCount: items.filter(item => item.status === 'prepared').length,
      items,
    };
  }

  return { parseJSONBytes, prepare };
}
