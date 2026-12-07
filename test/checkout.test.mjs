import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMembershipCheckout } from '../checkout.mjs';

function fixture() {
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key)
  };
  const calls = [];
  const api = { transactions: {
    provider: async () => ({ payment_provider: {
      active_provider: 'stripe', providers: [{ provider: 'stripe', enabled: true, is_active: true }]
    } }),
    create: async (body, key) => {
      calls.push({ body, key });
      return { transaction: { transaction_id: '123', payment_provider: 'stripe' }, checkout_url: 'https://checkout.stripe.com/c/pay/test' };
    },
    complete: async () => ({ transaction: { status: 'completed' } })
  } };
  const options = { api, storage, locks: { request: async (_key, action) => action() }, randomUUID: () => 'purchase-key' };
  return { api, storage, values, calls, options, checkout: createMembershipCheckout(options) };
}

test('checkout preserves the same purchase key across failures and reloads', async () => {
  const f = fixture();
  const create = f.api.transactions.create;
  f.api.transactions.create = async (body, key) => {
    await create(body, key);
    throw new Error('network timeout');
  };
  await assert.rejects(f.checkout.start('42'), /timeout/);
  assert.deepEqual(f.checkout.read('42'), { key: 'purchase-key' });
  f.api.transactions.create = create;
  const afterReload = createMembershipCheckout(f.options);
  assert.equal(await afterReload.start('42'), 'https://checkout.stripe.com/c/pay/test');
  assert.deepEqual(f.calls, [
    { body: { purchase_type: 'membership' }, key: 'purchase-key' },
    { body: { purchase_type: 'membership' }, key: 'purchase-key' }
  ]);
  assert.deepEqual(afterReload.read('42'), { key: 'purchase-key', transactionId: '123', provider: 'stripe' });
  assert.equal(afterReload.read('43'), null);
});

test('only verified server completion clears the pending purchase', async () => {
  const f = fixture();
  await f.checkout.start('42');
  f.api.transactions.complete = async id => {
    assert.equal(id, '123');
    throw new Error('Payment is not paid');
  };
  await assert.rejects(f.checkout.verify('42'), /not paid/);
  assert.equal(f.checkout.read('42').transactionId, '123');
  f.api.transactions.complete = async () => ({ transaction: { status: 'pending' } });
  await assert.rejects(f.checkout.verify('42'), /not been confirmed/);
  assert.ok(f.checkout.read('42'));
  f.api.transactions.complete = async () => ({ transaction: { status: 'completed' } });
  await f.checkout.verify('42');
  assert.equal(f.checkout.read('42'), null);
});

test('unsupported providers and unsafe redirects never start an unintended payment', async () => {
  const f = fixture();
  f.api.transactions.provider = async () => ({ payment_provider: { active_provider: 'internal', providers: [] } });
  await assert.rejects(f.checkout.start('42'), /not currently available/);
  assert.equal(f.calls.length, 0);
  assert.equal(f.checkout.read('42'), null);

  f.api.transactions.provider = async () => ({ payment_provider: {
    active_provider: 'stripe', providers: [{ provider: 'stripe', enabled: true, is_active: true }]
  } });
  f.api.transactions.create = async () => ({
    transaction: { transaction_id: '123', payment_provider: 'stripe' },
    checkout_url: 'https://checkout.stripe.com.attacker.example/'
  });
  await assert.rejects(f.checkout.start('42'), /untrusted/);
  assert.equal(f.checkout.read('42').transactionId, '123');
});

test('provider change after reservation is saved for operator reconciliation', async () => {
  const f = fixture();
  f.api.transactions.create = async () => ({
    transaction: { transaction_id: '123', payment_provider: 'internal' }
  });
  await assert.rejects(f.checkout.start('42'), /internal payment/);
  assert.equal(f.checkout.read('42').provider, 'internal');
  await assert.rejects(f.checkout.start('42'), /internal payment/);
  await assert.rejects(f.checkout.verify('42'), /internal payment/);
});

test('missing browser coordination, storage failures, and invalid saved data fail closed', async () => {
  const f = fixture();
  const noLocks = createMembershipCheckout({ ...f.options, locks: undefined });
  await assert.rejects(noLocks.start('42'), /coordinate checkout/);
  assert.equal(f.calls.length, 0);
  f.storage.setItem = () => { throw new Error('Storage unavailable'); };
  await assert.rejects(f.checkout.start('42'), /Storage unavailable/);
  assert.equal(f.calls.length, 0);
  f.values.set('unfilteredcomment:membership-checkout:42', '{invalid');
  await assert.rejects(f.checkout.start('42'), /invalid/);
  assert.equal(f.calls.length, 0);
});
