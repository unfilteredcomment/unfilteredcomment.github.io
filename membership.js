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
const identityStart = document.querySelector('#identity-start');
const identityCheck = document.querySelector('#identity-check');
const identityStatus = document.querySelector('#identity-status');
const identityConsent = document.querySelector('#identity-consent');
const identityConsentVersion = document.querySelector('meta[name="identity-consent-version"]').content;
const status = document.querySelector('#checkout-message');
const locationForm = document.querySelector('#checkout-location');
const zipInput = document.querySelector('#checkout-zip');
let returnState = new URL(location.href).searchParams.get('checkout');
let mode = 'login';
let user = null;
let identityState = null;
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
  locationForm.hidden = !user?.location_required;
  locationForm.querySelector('button').disabled = busy;
  zipInput.disabled = busy;
  verify.hidden = true;
  start.disabled = true;
  identityStart.disabled = busy || !user || user.location_required || !enabled || !identityConsent.checked ||
    !['not_started', 'requires_input'].includes(identityState);
  identityCheck.disabled = busy || !user || user.location_required;
  identityStatus.textContent = !user ? 'Sign in to check your verification status.' : ({
    verified: 'Identity and age verified.',
    underage: 'The age requirement was not met. Contact support if this is incorrect.',
    not_started: 'Identity verification has not started.',
    requires_input: 'Complete or resume your identity verification with Stripe.',
    portrait_review_pending: 'Identity and age verified. An administrator must review your portrait before you can purchase or join discussions.',
    portrait_review_rejected: 'Portrait review was not approved. Contact support for assistance.',
    portrait_review_unavailable: 'Identity verification needs operator review. Contact support before continuing.',
    processing: 'Verification is processing. Check again later.',
    canceled: 'Verification was canceled. Contact support.'
  }[identityState] || 'Check your verification status before continuing.');
  availability.textContent = enabled
    ? 'Sign in to continue to secure Stripe Checkout.'
    : 'Checkout is not open yet. Identity and age verification must be completed before launch.';
  if (!user) return;
  accountStatus.textContent = `Signed in as ${user.username}. ${user.membership_active ? 'Membership active.' : 'No active membership.'}`;
  if (user.location_required) {
    availability.textContent = 'Submit your ZIP code above to finish account setup before verification or checkout.';
    return;
  }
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
  start.disabled = busy || !enabled || identityState !== 'verified' || returnState === 'success' ||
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

identityConsent.addEventListener('change', render);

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
    zipInput.value = '';
    identityState = null;
    identityConsent.checked = false;
    if (user.location_required) {
      message('Submit your self-reported ZIP code to finish account setup.');
      return;
    }
    message('Signed in. Review your checkout below.');
    try {
      identityState = (await api.identity.check()).status;
    } catch (error) {
      identityState = null;
      message(`Could not check identity verification: ${error.message}`, true);
    }
  } catch (error) {
    message(error.message || 'Could not sign in. Please try again.', true);
  } finally {
    busy = false;
    render();
    if (user?.location_required) zipInput.focus();
  }
});

locationForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!user || busy) return;
  busy = true;
  render();
  message('Saving your ZIP-code area...');
  try {
    await api.profile.setLocation(zipInput.value);
    user.location_required = false;
    zipInput.value = '';
    message('ZIP-code setup complete.');
    try {
      identityState = (await api.identity.check()).status;
    } catch (error) {
      message(`ZIP-code setup complete. Could not check identity verification: ${error.message}`, true);
    }
  } catch (error) {
    message(error.message || 'Could not save your ZIP-code area.', true);
  } finally {
    busy = false;
    render();
  }
});

authSwitch.addEventListener('click', () => setMode(mode === 'login' ? 'register' : 'login'));
signOut.addEventListener('click', () => {
  api.setToken(null);
  user = null;
  identityState = null;
  zipInput.value = '';
  message('Signed out. Any pending checkout remains saved on this browser.');
  render();
});

identityStart.addEventListener('click', async () => {
  if (!user || busy || identityStart.disabled) return;
  busy = true;
  render();
  message('Preparing your identity verification…');
  try {
    const result = await api.identity.start({
      identity_consent: identityConsent.checked,
      consent_version: identityConsentVersion
    });
    const url = new URL(result.url);
    if (url.protocol !== 'https:' || url.hostname !== 'verify.stripe.com' ||
        url.port || url.username || url.password) throw new Error('Identity provider returned an untrusted link.');
    location.assign(url.href);
  } catch (error) {
    message(error.message || 'Could not start identity verification.', true);
    busy = false;
    render();
  }
});

identityCheck.addEventListener('click', async () => {
  if (!user || busy) return;
  busy = true;
  render();
  message('Checking verification with the server…');
  try {
    identityState = (await api.identity.check()).status;
    message(identityState === 'verified' ? 'Identity and age verified.' : 'Verification is not yet complete.');
  } catch (error) {
    identityState = null;
    message(error.message || 'Could not check verification.', true);
  } finally {
    busy = false;
    render();
  }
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
