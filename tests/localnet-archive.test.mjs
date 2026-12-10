import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const source = process.env.ODP_SPECIFICATIONS;
const exec = promisify(execFile);
const verifier = fileURLToPath(new URL('../localnet/archive.mjs', import.meta.url));
const zipWriter = `
import sys
from pathlib import Path
from zipfile import ZipFile
root = Path(sys.argv[1])
with ZipFile(sys.argv[2], "x") as archive:
    for entry in sorted(root.rglob("*")):
        if entry.is_file():
            archive.write(entry, entry.relative_to(root).as_posix())
`;

test('restore a synthetic .odpass with independent pins from a local archive only', async t => {
  assert.ok(source, 'Set ODP_SPECIFICATIONS to the pinned checkout and install its chain dependencies first');
  const { canonicalize, sha256 } = await import(pathToFileURL(resolve(source, 'chain/tools/canonical.mjs')));
  const readJSON = async path => JSON.parse(await readFile(resolve(source, path), 'utf8'));
  const passport = await readJSON('schema/examples/0.7/physical.json');
  const generation = await readJSON('schema/bundle-0.7/examples/generation.json');
  const receipt = await readJSON('schema/bundle-0.7/examples/receipt.json');
  const original = Buffer.from('Synthetic original bytes for the offline restoration test');
  const hex = sha256(original).slice(2);
  passport.anchors.find(anchor => anchor.type === 'photo').hash = 'sha256:' + hex;
  const payload = 'files/' + hex;
  const manifest = {
    format: 'odp-bundle-manifest-0.7',
    passportFile: 'passport.json',
    generationFile: 'generation.json',
    receiptFile: 'receipt.json',
    files: [{ path: payload, sha256: 'sha256:' + hex, byteLength: String(original.length) }],
  };

  const tmp = await mkdtemp(join(tmpdir(), 'odp-localnet-archive-test-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const staging = join(tmp, 'source');
  await mkdir(join(staging, 'files'), { recursive: true });
  const documents = { passport, generation, receipt, manifest };
  for (const [name, document] of Object.entries(documents)) {
    await writeFile(join(staging, name + '.json'), canonicalize(document));
  }

  const baseline = join(tmp, 'baseline.odpass');
  const altered = join(tmp, 'changed-payload.odpass');
  const missing = join(tmp, 'missing-payload.odpass');
  const pack = output => exec('python3', ['-c', zipWriter, staging, output]);
  const trusted = join(tmp, 'trusted-generation.json');
  await writeFile(trusted, canonicalize(generation));
  await writeFile(join(staging, payload), original);
  const exportArchive = () => exec(process.execPath, [verifier, 'pack', source, staging, trusted, baseline]);
  await exportArchive();
  await assert.rejects(exportArchive(), /EEXIST/);
  await writeFile(join(staging, payload), Buffer.alloc(original.length, 1));
  await pack(altered);
  await rm(join(staging, payload));
  await pack(missing);
  await rm(staging, { recursive: true });

  const verify = archive => exec(process.execPath, [verifier, 'verify', source, archive, trusted]);
  const { stdout } = await verify(baseline);
  const {
    locator, documentHash, contentIntegrity, requiredOriginals, deployment, chainEvidence, historyFreshness,
  } = JSON.parse(stdout);
  assert.deepEqual(locator, {
    generationId: receipt.generationId, chainId: receipt.chainId, registry: receipt.registry,
    passportId: receipt.passportId,
  });
  assert.equal(documentHash, 'sha256:' + sha256(Buffer.from(canonicalize(passport))).slice(2));
  assert.equal(contentIntegrity, 'verified');
  assert.equal(requiredOriginals, 'present');
  assert.equal(deployment, 'matches-pinned-manifest');
  assert.equal(chainEvidence, 'unverified');
  assert.equal(historyFreshness, 'unverified');
  await assert.rejects(verify(altered), /payload hash mismatch/);
  await assert.rejects(verify(missing), /missing payload/);
  await writeFile(trusted, canonicalize({ ...generation, registry: '0x' + 'f'.repeat(40) }));
  await assert.rejects(verify(baseline), /untrusted generation/);
});
