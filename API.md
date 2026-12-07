# API client

`api-client.mjs` provides browser calls for the token-system API's public,
authenticated and administrator routes. `site.js` uses it for registration,
login, public discussion listing, comment reading and membership-gated comment
submission. Deploy the API first and use its verified HTTPS origin; localhost
HTTP is permitted for development.

```js
import { createApiClient } from './api-client.mjs';

const api = createApiClient('https://YOUR-API-ORIGIN');
const { posts } = await api.posts.list();
const session = await api.auth.login({ email, password });
api.setToken(session.token);
const balance = await api.wallet.balance();

// Keep this key with the action and reuse it for retries of the same request.
const actionKey = crypto.randomUUID();
await api.comments.create({ post_id: '123', content: 'A perspective' }, actionKey);
api.setToken(null); // sign out
```

The client holds the bearer token in memory only. Never put API, database or
payment-provider secrets in the static site. API authorization remains
server-enforced; admin calls require an administrator account.

IDs and pagination cursors must be positive decimal **strings**, not JavaScript
numbers. Monetary values and token amounts should also be passed as decimal
strings. Calls return the server's JSON; HTTP errors throw `ApiError` with
`status` and `body`, while network errors are propagated.

`comments.create`, `comments.approve`, `posts.requestRemoval`,
`wallet.consume`, and `transactions.create` require a caller-supplied
idempotency key. Retain the same key and payload when retrying an uncertain
result; use a new key for a new action. Other writes, including post creation,
are not protected by an idempotency key, so do not automatically retry them.

The API client exposes `health`, `ready`, `stripeHealth`, `internalPaymentHealth`,
and the `auth`, `posts`, `comments`,
`wallet`, `transactions`, `membership`, `profile`, and `admin` groups. See the
API repository for request and response schemas. Payment callbacks and Stripe
webhooks are intentionally excluded: they are server-to-server endpoints that
require provider authentication. Comment removal requests are also excluded
because the API always returns 410.

The website's sign-in token remains in memory and is cleared on sign-out or
page navigation. Comment creation requires an active membership and token balance.
The API's `WEBSITE_ORIGIN` setting must match the published site origin exactly
for browser CORS.

## Membership checkout

`membership.html` signs in or registers an account, starts Stripe's hosted
identity-document and matching-selfie verification, and checks the result with
the API. A user must be verified as at least 21 before creating a purchase.
The website does not collect or store the ID, selfie, or date of birth; Stripe
processes them. Verification sessions are not enabled by the website until the
launch switch is enabled. After verification, the page creates the fixed
`membership` purchase through the API. It redirects only to Stripe's hosted
checkout, never collects payment details, and asks the user to sign in again
after returning. It verifies the saved transaction with the API; a return URL
alone never means payment succeeded. The same browser retains a purchase key and
transaction ID in local storage, scoped to the account, so uncertain requests
and cancelled checkout can be resumed without creating a new purchase. No token,
password or payment details are stored there. Web Locks coordinate checkout across
tabs; a browser without storage or Web Locks cannot safely start checkout.
If the saved record is missing, expired, or cannot be reconciled, contact the
operator before starting another purchase. Internal-provider purchases do not
have a browser checkout flow and require operator reconciliation.

Checkout is **disabled by default** by the `membership-checkout-enabled` meta tag.
Do not enable it for real payments until the API's documented portrait approval
launch blocker is implemented and the identity and age controls are verified.
For isolated
test-mode validation, point `api-origin` at the test API and set that meta tag to
`true` on the test site. Configure the API's Stripe test secrets and webhook,
`WEBSITE_ORIGIN`, `IDENTITY_RETURN_URL`, and these return URLs (use the actual website origin):

```
CHECKOUT_SUCCESS_URL=https://YOUR-SITE-ORIGIN/membership.html?checkout=success
CHECKOUT_CANCEL_URL=https://YOUR-SITE-ORIGIN/membership.html?checkout=cancel
IDENTITY_RETURN_URL=https://YOUR-SITE-ORIGIN/membership.html?identity=return
```

Test identity verification, a successful and a cancelled payment in Stripe test
mode, including signed identity and payment webhook delivery, return, sign-in,
and verification. Deploying this page does not
configure the API, Stripe, return URLs, or production infrastructure.
