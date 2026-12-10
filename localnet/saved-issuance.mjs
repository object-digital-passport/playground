import { LOCALNET_CHAIN_ID, resolveDeployment } from './generation.mjs';

const address = /^0x[0-9a-f]{40}$/;

function checkPlan(plan, generation, { canonicalHash, parseJSON, preparePassport, mintDigest }) {
  if (!Array.isArray(plan.items) || plan.items.length < 1 || plan.items.length > 1000 ||
      typeof plan.issuer !== 'string' || !address.test(plan.issuer) || !/[1-9a-f]/.test(plan.issuer.slice(2)) ||
      !['C', 'B'].includes(plan.issuerType) ||
      plan.genesisHash !== generation.genesisHash || plan.deploymentBlockHash !== generation.deploymentBlockHash) {
    throw new Error('Invalid issuer or generation binding in saved plan');
  }

  const preparedRows = new Set();
  const operations = new Set();
  for (const [index, item] of plan.items.entries()) {
    if (item?.row !== index + 1) throw new Error('Invalid saved plan row order');
    if (item.status === 'duplicate-excluded' && preparedRows.has(item.duplicateOf)) continue;
    if (item.status !== 'prepared' || !item.input || item.method !== 'mintDigital' ||
        typeof item.passportJson !== 'string' ||
        ![item.input.issuer, item.input.lot, item.input.serial].every(value => typeof value === 'string' && value.length) ||
        operations.has(item.operationId)) {
      throw new Error(`Invalid saved intent at row ${item.row}`);
    }

    const { chainId, generationId, registry, issuer } = plan;
    const expectedId = canonicalHash([
      'odp-playground-localnet-item-1', chainId, generationId, registry, issuer,
      item.input.issuer, item.input.lot, item.input.serial,
    ]);
    const passport = parseJSON(item.passportJson);
    const { canonical, mint } = preparePassport(passport, { issuer, issuerType: plan.issuerType });
    const domain = { chainId, registry, issuer, objectType: 'digital' };
    const expectedDigest = mintDigest({ ...domain, mint });
    if (item.operationId !== expectedId || item.operationDigest !== expectedDigest ||
        mintDigest({ ...domain, mint: item.mint }) !== expectedDigest ||
        passport.objectType !== 'digital' || passport.passportId !== null || canonical !== item.passportJson) {
      throw new Error(`Saved intent does not match passport or digest at row ${item.row}`);
    }
    preparedRows.add(item.row);
    operations.add(item.operationId);
  }
  if (!operations.size || operations.size !== plan.transactionCount) {
    throw new Error('Invalid saved transaction count');
  }
}

export async function loadSavedIssuance(client, catalogPath, planPath) {
  return validateSavedIssuance(client, await client.readJSON(catalogPath), await client.readJSON(planPath));
}

export async function validateSavedIssuance(client, catalog, plan) {
  if (plan?.format !== 'odp-playground-localnet-issuance-plan-1' ||
      plan.origin !== 'synthetic-playground' || plan.chainId !== LOCALNET_CHAIN_ID) {
    throw new Error('Expected a saved synthetic Localnet issuance plan');
  }
  const generation = resolveDeployment(catalog, plan, 'read');
  const { canonicalHash, parseJSON } = await client.fromSource('chain/tools/canonical.mjs');
  const { preparePassport } = await client.fromSource('chain/tools/passport.mjs');
  const { mintDigest } = await client.fromSource('chain/tools/operations.mjs');
  checkPlan(plan, generation, { canonicalHash, parseJSON, preparePassport, mintDigest });

  return { plan, generation };
}
