# API client

`api-client.mjs` provides browser calls for the token-system API's public,
authenticated and administrator routes. `site.js` uses it for registration,
login, verified-user discussion listing, comment reading and membership-gated comment
submission. Deploy the API first and use its verified HTTPS origin; localhost
HTTP is permitted for development.

```js
import { createApiClient } from './api-client.mjs';

const api = createApiClient('https://YOUR-API-ORIGIN');
const session = await api.auth.login({ email, password });
api.setToken(session.token);
if (session.user.location_required) await api.profile.setLocation(userEnteredZip);
// After identity verification and membership setup:
const { posts } = await api.posts.list();
const balance = await api.wallet.balance();

// Keep this key with the action and reuse it for retries of the same request.
const actionKey = crypto.randomUUID();
await api.comments.create({ post_id: '123', content: 'A perspective' }, actionKey);
api.setToken(null); // sign out
```

## Find, submit, and filter discussions

Verified users see the article search on the home page after signing in. Paste a URL
or article excerpt; matches open the existing discussion (`#post=POST_ID`). If there is
no match, include 40–20,000 characters of article text and submit. The page searches
the final payload again and passes the account/input-bound, short-lived `search_token`
to `posts.create`. The API rechecks duplicates in the creation transaction. Only this
unique submission can earn the new-post reward, and only while the administrator's
reward toggle is enabled. Creation still requires active membership. Removed articles
cannot be resubmitted for another reward.

On first sign-in, a valid self-reported U.S. ZIP code is mandatory before using
account features. This also applies to existing accounts without saved areas.
Registration/login and `auth.me()` expose `user.location_required`; the API rejects
other authenticated features with 403 and `code: "location_required"` until setup
is complete. The homepage provides the form even for accounts not yet verified
by Stripe. Saving it hides the ZIP form and opens the identity/membership step
without another sign-in. ZIP setup is self-reported location, not identity verification.
A returning user with a saved area is not asked again. This website's dashboard and
discussion feed require active membership, identity/age verification, and completed
ZIP setup; the public landing page does not load or display discussions.
Direct discussion links wait until those requirements are met. Signing out clears
discussion cards, and late responses from the previous session are ignored.

```js
const body = { source_url: 'https://example.com/story', content: articleText };
const search = await api.posts.search(body);
if (search.can_submit) {
  await api.posts.create({ ...body, search_token: search.search_token });
} else {
  const { post } = await api.posts.get(search.existing_post_id);
}
await api.profile.setLocation('10001'); // required first-sign-in setup; can also update later
await api.posts.comments('123', { scope: 'county' });
```

Matching compares normalized URLs and literal, case/whitespace-normalized submitted-text
containment (including Unicode compatibility normalization). Matching does not fetch
remote articles: legacy URL-only submissions and non-overlapping excerpts cannot be
matched by unseen text. Paste as much article text as possible.

### Saved source records

After duplicate preflight, new submissions capture their public source once, outside
the database transaction; the transaction rechecks duplicates before insertion.
`posts.archive(postId)` retrieves the persisted reader text, an extractive main-points
summary, capture timestamp, original/resolved URLs, text SHA-256, status, and sanitized
static HTML. Opening the reader, listening, downloading, and viewing the snapshot
never fetch the original source again. Archives follow merged discussion links and
are inaccessible for removed posts. Older posts without archives return an explicit 404.

Discussion cards lazily load **Read, listen, or view saved source**. Members can read
or download a UTF-8 `.txt` file, listen to main points or saved text with pause/resume/stop,
and view/download a sandboxed frozen HTML snapshot. Speech uses the device/browser
engine, which may depend on its own network service; audio files are not stored.
Unsupported browsers still provide text. Playback stops on sign-out or feed replacement.

Snapshots are text-focused structural records, not pixel-identical screenshots:
scripts, styles, images, forms, embeds, and external requests are removed. A source
must respond within 8 seconds, use a public HTTP(S) address on a standard port, and
fit the 2 MiB response, 100,000-character reader, 4 MiB expanded record, and 256 KiB compressed archive limits.
Capture does not bypass login, paywalls, or JavaScript requirements.
`archive.status` is `captured`, `submitted_text` (no URL), or `unavailable` (capture failed).
Failed capture preserves submitted text with an explicit limitation, not a purported
page snapshot. Creation returns `archive_status` and `archive_error` for this notice.
Deploy the API and its archive-column migration before this website.

Excerpts that partially overlap another article (at least 11 consecutive distinctive
words in common, without one containing the other) are still accepted, but `search`
returns `overlap_review: true` and `posts.create` returns `post.reward_held: true`.
An administrator then reviews the alarm: dismissing it releases the held reward, while
merging or removing forfeits it. A merged discussion's id redirects to the surviving
post, so `posts.get(oldId)` returns that post's `post_id`.

Each discussion has County, State, Region, Country, and All filters. All is available to verified users
and includes comments without saved locations. Other scopes require a verified account
and a U.S. ZIP submitted during required first-sign-in setup. Initial coverage is the 50 states and DC;
regions are the four Census regions. The server derives an approximate primary county,
state, region and US country. ZIPs can cross county boundaries. Only those coarse areas
are saved, not the ZIP, and none are exposed alongside comments. Location is
self-reported, can be updated but not cleared, and is never imported from Stripe ID documents or used
as proof of residence. Filtering uses authors' current saved areas.

Deploy the companion API and its migrations (including `20261215000000_account_theme`)
before deploying this website.
No Stripe configuration or additional identity-document fields are needed.

The client holds the bearer token in memory only. Never put API, database or
payment-provider secrets in the static site. API authorization remains
server-enforced; admin calls require an administrator account.

IDs and pagination cursors must be positive decimal **strings**, not JavaScript
numbers. Monetary values and token amounts should also be passed as decimal
strings. Calls return the server's JSON; HTTP errors throw `ApiError` with
`status` and `body`, while network errors are propagated. Requests time out after
15 seconds, including response-body reads, with an explicit error. Requests are
never automatically retried; preserve mutation keys and payloads as described below.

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

Both pages apply a restrictive Content Security Policy and a `no-referrer`
policy. The policy permits the production API origin and local development
origins. If a test deployment uses a different API origin, add that exact origin
to `connect-src` in `index.html` on the test deployment.

## Account homepage and preferences

Signed-in, verified active members can use **Uplike (1 token)** on each comment
and **Request post removal (30,000 tokens)** on each discussion. Removal requires
a reason and explicit consent to the non-refundable fee. The response distinguishes
a pending administrator review from immediate removal; submitting a request does
not otherwise hide the discussion.

The homepage reloads the authoritative wallet after comment, uplike, post and
removal attempts and payment verification, including uncertain responses that may
have followed a committed charge. Failed reloads show `Unavailable` with an explicit
error instead of leaving a stale balance. Members can select **Refresh balance**;
visible account pages also refresh every 15 seconds and when focused, including
rewards received from other members.

Comment, uplike and removal retries retain the original idempotency key and payload
in the current signed-in tab, including across feed rerenders. An uncertain comment
or removal keeps its text read-only until retried. Do not sign out or reload while
an action has an uncertain result; check the wallet ledger or contact support before
submitting it again in a new session. Signing out clears private UI state and late
responses cannot overwrite the next account's balance.

Completed members are taken directly to the account homepage on login, with their
token balance, discussion feed, token top-up and Settings menu. Settings can reopen
the ZIP form to update the saved area; it stays hidden on normal logins.
`profile.preferences()` reads `{ preferences: { color_theme } }`, and
`profile.setPreferences('system' | 'light' | 'dark')` saves it to the authenticated
account in the API, not browser-wide storage. It follows the user across devices
and logins. Sign-out resets the visible theme and removes private discussions.

The feed defaults to current discussions (newest first). Selecting Popular threads
calls `posts.list({ sort: 'popular' })`, ordered by total comment count with newest
post ID breaking ties. Both modes return `comment_count` and `next_before`; pass
the same sort when loading the next page. Counts and ranking can change as new
comments arrive. Feed cards open discussions directly without article searching.

## Membership checkout

`membership.html` now redirects to the account homepage, preserving checkout and
identity return parameters. `membership.js` manages inline checkout in `index.html`;
setup, checkout and the dashboard share an in-memory session. It starts Stripe's hosted
identity-document and matching-selfie verification, and checks the result with
the API. Before each session start or resume, the user must affirm the displayed
versioned consent checkbox. A user must be verified as at least 21 and have an
approved portrait review before creating a purchase or using discussions. The
website does not collect or store the ID, selfie, or date of birth; Stripe
processes them. An administrator reviews the source images in Stripe's
restricted Dashboard and records an approval or rejection through the API.
Checking verification status shows progress, reports the returned state even when
unchanged, and restores the button after failure so it can be retried. It only
refreshes the account after a verified result. A status check does not start
verification or bypass the launch switch; accounts with no session are told why
they cannot continue while new sessions are disabled.
Verification sessions are not enabled by the website until the launch switch is
enabled. After verification and portrait approval, the page creates the fixed
`membership` purchase through the API ($25 with 3,000 tokens). Active members can
choose Buy more tokens for a fixed `token_top_up` purchase ($20 with 2,500 tokens).
A pending purchase must be resumed or verified before starting a different plan.
It redirects only to Stripe's hosted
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

Checkout is **disabled by default** by the `membership-checkout-enabled` meta tag
in `index.html`.
Do not enable it for real payments until the API's session-bound portrait
review and the identity, age, and privacy-consent controls are verified and the
privacy notice and consent wording are approved.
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
