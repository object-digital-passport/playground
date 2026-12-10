// One command for the whole local walkthrough: isolated chain, ABI8 deployment, two synthetic
// passports, and the review page. Everything is loopback-only and lives until Ctrl-C.
import { spawn } from 'node:child_process';
import { access, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const source = resolve(process.argv[2] ?? 'specifications-reference');
const session = resolve('local-data', `run-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}`);
try {
  await access(source);
} catch {
  console.error(`Pinned Specifications checkout not found at ${source}.\nSee localnet/README.md: clone it, switch to 664455e, run npm ci --prefix <checkout>/chain --ignore-scripts.`);
  process.exit(1);
}
await mkdir(resolve('local-data'), { recursive: true });

const children = [];
const stop = code => { for (const child of children) child.kill(); process.exit(code); };
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

const chain = spawn(process.execPath, ['localnet/deploy.mjs', '--deploy', source, session,
  '--authorize-local-transactions', '--issue-demo'], { stdio: ['ignore', 'pipe', 'inherit'] });
children.push(chain);
chain.on('exit', code => { console.error(`Localnet stopped (${code}).`); stop(code ?? 1); });

let buffer = '';
let review = false;
chain.stdout.on('data', data => {
  process.stdout.write(data);
  buffer += data;
  const ready = /Verified (\S+) at (http:\/\/127\.0\.0\.1:\d+); catalog:/.exec(buffer);
  if (!ready || review) return;
  review = true;
  const [, generation, rpc] = ready;
  const server = spawn(process.execPath, ['integrations/serve.mjs', source, '4180', join(session, 'catalog.json'), rpc],
    { stdio: 'inherit' });
  children.push(server);
  server.on('exit', code => { console.error(`Review page stopped (${code}).`); stop(code ?? 1); });
  console.log(`\nLocalnet is running (chain 31337, generation ${generation}).\n` +
    `  RPC (read only): ${rpc}\n  Review page:     http://127.0.0.1:4180/issuance\n  Evidence:        ${session}/synthetic-issuance\n` +
    `On the review page open "Saved issuance plan" and choose ${session}/synthetic-issuance/issuance-plan.json:\n` +
    '  both rows should read commit-matches, each with its passport ID.\n' +
    'Press Ctrl-C to stop. The chain lives in memory and is lost on exit.');
});
