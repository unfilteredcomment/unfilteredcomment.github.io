import { createApiClient } from './api-client.mjs';
import { createMembershipCheckout } from './checkout.mjs';

const api = createApiClient(document.querySelector('meta[name="api-origin"]').content);
const enabled = document.querySelector('meta[name="membership-checkout-enabled"]').content === 'true';
const form = document.querySelector('#checkout-auth');
const usernameField = document.querySelector('#checkout-username-field');
const authSubmit = document.querySelector('#checkout-auth-submit');
const authSwitch = document.querySelector('#checkout-auth-switch');
const account = document.querySelector('#checkout-account');
const accountStatus = document.querySelector('#checkout-account-status');
const signOut = document.querySelector('#checkout-sign-out');
const availability = document.querySelector('#checkout-availability');
const start = document.querySelector('#checkout-start');
const verify = document.querySelector('#checkout-verify');
const status = document.querySelector('#checkout-message');
let returnState = new URL(location.href).searchParams.get('checkout');
let mode = 'login';
let user = null;
let busy = false;
let checkout;

function message(text, error = false) {
  status.textContent = text;
  status.classList.toggle('is-error', error);
}

function render() {
  form.hidden = Boolean(user);
  account.hidden = !user;
  authSubmit.disabled = busy;
  authSwitch.disabled = busy;
  signOut.disabled = busy;
  verify.hidden = true;
  start.disabled = true;
  availability.textContent = enabled
    ? 'Sign in to continue to secure Stripe Checkout.'
    : 'Checkout is not open yet. Identity and age verification must be completed before launch.';
  if (!user) return;
  accountStatus.textContent = `Signed in as ${user.username}. ${user.membership_active ? 'Membership active.' : 'No active membership.'}`;
  let pending;
  try {
    pending = checkout.read(user.user_id);
  } catch (error) {
    message(error.message, true);
    return;
  }
  if (pending) {
    availability.textContent = 'A purchase is in progress for this account. Resume the same checkout or check its payment status; do not start a second purchase.';
    verify.hidden = !pending.transactionId;
    verify.disabled = busy;
    start.textContent = 'Resume Stripe checkout';
  } else {
    start.textContent = 'Continue to Stripe';
  }
  if (returnState === 'success') {
    availability.textContent = pending?.transactionId
      ? 'Returning from checkout does not confirm payment. Check its status below.'
      : 'No saved transaction was found for this account. Sign in with the purchasing account or contact support.';
  } else if (returnState === 'cancel') {
    availability.textContent = pending
      ? 'Checkout was not completed. You can resume the same purchase or check its status.'
      : 'No saved transaction was found for this account. Sign in with the purchasing account or contact support.';
  }
  if (!enabled) {
    availability.textContent += ' New checkout is not open yet.';
  }
  start.disabled = busy || !enabled || returnState === 'success' ||
    (returnState === 'cancel' && !pending) || pending?.provider === 'internal';
}

function setMode(next) {
  mode = next;
  const registering = mode === 'register';
  usernameField.hidden = !registering;
  usernameField.querySelector('input').required = registering;
  const password = form.querySelector('[name="password"]');
  password.autocomplete = registering ? 'new-password' : 'current-password';
  password.minLength = registering ? 8 : 0;
  document.querySelector('#account-title').textContent = registering ? 'Create your account.' : 'Sign in to continue.';
  authSubmit.textContent = registering ? 'Create account' : 'Sign in';
  authSwitch.textContent = registering ? 'Already have an account? Sign in' : 'Create an account';
  message('');
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const data = new FormData(form);
  const credentials = { email: String(data.get('email')).trim(), password: String(data.get('password')) };
  if (mode === 'register') credentials.username = String(data.get('username')).trim();
  busy = true;
  render();
  message(mode === 'register' ? 'Creating your account…' : 'Signing in…');
  try {
    const result = mode === 'register' ? await api.auth.register(credentials) : await api.auth.login(credentials);
    api.setToken(result.token);
    user = result.user;
    form.reset();
    message('Signed in. Review your checkout below.');
  } catch (error) {
    message(error.message || 'Could not sign in. Please try again.', true);
  } finally {
    busy = false;
    render();
  }
});

authSwitch.addEventListener('click', () => setMode(mode === 'login' ? 'register' : 'login'));
signOut.addEventListener('click', () => {
  api.setToken(null);
  user = null;
  message('Signed out. Any pending checkout remains saved on this browser.');
  render();
});

start.addEventListener('click', async () => {
  if (!enabled || !user || busy || start.disabled) return;
  busy = true;
  render();
  message('Preparing your secure checkout…');
  try {
    const url = await checkout.start(user.user_id);
    location.assign(url);
  } catch (error) {
    message(`${error.message} If a purchase was started, its key is retained for a safe retry.`, true);
    busy = false;
    render();
  }
});

verify.addEventListener('click', async () => {
  if (!user || busy) return;
  busy = true;
  render();
  message('Checking payment with the server…');
  try {
    await checkout.verify(user.user_id);
    returnState = null;
    const url = new URL(location.href);
    url.searchParams.delete('checkout');
    history.replaceState(null, '', url);
    message('Payment verified. Your membership and tokens have been credited.');
    try {
      user = (await api.auth.me()).user;
    } catch {
      message('Payment verified. Sign in again to refresh your membership status.');
    }
  } catch (error) {
    message(`${error.message} Payment has not been confirmed here; check again later or contact support.`, true);
  } finally {
    busy = false;
    render();
  }
});

try {
  checkout = createMembershipCheckout({
    api, storage: window.localStorage, locks: navigator.locks,
    randomUUID: () => crypto.randomUUID()
  });
  setMode('login');
  if (returnState === 'success') message('Sign in with the purchasing account to verify your payment.');
  if (returnState === 'cancel') message('Sign in with the purchasing account to resume or check your purchase.');
  render();
} catch (error) {
  form.hidden = true;
  availability.textContent = 'Checkout is unavailable in this browser.';
  message(`Could not access checkout storage: ${error.message}`, true);
}
