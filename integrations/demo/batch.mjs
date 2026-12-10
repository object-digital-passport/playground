const textFields = ['issuer', 'lot', 'serial', 'expiry', 'claimant', 'document', 'sha256'];
const csvFields = ['scenarioVersion', ...textFields];
const origin = Object.freeze({ environment: 'demo', simulated: true });

function parseCsv(source) {
  const records = [];
  // A quoted field may contain separators, line breaks, or doubled quotes.
  const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\r|\n|$)/y;
  let record = [];
  while (field.lastIndex < source.length) {
    const match = field.exec(source);
    if (!match) throw new Error('CSV contains an invalid quoted field.');
    const [, quoted, plain, delimiter] = match;
    record.push(quoted === undefined ? plain : quoted.replaceAll('""', '"'));
    if (delimiter !== ',') {
      records.push(record);
      record = [];
    }
  }
  if (record.length) records.push([...record, '']);
  const [header, ...rows] = records;
  if (!header || header.length !== csvFields.length || new Set(header).size !== csvFields.length ||
      !csvFields.every(key => header.includes(key))) {
    throw new Error('Use the version 1 CSV header from the sample.');
  }
  return rows.map((row, i) => {
    if (row.length !== header.length) throw new Error(`Row ${i + 1} has the wrong number of columns.`);
    const { scenarioVersion, ...values } = Object.fromEntries(header.map((key, index) => [key, row[index]]));
    if (scenarioVersion !== '1') throw new Error(`Row ${i + 1} requires scenario version 1.`);
    return values;
  });
}

function normalizeRow(input, index) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error(`Row ${index + 1} must be an object.`);
  }
  for (const key of Object.keys(input)) {
    if (!textFields.includes(key)) throw new Error(`Row ${index + 1} contains an unsupported field.`);
  }
  const row = Object.fromEntries(textFields.map(key => {
    const value = input[key];
    if (key === 'expiry' && (value === undefined || value === null || value === '')) return [key, null];
    if (typeof value !== 'string' || value.length > 200 || !value.trim()) {
      throw new Error(`Row ${index + 1} requires ${key} as non-empty text.`);
    }
    return [key, value.trim().normalize('NFC')];
  }));
  if (row.expiry !== null) {
    const date = new Date(row.expiry);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.expiry) || !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== row.expiry) {
      throw new Error(`Row ${index + 1} has an invalid expiry date. Use YYYY-MM-DD.`);
    }
  }
  if (!/^[0-9a-f]{64}$/i.test(row.sha256)) throw new Error(`Row ${index + 1} has an invalid SHA-256 digest.`);
  return { ...row, sha256: row.sha256.toLowerCase() };
}

export function parseBatch(source, format) {
  source = source.replace(/^\uFEFF/, '');
  let rows;
  if (format === 'csv') {
    rows = parseCsv(source);
  } else if (format === 'json') {
    let document;
    try {
      document = JSON.parse(source);
    } catch {
      throw new Error('The batch file contains invalid JSON.');
    }
    if (document?.scenarioVersion !== 1) throw new Error('Use the version 1 JSON format from the sample.');
    if (Object.keys(document).some(key => !['scenarioVersion', 'rows'].includes(key))) {
      throw new Error('The JSON batch contains an unsupported field.');
    }
    rows = document.rows;
  } else {
    throw new Error('Choose a .csv or .json batch file.');
  }
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 1000) {
    throw new Error('A batch must contain 1–1,000 rows.');
  }
  return rows.map(normalizeRow);
}

export async function sha256(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function prepareBatch(source, format) {
  const rows = parseBatch(source, format);
  const firstSeen = new Map();
  const items = rows.map((row, index) => {
    const key = JSON.stringify([row.issuer, row.lot, row.serial]);
    const duplicateOf = firstSeen.get(key) ?? null;
    if (duplicateOf === null) firstSeen.set(key, index + 1);
    return { row: index + 1, duplicateOf, input: row };
  });
  const digest = await sha256(new TextEncoder().encode(JSON.stringify({ scenarioVersion: 1, rows })));
  return { digest, items };
}

export function inspectBatch(batch, { attachment = null, issued = false, now = new Date() } = {}) {
  const checkedOnUtc = now.toISOString().slice(0, 10);
  return {
    resultVersion: 1,
    scenarioVersion: 1,
    origin,
    batchDigest: batch.digest,
    items: batch.items.map(({ row, duplicateOf, input }) => {
      const available = attachment?.name === input.document;
      return {
        row,
        input,
        duplicateOf,
        issuance: duplicateOf !== null ? 'duplicate-excluded' : issued ? 'simulated' : 'preview',
        expiryAdvisory: {
          status: input.expiry === null ? 'not-supplied' : input.expiry < checkedOnUtc ? 'expired' : 'within-stated-date',
          checkedOnUtc,
        },
        registration: 'not-checked',
        finality: 'not-checked',
        attachment: {
          availability: available ? 'available' : 'missing',
          expectedSha256: input.sha256,
          observedSha256: available ? attachment.sha256 : null,
          integrity: !available ? 'not-checked' : attachment.sha256 === input.sha256 ? 'match' : 'mismatch',
        },
        claim: { claimant: input.claimant, attribution: 'provided-by-import', identity: 'not-checked' },
        physicalObservation: 'not-performed',
      };
    }),
  };
}
