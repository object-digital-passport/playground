import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import pin from './specifications-lock.json' with { type: 'json' };

export async function verifyInputs(source) {
  const revision = execFileSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: source, encoding: 'utf8' }).trim();
  if (revision !== pin.revision) throw new Error(`Expected Specifications revision ${pin.revision}; found ${revision}.`);

  for (const [file, expected] of Object.entries(pin.files)) {
    const bytes = await readFile(resolve(source, file));
    const observed = createHash('sha256').update(bytes).digest('hex');
    if (observed !== expected) throw new Error(`Pinned input changed: ${file}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const source = process.argv[2];
    if (!source) throw new Error('Usage: node localnet/verify-inputs.mjs PATH_TO_SPECIFICATIONS');
    await verifyInputs(source);
    console.log(`Verified Specifications ${pin.revision}, ${pin.abiGeneration}, ${pin.canonicalReleaseHash}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
