import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const source = process.argv[2];
if (!source) {
  console.error('Usage: node localnet/verify-inputs.mjs PATH_TO_SPECIFICATIONS');
  process.exit(1);
}

try {
  const pin = JSON.parse(await readFile(new URL('./specifications-lock.json', import.meta.url), 'utf8'));
  const revision = execFileSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: source, encoding: 'utf8' }).trim();
  if (revision !== pin.revision) throw new Error(`Expected Specifications revision ${pin.revision}; found ${revision}.`);

  for (const [file, expected] of Object.entries(pin.files)) {
    const bytes = await readFile(resolve(source, file));
    const observed = createHash('sha256').update(bytes).digest('hex');
    if (observed !== expected) throw new Error(`Pinned input changed: ${file}`);
  }
  console.log(`Verified Specifications ${revision}, ${pin.abiGeneration}, ${pin.canonicalReleaseHash}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
