import { link, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkGeneration } from './generation.mjs';

export function archiveGeneration(catalog, generationId, replacement = null) {
  if (catalog?.format !== 'odp-playground-catalog-1' || !Array.isArray(catalog.generations)) {
    throw new Error('Expected a Playground catalog');
  }
  const identities = new Set();
  for (const generation of catalog.generations) {
    checkGeneration(generation);
    if (identities.has(generation.generationId)) throw new Error('Catalog contains an ambiguous generation ID');
    identities.add(generation.generationId);
  }
  const old = catalog.generations.find(generation => generation.generationId === generationId);
  if (!old) throw new Error('Unknown generation to retire');
  if (old.status !== 'active') throw new Error('Only an active generation can be retired');

  const generations = catalog.generations.map(generation => generation === old ? { ...generation, status: 'retired' } : generation);
  if (replacement !== null) {
    checkGeneration(replacement);
    if (replacement.status !== 'active' || identities.has(replacement.generationId) ||
        catalog.generations.some(generation => generation.genesisHash === replacement.genesisHash)) {
      throw new Error('Replacement requires a new active generation ID and independent genesis');
    }
    generations.push(replacement);
  }
  return { ...catalog, generations };
}

async function saveNewCatalog(output, catalog) {
  const destination = resolve(output);
  const directory = await mkdtemp(join(dirname(destination), '.odp-catalog-'));
  try {
    const path = join(directory, 'catalog.json');
    await writeFile(path, JSON.stringify(catalog, null, 2) + '\n', { flag: 'wx' });
    await link(path, destination);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [action, source, generationId, output, candidate, ...extra] = process.argv.slice(2);
    if (!source || !generationId || !output || extra.length ||
        (action === 'retire' ? candidate !== undefined : action !== 'replace' || !candidate)) {
      throw new Error('Usage: node localnet/update-catalog.mjs retire CATALOG.json GENERATION_ID NEW_CATALOG.json\n' +
        '       node localnet/update-catalog.mjs replace CATALOG.json GENERATION_ID NEW_CATALOG.json REPLACEMENT.json');
    }
    const readJSON = async path => JSON.parse(await readFile(path, 'utf8'));
    const original = await readJSON(source);
    let replacement = candidate ? await readJSON(candidate) : null;
    if (replacement?.format === 'odp-playground-catalog-1') {
      if (!Array.isArray(replacement.generations) || replacement.generations.length !== 1) {
        throw new Error('Expected exactly one replacement generation');
      }
      [replacement] = replacement.generations;
    }
    await saveNewCatalog(output, archiveGeneration(original, generationId, replacement));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
