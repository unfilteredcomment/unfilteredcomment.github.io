import { ApiError } from './api-client.mjs';

export function createTokenActions({ api, getSession, onBalance, onBalanceError,
  randomUUID = () => crypto.randomUUID() }) {
  const pending = new Map();
  let balanceVersion = 0;

  async function refresh() {
    const session = getSession();
    const version = ++balanceVersion;
    try {
      const wallet = await api.wallet.balance();
      if (session === getSession() && version === balanceVersion) onBalance(wallet);
    } catch (error) {
      if (session === getSession() && version === balanceVersion) onBalanceError(error);
    }
  }

  async function run(action, body, operation) {
    const session = getSession();
    const payload = JSON.stringify(body);
    let request = pending.get(action);
    if (request?.busy) throw new Error('This token action is already in progress.');
    if (request && request.payload !== payload) {
      throw new Error('Retry the pending action with its original text before starting another.');
    }
    if (!request) {
      request = { key: randomUUID(), payload, busy: false };
      pending.set(action, request);
    }
    request.busy = true;
    let completed = false;
    try {
      const result = await operation(JSON.parse(request.payload), request.key);
      completed = true;
      return result;
    } catch (error) {
      // Transport failures and retryable HTTP errors may follow a committed token charge.
      if (error instanceof ApiError && error.status >= 400 && error.status < 500 &&
          ![408, 429].includes(error.status) && pending.get(action) === request) {
        pending.delete(action);
      }
      throw error;
    } finally {
      if (session === getSession()) await refresh();
      request.busy = false;
      if (completed && pending.get(action) === request) pending.delete(action);
    }
  }

  return {
    refresh,
    run,
    pending: action => {
      const request = pending.get(action);
      return request ? { body: JSON.parse(request.payload), busy: request.busy } : null;
    },
    reset() {
      balanceVersion++;
      pending.clear();
    }
  };
}
