const prefix = 'unfilteredcomment:membership-checkout:';

function storageKey(userId) {
  if (typeof userId !== 'string' || !/^[1-9]\d*$/.test(userId)) {
    throw new Error('Invalid account ID.');
  }
  return prefix + userId;
}

export function createMembershipCheckout({ api, storage, locks, randomUUID }) {
  function read(userId) {
    const raw = storage.getItem(storageKey(userId));
    if (raw === null) return null;
    let record;
    try {
      record = JSON.parse(raw);
    } catch {
      throw new Error('Saved checkout information is invalid. Contact support before starting another purchase.');
    }
    if (!record || typeof record.key !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(record.key) ||
        (record.transactionId !== undefined &&
          (typeof record.transactionId !== 'string' || !/^[1-9]\d*$/.test(record.transactionId))) ||
        (record.provider !== undefined && !['stripe', 'internal'].includes(record.provider)) ||
        (record.purchaseType !== undefined && !['membership', 'token_top_up'].includes(record.purchaseType))) {
      throw new Error('Saved checkout information is invalid. Contact support before starting another purchase.');
    }
    return record;
  }

  function write(userId, record) {
    storage.setItem(storageKey(userId), JSON.stringify(record));
  }

  async function locked(userId, action) {
    if (!locks || typeof locks.request !== 'function') {
      throw new Error('Your browser cannot safely coordinate checkout across tabs. Use a supported browser.');
    }
    return locks.request(storageKey(userId), action);
  }

  return {
    read,
    start(userId, purchaseType = 'membership', isCurrent = () => true) {
      return locked(userId, async () => {
        if (!isCurrent()) throw new Error('Checkout account changed. Sign in again.');
        if (!['membership', 'token_top_up'].includes(purchaseType)) {
          throw new Error('Invalid purchase type.');
        }
        let record = read(userId);
        if (record && (record.purchaseType || 'membership') !== purchaseType) {
          throw new Error('A different purchase is already pending. Resume or verify it before starting another.');
        }
        if (record?.provider === 'internal') {
          throw new Error('This purchase is awaiting an internal payment. Contact support before starting another.');
        }
        if (!record) {
          const { payment_provider: provider } = await api.transactions.provider();
          if (!isCurrent()) throw new Error('Checkout account changed. Sign in again.');
          if (provider?.active_provider !== 'stripe' ||
              !provider.providers?.some(item => item.provider === 'stripe' && item.enabled && item.is_active)) {
            throw new Error('Stripe checkout is not currently available.');
          }
          record = { key: randomUUID(), purchaseType };
          write(userId, record);
        }
        const result = await api.transactions.create({ purchase_type: purchaseType }, record.key);
        const transactionId = result.transaction?.transaction_id;
        const provider = result.transaction?.payment_provider;
        if (typeof transactionId !== 'string' || !/^[1-9]\d*$/.test(transactionId) ||
            !['stripe', 'internal'].includes(provider)) {
          throw new Error('Checkout returned an invalid transaction. Retry with the same purchase or contact support.');
        }
        record = { ...record, transactionId, provider };
        write(userId, record);
        if (provider !== 'stripe') {
          throw new Error('This purchase is awaiting an internal payment. Contact support before starting another.');
        }
        let url;
        try {
          url = new URL(result.checkout_url);
        } catch {
          throw new Error('Checkout did not return a valid payment link. Check payment status or contact support.');
        }
        if (url.protocol !== 'https:' || url.hostname !== 'checkout.stripe.com' ||
            url.port || url.username || url.password) {
          throw new Error('Checkout returned an untrusted payment link. Contact support.');
        }
        return url.href;
      });
    },
    verify(userId, isCurrent = () => true) {
      return locked(userId, async () => {
        if (!isCurrent()) throw new Error('Checkout account changed. Sign in again.');
        const record = read(userId);
        if (!record?.transactionId) {
          throw new Error('No saved transaction is available to verify. Resume checkout or contact support.');
        }
        if (record.provider !== 'stripe') {
          throw new Error('This payment must be verified by the internal payment processor. Contact support.');
        }
        const result = await api.transactions.complete(record.transactionId);
        if (result.transaction?.status !== 'completed') {
          throw new Error('Payment has not been confirmed. Check again later or contact support.');
        }
        storage.removeItem(storageKey(userId));
        return result;
      });
    }
  };
}
