import { execFile } from 'node:child_process';
import { link, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { LOCALNET_CHAIN_ID } from './generation.mjs';
import pin from './specifications-lock.json' with { type: 'json' };
import { verifyInputs } from './verify-inputs.mjs';

const exec = promisify(execFile);
const envelope = fileURLToPath(new URL('./zip-envelope.py', import.meta.url));
const roots = ['passport.json', 'generation.json', 'receipt.json', 'manifest.json'];
const mib = 1024 ** 2;

async function readEntries(directory) {
  const names = await readdir(directory);
  if (names.some(name => !roots.includes(name) && name !== 'files')) {
    throw new Error('Unexpected bundle directory entry');
  }
  const files = join(directory, 'files');
  const payloads = names.includes('files') ? await readPayloadNames(files) : [];
  if (roots.length + payloads.length > 1000) throw new Error('Bundle exceeds 1,000 entries');
  let total = 0;
  const entries = [];
  for (const name of [...roots, ...payloads]) {
    const path = join(directory, name);
    const metadata = await lstat(path);
    const root = roots.includes(name);
    total += metadata.size;
    if (!metadata.isFile() || metadata.size > (root ? mib : 256 * mib) || total > 512 * mib) {
      throw new Error(`Invalid bundle entry: ${name}`);
    }
    const bytes = await readFile(path);
    if (bytes.length !== metadata.size) throw new Error(`Bundle entry size changed: ${name}`);
    if (root) checkJsonDepth(bytes);
    entries.push({ name, bytes });
  }

  return entries;
}

async function readPayloadNames(files) {
  if (!(await lstat(files)).isDirectory()) throw new Error('Invalid bundle files directory');
  return (await readdir(files)).map(name => {
    if (!/^[0-9a-f]{64}$/.test(name)) throw new Error('Unexpected payload filename');
    return 'files/' + name;
  });
}

async function pack(entries, destination) {
  const output = resolve(destination);
  const stage = await mkdtemp(join(dirname(output), '.odp-pack-'));
  try {
    await mkdir(join(stage, 'files'));
    for (const { name, bytes } of entries) await writeFile(join(stage, name), bytes, { flag: 'wx' });
    const packed = join(stage, 'archive.odpass');
    await exec('python3', [envelope, 'pack', stage, packed]);
    await link(packed, output);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

function checkJsonDepth(bytes) {
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (const byte of bytes) {
    if (quoted) {
      if (escaped) escaped = false;
      else if (byte === 0x5c) escaped = true;
      else if (byte === 0x22) quoted = false;
    } else if (byte === 0x22) {
      quoted = true;
    } else if (byte === 0x7b || byte === 0x5b) {
      if (++depth > 64) throw new Error('JSON nesting exceeds depth 64');
    } else if (byte === 0x7d || byte === 0x5d) {
      depth--;
    }
  }
}

async function loadBundleTools(source, trustedPath) {
  await verifyInputs(source);
  const fromSource = relative => import(pathToFileURL(resolve(source, relative)).href);
  const { parseJSONBytes, sha256 } = await fromSource('chain/tools/canonical.mjs');
  const { validateBundleEntries } = await fromSource('chain/tools/bundle.mjs');
  const trustedFile = await lstat(trustedPath);
  if (!trustedFile.isFile() || trustedFile.size > mib) throw new Error('Invalid trusted generation file');
  const trustedBytes = await readFile(trustedPath);
  checkJsonDepth(trustedBytes);
  const trustedGeneration = parseJSONBytes(trustedBytes);
  if (trustedGeneration?.chainId !== LOCALNET_CHAIN_ID || trustedGeneration.abiGeneration !== pin.abiGeneration) {
    throw new Error('Expected a trusted Localnet ABI8 bundle-generation manifest');
  }

  return { trustedGeneration, validateBundleEntries, sha256 };
}

export async function readVerifiedArchive(source, input, trustedPath) {
  const { trustedGeneration, validateBundleEntries, sha256 } = await loadBundleTools(source, trustedPath);
  const stage = await mkdtemp(join(tmpdir(), 'odp-restore-'));
  try {
    await exec('python3', [envelope, 'restore', resolve(input), stage]);
    const entries = await readEntries(stage);
    const { documents, report } = validateBundleEntries(entries, { trustedGeneration });
    const { generationId, chainId, registry, passportId } = documents.receipt;
    const passportBytes = entries.find(entry => entry.name === 'passport.json').bytes;
    return { documents, evidence: {
      locator: { generationId, chainId, registry, passportId },
      documentHash: 'sha256:' + sha256(passportBytes).slice(2),
      ...report,
    } };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

async function main() {
  const [action, source, input, trustedPath, output] = process.argv.slice(2);
  if (!source || !input || !trustedPath || (action === 'pack' ? !output : action !== 'verify' || output)) {
    throw new Error('Usage: node localnet/archive.mjs verify SPECIFICATIONS BUNDLE.odpass TRUSTED-GENERATION.json\n' +
      '       node localnet/archive.mjs pack SPECIFICATIONS BUNDLE_DIRECTORY TRUSTED-GENERATION.json OUTPUT.odpass');
  }
  if (action === 'pack') {
    const { trustedGeneration, validateBundleEntries } = await loadBundleTools(source, trustedPath);
    const entries = await readEntries(input);
    validateBundleEntries(entries, { trustedGeneration });
    await pack(entries, output);
    return;
  }

  const { evidence } = await readVerifiedArchive(source, input, trustedPath);
  console.log(JSON.stringify(evidence, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) try {
  await main();
} catch (error) {
  console.error(error.stderr?.trim() || error.message);
  process.exitCode = 1;
}
