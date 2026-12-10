import { execFile } from 'node:child_process';
import { copyFile, mkdir, open, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { isPassportId } from './generation.mjs';
import { openLocalnetReadClient } from './read-only-rpc.mjs';
import { loadSavedIssuance } from './saved-issuance.mjs';

const exec = promisify(execFile);
const tool = (name, ...args) => exec(process.execPath, [fileURLToPath(new URL(name, import.meta.url)), ...args]);
const fixture = fileURLToPath(new URL('../fixtures/demo-report.txt', import.meta.url));
const batch = fileURLToPath(new URL('../fixtures/demo-batch.csv', import.meta.url));
const zeroHash = '0x' + '0'.repeat(64);

function observedPassport(observed, item) {
  if (observed.digest === zeroHash && observed.passportId === '') return null;
  if (observed.digest !== item.operationDigest || !isPassportId(observed.passportId)) {
    throw new Error(`Saved operation conflicts with the registry at row ${item.row}`);
  }
  return observed.passportId;
}

export async function issuePreparedRows(plan, contract, { journal, broadcastHashes, verify, limit = Infinity }) {
  let sent = 0;
  for (const item of plan.items) {
    if (item.status !== 'prepared') continue;
    const prior = observedPassport(await contract.readOperation(item.operationId), item);
    const savedHash = broadcastHashes.get(item.operationId);
    if (prior) {
      if (!savedHash) throw new Error(`Original transaction hash required for committed row ${item.row}`);
      await verify(item, savedHash);
      continue;
    }
    if (savedHash) throw new Error(`Resolve the prior transaction outcome for row ${item.row} before retrying`);
    if (sent === limit) return;
    await contract.preflight(item);
    await journal({ event: 'mint-intent', row: item.row, operationId: item.operationId, digest: item.operationDigest });
    const tx = await contract.sendMint(item);
    broadcastHashes.set(item.operationId, tx.hash);
    await journal({ event: 'mint-broadcast', row: item.row, operationId: item.operationId, transactionHash: tx.hash });
    const receipt = await tx.wait(1, 120000);
    if (receipt?.status !== 1) throw new Error(`Mint receipt failed for row ${item.row}`);
    await verify(item, tx.hash);
    ++sent;
  }
}

async function writeText(path, value) {
  await writeFile(path, value, { flag: 'wx' });
}

export async function archiveDemoPassport({ source, output, item, receipt, canonicalize, bundleGenerationPath, bundleGeneration, catalog, rpc }) {
  const directory = join(output, `row-${item.row}`);
  await mkdir(directory);
  await mkdir(join(directory, 'files'));
  await writeText(join(directory, 'passport.json'), item.passportJson);
  await writeText(join(directory, 'receipt.json'), canonicalize(receipt));
  await writeText(join(directory, 'generation.json'), canonicalize(bundleGeneration));
  await writeText(join(directory, 'manifest.json'), canonicalize({
    format: 'odp-bundle-manifest-0.7',
    passportFile: 'passport.json', generationFile: 'generation.json', receiptFile: 'receipt.json',
    files: [item.payload],
  }));
  await copyFile(fixture, join(directory, item.payload.path));
  const archive = join(output, `row-${item.row}.odpass`);
  await tool('./archive.mjs', 'pack', source, directory, bundleGenerationPath, archive);
  const { stdout } = await tool('./verify-passport.mjs', source, archive, bundleGenerationPath, catalog, rpc);
  await writeText(join(output, `row-${item.row}.verification.json`), stdout);
}

export async function runDemoIssuance({ source, directory, session, generation, chain, Contract, abi }) {
  const output = resolve(directory, 'synthetic-issuance');
  const catalog = resolve(directory, 'catalog.json');
  const bundleGenerationPath = resolve(directory, 'deployment.json.generation.json');
  const bundleGeneration = JSON.parse(await readFile(bundleGenerationPath, 'utf8'));
  const issuer = session.accounts[1];
  const signer = await chain.getSigner(issuer);
  if ((await signer.getAddress()).toLowerCase() !== issuer) throw new Error('Temporary issuer account mismatch');
  const reader = await openLocalnetReadClient(source, session.rpc);
  await reader.checkDeployment(generation);
  const { canonicalize } = await reader.fromSource('chain/tools/canonical.mjs');
  const registry = new Contract(generation.registry.address, abi, signer);
  const type = '0x43';
  const resource = await chain.getBlock('latest');
  const preparedAt = new Date(resource.timestamp * 1000).toISOString().replace('.000Z', 'Z');
  const context = join(output, 'context.json');
  const planPath = join(output, 'issuance-plan.json');
  await mkdir(output);
  await writeText(context, canonicalize({ generation, issuer, issuerType: 'C', preparedAt }));
  const { stdout: prepared } = await tool('./prepare-issuance.mjs', source, context, batch, fixture);
  await writeText(planPath, prepared);
  const { plan } = await loadSavedIssuance(reader, catalog, planPath);

  const handle = await open(join(output, 'issuance.ndjson'), 'wx', 0o600);
  const journal = async event => {
    await handle.appendFile(JSON.stringify(event) + '\n');
    await handle.sync();
  };
  try {
    if (await registry.getCreatorByWallet(issuer) !== '') throw new Error('Expected a fresh temporary issuer');
    await registry.registerCreator.estimateGas(type);
    await journal({ event: 'register-intent', issuer, issuerType: 'C' });
    const registration = await registry.registerCreator(type);
    await journal({ event: 'register-broadcast', transactionHash: registration.hash });
    if ((await registration.wait(1, 120000))?.status !== 1) throw new Error('Localnet profile registration failed');
    const creatorId = await registry.getCreatorByWallet(issuer);
    const creator = await registry.getCreator(creatorId);
    if (creator.wallet.toLowerCase() !== issuer || creator.typePrefix !== type) throw new Error('Wrong registered profile');
    await journal({ event: 'register-verified', creatorId, transactionHash: registration.hash });

    const verified = new Map();
    const verify = async (item, txHash) => {
      if (verified.has(item.operationId)) return;
      const { stdout } = await tool('./verify-mint-receipt.mjs', source, catalog, planPath, String(item.row), txHash, session.rpc);
      const receipt = JSON.parse(stdout);
      await writeText(join(output, `row-${item.row}.receipt.json`), canonicalize(receipt));
      verified.set(item.operationId, receipt);
      await journal({ event: 'mint-verified', row: item.row, passportId: receipt.passportId, transactionHash: txHash });
    };
    const contract = {
      readOperation: async operationId => {
        const [digest, passportId] = await registry.getMintOperation(issuer, operationId);
        return { digest, passportId };
      },
      preflight: async item => {
        await reader.checkDeployment(generation);
        const latest = new Date((await chain.getBlock('latest')).timestamp * 1000);
        if (latest.getUTCFullYear() !== item.mint.core.year || latest.getUTCMonth() + 1 !== item.mint.core.month) {
          throw new Error('UTC mint month changed since the plan was saved');
        }
        await registry.mintDigital.estimateGas(item.mint, item.operationId);
      },
      sendMint: item => registry.mintDigital(item.mint, item.operationId),
    };
    const adapter = { journal, broadcastHashes: new Map(), verify };
    await issuePreparedRows(plan, contract, { ...adapter, limit: 1 });
    const reconciliation = await tool('./reconcile-issuance.mjs', source, catalog, planPath, session.rpc);
    await writeText(join(output, 'interrupted-reconciliation.json'), reconciliation.stdout);
    const interruption = JSON.parse(reconciliation.stdout);
    const initialStatuses = interruption.rows.map(row => row.status);
    if (initialStatuses.join(',') !== 'commit-matches,no-commit-observed,duplicate-excluded') {
      throw new Error('Unexpected chain state at the synthetic issuance checkpoint');
    }
    const preview = await tool('./reconcile-issuance.mjs', source, catalog, planPath, session.rpc, '--preview');
    const previewRows = JSON.parse(preview.stdout).rows;
    if (previewRows[0].gasEstimate !== null || !/^[1-9][0-9]*$/.test(previewRows[1].gasEstimate)) {
      throw new Error('Expected a live gas estimate only for the uncommitted synthetic row');
    }
    await writeText(join(output, 'interrupted-preview.json'), preview.stdout);
    await issuePreparedRows(plan, {
      ...contract,
      sendMint: item => {
        const request = previewRows.find(row => row.operationId === item.operationId)?.unsignedTransaction;
        const expected = { chainId: plan.chainId, from: issuer, to: plan.registry, value: '0x0',
          data: reader.encodeDigitalMint(item.mint, item.operationId) };
        if (!request || canonicalize(request) !== canonicalize(expected)) {
          throw new Error('Unsigned transaction differs from the reviewed Localnet mint');
        }
        return signer.sendTransaction(request);
      },
    }, adapter);
    const [passportIds, total] = await registry.getPassportsByCreatorPaged(issuer, 0, plan.transactionCount + 1);
    const expectedIds = new Set([...verified.values()].map(receipt => receipt.passportId));
    if (total !== BigInt(plan.transactionCount) || expectedIds.size !== plan.transactionCount ||
        passportIds.length !== expectedIds.size || passportIds.some(id => !expectedIds.delete(id))) {
      throw new Error('Localnet issuer count or passport IDs contradict the synthetic batch');
    }

    for (const item of plan.items.filter(item => item.status === 'prepared')) {
      const receipt = verified.get(item.operationId);
      if (!receipt) throw new Error(`Missing verified receipt for row ${item.row}`);
      await archiveDemoPassport({
        source, output, item, receipt, canonicalize, bundleGenerationPath, bundleGeneration, catalog, rpc: session.rpc,
      });
    }
    return { directory: output, issuedCount: verified.size };
  } finally {
    await handle.close();
  }
}
