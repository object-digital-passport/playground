import { lstat, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { loadReleaseTools } from '../integrations/deployment-plan.mjs';
import { isPassportId } from '../localnet/generation.mjs';
import { amoyObservers, commonBlock, configuredAmoyReaders, hash, quantity } from './readiness.mjs';

const decimal = /^(0|[1-9][0-9]*)$/;
const address = /^0x[0-9a-f]{40}$/;

export async function verifyAmoyPassport(source, locator, observation, document, expectedGenesis, readers) {
  const tools = await loadReleaseTools(source);
  const { release } = tools;
  const generation = observation?.bundleGenerationCandidate;
  if (observation?.format !== 'odp-playground-amoy-deployment-observation-1' ||
      observation.status !== 'verified-on-two-rpc-observations' || observation.genesisHash !== expectedGenesis ||
      locator?.chainId !== '80002' || observation.chainId !== locator.chainId || generation?.chainId !== locator.chainId ||
      typeof locator.generationId !== 'string' || !locator.generationId ||
      observation.generationId !== locator.generationId || generation.generationId !== locator.generationId ||
      !address.test(locator.registry) || generation.registry !== locator.registry ||
      !isPassportId(locator.passportId) ||
      generation.abiGeneration !== release.abiGeneration || generation.build?.sourceCommit !== release.sourceCommit ||
      generation.build.compilerVersion !== release.compilerVersion || generation.build.buildInfoHash !== release.buildInfoHash ||
      typeof observation.commonBlock?.number !== 'string' || !decimal.test(observation.commonBlock.number) ||
      !hash.test(observation.commonBlock.hash) ||
      typeof generation.registryDeploymentBlock !== 'string' || !decimal.test(generation.registryDeploymentBlock) ||
      BigInt(generation.registryDeploymentBlock) > BigInt(observation.commonBlock.number) ||
      !Number.isSafeInteger(observation.confirmations) || observation.confirmations < 1) {
    throw new Error('Locator does not match the trusted Amoy deployment observation');
  }

  const core = release.contracts.ObjectDigitalPassport;
  const expectedRuntimeHash = tools.keccak256(tools.expectedRuntime(core, {
    address: locator.registry, chainId: 80002n,
  }));
  if (generation.registryRuntimeCodeHash !== expectedRuntimeHash) throw new Error('Unexpected ABI8 registry code hash');

  const { both, blocks, sameChainAndGenesis } = amoyObservers(expectedGenesis, readers);
  const tag = number => '0x' + number.toString(16);
  const anchorNumber = BigInt(observation.commonBlock.number);
  const checkAnchor = async () => {
    const [a, b] = await blocks(tag(anchorNumber));
    commonBlock(a, b, anchorNumber);
    if (a.hash !== observation.commonBlock.hash) throw new Error('Trusted deployment block hash has changed');
  };

  await sameChainAndGenesis();
  await checkAnchor();
  const heights = (await both('eth_blockNumber')).map(quantity);
  const earliestHead = heights[0] < heights[1] ? heights[0] : heights[1];
  const number = earliestHead - BigInt(observation.confirmations) + 1n;
  if (number < anchorNumber) throw new Error('RPC readers have not reached the required confirmation depth');
  const blockTag = tag(number);
  const [a, b] = await blocks(blockTag);
  commonBlock(a, b, number);
  const abi = new tools.Interface(core.abi);
  const methods = ['getPassportHeader', 'getPassportMedia', 'getPassportClassification'];
  const [codes, ...responses] = await Promise.all([
    both('eth_getCode', [locator.registry, blockTag]),
    ...methods.map(method => both('eth_call', [{
      to: locator.registry, data: abi.encodeFunctionData(method, [locator.passportId]),
    }, blockTag])),
  ]);
  if (codes.some(code => tools.keccak256(code) !== expectedRuntimeHash)) throw new Error('ABI8 registry code changed');
  const [header, media, classification] = responses.map(([first, second], index) => {
    if (first !== second) throw new Error('RPC readers disagree on ' + methods[index]);
    return abi.decodeFunctionResult(methods[index], first)[0];
  });
  if (header.passportId !== locator.passportId || header.contractVersion !== 7n) {
    throw new Error('Registry passport ID or contract version mismatch');
  }
  const { verifyPassport } = await tools.fromSource('chain/tools/passport.mjs');
  const verification = verifyPassport(document, header, media, classification);
  await sameChainAndGenesis();
  await checkAnchor();
  for (const current of await blocks(blockTag)) commonBlock(a, current, number);

  return {
    format: 'odp-playground-amoy-passport-observation-1',
    locator, snapshot: { number: String(number), hash: a.hash },
    chainEvidence: 'document-matches-registry-at-common-block',
    operatorIndependence: 'requires-separate-review',
    issuer: header.creator.toLowerCase(), issuerIdentity: 'not-assessed', ...verification,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [source, locator, observation, passport, genesis, authorization] = process.argv.slice(2);
    if (!source || !locator || !observation || !passport || !genesis ||
        authorization !== '--authorize-read-only-amoy-rpc') {
      throw new Error('Usage: node amoy/verify-passport.mjs SPECIFICATIONS LOCATOR.json OBSERVATION.json PASSPORT.json GENESIS_HASH --authorize-read-only-amoy-rpc');
    }
    const { fromSource } = await loadReleaseTools(source);
    const { parseJSONBytes } = await fromSource('chain/tools/canonical.mjs');
    const inputs = await Promise.all([locator, observation, passport].map(async path => {
      const info = await lstat(path);
      if (!info.isFile() || info.size > 128 * 1024) throw new Error('Expected a JSON input of up to 128 KiB');
      return parseJSONBytes(await readFile(path));
    }));
    console.log(JSON.stringify(await verifyAmoyPassport(source, ...inputs, genesis, configuredAmoyReaders()), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
