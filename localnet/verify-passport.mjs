import { pathToFileURL } from 'node:url';
import { readVerifiedArchive } from './archive.mjs';
import { resolveLocator } from './generation.mjs';
import { openLocalnetReadClient } from './read-only-rpc.mjs';
import { observeMintReceipt } from './verify-mint-receipt.mjs';

const quantity = /^0x(?:0|[1-9a-f][0-9a-f]*)$/;
const hash = /^0x[0-9a-f]{64}$/;

function checkBundleIdentity(bundleGeneration, generation, build) {
  if (bundleGeneration.registryRuntimeCodeHash !== generation.registry.runtimeCodeHash ||
      bundleGeneration.satellites.length !== generation.satellites.length ||
      bundleGeneration.build.sourceCommit !== build.sourceCommit ||
      bundleGeneration.build.compilerVersion !== build.compilerVersion ||
      bundleGeneration.build.buildInfoHash !== build.buildInfoHash) {
    throw new Error('Bundle generation disagrees with the pinned registry and satellite roster');
  }
  let last = BigInt(bundleGeneration.registryDeploymentBlock);
  for (const satellite of generation.satellites) {
    const bundled = bundleGeneration.satellites.find(item => item.role === satellite.role);
    if (!bundled || bundled.address !== satellite.address || bundled.runtimeCodeHash !== satellite.runtimeCodeHash ||
        bundled.abiGeneration !== generation.abiGeneration) {
      throw new Error('Bundle satellite disagrees with the Localnet catalog');
    }
    const number = BigInt(bundled.deploymentBlock);
    if (number > last) last = number;
  }
  if (last !== BigInt(generation.deploymentBlock)) throw new Error('Bundle deployment block contradicts the catalog');
}

export async function verifyLocalnetPassport(source, archive, trusted, catalog, rpc) {
  const { documents, evidence } = await readVerifiedArchive(source, archive, trusted);
  if (documents.passport.objectType !== 'digital' || documents.passport.edition.model !== 'unique') {
    throw new Error('The Localnet live client expects a unique digital passport');
  }
  const client = await openLocalnetReadClient(source, rpc);
  const generation = resolveLocator(await client.readJSON(catalog), evidence.locator, 'read');
  checkBundleIdentity(documents.generation, generation, client.build);
  await client.checkDeployment(generation);
  const snapshot = await client.readBlock('latest');
  if (!snapshot || !quantity.test(snapshot.number) || !hash.test(snapshot.hash) ||
      BigInt(snapshot.number) < BigInt(documents.receipt.blockNumber)) {
    throw new Error('Invalid snapshot for the issued passport');
  }
  const number = BigInt(snapshot.number);
  const { preparePassport, verifyPassport } = await client.fromSource('chain/tools/passport.mjs');
  const { mintDigest } = await client.fromSource('chain/tools/operations.mjs');
  const { canonicalize } = await client.fromSource('chain/tools/canonical.mjs');
  const { chainId, generationId, registry, passportId } = evidence.locator;
  const [header, media, classification] = await client.readPassport(registry, passportId, number);
  if (header.passportId !== passportId || header.contractVersion !== 7n) {
    throw new Error('Registry passport ID or contract version mismatch');
  }

  const issuer = header.creator.toLowerCase();
  const verification = verifyPassport(documents.passport, header, media, classification);
  const { mint } = preparePassport(documents.passport, { issuer });
  const operationDigest = mintDigest({ registry, chainId, issuer, objectType: 'digital', mint });
  const { operationId, transactionHash } = documents.receipt;
  const checkedReceipt = await observeMintReceipt(client, generation, { issuer, registry }, {
    mint, operationId, operationDigest,
  }, transactionHash);
  if (canonicalize(checkedReceipt) !== canonicalize(documents.receipt)) {
    throw new Error('Bundle receipt differs from the canonical mint receipt');
  }
  if ((await client.readBlock(number))?.hash !== snapshot.hash) throw new Error('Passport snapshot changed during verification');

  return {
    ...evidence,
    locator: { generationId, chainId, registry, passportId },
    chainEvidence: 'receipt-and-passport-match',
    historyFreshness: 'observed-at-snapshot',
    snapshot: { number: String(number), hash: snapshot.hash },
    receivedFromRegistry: { issuer, revoked: verification.revoked, registeredAt: verification.registeredOnChainAt },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) try {
  const [source, archive, trusted, catalog, rpc] = process.argv.slice(2);
  if (!source || !archive || !trusted || !catalog || !rpc) {
    throw new Error('Usage: node localnet/verify-passport.mjs SPECIFICATIONS BUNDLE.odpass TRUSTED-GENERATION.json CATALOG.json LOOPBACK_RPC');
  }
  console.log(JSON.stringify(await verifyLocalnetPassport(source, archive, trusted, catalog, rpc), null, 2));
} catch (error) {
  console.error(error.stderr?.trim() || error.message);
  process.exitCode = 1;
}
