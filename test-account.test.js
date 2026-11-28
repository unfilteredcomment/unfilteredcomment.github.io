'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

const script = readFileSync(`${__dirname}/test-account.js`, 'utf8');

function setup(hostname, replies = []) {
  const ids = ['environment-error', 'account-app', 'message', 'auth-forms', 'dashboard',
    'login-form', 'register-form', 'username', 'email', 'balance', 'membership', 'refresh', 'logout',
    'discussions', 'thread', 'article-form', 'article-url', 'article-list', 'more-articles',
    'thread-url', 'comment-list', 'more-comments', 'comment-form', 'comment-content'];
  function node() {
    return {
    hidden: true, textContent: '', disabled: false, handlers: {}, children: [], value: '',
    classList: { toggle() {} },
    addEventListener(type, handler) { this.handlers[type] = handler; },
    reset() { this.resetCalled = true; },
    replaceChildren() { this.children = []; },
    append(...children) { this.children.push(...children); }
    };
  }
  const elements = Object.fromEntries(ids.map(id => [id, node()]));
  const calls = [];
  const context = {
    location: { protocol: 'http:', hostname },
    document: {
      getElementById: id => elements[id],
      querySelectorAll: () => [elements.refresh, elements.logout],
      createElement: node
    },
    FormData: class { constructor(form) { return Object.entries(form.fields); } },
    TextEncoder,
    URL,
    crypto: { randomUUID: () => 'unique-attempt' },
    fetch: async (url, options) => {
      calls.push({ url, options });
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return { ok: reply.status < 400, status: reply.status, json: async () => reply.body };
    }
  };
  vm.runInNewContext(script, context);
  return { elements, calls };
}

test('refuses to connect from a non-local website', () => {
  const { elements, calls } = setup('unfilteredcomment.github.io');
  assert.equal(elements['environment-error'].hidden, false);
  assert.equal(elements['account-app'].hidden, true);
  assert.equal(calls.length, 0);
});

test('registers against the API and displays the returned wallet', async () => {
  const { elements, calls } = setup('127.0.0.1', [
    { status: 201, body: { token: 'test-token', user: { username: 'test-user', email: 'test@example.invalid' } } },
    { status: 200, body: { token_balance: '0', membership: { membership_active: false } } },
    { status: 200, body: { posts: [], next_before: null } }
  ]);
  elements['register-form'].fields = { username: 'test-user', email: 'test@example.invalid', password: 'test-password' };
  await elements['register-form'].handlers.submit({ preventDefault() {} });
  assert.equal(calls[0].url, 'http://127.0.0.1:3000/api/auth/register');
  assert.equal(calls[1].options.headers.Authorization, 'Bearer test-token');
  assert.equal(elements.dashboard.hidden, false);
  assert.equal(elements.balance.textContent, '0');
  assert.equal(elements.membership.textContent, 'Not active');
  elements.logout.handlers.click();
  assert.equal(elements.dashboard.hidden, true);
  assert.equal(elements['auth-forms'].hidden, false);
});

test('reports when registration succeeded but loading the wallet failed', async () => {
  const { elements } = setup('localhost', [
    { status: 201, body: { token: 'test-token', user: { username: 'test-user', email: 'test@example.invalid' } } },
    new Error('network down')
  ]);
  elements['register-form'].fields = { username: 'test-user', email: 'test@example.invalid', password: 'test-password' };
  await elements['register-form'].handlers.submit({ preventDefault() {} });
  assert.match(elements.message.textContent, /Account created.*Sign in to try again/);
  assert.equal(elements.dashboard.hidden, true);
});

test('rejects expired sessions when refreshing the wallet', async () => {
  const { elements } = setup('localhost', [
    { status: 200, body: { token: 'test-token', user: { username: 'test-user', email: 'test@example.invalid' } } },
    { status: 200, body: { token_balance: '3', membership: { membership_active: true } } },
    { status: 200, body: { posts: [], next_before: null } },
    { status: 401, body: { error: 'Session expired' } }
  ]);
  elements['login-form'].fields = { email: 'test@example.invalid', password: 'test-password' };
  await elements['login-form'].handlers.submit({ preventDefault() {} });
  await elements.refresh.handlers.click();
  assert.equal(elements.dashboard.hidden, true);
  assert.equal(elements.message.textContent, 'Session expired');
});

test('retries an uncertain comment with the same idempotency key', async () => {
  const post = { post_id: '12', source_url: 'https://example.com/story' };
  const discussion = { post, comments: [], next_after: null };
  const { elements, calls } = setup('localhost', [
    { status: 200, body: { token: 'test-token', user: { username: 'test-user', email: 'test@example.invalid' } } },
    { status: 200, body: { token_balance: '3', membership: { membership_active: true } } },
    { status: 200, body: { posts: [post], next_before: null } },
    { status: 200, body: discussion },
    new Error('network down'),
    { status: 201, body: { message: 'created' } },
    { status: 200, body: discussion },
    { status: 200, body: { token_balance: '1', membership: { membership_active: true } } }
  ]);
  elements['login-form'].fields = { email: 'test@example.invalid', password: 'test-password' };
  await elements['login-form'].handlers.submit({ preventDefault() {} });
  await elements['article-list'].children[0].children[0].handlers.click();
  elements['comment-content'].value = 'Test comment';
  await elements['comment-form'].handlers.submit({ preventDefault() {} });
  assert.match(elements.message.textContent, /Cannot reach/);
  await elements['comment-form'].handlers.submit({ preventDefault() {} });
  const attempts = calls.filter(call => call.url.endsWith('/api/comments'));
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].options.headers['Idempotency-Key'], attempts[1].options.headers['Idempotency-Key']);
  assert.equal(attempts[0].options.body, attempts[1].options.body);
  assert.equal(elements.message.textContent, 'Comment posted.');
});
