# NoriKori Workout MCP Edition

This is a **separate self-hostable workout-only MCP app**, not a link to
NoriKori's public hosted plugin. It includes the actual extracted workout
cards (editable plans, active workouts, saved recap), a zero-dependency
MCP Apps iframe bridge, a small independently hosted Python MCP server and
an operator-owned SQLite database. It uses your own OAuth issuer/account
configuration; no existing NoriKori server or credentials are used.
No nutrition, mental, wearables, trainer marketplace, model-service calls,
analytics, production data, or real credentials are included.

The standalone browser Workout Edition is a different artifact (local
browser storage). This MCP edition's records reside on **your** server and
the connected chat host receives relevant data/results. Codec/tool routing
and native rendering use MCP Apps, not a generic generated widget. The
edition has been tested locally through real Streamable HTTP, signed
synthetic OAuth tokens and a synthetic MCP Apps host. Real ChatGPT custom
connector onboarding and mobile rendering are still unverified.

## Build
Tested with Python 3.12 and 3.13, Node 21 and a modern Chromium browser.
From this folder:

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install --upgrade "pip>=26.2"
python -m pip install -r requirements.txt
npm ci
npm run build
```

The archive includes `dist/workout-widget.html` from the exact included
source; rebuild whenever customizing the UI. npm is only for build-time
esbuild. Python dependencies are direct pinned versions used in tests, not
a universal transitive lock or a fresh clean-install security audit. Update
dependencies and review their licenses/advisories before public operation.
No runtime Node process needed. The tested transitive dependency set and
license metadata are in `THIRD-PARTY-NOTICES.md`; they are an audit snapshot,
not a universal lockfile.

## Configure a separate OAuth service
This edition currently implements the same strict asymmetric Supabase OAuth
token validation pattern used by the existing NoriKori backend, with **your
own separate project**. OpenAI requires real user OAuth for private records
and write actions. Never reuse a public plugin's token, redirect, client ID,
client secret, or provider project. Do not expose an unauthenticated alternative.

1. Create a separate identity project and enable its OAuth 2.1 server,
   asymmetric JWT signing (RS256/ES256). Register a dedicated OAuth client
   with authorization-code/PKCE. Prefer pre-registered client; dynamic
   registration is not enabled/accepted by this edition.
2. Obtain the exact callback URL shown by ChatGPT while configuring the
   custom MCP connection; register **that exact URI** with the dedicated
   issuer/client. If the host offers a client secret, enter it into the
   host's secure connection settings, never source code, logs or messages.
3. Set the provider Site URL to your new HTTPS MCP hostname and OAuth server
   authorization path to `/mcp/consent` to use included minimal sign-in/consent
   page. Create your own user account in the identity project first. The page
   uses email/password auth only, no sign-up, social sign-in or MFA UX; if
   your identity policy requires MFA or another method, supply the provider's
   compliant authorization UI instead. Passwords are sent directly from the
   browser to your configured auth provider and the session token is kept in
   page memory, not in the instance database. Provider consent must confirm
   registered client, callback and account; no redirect wildcard. This page
   rejects a provider redirect without explicit matching client details and
   rejects duplicate/unexpected callback query parameters. A provider that
   returns only an automatic redirect after prior consent will fail closed;
   validate the real provider contract or use its reviewed external consent UI.
4. The server validates signature/JWKS, issuer, expiry/iat, subject UUID,
   audience `authenticated`, authenticated (nonanonymous) role, exact
   dedicated `client_id`, `profile` scope, and exact `resource` claim equal
   to the MCP URL. Verify a real issued access token has these claims on
   your dedicated provider before using it. If the provider's resource
   binding/hook configuration doesn't issue these claims, the request fails
   closed. Do not remove that guard or use generic session/ID tokens.
   Resource binding and any provider token hook must be reviewed specifically
   for this dedicated client/URL; generic Supabase configuration is not
   guaranteed to work. JWKS key lookup caches keys for up to the SDK default
   300 seconds; a new key ID triggers a refresh. Already-issued access JWTs
   may remain valid until their expiry/issuer-key cache refresh, so do not
   promise immediate revocation. Use short access-token lifetimes, revoke
   refresh tokens/consent with your issuer, and follow its key-rotation policy.
   For private deploys disable open signups and provision only intended users.
   Real provider OAuth callback has not been tested here.
   Use the complete host preflight and acceptance steps in HOST-SMOKE.md.
5. Supabase documentation:
   https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication
   and https://supabase.com/docs/guides/auth/oauth-server/getting-started.
   Authorization URL is your project base plus `/auth/v1/oauth/authorize`;
   token URL is project base plus `/auth/v1/oauth/token`. Discovery
   metadata comes from the provider. A separate custom compatible issuer
   would require adapting the verifier, not relaxing its checks.

### Start the MCP app
Example only; substitute your own valid HTTPS origins and client ID.
Never paste actual credentials into a repository.

```sh
mkdir -m 700 ./private-data
export WORKOUT_MCP_DB_PATH="$PWD/private-data/workouts.sqlite"
export WORKOUT_MCP_PUBLIC_URL="https://workout.example.test/mcp"
export WORKOUT_MCP_SUPABASE_URL="https://identity.example.test"
export WORKOUT_MCP_CLIENT_ID="your-dedicated-client-id"
# Only if using the included minimal consent UI:
export WORKOUT_MCP_SUPABASE_PUBLISHABLE_KEY="your-publishable-key"
export WORKOUT_MCP_CALLBACK_URL="https://your-host.example.test/oauth/callback"
uvicorn workout_mcp.server:create_app --factory --host 127.0.0.1 --port 8080 --no-access-log
```

The server refuses plain HTTP public URLs, missing config or an overly
permissive SQLite file/directory. The included consent page is optional
and only serves a publishable/anon key, never service-role or client secret.
If using an external authorizer omit the last two variables.
Run behind your own HTTPS reverse proxy/tunnel, with exact Host forwarding
and no request-body or bearer-token logging. If the proxy changes the Host
header, configure `WORKOUT_MCP_ORIGIN_HOST` to its exact host:port, never
a wildcard. Protect and back up the private data directory; do not serve it.
Do not expose a bare development listener or this synthetic test harness.
For real use, configure rate limits, TLS, dependency updates, encrypted
disk/backups, operator access controls and a retention/deletion policy.
This is a single-instance personal/small self-host design, not a commercial
gym or multi-tenant hosting solution.

### Connect in ChatGPT
Use the web custom MCP server flow (availability depends on plan/workspace):
https://developers.openai.com/api/docs/guides/custom-mcp-server
and https://developers.openai.com/plugins/deploy/connect-chatgpt.
Paste your new public HTTPS endpoint ending in `/mcp`, configure OAuth
with the dedicated provider authorization/token URLs, the registered
client, scope `profile`, and the exact callback. Ensure protected-resource
metadata points to your issuer/URL; keep auth required. This candidate has
no preconfigured public plugin ID or package; it is the self-hostable source.
Confirm fresh host account authorization, discovery of 19 workout-only tools,
and native UI rendering. Example prompts:
- Open my Workout Edition workout library.
- Start an empty workout.
- Make an editable three-set squat workout.
- Mark the selected set complete (choose exact exercise/set if ambiguous).
- Review my saved workout.
- Clear all records from this self-hosted instance (explicit confirmation).

Custom connector creation is not publication to the ChatGPT directory. On
the app owner's side, free public availability is an independent hosted
product decision requiring stable production HTTPS, policy, terms, verified
domain, test account, current platform review and acceptance. Do not imply
this customer self-hosted version can automatically update an existing public
plugin or that ChatGPT access or server usage is free regardless of plan.

## Data integrity/security
Workout records are bound to the authenticated subject, not an owner parameter
in any tool. SQLite transactions serialize writes, prevent duplicate
active workouts per owner, retain exact revisions and block stale plan/draft/
saved-workout edits/deletions. Every mutating call, including opening an unsaved plan card, requires the account's
reviewed generation (get_account_generation is a cheap read when starting
an explicit new action). Clearing increments that generation atomically, so
old create/save retries, unsaved cards and clears cannot recreate deleted
records. Opening a plan card creates a random server-issued ID bound to that owner and generation (24-hour expiry; up to 1,000 outstanding intents); no plan content is stored until Save. Arbitrary IDs and pre-clear IDs paired with a new generation are refused. Deleted plan IDs are tombstoned within a generation. After clear,
the non-content owner/generation marker remains to invalidate old requests;
the tombstones and outstanding creation intents are removed. This prevents stale IDs from resurrecting deleted plans, not an intentional new card with newly entered content. Replacing an active draft requires reviewed
ID and revision. A targeted conversational set update changes only the
requested set. If the chat host forwards the clear result to an existing widget, that
widget drops its stale UI/cache; if not, its next stale write is refused and
old card data previously passed to the host may still be visible in chat.
The browser widget's temporary state is memory-only; it does
not persist data in browser localStorage or ChatGPT-specific widgetState.

Data resides in plaintext SQLite, so secure its hosting disk and backup.
The server does not call an AI model itself, connect wearables, or transmit
analytics. When a user connects the app, selected workout data/results and
UI context are passed to the chat host (and can be retained by that host);
this is **not** equivalent to a browser-only private/offline app. Unfinished
edits still in a disconnected widget may be lost; sync before closing.
The clear-records tool deletes logical records for only that authenticated
subject; it is not forensic erase and cannot clear chat transcripts,
browser memory, exports, old backups, other app accounts or OAuth identity.
Review operational security and privacy policy before any real data use.

## Verify
```sh
python -m pip install -r requirements-test.txt
python -m pytest tests/test_protocol.py -q
node --test tests/consent.test.mjs
```
Optional UI integration test uses separately installed Playwright and
Chromium (test-only; not bundled):
```sh
PLAYWRIGHT_MODULE=/path/to/playwright PYTHON="$PWD/.venv/bin/python" node tests/browser.mjs
```
Runs an isolated SQLite fixture, synthetic signed JWTs, real MCP HTTP
endpoint and standard MCP Apps iframe JSON-RPC test host. Both viewport
sizes execute actual plan creation, start, touch set completion, host-driven
targeted set update of the same mounted card, finish and authenticated
readback; cross-account access denied, external browser requests blocked.
Includes clear result invalidating the already-open card and rejecting old
write generation. The updated dependencies were installed in a fresh
private Python environment and tests rerun; review any further advisories.
Independent clean-source retest on 2026-12-23 identified newer advisories;
Starlette 1.3.1 and cryptography 50.0.0 replace the earlier pins, and the
installation step updates pip. With pip 26.3.1, the installed runtime and
test dependency set passed `pip-audit` (zero known vulnerabilities),
`pip check`, `npm audit` (zero known vulnerabilities), protocol, consent and
mobile/desktop synthetic browser checks. This is a point-in-time check,
not a guarantee of security. No real ChatGPT session, provider OAuth
exchange, or paid service used.
`tests/browser_server.py` is loopback-only synthetic harness, never run as
a deployment. Required actual host OAuth and mobile tests remain outstanding.

## License and distribution
First-party source is licensed by Mikhail Gluskin under the unmodified
PolyForm Noncommercial License 1.0.0 (see LICENSE.md and NOTICE.md).
It permits noncommercial use, modification and distribution with notices,
including specified charitable, educational, research and public organizations.
Commercial uses generally require separately granted permission. This is
source-available, not OSI-approved open source. Third-party dependencies retain
their own rights and licenses; nothing here grants rights to their marks or
services.

The source package is a preview with previously verified local MCP protocol
and browser behavior; actual ChatGPT OAuth and native phone acceptance remain
unverified. Self-hosting may require your own infrastructure and AI-host costs.
The license does not grant access to the separate hosted NoriKori service.
The allowlisted package script ships only this edition, including the
contribution workflow, security guidance, and exact smoke-test runbook. See `CONTRIBUTING.md`, `SECURITY.md`, `HOST-SMOKE.md` and
`RELEASE-CHECKLIST.md` before publishing. Never publish the separate private production project, its history,
configurations, health data or backups.

Package the licensed source reproducibly (no Git history or installed packages):
```sh
python -m pytest tests/test_release_package.py -q
python package_release.py /path/to/workout-edition-source.zip
```
The package includes the active LICENSE.md and required NOTICE.md.
