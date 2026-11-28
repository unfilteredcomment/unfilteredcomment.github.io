'use strict';

(() => {
  const allowedHosts = new Set(['localhost', '127.0.0.1']);
  const localPage = location.protocol === 'http:' && allowedHosts.has(location.hostname);
  const byId = id => document.getElementById(id);
  if (!localPage) {
    byId('environment-error').hidden = false;
    return;
  }

  const api = 'http://127.0.0.1:3000';
  const message = byId('message');
  const forms = byId('auth-forms');
  const dashboard = byId('dashboard');
  const login = byId('login-form');
  const register = byId('register-form');
  let token = null;
  let user = null;
  let busy = false;

  byId('account-app').hidden = false;

  function showMessage(text, isError = false) {
    message.textContent = text;
    message.classList.toggle('error', isError);
    message.hidden = !text;
  }

  function setBusy(value) {
    busy = value;
    document.querySelectorAll('#account-app button').forEach(button => { button.disabled = value; });
  }

  function signOut() {
    token = null;
    user = null;
    login.reset();
    register.reset();
    dashboard.hidden = true;
    forms.hidden = false;
  }

  async function request(path, options = {}) {
    let response;
    try {
      response = await fetch(api + path, options);
    } catch {
      throw new Error('Cannot reach the local API. Start the test API on 127.0.0.1:3000 and try again.');
    }
    let body;
    try {
      body = await response.json();
    } catch {
      throw new Error(`The API returned an invalid response (HTTP ${response.status}).`);
    }
    if (!response.ok) {
      const error = new Error(typeof body.error === 'string' ? body.error : `API request failed (HTTP ${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return body;
  }

  async function refresh() {
    const wallet = await request('/api/wallet/balance', { headers: { Authorization: `Bearer ${token}` } });
    if (typeof wallet.token_balance !== 'string' || typeof wallet.membership?.membership_active !== 'boolean') {
      throw new Error('The API returned an unexpected wallet response.');
    }
    byId('username').textContent = user.username;
    byId('email').textContent = user.email;
    byId('balance').textContent = wallet.token_balance;
    byId('membership').textContent = wallet.membership.membership_active ? 'Active' : 'Not active';
    forms.hidden = true;
    dashboard.hidden = false;
  }

  async function authenticate(event, form, path) {
    event.preventDefault();
    if (busy) return;
    const data = Object.fromEntries(new FormData(form));
    if (new TextEncoder().encode(data.password).length > 72) {
      showMessage('Password must be at most 72 UTF-8 bytes.', true);
      return;
    }
    setBusy(true);
    showMessage('');
    let accountCreated = false;
    try {
      const result = await request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      if (typeof result.token !== 'string' || typeof result.user?.username !== 'string' || typeof result.user?.email !== 'string') {
        throw new Error('The API returned an unexpected account response.');
      }
      token = result.token;
      user = result.user;
      accountCreated = path === '/api/auth/register';
      form.reset();
      await refresh();
      showMessage('Connected to the local test API.');
    } catch (error) {
      signOut();
      showMessage(accountCreated
        ? `Account created, but the wallet could not be loaded. Sign in to try again. ${error.message}`
        : error.message, true);
    } finally {
      setBusy(false);
    }
  }

  login.addEventListener('submit', event => authenticate(event, login, '/api/auth/login'));
  register.addEventListener('submit', event => authenticate(event, register, '/api/auth/register'));
  byId('refresh').addEventListener('click', async () => {
    if (busy) return;
    setBusy(true);
    showMessage('');
    try {
      await refresh();
      showMessage('Balance refreshed.');
    } catch (error) {
      if (error.status === 401) signOut();
      showMessage(error.message, true);
    } finally {
      setBusy(false);
    }
  });
  byId('logout').addEventListener('click', () => {
    signOut();
    showMessage('Signed out.');
  });
})();
