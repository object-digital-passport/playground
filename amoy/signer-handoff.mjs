import { lstat, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { loadReleaseTools } from '../integrations/deployment-plan.mjs';
import { validatePacket } from './readiness.mjs';

export async function unsignedDeployments(tools, packet) {
  const proposal = await validatePacket(tools, packet);
  const requests = [];
  for (const contract of proposal.contracts) {
    const args = contract.role ? [contract.registry] : [];
    const data = await tools.deploymentData(tools.release.contracts[contract.name], args);
    if (tools.keccak256(data) !== contract.creationDataHash) throw new Error('Reviewed creation data changed');
    const tx = tools.Transaction.from({
      type: 2, chainId: proposal.chainId, nonce: contract.nonce, to: null, value: 0,
      gasLimit: proposal.budget.gasLimits[contract.name], maxFeePerGas: proposal.budget.maxFeePerGas,
      maxPriorityFeePerGas: proposal.budget.maxPriorityFeePerGas, data,
    });
    requests.push({
      contract: contract.name, from: proposal.deployer, address: contract.address,
      nonce: contract.nonce, unsignedTransaction: tx.unsignedSerialized, unsignedHash: tx.unsignedHash,
    });
  }
  return {
    format: 'odp-playground-amoy-unsigned-1',
    proposalDigest: packet.proposalDigest,
    generationId: proposal.generationId,
    chainId: proposal.chainId,
    requests,
  };
}

export async function checkSignedDeployments(tools, packet, rawTransactions) {
  const unsigned = await unsignedDeployments(tools, packet);
  if (!Array.isArray(rawTransactions) || rawTransactions.length !== unsigned.requests.length) {
    throw new Error('Provide the ten signed transactions in the reviewed contract order');
  }
  const entries = unsigned.requests.map((request, index) => {
    let parsed;
    try {
      parsed = tools.Transaction.from(rawTransactions[index]);
    } catch {
      throw new Error(`Malformed signed transaction: ${request.contract}`);
    }
    if (!parsed.isSigned() || parsed.from?.toLowerCase() !== request.from ||
        parsed.unsignedSerialized !== request.unsignedTransaction) {
      throw new Error(`Signed transaction differs from the reviewed intent: ${request.contract}`);
    }
    return {
      ...packet.recoveryJournalTemplate.entries[index],
      status: 'signed-not-observed',
      transactionHash: parsed.hash,
    };
  });
  return { ...packet.recoveryJournalTemplate, status: 'signed-not-observed', entries };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [mode, source, packetPath, rawPath, ...extra] = process.argv.slice(2);
    if (!source || !packetPath || extra.length || (mode === 'unsigned' ? rawPath !== undefined :
      mode !== 'check-signed' || !rawPath)) {
      throw new Error('Usage: node amoy/signer-handoff.mjs unsigned SPECIFICATIONS REVIEW.json\n' +
        '       node amoy/signer-handoff.mjs check-signed SPECIFICATIONS REVIEW.json SIGNED.json');
    }
    const tools = await loadReleaseTools(source);
    const { parseJSONBytes } = await tools.fromSource('chain/tools/canonical.mjs');
    const read = async path => {
      const info = await lstat(path);
      if (!info.isFile() || info.size > 2 * 1024 ** 2) throw new Error('Expected a local JSON file up to 2 MiB');
      return parseJSONBytes(await readFile(path));
    };
    const packet = await read(packetPath);
    const report = mode === 'unsigned' ? await unsignedDeployments(tools, packet) :
      await checkSignedDeployments(tools, packet, await read(rawPath));
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
