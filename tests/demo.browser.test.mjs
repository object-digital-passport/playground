import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { chromium, webkit } from 'playwright';
import { prepareBatch } from '../integrations/demo/batch.mjs';
import { serveDemo } from '../web/serve.mjs';

const fixturePath = name => fileURLToPath(new URL('../fixtures/' + name, import.meta.url));
const fixture = name => readFile(fixturePath(name));
const namespaceFixture = fileURLToPath(new URL('../scenarios/brands/issuer-namespaces.json', import.meta.url));
const report = await fixture('demo-report.txt');
const server = serveDemo();
let origin;

before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise(resolve => server.close(resolve)));

for (const { engine, format, width, name, path, rows } of [
  { engine: chromium, format: 'csv', width: 1200, name: 'CSV sample', path: fixturePath('demo-batch.csv'), rows: 3 },
  { engine: webkit, format: 'json', width: 390, name: 'JSON sample', path: fixturePath('demo-batch.json'), rows: 3 },
  { engine: chromium, format: 'json', width: 1200, name: 'issuer namespace example', path: namespaceFixture, rows: 4 },
]) {
  test(`${engine.name()} reproduces the ${name} in a new browser context`, { timeout: 30000 },
    async () => {
      const expected = await prepareBatch(await readFile(path, 'utf8'), format);
      const browser = await engine.launch({ timeout: 10000 });
      let temporary;
      try {
        temporary = await mkdtemp(join(tmpdir(), 'odp-demo-test-'));
        const altered = join(temporary, 'demo-report.txt');
        await writeFile(altered, Buffer.concat([report, Buffer.from('altered')]));
        const context = await browser.newContext({ viewport: { width, height: 900 } });
        const page = await context.newPage();
        page.setDefaultTimeout(5000);
        const externalRequests = [];
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('**/*', route => {
          if (new URL(route.request().url()).origin === origin) return route.continue();
          externalRequests.push(route.request().url());
          return route.abort();
        });
        await page.addInitScript(() => {
          window.walletReads = 0;
          Object.defineProperty(window, 'ethereum', {
            get() {
              window.walletReads += 1;
              throw new Error('Demo attempted to access a wallet');
            },
          });
        });

        await page.clock.setFixedTime(new Date('2030-07-01T00:00:00Z'));
        await page.goto(origin);
        await page.getByText('Simulated · not registered on any chain').waitFor();
        for (const name of ['Polygon Amoy', 'Mainnet Pilot']) {
          assert.equal(await page.getByText(name, { exact: true }).getAttribute('aria-disabled'), 'true');
        }
        assert.match(await page.getByRole('link', { name: 'Localnet' }).getAttribute('href'), /^http:\/\/127\.0\.0\.1:4180\//);
        await page.getByRole('button', { name: 'Load sample' }).click();
        await page.getByText('Sample batch and mock report loaded.').waitFor();
        await page.getByText('SHA-256 matches', { exact: true }).first().waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await page.unrouteAll();
        await page.route('**/*', route => {
          externalRequests.push(route.request().url());
          return route.abort();
        });
        if (engine === chromium) await context.setOffline(true);

        await page.locator('#batch').setInputFiles(path);
        await page.getByText('Batch loaded.', { exact: false }).waitFor().catch(async error => {
          const problem = await page.locator('#error').textContent();
          throw new Error(problem || error.message, { cause: error });
        });
        await page.getByText(`${rows} rows · ${rows - 1} unique · 1 duplicate`).waitFor();
        await page.getByText('Duplicate of row 1 · excluded').waitFor();
        await page.getByText('Report not selected', { exact: true }).first().waitFor();
        assert.equal(await page.getByText('0001', { exact: true }).count(), rows === 4 ? 4 : 2);

        const selectReport = path => page.locator('#attachment').setInputFiles(path);
        await selectReport(fixturePath('demo-report.txt'));
        await page.getByText('SHA-256 matches', { exact: true }).first().waitFor();
        await page.getByText('Stated expiry passed · 2030-06-30').first().waitFor();
        await selectReport(altered);
        await page.getByText('SHA-256 mismatch', { exact: true }).first().waitFor();
        await page.getByRole('button', { name: 'Simulate issuance' }).click();
        await page.getByRole('heading', { name: 'Simulated result' }).waitFor();
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: 'Export simulated result' }).click(),
        ]);
        const result = JSON.parse(await readFile(await download.path(), 'utf8'));
        assert.equal(download.suggestedFilename(), 'odp-playground-simulated-result.json');
        assert.deepEqual(result.origin, { environment: 'demo', simulated: true });
        assert.equal(result.batchDigest, expected.digest);
        assert.deepEqual(result.items.map(item => item.issuance), [...Array(rows - 1).fill('simulated'), 'duplicate-excluded']);
        assert.ok(result.items.every(item => item.attachment.integrity === 'mismatch'));
        assert.deepEqual(result.items[0].expiryAdvisory, { status: 'expired', checkedOnUtc: '2030-07-01' });
        assert.deepEqual(errors, []);
        assert.deepEqual(externalRequests, []);
        assert.equal(await page.evaluate(() => window.walletReads), 0);
      } finally {
        await browser.close();
        if (temporary) await rm(temporary, { recursive: true });
      }
    });
}

test('the language switch translates the page and the results and remembers the choice', { timeout: 30000 }, async () => {
  const browser = await chromium.launch({ timeout: 10000 });
  try {
    const page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(5000);
    await page.goto(origin);
    await page.getByRole('button', { name: 'Load sample' }).click();
    await page.getByText('3 rows · 2 unique · 1 duplicate').waitFor();
    await page.getByLabel('Language').selectOption({ label: '🇷🇺 RU' });
    await page.getByRole('heading', { name: 'Проверьте партию товара до любой регистрации' }).waitFor();
    await page.getByText('Строк: 3 · уникальных: 2 · повторов: 1').waitFor();
    await page.getByText('Повтор строки 1 · пропущена').waitFor();
    await page.getByText('Симуляция · ничего не записано в блокчейн').waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'ru');
    await page.reload();
    await page.getByRole('button', { name: 'Загрузить пример' }).waitFor();
    await page.getByLabel('Язык').selectOption({ label: '🇬🇧 EN' });
    await page.getByRole('button', { name: 'Load sample' }).waitFor();
  } finally {
    await browser.close();
  }
});

test('ready-made cases load and show their own outcome', { timeout: 30000 }, async () => {
  const browser = await chromium.launch({ timeout: 10000 });
  try {
    const page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(5000);
    await page.goto(origin);
    await page.getByRole('button', { name: /Expired item/ }).click();
    await page.getByText('Stated expiry passed · 2020-01-31').waitFor();
    await page.getByRole('button', { name: /Report changed after listing/ }).click();
    await page.getByText('SHA-256 mismatch').waitFor();
    await page.getByRole('button', { name: /Clean batch/ }).click();
    await page.getByText('3 rows · 3 unique · 0 duplicates').waitFor();
    await page.getByText('SHA-256 mismatch').waitFor({ state: 'detached' });
    await page.getByText('SHA-256 matches').first().waitFor();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export test report' }).click();
    const text = await readFile(await (await download).path(), 'utf8');
    assert.match(text, /ready-made case "clean"/);
    assert.match(text, /rows 3, repeated 0, report fingerprint mismatches 0/);
  } finally {
    await browser.close();
  }
});
