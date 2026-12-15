import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initializeMembership } from '../membership.js';

function fixture(t, onBalanceChange) {
  const nodes = new Map();
  const document = { querySelector(selector) {
    if (!nodes.has(selector)) nodes.set(selector, {
      content: selector.includes('consent-version') ? '2026-12-07-v1' : 'false',
      textContent: '', hidden: false, disabled: false, checked: false,
      handlers: {}, attributes: {},
      classList: { toggle() {} },
      addEventListener(name, handler) { this.handlers[name] = handler; },
      setAttribute(name, value) { this.attributes[name] = value; },
      scrollIntoView() {}, focus() {}
    });
    return nodes.get(selector);
  } };
  for (const [name, value] of Object.entries({
    document,
    window: { localStorage: { getItem: () => null } },
    navigator: { locks: { request: async (_key, action) => action() } },
    location: { search: '' }
  })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    });
  }
  const user = { user_id: '42', location_required: false, membership_active: false };
  const calls = { refresh: 0, change: 0 };
  const api = {
    identity: { check: async () => ({ status: 'not_started' }) },
    auth: { me: async () => { calls.refresh++; return { user }; } }
  };
  const membership = initializeMembership({ api, onBalanceChange, onUserChange: async () => { calls.change++; } });
  return { api, calls, user, membership, node: selector => document.querySelector(selector) };
}

test('verification checks show progress and explain why a new account cannot advance', async t => {
  const f = fixture(t);
  await f.membership.show(f.user);
  let resolve;
  f.api.identity.check = () => new Promise(done => { resolve = done; });
  const checking = f.node('#identity-check').handlers.click();
  assert.equal(f.node('#identity-check').disabled, true);
  assert.match(f.node('#identity-check').textContent, /Checking/);
  assert.match(f.node('#checkout-message').textContent, /Checking/);
  assert.equal(f.node('#account-checkout').attributes['aria-busy'], 'true');
  resolve({ status: 'not_started' });
  await checking;
  assert.equal(f.node('#identity-check').disabled, false);
  assert.equal(f.node('#account-checkout').attributes['aria-busy'], 'false');
  assert.match(f.node('#checkout-message').textContent, /not started/);
  assert.match(f.node('#checkout-message').textContent, /disabled/);
  assert.equal(f.calls.refresh, 0);
  assert.equal(f.calls.change, 0);
});

test('a failed verification check restores the button and permits a retry', async t => {
  const f = fixture(t);
  await f.membership.show(f.user);
  f.api.identity.check = async () => { throw new Error('API request timed out.'); };
  await f.node('#identity-check').handlers.click();
  assert.match(f.node('#checkout-message').textContent, /timed out/);
  assert.equal(f.node('#identity-check').disabled, false);
  f.api.identity.check = async () => ({ status: 'processing' });
  await f.node('#identity-check').handlers.click();
  assert.match(f.node('#checkout-message').textContent, /processing/);
  assert.equal(f.node('#identity-check').disabled, false);
});

test('verified results refresh the account without losing completion feedback', async t => {
  const f = fixture(t);
  f.api.identity.check = async () => ({ status: 'verified' });
  await f.membership.show(f.user);
  assert.equal(f.calls.refresh, 1);
  assert.equal(f.calls.change, 1);
  assert.match(f.node('#checkout-message').textContent, /verified/);
  assert.equal(f.node('#identity-check').disabled, false);
});

test('signing out during a verification check ignores the previous account response', async t => {
  const f = fixture(t);
  await f.membership.show(f.user);
  let resolve;
  f.api.identity.check = () => new Promise(done => { resolve = done; });
  const checking = f.node('#identity-check').handlers.click();
  f.membership.reset();
  resolve({ status: 'verified' });
  await checking;
  assert.equal(f.calls.refresh, 0);
  assert.equal(f.calls.change, 0);
  assert.equal(f.node('#checkout-message').textContent, '');
  assert.equal(f.node('#account-checkout').hidden, true);
});

test('payment verification refreshes the wallet even after an uncertain payment response', async t => {
  let refreshed = 0;
  const f = fixture(t, async () => { refreshed++; });
  window.localStorage.getItem = () => JSON.stringify({
    key: 'purchase', transactionId: '12', provider: 'stripe', purchaseType: 'membership'
  });
  f.api.transactions = { complete: async () => { throw new Error('Lost paid response'); } };
  await f.membership.show(f.user);
  await f.node('#checkout-verify').handlers.click();
  assert.equal(refreshed, 1);
  assert.match(f.node('#checkout-message').textContent, /Lost paid response/);
  assert.equal(f.node('#checkout-verify').disabled, false);
});

test('confirmed top-up refreshes the account and wallet without navigating away', async t => {
  let refreshed = 0, cleared = 0;
  const f = fixture(t, async () => { refreshed++; });
  f.user.membership_active = true;
  f.user.identity_verified = true;
  window.localStorage.getItem = () => cleared ? null : JSON.stringify({
    key: 'top-up', transactionId: '13', provider: 'stripe', purchaseType: 'token_top_up'
  });
  window.localStorage.removeItem = () => { cleared++; };
  const historyDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'history');
  Object.defineProperty(globalThis, 'history', {
    value: { replaceState() {} }, configurable: true
  });
  t.after(() => {
    if (historyDescriptor) Object.defineProperty(globalThis, 'history', historyDescriptor);
    else delete globalThis.history;
  });
  location.href = 'https://example.invalid/?checkout=success';
  f.api.transactions = { complete: async () => ({ transaction: { status: 'completed' } }) };
  await f.membership.show(f.user, 'token_top_up');
  await f.node('#checkout-verify').handlers.click();
  assert.equal(cleared, 1);
  assert.equal(refreshed, 1);
  assert.equal(f.calls.change, 1);
  assert.equal(f.node('#account-checkout').hidden, true);
});
