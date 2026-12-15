import { createMembershipCheckout } from './checkout.mjs';

const identityMessages = {
  verified: 'Identity and age verified.',
  not_started: 'Identity verification has not started.',
  requires_input: 'Complete or resume verification with Stripe.',
  portrait_review_pending: 'An administrator must approve your portrait before checkout.',
  portrait_review_rejected: 'Portrait review was not approved. Contact support.',
  portrait_review_unavailable: 'Verification needs operator review. Contact support.',
  processing: 'Verification is processing. Check again later.',
  underage: 'The age requirement was not met. Contact support if this is incorrect.',
  canceled: 'Verification was canceled. Contact support.'
};

export function initializeMembership({ api, onUserChange, onBalanceChange = async () => {} }) {
  const panel = document.querySelector('#account-checkout');
  const enabled = document.querySelector('meta[name="membership-checkout-enabled"]').content === 'true';
  const consentVersion = document.querySelector('meta[name="identity-consent-version"]').content;
  const consent = document.querySelector('#identity-consent');
  const identityStart = document.querySelector('#identity-start');
  const identityCheck = document.querySelector('#identity-check');
  const start = document.querySelector('#checkout-start');
  const verify = document.querySelector('#checkout-verify');
  const close = document.querySelector('#checkout-close');
  const status = document.querySelector('#checkout-message');
  const availability = document.querySelector('#checkout-availability');
  let user = null;
  let identityState = null;
  let purchaseType = 'membership';
  let busy = false;
  let checkingIdentity = false;
  let generation = 0;
  let checkout;
  let storageError;
  try {
    checkout = createMembershipCheckout({
      api, storage: window.localStorage, locks: navigator.locks,
      randomUUID: () => crypto.randomUUID()
    });
  } catch (error) {
    storageError = error;
  }

  function message(text, error = false) {
    status.textContent = text;
    status.classList.toggle('is-error', error);
  }

  function render() {
    identityStart.disabled = true;
    identityCheck.disabled = busy || !user || user.location_required;
    identityCheck.textContent = checkingIdentity ? 'Checking verification...' : 'Check verification status';
    panel.setAttribute('aria-busy', String(busy));
    start.disabled = true;
    verify.hidden = true;
    verify.disabled = busy;
    close.hidden = !user?.membership_active;
    close.disabled = busy;
    document.querySelector('#checkout-title').textContent =
      purchaseType === 'token_top_up' ? 'Top up your tokens' : 'Confirm your membership';
    document.querySelector('#checkout-plan').textContent = purchaseType === 'token_top_up'
      ? 'Token top-up: $20 for 2,500 tokens. An active membership is required.'
      : 'Annual membership: $25 per year, including 3,000 tokens. Renewal is manual.';
    document.querySelector('.setup-steps').hidden = purchaseType === 'token_top_up';
    document.querySelector('#checkout-identity').hidden = identityState === 'verified';
    document.querySelector('#identity-status').textContent = checkingIdentity
      ? 'Checking your verification status...'
      : identityMessages[identityState] || 'Check your identity verification status to continue.';
    availability.textContent = enabled
      ? 'Payment is handled by Stripe. A return link alone does not confirm payment.'
      : 'Purchases and new identity sessions are not open yet. Your account setup is saved; check back when checkout launches.';
    if (!user || user.location_required) return;
    identityStart.disabled = busy || !enabled || !consent.checked ||
      !['not_started', 'requires_input'].includes(identityState);
    if (storageError) {
      message(`Checkout storage is unavailable: ${storageError.message}`, true);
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
      purchaseType = pending.purchaseType || 'membership';
      verify.hidden = !pending.transactionId;
      availability.textContent += ' A purchase is pending. Resume or verify the same purchase before starting another.';
    }
    const returnState = new URLSearchParams(location.search).get('checkout');
    if (returnState && !pending) {
      availability.textContent += ' No saved purchase was found for this account. Use the purchasing account and browser, or contact support before starting another purchase.';
    }
    start.textContent = pending ? 'Resume Stripe checkout' : 'Continue to Stripe';
    start.disabled = busy || !enabled || identityState !== 'verified' ||
      pending?.provider === 'internal' || (purchaseType === 'token_top_up' && !user.membership_active) ||
      returnState === 'success' || (Boolean(returnState) && !pending) ||
      (!pending && purchaseType === 'membership' && user.membership_active);
  }

  async function checkIdentity() {
    if (!user || user.location_required || busy) return;
    const request = generation;
    busy = true;
    checkingIdentity = true;
    message('Checking your verification status...');
    render();
    try {
      const result = await api.identity.check();
      if (request !== generation) return;
      identityState = result.status;
      if (identityState !== 'verified') {
        message(identityState === 'not_started'
          ? `${identityMessages.not_started} ${enabled
            ? 'Select Verify with Stripe to begin after providing consent.'
            : 'New verification sessions are currently disabled, so you cannot continue yet.'}`
          : identityMessages[identityState] || 'Verification is not complete. Contact support if this status persists.');
        return;
      }
      message('Identity and age verified. Refreshing your account...');
      const current = (await api.auth.me()).user;
      if (request !== generation) return;
      user = current;
      await onUserChange(current);
      if (request === generation) message('Identity and age verified. Your account status is up to date.');
    } catch (error) {
      if (request === generation) {
        identityState = null;
        message(`Could not check verification: ${error.message}`, true);
      }
    } finally {
      if (request === generation) {
        busy = false;
        checkingIdentity = false;
        render();
      }
    }
  }

  consent.addEventListener('change', render);
  identityCheck.addEventListener('click', checkIdentity);
  identityStart.addEventListener('click', async () => {
    if (identityStart.disabled || busy) return;
    const request = generation;
    busy = true;
    render();
    message('Preparing your identity verification...');
    try {
      const result = await api.identity.start({
        identity_consent: consent.checked, consent_version: consentVersion
      });
      if (request !== generation) return;
      const url = new URL(result.url);
      if (url.protocol !== 'https:' || url.hostname !== 'verify.stripe.com' ||
          url.port || url.username || url.password) throw new Error('Untrusted identity provider link.');
      location.assign(url.href);
    } catch (error) {
      if (request === generation) message(error.message, true);
    } finally {
      if (request === generation) { busy = false; render(); }
    }
  });
  start.addEventListener('click', async () => {
    if (start.disabled || busy) return;
    const request = generation;
    busy = true;
    render();
    message('Preparing your secure checkout...');
    try {
      const url = await checkout.start(user.user_id, purchaseType, () => request === generation);
      if (request === generation) location.assign(url);
    } catch (error) {
      if (request === generation) message(`${error.message} Your purchase key is retained for a safe retry.`, true);
    } finally {
      if (request === generation) { busy = false; render(); }
    }
  });
  verify.addEventListener('click', async () => {
    if (verify.disabled || busy || !user) return;
    const request = generation;
    busy = true;
    render();
    message('Checking payment with the server...');
    try {
      await checkout.verify(user.user_id, () => request === generation);
      if (request !== generation) return;
      const current = (await api.auth.me()).user;
      if (request !== generation) return;
      const url = new URL(location.href);
      url.searchParams.delete('checkout');
      url.searchParams.delete('identity');
      history.replaceState(null, '', url);
      user = current;
      message('Payment verified. Your balance and membership have been refreshed.');
      await onUserChange(current);
      if (current.membership_active && current.identity_verified) panel.hidden = true;
    } catch (error) {
      if (request === generation) message(`Could not finish payment verification: ${error.message} Check again or contact support.`, true);
    } finally {
      if (request === generation) {
        await onBalanceChange();
        if (request === generation) { busy = false; render(); }
      }
    }
  });
  close.addEventListener('click', () => { panel.hidden = true; });

  return {
    reset() {
      generation++;
      user = null;
      identityState = null;
      busy = false;
      checkingIdentity = false;
      consent.checked = false;
      panel.hidden = true;
      message('');
      render();
    },
    async show(current, type = 'membership') {
      generation++;
      busy = false;
      checkingIdentity = false;
      user = current;
      purchaseType = type;
      identityState = null;
      consent.checked = false;
      message('');
      panel.hidden = false;
      render();
      try {
        const pending = checkout?.read(user.user_id);
        if (pending) purchaseType = pending.purchaseType || 'membership';
      } catch (error) {
        message(error.message, true);
      }
      render();
      panel.scrollIntoView({ block: 'start' });
      document.querySelector('#checkout-title').focus({ preventScroll: true });
      await checkIdentity();
    }
  };
}
