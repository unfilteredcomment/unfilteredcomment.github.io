# Local account prototype

This branch contains a local-only prototype for registration, sign-in, and wallet
status and article discussions. It calls the canonical `unfilteredcomment/token-system-api`
`launch-integration` branch directly; the
Python `token-system` gateway is only for compatibility clients. The prototype
does not provide checkout, billing, article discussions, or production login.
Sessions are held in page memory and disappear on reload or sign-out.

1. Follow the API repository's Docker Compose instructions to start a **disposable
   test database and API** on `127.0.0.1:3000`. Leave both Stripe secrets and the
   internal payment secret empty. Never point this prototype at production data
   or enter real credentials.
2. From this website directory, run `python3 -m http.server 8000 --bind 127.0.0.1`.
3. Visit `http://127.0.0.1:8000/test-account.html`. Create a test account, sign
   out, sign in, and refresh the balance. Article submission and commenting require
   an active test membership and tokens, provisioned using the API's test payment
   workflow. Article URLs and comments are public to anyone who can reach the test API.
4. Stop the local web server and test stack when finished. Do not remove any
   existing database volumes unless you know they contain only disposable data.

The page refuses to run outside HTTP localhost and sends requests only to
`http://127.0.0.1:3000`. It must not be used for production authentication.
Do not merge or link it into the public site as a substitute for a production
deployment and security review.

Run the prototype's focused checks with `node --test test-account.test.js`.

## Launch blockers

- Deploy and secure an HTTPS API and PostgreSQL instance; configure the website's
  allowed origin, secrets, backups, monitoring, and recovery.
- The launch-integration API grants 3,000 tokens per paid membership year,
  requires manual renewals, and splits 1-token approvals 75% to the author and
  25% to the fund. Its migration disables old auto-renew flags; historical
  unpaid renewals still require a separate financial audit.
- Complete the production website integration, including checkout, replies,
  approvals, safe recovery from interrupted purchases, and production sessions.
- Complete production authentication, abuse prevention, privacy, moderation, and
  payment testing before collecting real user information or money.
- Stripe Identity, 21+ eligibility, temporary ID-photo processing, portrait
  approval/review and purchase/participation gates are not implemented. Do not
  publish this prototype or accept real payments. Review timing and the
  no-refund policy must not be presented as an operational service before the
  review workflow exists.
