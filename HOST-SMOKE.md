# Host acceptance — required before claiming actual ChatGPT support

This is a licensed standalone source preview, not a deployed hosted app.
The already observed local signed-JWT MCP browser tests are valuable,
but cannot prove actual OAuth exchange or ChatGPT native rendering.

## Preconditions

- An explicitly authorized **separate** identity project and HTTPS resource
  or supported Secure MCP Tunnel; only synthetic users and a newly created
  OAuth client dedicated to this workload. Do not alter or reuse any existing
  production app OAuth client, callback, credentials, existing account or data.
- OAuth 2.1 enabled. A successful public authorization-server discovery
  response from the separate issuer, registered exact HTTPS callback, S256
  PKCE, no wildcard or unrestricted dynamic registration. Auth users created
  administratively with signups off. The provider signs JWTs using ES256 or RS256.
- The dedicated issuer must bind the token to the exact resource URL, client,
  authenticated audience/role, user UUID, expiry/issuance and profile scope.
  Some provider configurations don't emit the required signed resource claim;
  verify with the provider operator and its current token-security docs.
  Do not change the verifier to accept a missing/mismatched claim. Do not
  use generic identity/session tokens or unverified client-supplied headers
  as authority. Never copy tokens/passwords into source or conversations.
- Fresh build from the exact inspected package, private SQLite file and
  parent directory, no unreviewed network forwarding, analytics or
  health records. Review dependencies and operator privacy/security
  before exposing a host connection.

## Diagnose before starting the host

Using only the exact operator-authorized **separate** issuer, inspect
these public discovery URLs (replace the example origin; no secrets):

```sh
curl -fsS 'https://identity.example.test/.well-known/oauth-authorization-server/auth/v1'
curl -fsS 'https://identity.example.test/auth/v1/.well-known/jwks.json'
```

If the discovery endpoint is disabled or unauthorized, finish identity
setup first; public JWKS alone does not establish OAuth readiness.
Use the official [Supabase OAuth guide](https://supabase.com/docs/guides/auth/oauth-server/getting-started)
and [MCP auth guide](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication).
Do not use production to get around staging access errors.

After provisioning, start the server using the README's dedicated settings,
behind the reviewed private transport, without request/access logs. For HTTPS
transport, protected-resource discovery for the exact /mcp URL must name the
new issuer and resource; verify 401 for unauthenticated MCP calls and expected
Host validation. Prefer the supported [Secure MCP Tunnel](https://developers.openai.com/plugins/deploy/connect-chatgpt)
flow where available for private testing; do not open a new tunnel or widen
access without the operator's explicit authorization. A local test or
simulated JWT is not an actual ChatGPT connector.

## Actual host checks (not yet observed)

Following [OpenAI's connector instructions](https://developers.openai.com/plugins/deploy/connect-chatgpt),
create a distinct private test connection named **Workout Edition QA** in
a workspace authorized for custom MCP. Review the actual requested scopes,
copy the callback exactly into the dedicated issuer configuration, and
authenticate two **synthetic** separate accounts in separate sessions.
Do not modify the existing hosted NoriKori connector or its pending review.

Record each row only when witnessed, with a time/build and anonymized
evidence. No screenshot containing passwords, tokens or personal records.

| Check | Expected observation | Actual |
| --- | --- | --- |
| Fresh OAuth callback | Successful code/PKCE exchange through the real host for the dedicated issuer/client/resource; failure remains closed | Pending |
| Tool discovery | Exactly 19 workout-only tools; no nutrition, wearable, coach or production data access | Pending |
| Desktop native widget | Open real Workout Edition library, create a synthetic editable card, start empty workout, add sets | Pending |
| Desktop persistence | Explicit save and reopen same record; stale edit fails | Pending |
| Mobile native widget | Actual supported phone app, not a desktop viewport; begin/finish and verify saved recap | Pending |
| Owner isolation | Synthetic B never sees synthetic A's draft/history even when given its identifier | Pending |
| Clear and replay | Explicitly clear only A's synthetic records; old reviewed card/generation cannot restore them; B unaffected | Pending |
| Consent withdrawal | Disconnect/revoke dedicated host consent and refresh access through provider; confirm behavior against documented short JWT expiry/cache rather than claim instant revocation | Pending |

Keep the results scoped to the actual host/device and candidate commit.
An approved source license and reachable repository do not establish
host support, uptime, store approval or limits of a user's hosting plan.
