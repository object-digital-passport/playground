import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const assets = new Map([
  ['/web/index.html', 'text/html'],
  ['/web/main.mjs', 'text/javascript'],
  ['/web/style.css', 'text/css'],
  ['/web/environments.mjs', 'text/javascript'],
  ['/web/i18n.mjs', 'text/javascript'],
  ['/web/report.mjs', 'text/javascript'],
  ['/deployments/manifest.json', 'application/json'],
  ['/integrations/demo/batch.mjs', 'text/javascript'],
  ['/fixtures/demo-batch.csv', 'text/csv'],
  ['/fixtures/demo-batch.json', 'application/json'],
  ['/fixtures/demo-report.txt', 'text/plain'],
  ['/fixtures/scenarios.json', 'application/json'],
  ['/fixtures/scenarios/clean.json', 'application/json'],
  ['/fixtures/scenarios/expired.json', 'application/json'],
  ['/fixtures/scenarios/tampered-report.json', 'application/json'],
]);

export function serveDemo() {
  return createServer(async (request, response) => {
    const path = request.url?.split('?')[0];
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' }).end();
      return;
    }
    if (path === '/' || path === '/web' || path === '/web/') {
      response.writeHead(302, { Location: '/web/index.html' + request.url.slice(path.length) }).end();
      return;
    }
    const type = assets.get(path);
    if (!type) {
      response.writeHead(404).end();
      return;
    }
    try {
      const data = await readFile(new URL('..' + path, import.meta.url));
      response.writeHead(200, { 'Content-Type': type + '; charset=utf-8' }).end(data);
    } catch {
      response.writeHead(500).end();
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  serveDemo().listen(4173, '127.0.0.1', () => {
    console.log('ODP Playground Demo: http://127.0.0.1:4173/');
  });
}
