import assert from 'node:assert/strict';
import { test } from 'node:test';
import { issuePreparedRows } from '../localnet/issue-demo.mjs';

const zeroHash = '0x' + '0'.repeat(64);
const operation = row => ({ row, status: 'prepared', operationId: 'operation-' + row, operationDigest: 'digest-' + row });
const plan = { items: [operation(1), operation(2), { row: 3, duplicateOf: 1, status: 'duplicate-excluded' }] };

function fixture() {
  const submissions = [];
  const journalEntries = [];
  const saved = new Map();
  const observed = new Map();
  const verified = [];
  const state = {
    journalEntries, submissions, saved, observed, verified,
    contract: {
      readOperation: async id => observed.get(id) ?? { digest: zeroHash, passportId: '' },
      preflight: async item => {
        assert.equal(submissions.includes(item.row), false);
      },
      sendMint: async item => {
        const transactionHash = 'transaction-' + item.row;
        assert.deepEqual(journalEntries.at(-1), {
          event: 'mint-intent', row: item.row, operationId: item.operationId, digest: item.operationDigest,
        });
        submissions.push(item.row);
        return {
          hash: transactionHash,
          async wait() {
            assert.equal(saved.get(item.operationId), transactionHash);
            assert.deepEqual(journalEntries.at(-1), {
              event: 'mint-broadcast', row: item.row, operationId: item.operationId, transactionHash,
            });
            observed.set(item.operationId, {
              digest: item.operationDigest,
              passportId: 'ODP-2026-12-' + String(item.row).padStart(9, '0'),
            });
            return { status: 1 };
          },
        };
      },
    },
    adapter: {
      journal: async entry => { journalEntries.push(entry); },
      broadcastHashes: saved,
      verify: async (item, hash) => { verified.push([item.row, hash]); },
    },
  };
  return state;
}

test('resuming after one row keeps its original transaction and submits the unresolved row once', async () => {
  const state = fixture();
  await issuePreparedRows(plan, state.contract, { ...state.adapter, limit: 1 });
  assert.deepEqual(state.submissions, [1]);
  await issuePreparedRows(plan, state.contract, state.adapter);
  assert.deepEqual(state.submissions, [1, 2]);
  assert.deepEqual(state.verified, [[1, 'transaction-1'], [1, 'transaction-1'], [2, 'transaction-2']]);
  assert.equal(state.journalEntries.filter(entry => entry.event === 'mint-broadcast').length, 2);
});

test('refuses a conflicting digest, a lost original hash, and a pending or unobserved send', async () => {
  const state = fixture();
  const first = plan.items[0];
  state.observed.set(first.operationId, { digest: 'other', passportId: 'ODP-2026-12-000000001' });
  await assert.rejects(issuePreparedRows(plan, state.contract, state.adapter), /conflicts/);
  state.observed.set(first.operationId, { digest: first.operationDigest, passportId: 'ODP-2026-12-000000001' });
  await assert.rejects(issuePreparedRows(plan, state.contract, state.adapter), /Original transaction hash required/);
  state.observed.clear();
  state.saved.set(first.operationId, 'unknown-outcome');
  await assert.rejects(issuePreparedRows(plan, state.contract, state.adapter), /Resolve the prior transaction outcome/);
  assert.deepEqual(state.submissions, []);
});
