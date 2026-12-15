import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountStep } from '../account.mjs';

test('account setup proceeds from ZIP to membership, then sends returning members home', () => {
  assert.equal(accountStep(null), 'guest');
  const user = { location_required: true, membership_active: false, identity_verified: false };
  assert.equal(accountStep(user), 'location');
  user.location_required = false;
  assert.equal(accountStep(user), 'membership');
  user.identity_verified = true;
  assert.equal(accountStep(user), 'membership');
  user.membership_active = true;
  assert.equal(accountStep(user), 'home');
  user.membership_active = false;
  assert.equal(accountStep(user), 'membership');
  user.membership_active = true;
  user.identity_verified = false;
  assert.equal(accountStep(user), 'membership');
});
