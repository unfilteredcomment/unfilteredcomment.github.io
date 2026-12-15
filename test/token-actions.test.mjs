import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../api-client.mjs';
import { createTokenActions } from '../token-actions.mjs';

function fixture() {
  let session = 1;
  let keys = 0;
  const balances = [], errors = [];
  const api = { wallet: { balance: async () => ({ token_balance: '42.75' }) } };
  const actions = createTokenActions({
    api, getSession: () => session,
    randomUUID: () => `key-${++keys}`,
    onBalance: wallet => balances.push(wallet.token_balance),
    onBalanceError: error => errors.push(error.message)
  });
  return { api, actions, balances, errors, signOut() { session++; actions.reset(); } };
}

test('every successful token action reloads the authoritative decimal balance', async () => {
  const f = fixture();
  for (const action of ['comment:1', 'approve:2', 'removal:1']) {
    const result = await f.actions.run(action, {}, async () => ({ token_balance: 'stale' }));
    assert.equal(result.token_balance, 'stale');
    assert.equal(f.actions.pending(action), null);
  }
  assert.deepEqual(f.balances, ['42.75', '42.75', '42.75']);
});

for (const error of [new TypeError('Lost response'), new ApiError(500, {}), new ApiError(429, {}), new ApiError(408, {})]) {
  test(`uncertain ${error.name}/${error.status ?? 'network'} responses retain the same key and payload`, async () => {
    const f = fixture();
    const calls = [];
    const body = { content: 'original', post_id: '1' };
    await assert.rejects(f.actions.run('comment:1', body, async (payload, key) => {
      calls.push({ payload, key });
      throw error;
    }));
    assert.equal(f.balances.length, 1, 'also reload after an uncertain charge');
    await assert.rejects(f.actions.run('comment:1', { ...body, content: 'changed' }, async () => {}),
      /original text/);
    await f.actions.run('comment:1', body, async (payload, key) => calls.push({ payload, key }));
    assert.deepEqual(calls[0], calls[1]);
    assert.equal(f.actions.pending('comment:1'), null);
  });
}

test('a definite rejection releases the request and a new action gets a new key', async () => {
  const f = fixture();
  const keys = [];
  await assert.rejects(f.actions.run('removal:1', {}, async (_body, key) => {
    keys.push(key);
    throw new ApiError(409, { error: 'Insufficient tokens' });
  }));
  assert.equal(f.actions.pending('removal:1'), null);
  await f.actions.run('removal:1', {}, async (_body, key) => keys.push(key));
  assert.notEqual(keys[0], keys[1]);
  assert.equal(f.balances.length, 2);
});

test('duplicate submissions stay blocked until both mutation and balance reload finish', async () => {
  const f = fixture();
  let resolveMutation, resolveBalance;
  f.api.wallet.balance = () => new Promise(resolve => { resolveBalance = resolve; });
  const pending = f.actions.run('approve:1', {}, () => new Promise(resolve => { resolveMutation = resolve; }));
  await assert.rejects(f.actions.run('approve:1', {}, async () => {}), /already in progress/);
  resolveMutation({});
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(f.actions.run('approve:1', {}, async () => {}), /already in progress/);
  resolveBalance({ token_balance: '41.75' });
  await pending;
  assert.equal(f.actions.pending('approve:1'), null);
});

test('a failed balance reload is explicit without retrying a successful charge', async () => {
  const f = fixture();
  f.api.wallet.balance = async () => { throw new Error('Balance offline'); };
  assert.equal(await f.actions.run('approve:1', {}, async () => 'saved'), 'saved');
  assert.deepEqual(f.errors, ['Balance offline']);
  assert.deepEqual(f.balances, []);
  assert.equal(f.actions.pending('approve:1'), null);
});

test('late balance responses cannot replace a newer balance', async () => {
  const f = fixture();
  const resolvers = [];
  f.api.wallet.balance = () => new Promise(resolve => resolvers.push(resolve));
  const first = f.actions.refresh(), second = f.actions.refresh();
  resolvers[1]({ token_balance: '40' });
  await second;
  resolvers[0]({ token_balance: '41' });
  await first;
  assert.deepEqual(f.balances, ['40']);
});

test('sign-out ignores old balance responses and token actions', async () => {
  const f = fixture();
  let resolveBalance;
  f.api.wallet.balance = () => new Promise(resolve => { resolveBalance = resolve; });
  const refreshing = f.actions.refresh();
  f.signOut();
  resolveBalance({ token_balance: 'secret previous balance' });
  await refreshing;
  assert.deepEqual(f.balances, []);
  let resolveAction;
  const running = f.actions.run('comment:1', {}, () => new Promise(resolve => { resolveAction = resolve; }));
  f.signOut();
  resolveAction({});
  await running;
  assert.equal(f.actions.pending('comment:1'), null);
  assert.deepEqual(f.balances, []);
});
