import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, createApiClient } from '../api-client.mjs';

function fixture(status = 200, body = '{"ok":true}') {
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url, ...options });
    return { status, ok: status >= 200 && status < 300, text: async () => body };
  };
  return { calls, api: createApiClient('https://api.example.com', { fetch }) };
}

test('public calls omit credentials and authenticated calls require a token', async () => {
  const { api, calls } = fixture();
  await api.health();
  assert.equal(calls[0].url, 'https://api.example.com/health');
  assert.equal(calls[0].headers.Authorization, undefined);
  await assert.rejects(api.posts.list(), /Authentication token required/);
  await assert.rejects(api.posts.get('123'), /Authentication token required/);
  await assert.rejects(api.posts.archive('123'), /Authentication token required/);
  await assert.rejects(api.posts.comments('123'), /Authentication token required/);
  await assert.rejects(api.wallet.balance(), /Authentication token required/);
  api.setToken('session-token');
  await api.wallet.balance();
  assert.equal(calls[1].headers.Authorization, 'Bearer session-token');
  assert.equal(calls[1].credentials, 'omit');
  assert.equal(calls[1].redirect, 'error');
  api.setToken(null);
  await assert.rejects(api.wallet.balance(), /Authentication token required/);
});

test('mutation calls send the correct body and caller-supplied idempotency key', async () => {
  const { api, calls } = fixture();
  api.setToken('session-token');
  const body = { post_id: '123', content: 'hello' };
  await api.comments.create(body, 'action-1');
  await api.comments.create(body, 'action-1');
  assert.equal(calls[0].url, 'https://api.example.com/api/comments/');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers['Idempotency-Key'], 'action-1');
  assert.equal(calls[0].headers['Content-Type'], 'application/json');
  assert.equal(calls[0].body, JSON.stringify(body));
  const { signal: firstSignal, ...firstCall } = calls[0];
  const { signal: secondSignal, ...secondCall } = calls[1];
  assert.notEqual(firstSignal, secondSignal);
  assert.deepEqual(firstCall, secondCall);
  assert.throws(() => api.comments.create(body), /Idempotency key/);
});

test('routes encode valid IDs and reject unsafe or imprecise inputs', async () => {
  const { api, calls } = fixture();
  api.setToken('session-token');
  await api.posts.comments('123', { after: '456' });
  assert.equal(calls[0].url, 'https://api.example.com/api/posts/123/comments?after=456');
  await api.posts.archive('123');
  assert.equal(calls[1].url, 'https://api.example.com/api/posts/123/archive');
  assert.throws(() => api.posts.archive('../admin'), /IDs/);
  assert.throws(() => api.posts.comments('../admin'), /IDs/);
  assert.throws(() => api.posts.comments(123), /IDs/);
  assert.throws(() => createApiClient('http://api.example.com'), /HTTPS/);
  assert.throws(() => createApiClient('https://api.example.com/path'), /origin/);
  assert.doesNotThrow(() => createApiClient('http://localhost:3000'));
});

test('HTTP errors include server status and body; invalid responses fail explicitly', async () => {
  const { api } = fixture(409, '{"error":"Duplicate"}');
  await assert.rejects(api.health(), error =>
    error instanceof ApiError && error.status === 409 && error.message === 'Duplicate');
  await assert.rejects(fixture(502, 'Bad gateway').api.health(), /invalid JSON \(502\)/);
});

test('admin changes and purchase calls use their defined routes', async () => {
  const { api, calls } = fixture();
  api.setToken('session-token');
  await api.admin.setPaymentProviderEnabled('stripe', true);
  await api.admin.portraitReviews();
  await api.admin.decidePortraitReview('123', 'approved');
  await api.transactions.create({ purchase_type: 'membership' }, 'purchase-1');
  assert.equal(calls[0].url, 'https://api.example.com/api/admin/payment-providers/stripe/enabled');
  assert.equal(calls[0].body, '{"enabled":true}');
  assert.equal(calls[1].url, 'https://api.example.com/api/admin/portrait-reviews');
  assert.equal(calls[2].url, 'https://api.example.com/api/admin/portrait-reviews/123');
  assert.equal(calls[2].body, '{"decision":"approved"}');
  assert.equal(calls[3].url, 'https://api.example.com/api/transactions/create');
  assert.equal(calls[3].headers['Idempotency-Key'], 'purchase-1');
});

test('payment provider health checks use public endpoints', async () => {
  const { api, calls } = fixture();
  await api.stripeHealth();
  await api.internalPaymentHealth();
  assert.equal(calls[0].url, 'https://api.example.com/api/stripe/health');
  assert.equal(calls[1].url, 'https://api.example.com/api/internal-payments/health');
  assert.equal(calls[0].headers.Authorization, undefined);
  assert.equal(calls[1].headers.Authorization, undefined);
});

test('identity verification requires authentication and uses server-controlled sessions', async () => {
  const { api, calls } = fixture();
  await assert.rejects(api.identity.start(), /Authentication token required/);
  api.setToken('session-token');
  await api.identity.start({ identity_consent: true, consent_version: '2026-12-07-v1' });
  await api.identity.check();
  assert.equal(calls[0].url, 'https://api.example.com/api/identity/session');
  assert.equal(calls[1].url, 'https://api.example.com/api/identity/check');
  assert.equal(calls[0].headers.Authorization, 'Bearer session-token');
  assert.equal(calls[0].body, '{"identity_consent":true,"consent_version":"2026-12-07-v1"}');
});

test('article search, direct discussions and private geographic scopes use defined routes', async () => {
  const { api, calls } = fixture();
  await assert.rejects(api.posts.search({ content: 'article' }), /Authentication token required/);
  await assert.rejects(api.posts.comments('123', { scope: 'county' }), /Authentication token required/);
  api.setToken('session-token');
  await api.posts.search({ source_url: 'https://example.com/story' });
  await api.posts.get('123');
  await api.posts.comments('123', { scope: 'county', after: '456' });
  await api.profile.setLocation('00501');
  await api.profile.location();
  await api.profile.setLocation('94105');
  assert.equal(calls[0].url, 'https://api.example.com/api/posts/search');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[1].url, 'https://api.example.com/api/posts/123');
  assert.equal(calls[1].headers.Authorization, 'Bearer session-token');
  assert.equal(calls[2].url, 'https://api.example.com/api/posts/123/comments?after=456&scope=county');
  assert.equal(calls[2].headers.Authorization, 'Bearer session-token');
  assert.equal(calls[3].body, '{"zip_code":"00501"}');
  assert.equal(calls[4].url, 'https://api.example.com/api/profile/location');
  assert.equal(calls[5].body, '{"zip_code":"94105"}');
  await api.posts.list({ before: '9007199254740993' });
  assert.equal(calls[6].url, 'https://api.example.com/api/posts/?before=9007199254740993');
  assert.equal(calls[6].headers.Authorization, 'Bearer session-token');
  assert.throws(() => api.posts.comments('123', { scope: 'arbitrary' }), /Invalid comment scope/);
});

test('account preferences and popular feed use authenticated server routes', async () => {
  const { api, calls } = fixture();
  await assert.rejects(api.profile.preferences(), /Authentication token required/);
  api.setToken('session-token');
  await api.profile.preferences();
  await api.profile.setPreferences('dark');
  await api.posts.list({ sort: 'popular', before: '123' });
  assert.equal(calls[0].url, 'https://api.example.com/api/profile/preferences');
  assert.equal(calls[1].body, '{"color_theme":"dark"}');
  assert.equal(calls[1].method, 'PATCH');
  assert.equal(calls[2].url, 'https://api.example.com/api/posts/?before=123&sort=popular');
  assert.throws(() => api.posts.list({ sort: 'invalid' }), /Invalid discussion sort/);
});

test('requests time out during both connection and response-body reads', async t => {
  for (const phase of ['connection', 'body']) {
    await t.test(phase, async t => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      let signal;
      const waitForAbort = () => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
      const api = createApiClient('https://api.example.com', {
        fetch: async (_url, options) => {
          signal = options.signal;
          if (phase === 'connection') return waitForAbort();
          return { ok: true, status: 200, text: waitForAbort };
        }
      });
      const request = api.health();
      const rejected = assert.rejects(request, /API request timed out/);
      await Promise.resolve();
      t.mock.timers.tick(15000);
      await rejected;
      assert.equal(signal.aborted, true);
    });
  }
});
