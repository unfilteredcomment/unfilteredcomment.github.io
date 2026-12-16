export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error || `API request failed (${status})`);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

function id(value) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw new TypeError('IDs must be positive decimal strings');
  }
  return value;
}

function key(value) {
  if (typeof value !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(value)) {
    throw new TypeError('Idempotency key must be 1-255 printable non-space ASCII characters');
  }
  return value;
}

export function createApiClient(origin, { token = null, fetch: fetchImpl = globalThis.fetch } = {}) {
  const url = new URL(origin);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new TypeError('API origin must be an HTTPS origin (HTTP is allowed for localhost)');
  }
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch is required');

  function setToken(value) {
    if (value !== null && (typeof value !== 'string' || !value || /\s/.test(value))) {
      throw new TypeError('Token must be a non-empty bearer token or null');
    }
    token = value;
  }
  setToken(token);

  async function request(path, { method = 'GET', body, authenticated = true, idempotencyKey } = {}) {
    const headers = { Accept: 'application/json' };
    if (authenticated) {
      if (!token) throw new Error('Authentication token required');
      headers.Authorization = `Bearer ${token}`;
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (idempotencyKey !== undefined) headers['Idempotency-Key'] = key(idempotencyKey);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetchImpl(`${url.origin}${path}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        credentials: 'omit',
        redirect: 'error',
        signal: controller.signal
      });
      const text = await response.text();
      let data;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        throw new Error(`API returned invalid JSON (${response.status})`);
      }
      if (!response.ok) throw new ApiError(response.status, data);
      return data;
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error('API request timed out. Check your connection and try again.');
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  const get = path => request(path);
  const write = (method, path, body, idempotencyKey) =>
    request(path, { method, body, idempotencyKey });
  const publicGet = path => request(path, { authenticated: false });

  return {
    setToken,
    health: () => publicGet('/health'),
    ready: () => publicGet('/ready'),
    stripeHealth: () => publicGet('/api/stripe/health'),
    internalPaymentHealth: () => publicGet('/api/internal-payments/health'),
    auth: {
      register: credentials => request('/api/auth/register', { method: 'POST', body: credentials, authenticated: false }),
      login: credentials => request('/api/auth/login', { method: 'POST', body: credentials, authenticated: false }),
      me: () => get('/api/auth/me')
    },
    identity: {
      start: consent => write('POST', '/api/identity/session', consent),
      check: () => write('POST', '/api/identity/check', {})
    },
    posts: {
      list: ({ before, sort = 'recent' } = {}) => {
        if (!['recent', 'popular'].includes(sort)) throw new TypeError('Invalid discussion sort');
        const query = new URLSearchParams();
        if (before !== undefined) query.set('before', id(before));
        if (sort !== 'recent') query.set('sort', sort);
        return get(`/api/posts/${query.size ? `?${query}` : ''}`);
      },
      get: postId => get(`/api/posts/${id(postId)}`),
      archive: postId => get(`/api/posts/${id(postId)}/archive`),
      search: body => write('POST', '/api/posts/search', body),
      comments: (postId, { after, scope = 'all' } = {}) => {
        if (!['county', 'state', 'region', 'country', 'all'].includes(scope)) {
          throw new TypeError('Invalid comment scope');
        }
        const query = new URLSearchParams();
        if (after !== undefined) query.set('after', id(after));
        if (scope !== 'all') query.set('scope', scope);
        const path = `/api/posts/${id(postId)}/comments${query.size ? `?${query}` : ''}`;
        return get(path);
      },
      create: body => write('POST', '/api/posts/', body),
      requestRemoval: (postId, reason, idempotencyKey) =>
        write('POST', `/api/posts/${id(postId)}/removal-request`, { reason }, key(idempotencyKey))
    },
    comments: {
      create: (body, idempotencyKey) => write('POST', '/api/comments/', body, key(idempotencyKey)),
      approve: (commentId, idempotencyKey) =>
        write('POST', `/api/comments/${id(commentId)}/approve`, {}, key(idempotencyKey))
    },
    wallet: {
      balance: () => get('/api/wallet/balance'),
      ledger: () => get('/api/wallet/ledger'),
      consume: (body, idempotencyKey) => write('POST', '/api/wallet/consume', body, key(idempotencyKey))
    },
    transactions: {
      create: (body, idempotencyKey) => write('POST', '/api/transactions/create', body, key(idempotencyKey)),
      complete: transactionId => write('PATCH', `/api/transactions/${id(transactionId)}/complete`, {}),
      history: () => get('/api/transactions/history'),
      provider: () => get('/api/transactions/provider')
    },
    membership: {
      get: () => get('/api/membership/'),
      setRenewal: auto_renew => write('PATCH', '/api/membership/renewal', { auto_renew })
    },
    profile: {
      get: () => get('/api/profile/'),
      preferences: () => get('/api/profile/preferences'),
      setPreferences: color_theme => write('PATCH', '/api/profile/preferences', { color_theme }),
      location: () => get('/api/profile/location'),
      setLocation: zip_code => write('PATCH', '/api/profile/location', { zip_code }),
      setDisplayName: display_name => write('PATCH', '/api/profile/display-name', { display_name })
    },
    admin: {
      postReward: () => get('/api/admin/post-reward'),
      setPostReward: enabled => write('PATCH', '/api/admin/post-reward', { enabled }),
      postRemovalImmediate: () => get('/api/admin/post-removal-immediate'),
      setPostRemovalImmediate: enabled => write('PATCH', '/api/admin/post-removal-immediate', { enabled }),
      postRemovalRequests: () => get('/api/admin/post-removal-requests'),
      decidePostRemoval: (requestId, decision) =>
        write('PATCH', `/api/admin/post-removal-requests/${id(requestId)}`, { decision }),
      portraitReviews: () => get('/api/admin/portrait-reviews'),
      decidePortraitReview: (reviewId, decision) =>
        write('PATCH', `/api/admin/portrait-reviews/${id(reviewId)}`, { decision }),
      commentRemovalRequests: () => get('/api/admin/comment-removal-requests'),
      reconciliation: () => get('/api/admin/reconciliation'),
      paymentProviders: () => get('/api/admin/payment-providers'),
      setPaymentProviderEnabled: (provider, enabled) => {
        if (!['stripe', 'internal'].includes(provider)) throw new TypeError('Invalid provider');
        return write('PATCH', `/api/admin/payment-providers/${provider}/enabled`, { enabled });
      },
      setActivePaymentProvider: provider => write('PATCH', '/api/admin/payment-providers/active', { provider })
    }
  };
}
