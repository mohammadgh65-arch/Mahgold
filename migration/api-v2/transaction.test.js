'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { withTransaction, isRetryableTransactionError } = require('./transaction');

function fakePool(script) {
  const calls = [];
  let index = 0;
  return {
    calls,
    async connect() {
      const current = script[index++] || {};
      return {
        async query(sql) {
          calls.push(sql);
          if (sql === 'COMMIT' && current.commitError) throw current.commitError;
          if (sql === 'BEGIN' && current.beginError) throw current.beginError;
          if (sql === 'ROLLBACK' && current.rollbackError) throw current.rollbackError;
          return { rows: [] };
        },
        release() { calls.push('RELEASE'); }
      };
    }
  };
}

test('retries PostgreSQL deadlock and succeeds on the next transaction attempt', async () => {
  const deadlock = Object.assign(new Error('deadlock'), { code: '40P01' });
  const pool = fakePool([{}, {}]);
  let workCalls = 0, sleeps = [];
  const result = await withTransaction(pool, async (_client, ctx) => {
    workCalls += 1;
    if (ctx.attempt === 1) throw deadlock;
    return 'committed-result';
  }, { sleep: async ms => sleeps.push(ms), random: () => 0.5 });
  assert.equal(result, 'committed-result');
  assert.equal(workCalls, 2);
  assert.deepEqual(sleeps, [8]);
  assert.deepEqual(pool.calls, [
    'BEGIN', 'ROLLBACK', 'RELEASE',
    'BEGIN', 'COMMIT', 'RELEASE'
  ]);
});

test('retries serialization failure but never retries ordinary constraint errors', async () => {
  assert.equal(isRetryableTransactionError({ code: '40001' }), true);
  assert.equal(isRetryableTransactionError({ code: '23505' }), false);
  const pool = fakePool([{}]);
  const constraint = Object.assign(new Error('unique violation'), { code: '23505' });
  let attempts = 0, slept = false;
  await assert.rejects(
    withTransaction(pool, async () => { attempts += 1; throw constraint; }, {
      sleep: async () => { slept = true; }
    }),
    error => error === constraint
  );
  assert.equal(attempts, 1);
  assert.equal(slept, false);
  assert.deepEqual(pool.calls, ['BEGIN', 'ROLLBACK', 'RELEASE']);
});

test('stops after the configured bounded retry count and releases every client', async () => {
  const deadlock = Object.assign(new Error('deadlock'), { code: '40P01' });
  const pool = fakePool([{}, {}, {}]);
  let attempts = 0, sleeps = 0;
  await assert.rejects(
    withTransaction(pool, async () => { attempts += 1; throw deadlock; }, {
      maxAttempts: 3, sleep: async () => { sleeps += 1; }, random: () => 0
    }),
    error => error === deadlock
  );
  assert.equal(attempts, 3);
  assert.equal(sleeps, 2);
  assert.equal(pool.calls.filter(x => x === 'RELEASE').length, 3);
  assert.equal(pool.calls.filter(x => x === 'ROLLBACK').length, 3);
});

test('does not retry or rerun callback after a successful commit', async () => {
  const pool = fakePool([{}]);
  let attempts = 0;
  const result = await withTransaction(pool, async () => { attempts += 1; return 42; });
  assert.equal(result, 42);
  assert.equal(attempts, 1);
  assert.deepEqual(pool.calls, ['BEGIN', 'COMMIT', 'RELEASE']);
});

test('validates retry configuration before acquiring a connection', async () => {
  let connects = 0;
  const pool = { async connect() { connects += 1; throw new Error('must not connect'); } };
  await assert.rejects(withTransaction(pool, async () => {}, { maxAttempts: 0 }), /maxAttempts/);
  await assert.rejects(withTransaction(pool, async () => {}, { maxAttempts: 6 }), /maxAttempts/);
  assert.equal(connects, 0);
});
