import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { MAX_BATCH_BYTES, MAX_CONTEXT_BYTES, MAX_REPORT_BYTES, openIssuancePlanner } from './issuance.mjs';

import { InvalidIssuancePlan, openIssuanceStatus } from './status.mjs';

const maxBodyBytes = 6 * MAX_BATCH_BYTES + MAX_CONTEXT_BYTES + 4 * Math.ceil(MAX_REPORT_BYTES / 3) + 1024;
const reviewAssets = new Map([
  ['/issuance', ['issuance.html', 'text/html']],
  ['/web/issuance.mjs', ['issuance.mjs', 'text/javascript']],
  ['/web/style.css', ['style.css', 'text/css']],
]);
const base64 = /^[A-Za-z0-9+/]*={0,2}$/;

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBodyBytes) {
      request.resume();
      return null;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

export async function serveIssuancePreparation(source, { catalog, rpc } = {}) {
  if (Boolean(catalog) !== Boolean(rpc)) throw new Error('Configure both catalog and Localnet RPC for reconciliation');
  const planner = await openIssuancePlanner(source);
  const status = catalog ? await openIssuanceStatus(source, catalog, rpc) : null;
  return createServer(async (request, response) => {
    const send = (status, result) => {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
        .end(JSON.stringify(result));
    };
    const reviewAsset = status && reviewAssets.get(request.url);
    if (reviewAsset && request.method === 'GET') {
      const [file, type] = reviewAsset;
      try {
        const data = await readFile(new URL('../web/' + file, import.meta.url));
        response.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' }).end(data);
      } catch {
        send(500, { error: 'Could not load the review screen' });
      }
      return;
    }
    const preparing = request.url === '/v1/issuance/prepare';
    const preview = request.url === '/v1/issuance/preview';
    const receipt = request.url === '/v1/issuance/receipt';
    const exporting = request.url === '/v1/issuance/export';
    if (!preparing && !(status && (receipt || preview || exporting || request.url === '/v1/issuance/status'))) {
      send(404, { error: 'Unknown endpoint' });
      return;
    }
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'POST');
      send(405, { error: 'Use POST' });
      return;
    }
    if (request.headers['content-type']?.split(';')[0].toLowerCase() !== 'application/json') {
      send(415, { error: 'Use application/json' });
      return;
    }
    let input;
    try {
      const bytes = await readBody(request);
      if (bytes === null) {
        send(413, { error: 'Request exceeds the preparation body limit' });
        return;
      }
      input = planner.parseJSONBytes(bytes);
    } catch {
      send(400, { error: 'Invalid preparation request JSON' });
      return;
    }
    if (!preparing) {
      try {
        const result = receipt ? await status.verifyReceipt(input) : await status.reconcile(input, { preview });
        if (exporting) response.setHeader('Content-Disposition', 'attachment; filename="issuance-status.json"');
        send(200, result);
      } catch (error) {
        if (error instanceof InvalidIssuancePlan) send(422, { error: error.message });
        else if (receipt) send(503, { error: 'Could not verify the mint receipt on Localnet' });
        else send(503, { error: 'Could not establish a consistent Localnet snapshot' });
      }
      return;
    }
    const report = input?.report;
    if (!input?.context || typeof input.batch !== 'string' || typeof report?.base64 !== 'string' ||
        report.base64.length % 4 !== 0 || report.base64.length > 4 * Math.ceil(MAX_REPORT_BYTES / 3) ||
        !base64.test(report.base64)) {
      send(400, { error: 'Expected context, text batch and a base64 report' });
      return;
    }
    try {
      const plan = await planner.prepare({
        context: input.context, format: input.format, batchBytes: Buffer.from(input.batch),
        reportName: report.name, report: Buffer.from(report.base64, 'base64'),
      });
      send(200, plan);
    } catch (error) {
      send(422, { error: error.message });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [source, portText = '4180', catalog, rpc] = process.argv.slice(2);
    if (!source || !/^\d{1,5}$/.test(portText) || Number(portText) > 65535) {
      throw new Error('Usage: node integrations/serve.mjs SPECIFICATIONS [PORT [CATALOG.json LOOPBACK_RPC]]');
    }
    const server = await serveIssuancePreparation(source, { catalog, rpc });
    server.listen(Number(portText), '127.0.0.1', () => {
      console.log(`ODP issuance preparation: http://127.0.0.1:${server.address().port}/v1/issuance/prepare`);
    });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
