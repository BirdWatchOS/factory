# 13 · Provider credentials and key storage

How members add provider credentials for Claude Code, Codex, Pi and
Antigravity, where we keep the secrets, and what happens when one stops
working. Terms: [provider credentials](./02-glossary.md#provider-credentials).

## Decided by the user

- Each user uses **their own** provider account logins or API keys. We store them
  securely, and the harness in the session's sandbox runs on them (D12).
- **A member can add several provider credentials** (D13, D28), for example
  two Anthropic keys, or a personal and a work ChatGPT login.
- **If a credential stops working, we ask for a fresh sign-in or a new API
  key** (D13).
- **Where the provider supports it, the user adds an account login.
  Otherwise the user adds an API key** ([D15](./decisions.md), 2026-12-05).

Implementation details here are **Proposed** unless marked **Decided** or
**Open**. The key store is **Open (O6), leaning AWS KMS**. Prices and limits
were read from vendor pages on 2026-12-05; see [references](./references.md).

## What we looked at

| Option                                                      | Fits per-user keys? | Cost at 5,000 users × 3 credentials = 15,000 secrets                              | Notes                                                                                                                                                                                                                  |
| ----------------------------------------------------------- | ------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Vercel environment variables** (incl. "sensitive")        | **No**              | —                                                                                 | Per project, set at deploy time. No per-user scope, no encrypt/decrypt API. Vercel has no per-end-user secret store. Good only for _our_ platform secrets.                                                             |
| **AWS Secrets Manager**, one secret per provider credential | Works, but poor fit | ≈ $6,000 / month ($0.40 per secret per month) + $0.05 per 10,000 calls            | Write quota: 50 writes/s shared, and AWS advises at most one write per secret every 10 minutes. OAuth refresh tokens rotate often, so that hurts. 100 versions max per secret. Fine for a handful of platform secrets. |
| **AWS KMS + envelope encryption in Postgres**               | **Yes**             | ≈ $1 / month for one key + $0.03 per 10,000 requests (20,000 requests/month free) | Standard pattern. Ciphertext lives in our own `provider_credentials` table. One KMS key protects every row; each row has its own data key.                                                                             |
| **Google Cloud KMS + envelope encryption**                  | Yes                 | ≈ $0.06 / month (software key) + $0.03 per 10,000 ops                             | Same pattern; only if we were on GCP.                                                                                                                                                                                  |
| **WorkOS Vault**                                            | Yes (made for it)   | Pricing not public on the docs page                                               | Managed envelope encryption with a key per secret, bring-your-own-key on AWS/GCP/Azure KMS. Worth a look if we do not want to run KMS code.                                                                            |
| **HashiCorp Vault, Infisical, Doppler**                     | Possible            | Self-hosting or per-seat plans                                                    | Built mainly for team/infra secrets, not thousands of end-user secrets. More moving parts.                                                                                                                             |

## Recommendation

**Proposed (P13): envelope encryption, ciphertext in Postgres, reached from
Vercel with OIDC. Open (O6), leaning AWS KMS:** the sketch below uses AWS KMS
with no stored AWS keys.

Why:

- Cheapest by far at our scale, and cost does not grow with the number of
  provider credentials.
- Keys rotate often (OAuth refresh): a row update in Postgres is free; a
  Secrets Manager write is rate-limited.
- Postgres is already our system of record (Decided, D10). Provider
  credentials, their status, and which session uses which credential sit
  next to each other and can be joined.
- The master key never leaves KMS. A database leak alone gives only
  ciphertext.
- Vercel Functions can assume an AWS IAM role with **OIDC federation**, so no
  long-lived AWS secret is stored anywhere.

**Open (O6):** WorkOS Vault as a managed alternative if we would rather not
own the crypto code; GCP KMS is another option. Same shape, different key store.

**Proposed (P13), Open (O6):** implementation candidates are
`@aws-sdk/client-kms` for direct KMS calls or `@aws-crypto/client-node` for
an encryption library. Neither is installed; selection is still open.

### How envelope encryption works here

**Proposed (P13); Open (O6):** AWS KMS is the leaning store used in this sketch.

```mermaid
sequenceDiagram
  participant F as Vercel Function (step)
  participant K as AWS KMS
  participant P as Postgres
  Note over F: Saving a key
  F->>K: GenerateDataKey(KeyId, AES_256, context {credentialId, userId})
  K-->>F: plaintext data key + encrypted data key
  F->>F: AES-256-GCM encrypt the secret with the plaintext data key, wipe it
  F->>P: store ciphertext, iv, tag, encrypted data key, context
  Note over F: Using a key (activation start)
  F->>P: read the row
  F->>K: Decrypt(encrypted data key, same context)
  K-->>F: plaintext data key
  F->>F: decrypt the secret, use it at once, wipe it
```

- **Encryption context** `{ credentialId, userId }` binds each ciphertext to
  its row. A ciphertext copied to another row will not decrypt. (KMS requires
  the same context on decrypt; it is logged in CloudTrail, so it holds ids, not
  secrets.)
- **Calls per activation:** one `Decrypt`. 10,000 activations cost about
  $0.03.
- **Access from Vercel:** IAM OIDC identity provider `https://oidc.vercel.com/<team>`;
  role trust limited to our project and the `production` environment; the
  role may only call `kms:GenerateDataKey` and `kms:Decrypt` on one key. In
  code: `awsCredentialsProvider({ roleArn: process.env.AWS_ROLE_ARN })` from
  `@vercel/oidc-aws-credentials-provider`. Set `AWS_REGION` explicitly (Vercel
  sets it to the Function's region, which can change on failover).
- **Key rotation:** turn on KMS automatic rotation. Old data keys still
  decrypt; new rows use the new key material.
- **Never log** plaintext, data keys, or decrypted values. Steps take a
  `credentialId` and return nothing secret (Workflow stores step inputs and
  outputs).

## Data model

Expands the sketch in [data model](./07-data-model.md#provider-credentials-per-user).

### `provider_credentials`

| Column                                                             | Notes                                                                                                      |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `id`                                                               |                                                                                                            |
| `user_id`                                                          | Credential owner (`users.id`). A user has **any number** of rows.                                          |
| `harness`                                                          | `claudeCode` · `codex` · `pi` · `antigravity`                                                              |
| `provider`                                                         | Who issued it: `anthropic`, `openai`, `google`, `ai_gateway`, or a Pi model provider.                      |
| `kind`                                                             | `api_key` · `oauth_token` · `auth_file`                                                                    |
| `login_method`                                                     | `api_key` · `server_oauth` (Codex) · `login_sandbox` (Pi, Antigravity)                                     |
| `active_activation_id`                                             | Login lease: the one activation using a copied login file right now (null for API keys and broker logins). |
| `label`                                                            | User's name for it: "Work Anthropic", "Personal ChatGPT".                                                  |
| `credential_hint`                                                  | What we can show safely: last 4 characters, or the account email the provider reports.                     |
| `is_default`                                                       | At most one default per user per harness (partial unique index).                                           |
| `status`                                                           | `active` · `invalid` · `revoked`                                                                           |
| `invalid_reason`                                                   | `unauthorized`, `expired`, `refresh_failed`, `revoked_by_provider` …                                       |
| `ciphertext`, `iv`, `auth_tag`, `encrypted_data_key`, `kms_key_id` | Envelope encryption fields.                                                                                |
| `last_validated_at`, `last_used_at`, `rotated_at`, `expires_at`    |                                                                                                            |
| `created_at`, `revoked_at`                                         |                                                                                                            |

`credential_usage_events` (credential_id, activation_id, session_id, at, outcome)
keeps the audit trail: which sandbox used which credential, and how it went.

### Choosing a credential for a session

1. **Proposed:** when creating a session, the member picks one of their
   provider credentials for that harness. The default is preselected.
2. **Proposed:** `sessions.credential_id` stores the choice. The session
   header shows it: "Runs on: Work Anthropic (…a1b2)".
3. **Decided (D29):** only a session owner may switch to an `active` provider
   credential they own for this harness. The API holds the session-row lock
   and rejects the switch with `409` if any turn is `queued`, `starting`,
   `running` or `waiting_for_input`. Only the switch command changes
   `sessions.credential_id`. For Codex, the target must keep the same
   Codex model-provider id, which Codex writes into its rollout files;
   risk test R7 checks API key versus broker login.
   Each activation keeps its starting `session_activations.credential_id`.
   If a sandbox is up, the switch stops it as with
   `POST /api/sessions/:id/stop`. The next turn starts a new activation.
4. Shared sessions: see [security](./10-security.md#whose-credential-runs-a-shared-session).

## Connecting a credential

![Connecting a provider credential, encrypting its secret, using it in a sandbox, and recovering when it stops working](images/credential-flow.png)
_Figure: account login where the provider allows it, API key otherwise. The
secret is encrypted in Postgres. API keys stay in the firewall, Codex gets
short-lived tokens from our broker, and Pi and Antigravity use a copied login
file (Proposed)._

### Which harnesses support account login (checked 2026-12-05)

The rule ([D15](./decisions.md)): **if the provider supports account login,
the user signs in with the account; otherwise the user adds an API key.**
"Supports" has to mean two things:

1. The CLI can log in without a browser on the same machine. A device code or
   a pasted code is enough.
2. **The provider's published terms allow the login inside a hosted product
   like ours.**

All four CLIs pass the first test. The second test is what decides.

**Pi version caveat:** the auth details here were checked on 0.83.0;
re-check on 1.8.0 (unverified). The repo now pins 1.8.0 in
[`infra/harness-snapshot/versions.json`](../../infra/harness-snapshot/versions.json)
(checked 2026-12-06). This caveat covers the login flow, auth file and refresh
behavior below; it does not change the Proposed design.

| Harness         | Account login exists                                                                                                 | Allowed in Hatchery?                                                                                                                                                                                                                                                                                                | How we would do it                                                                                                                                                                                                                                                                                                                            | API-key fallback (injected)                                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **Claude Code** | Yes: Pro, Max, Team, Enterprise via `claude auth login`, or a one-year token from `claude setup-token`.              | **No, not without Anthropic's approval (Decided, D15; Open, O12).** Anthropic does not let third-party developers offer Claude.ai login or route plan credentials, and developers "may not collect, store, or intermediate" Claude.ai tokens. The Agent SDK page says the same "unless previously approved".        | Not offered. If Anthropic approves us, revisit. Its terms do allow an end user to sign in to the **unmodified** Claude Code binary on a hosting platform, but that sign-in could not be stored by us, and our runner uses the Agent SDK.                                                                                                      | Anthropic Console key → `x-api-key` on `api.anthropic.com`. Bedrock, Vertex and Foundry also work.                               |
| **Codex**       | Yes: ChatGPT sign-in (`codex login`, `--device-auth`), and "Sign in with ChatGPT" for third-party apps (PKCE OAuth). | **Yes (Decided, D15; client-ID question Open, O13).** OpenAI's docs describe token sharing for third-party apps and self-hosted VMs. They still call API keys "the recommended default for automation".                                                                                                             | **Token broker** (see below and [security](./10-security.md#how-the-harness-uses-a-provider-credential)). The user signs in from our web app. We keep the refresh token encrypted, and the sandbox only gets short-lived access tokens through Codex's `auth.command` or the app-server login `chatgptAuthTokens` (R7 decides).               | OpenAI key → `Authorization: Bearer` on `api.openai.com`.                                                                        |
| **Pi**          | Yes, per model provider through `/login` (ChatGPT, Claude, Copilot, xAI, OpenRouter, …).                             | **Depends on the model provider (Decided, D15).** ChatGPT: yes. Claude through Pi: **no** (Anthropic's rule above). Others: check each before enabling.                                                                                                                                                             | **Login sandbox** with a pseudo-terminal running `pi` → `/login`, then capture `auth.json`. Copy the login file at activation. **One activation at a time per login**, because Pi's refresh tokens rotate. Write the refreshed file back.                                                                                                     | Per-provider env key (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, …), injected per domain.                          |
| **Antigravity** | Yes: Google account (personal or business).                                                                          | **Yes (Decided, D15), only inside the official CLI.** Its terms allow running the unmodified harness headless and wrapping it with another UI over ACP. They forbid using its OAuth tokens outside the official runtime, and forbid "sharing, pooling, or reselling individual entitlements across multiple users". | **Login sandbox**: `agy acp --login` with file storage forced, user pastes the code, we capture `acp_token.json`. At activation we copy the login file back into the CLI's own `GEMINI_HOME`. No token broker and no firewall injection, since both would use the token outside the official runtime. **One activation at a time per login.** | Gemini API key. It needs `"modelProvider": "gemini"` in the CLI settings plus `GEMINI_API_KEY`; the variable alone does nothing. |

Decided (D15), in practice:

- **Claude Code: API key.** Anthropic does not allow Claude account login in a
  product like ours (unless it approves). The Agent SDK choice (D56) does not
  change this policy.
- **Codex: ChatGPT account or API key.**
- **Pi: account where the model provider allows it, API key otherwise.**
- **Antigravity: Google account or Gemini API key.**

Two extra rules come out of the terms:

1. **An account login is personal.** It runs only turns that its credential
   owner sends.
   It is never shared with other members of a session, because Antigravity's
   terms (and the intent of Anthropic's) forbid pooling one entitlement across
   users. This narrows [O5](./decisions.md) for account logins. API keys can
   still be shared if the credential owner allows it.
2. **Policies change.** Recheck each provider's terms before shipping account
   login, and when a provider updates them. The table lives here so there is
   one place to update.

Sources: Claude Code [legal and compliance](https://code.claude.com/docs/en/legal-and-compliance),
[Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview),
[authentication](https://code.claude.com/docs/en/authentication);
Codex [auth](https://learn.chatgpt.com/docs/auth),
[Sign in with ChatGPT](https://developers.openai.com/siwc);
[Pi providers](https://unpkg.com/@earendil-works/pi-coding-agent@0.83.0/docs/providers.md);
[Antigravity terms](https://antigravity.google/terms). All read on 2026-12-05.

### Connect flows

| Kind                                               | Flow                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **API key**                                        | User pastes it → we run one **passive** check (for example, list models; never a full agent session) → encrypt → `active`.                                                                                                                                                                                                                                              |
| **Account login, server-side (Codex)**             | User clicks "Sign in with ChatGPT" → our API starts a PKCE OAuth flow → the user approves on OpenAI's site and pastes back the redirect URL if it does not return on its own → our API stores the refresh token, encrypted → `active`. No sandbox is needed.                                                                                                            |
| **Account login, login sandbox (Pi, Antigravity)** | User clicks "Sign in with …" → we start a short **login sandbox** from the harness snapshot → the runner runs the harness's own login (a pseudo-terminal for Pi, `agy acp --login` for Antigravity) → we show the link and the code box → the user approves on the provider's site → the runner returns the auth file → we encrypt it → the login sandbox is destroyed. |

**Risk test R7** confirms each of these flows before we build them
([roadmap](./12-roadmap.md)).

### Codex token broker

**Proposed; choose in R7:** compare `auth.command` with the app-server login
type `chatgptAuthTokens` (`account/login/start`). In Codex 0.174.0 it is part
of the stable generated types (read 2026-12-06): the client passes an access
token and account id, and Codex asks for a new token with the server request
`account/chatgptAuthTokens/refresh`, which the runner would answer from our
broker. With it, the runner holds a short-lived access token in memory. Never
log it or put it in an event. The refresh token stays in our API's encrypted
store in either design.

**Proposed:** `oauth4webapi` is a candidate for PKCE sign-in and refresh;
it is not installed. Read T3 Code's
`apps/server/src/provider/CodexManagedTokenBroker.ts` and link it from our broker
as `// After t3code@cba2f06 apps/server/src/provider/CodexManagedTokenBroker.ts`
(D59); never vendor it.

### One login, many sandboxes

Account logins carry refresh tokens, and refresh tokens rotate. If two
sandboxes refresh the same login at once, one can invalidate the other.

- **Codex (token broker):** only our API refreshes, under a lock per provider
  credential.
  Any number of sandboxes can share the login. Each holds a short-lived
  access token, never the refresh token.
- **Pi and Antigravity (copied login file):** a login lease on
  `provider_credentials` (`active_activation_id`) allows **one activation at a
  time per login**. A second session that wants the same login waits, or the user
  picks another provider credential. When an activation stops, the runner
  reads the auth file back. If it changed, we re-encrypt it and store it (`rotated_at`).
  This write-back is separate from session bundles, which never hold auth
  files.

## When a credential stops working

```mermaid
stateDiagram-v2
  [*] --> active: connected and checked
  active --> invalid: provider says 401/403,<br/>refresh failed, or expired
  invalid --> active: user signs in again / pastes a new key
  active --> revoked: user removes it
  invalid --> revoked: user removes it
  revoked --> [*]
```

How we notice:

1. **During a turn.** The harness adapter classifies harness errors. An auth failure
   (HTTP 401/403 from the provider, "invalid API key", "refresh token
   revoked") ends the turn with outcome `failed` and error class
   `auth_invalid`, not a generic failure. (T3 Code does the same for quota
   errors with `usage_limit`.) An auth error invalidates the credential and
   stops the activation under the [harness failure rules](./05-harness-adapters.md#the-runner) (Decided, D24).
2. **After the lease is won, before sandbox creation.** `provisionSandbox`
   checks the credential's status under the
   [activation lifecycle](./06-orchestration.md#steps-and-waits) (Decided, D23).
   The session goes to `failed` with the reason; it never returns to `new`
   (D30).
3. **On refresh.** For token-broker logins (Codex; R7 chooses the delivery path, see
   [security](./10-security.md#how-the-harness-uses-a-provider-credential)), our API refreshes
   the token; a failed refresh marks the credential `invalid` with an
   `invalid_reason` at once.
4. **Daily passive check** for provider credentials used in the last 30 days,
   so users hear about an expired key before they need it.

What the user sees:

- The provider credential turns `invalid` in Settings → Providers, with its
  `invalid_reason`. Account logins ask for a fresh sign-in; API keys ask for
  a new key (Decided, D13).
- Every session using it shows a banner: "Your _Work Anthropic_ credential
  stopped working." **Sign in again** (account login) or **Enter a new key**
  is shown to the credential owner. **Use another credential** is shown to
  session owners, listing only active credentials they own for this harness.
  Availability follows the [switching rules](#choosing-a-credential-for-a-session)
  (Decided, D29).
- The failed turn stays `failed (auth_invalid)`; once the credential is fixed
  or switched, **Retry** follows the [retry rules](./06-orchestration.md#lost-turns)
  and [access rules](./10-security.md#user-sign-in-and-access) (Decided, D22, D27).
- An in-app notification (email later) goes to the credential owner. In a
  shared session, other members see "Waiting for Toan to reconnect their
  credential".

Quota is not auth: `quota_exhausted` / `usage_limit` keeps the credential
`active`, shows the reset time if the provider gives one, and offers session
owners "Use another credential" under the [switching rules](#choosing-a-credential-for-a-session) (D29).

## Platform secrets (ours, not users')

Our own secrets (database URL, KMS role ARN, GitHub App private key, Blob
token, webhook signing secrets) live in **Vercel sensitive environment
variables**: write-only after saving, readable only by the deployment.
Vercel disclosed unauthorized access to internal systems on 2026-04-19;
reports say values marked sensitive were not read. So: mark every platform
secret sensitive, keep the list short, and keep a rotation runbook.
