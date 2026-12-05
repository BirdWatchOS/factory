# 13 · Provider accounts and key storage

How users connect their own Claude, Codex, Pi and Antigravity accounts, where
we keep the keys, and what happens when a key stops working.

## Decided by the user

- Each user signs in with **their own** provider account or API key.
- The key is stored by us and brought into the session's sandbox so the
  harness runs on that account.
- **A user can add several accounts** (for example two Anthropic keys, or a
  personal and a work ChatGPT login).
- **If a key becomes invalid, we ask the user to sign in again.**
- We look for a proper secure store (Vercel, AWS, or similar).
- **Where the provider supports it, the user adds an account (signs in).
  Otherwise the user adds an API key.** ([D15](./decisions.md), 2026-12-05)

Everything else here is **Proposed**. Prices and limits were read from vendor
pages on 2026-12-05; see [references](./references.md).

## What we looked at

| Option | Fits per-user keys? | Cost at 5,000 users × 3 accounts = 15,000 secrets | Notes |
| --- | --- | --- | --- |
| **Vercel environment variables** (incl. "sensitive") | **No** | — | Per project, set at deploy time. No per-user scope, no encrypt/decrypt API. Vercel has no per-end-user secret store. Good only for *our* platform secrets. |
| **AWS Secrets Manager**, one secret per account | Works, but poor fit | ≈ $6,000 / month ($0.40 per secret per month) + $0.05 per 10,000 calls | Write quota: 50 writes/s shared, and AWS advises at most one write per secret every 10 minutes. OAuth refresh tokens rotate often, so that hurts. 100 versions max per secret. Fine for a handful of platform secrets. |
| **AWS KMS + envelope encryption in Postgres** | **Yes** | ≈ $1 / month for one key + $0.03 per 10,000 requests (20,000 requests/month free) | Standard pattern. Ciphertext lives in our own `provider_accounts` table. One KMS key protects every row; each row has its own data key. |
| **Google Cloud KMS + envelope encryption** | Yes | ≈ $0.06 / month (software key) + $0.03 per 10,000 ops | Same pattern; only if we were on GCP. |
| **WorkOS Vault** | Yes (made for it) | Pricing not public on the docs page | Managed envelope encryption with a key per secret, bring-your-own-key on AWS/GCP/Azure KMS. Worth a look if we do not want to run KMS code. |
| **HashiCorp Vault, Infisical, Doppler** | Possible | Self-hosting or per-seat plans | Built mainly for team/infra secrets, not thousands of end-user secrets. More moving parts. |

## Recommendation

**AWS KMS envelope encryption, ciphertext in Postgres, reached from Vercel
with OIDC (no stored AWS keys).**

Why:

- Cheapest by far at our scale, and cost does not grow with the number of
  accounts.
- Keys rotate often (OAuth refresh): a row update in Postgres is free; a
  Secrets Manager write is rate-limited.
- Postgres is already our system of record (Decided). Accounts, their status,
  and which session uses which account sit next to each other and can be
  joined.
- The master key never leaves KMS. A database leak alone gives only
  ciphertext.
- Vercel Functions can assume an AWS IAM role with **OIDC federation**, so no
  long-lived AWS secret is stored anywhere.

**Open:** WorkOS Vault as a managed alternative if we would rather not own the
crypto code. Same shape, different provider.

### How envelope encryption works here

```mermaid
sequenceDiagram
  participant F as Vercel Function (step)
  participant K as AWS KMS
  participant P as Postgres
  Note over F: Saving a key
  F->>K: GenerateDataKey(KeyId, AES_256, context {accountId, userId})
  K-->>F: plaintext data key + encrypted data key
  F->>F: AES-256-GCM encrypt the secret with the plaintext data key, wipe it
  F->>P: store ciphertext, iv, tag, encrypted data key, context
  Note over F: Using a key (activation start)
  F->>P: read the row
  F->>K: Decrypt(encrypted data key, same context)
  K-->>F: plaintext data key
  F->>F: decrypt the secret, use it at once, wipe it
```

- **Encryption context** `{ accountId, userId }` binds each ciphertext to
  its row. A ciphertext copied to another row will not decrypt. (KMS requires
  the same context on decrypt; it is logged in CloudTrail, so it holds ids, not
  secrets.)
- **Calls per activation:** one `Decrypt`. 10,000 activations cost about
  $0.03.
- **Access from Vercel:** IAM OIDC provider `https://oidc.vercel.com/<team>`;
  role trust limited to our project and the `production` environment; the
  role may only call `kms:GenerateDataKey` and `kms:Decrypt` on one key. In
  code: `awsCredentialsProvider({ roleArn: process.env.AWS_ROLE_ARN })` from
  `@vercel/oidc-aws-credentials-provider`. Set `AWS_REGION` explicitly (Vercel
  sets it to the Function's region, which can change on failover).
- **Key rotation:** turn on KMS automatic rotation. Old data keys still
  decrypt; new rows use the new key material.
- **Never log** plaintext, data keys, or decrypted values. Steps take a
  `accountId` and return nothing secret (Workflow stores step inputs and
  outputs).

## Data model

Replaces the sketch in [data model](./07-data-model.md#provider-accounts-per-user).

### `provider_accounts`

| Column | Notes |
| --- | --- |
| `id` | |
| `user_id` | Owner. A user has **any number** of rows. |
| `harness` | `claudeCode` · `codex` · `pi` · `antigravity` |
| `provider` | Who issued it: `anthropic`, `openai`, `google`, `ai_gateway`, or a Pi model provider. |
| `kind` | `api_key` · `oauth_token` · `auth_file` |
| `login_method` | `api_key` · `server_oauth` (Codex) · `login_sandbox` (Pi, Antigravity) |
| `active_activation_id` | Lease: the one activation using a materialized login right now (null for API keys and broker logins). |
| `label` | User's name for it: "Work Anthropic", "Personal ChatGPT". |
| `account_hint` | What we can show safely: last 4 characters, or the account email the provider reports. |
| `is_default` | At most one default per user per harness (partial unique index). |
| `status` | `active` · `needs_login` · `revoked` |
| `invalid_reason` | `unauthorized`, `expired`, `refresh_failed`, `quota_exhausted`, `revoked_by_provider` … |
| `ciphertext`, `iv`, `auth_tag`, `encrypted_data_key`, `kms_key_id` | Envelope encryption fields. |
| `last_validated_at`, `last_used_at`, `rotated_at`, `expires_at` | |
| `created_at`, `revoked_at` | |

`account_usage_events` (account_id, activation_id, session_id, at, outcome)
keeps the audit trail: which sandbox used which account, and how it went.

### Choosing an account for a session

1. When creating a session, the user picks one of their accounts for that
   harness. The default is preselected.
2. `sessions.account_id` stores the choice. The session header shows it:
   "Runs on: Work Anthropic (…a1b2)".
3. The owner can switch the session to another of their accounts at any time
   between turns. (Codex keeps the provider id in its rollout files, so a
   switch must stay with the same provider kind.)
4. Shared sessions: see [security](./10-security.md#whose-credential-runs-a-shared-session).

## Connecting an account

![Connecting an account, encrypting it, delivering it to a sandbox, and recovering when it stops working](images/credential-flow.png)
*Figure: account login where the provider allows it, API key otherwise. Both
end up encrypted in Postgres and reach the sandbox in one of three ways.*

### Which harnesses support account login (checked 2026-12-05)

The rule ([D15](./decisions.md)): **if the provider supports account login,
the user signs in with the account; otherwise the user adds an API key.**
"Supports" has to mean two things:

1. The CLI can log in without a browser on the same machine. A device code or
   a pasted code is enough.
2. **The provider's published terms allow the login inside a hosted product
   like ours.**

All four CLIs pass the first test. The second test is what decides.

| Harness | Account login exists | Allowed in Hatchery? | How we would do it | API-key fallback (brokered) |
| --- | --- | --- | --- | --- |
| **Claude Code** | Yes: Pro, Max, Team, Enterprise via `claude auth login`, or a one-year token from `claude setup-token`. | **No, not without Anthropic's approval.** Anthropic does not let third-party developers offer Claude.ai login or route plan credentials, and developers "may not collect, store, or intermediate" Claude.ai tokens. The Agent SDK page says the same "unless previously approved". | Not offered. If Anthropic approves us, revisit. Its terms do allow an end user to sign in to the **unmodified** Claude Code binary on a hosting platform, but that sign-in could not be stored by us, and our runner uses the Agent SDK. | Anthropic Console key → `x-api-key` on `api.anthropic.com`. Bedrock, Vertex and Foundry also work. |
| **Codex** | Yes: ChatGPT sign-in (`codex login`, `--device-auth`), and "Sign in with ChatGPT" for third-party apps (PKCE OAuth). | **Yes (Proposed).** OpenAI's docs describe token sharing for third-party apps and self-hosted VMs. They still call API keys "the recommended default for automation". | **Token broker** (see below and [security](./10-security.md#how-it-reaches-the-sandbox)). The user signs in from our web app. We keep the refresh token encrypted, and the sandbox only gets short-lived access tokens through Codex's `auth.command`. | OpenAI key → `Authorization: Bearer` on `api.openai.com`. |
| **Pi** | Yes, per model provider through `/login` (ChatGPT, Claude, Copilot, xAI, OpenRouter, …). | **Depends on the model provider.** ChatGPT: yes. Claude through Pi: **no** (Anthropic's rule above). Others: check each before enabling. | **Login sandbox** with a pseudo-terminal running `pi` → `/login`, then capture `auth.json`. Materialize it at activation. **One active sandbox per login**, because Pi's refresh tokens rotate. Write the refreshed file back. | Per-provider env key (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, …), brokered per domain. |
| **Antigravity** | Yes: Google account (personal or business). | **Yes (Proposed), only inside the official CLI.** Its terms allow running the unmodified harness headless and wrapping it with another UI over ACP. They forbid using its OAuth tokens outside the official runtime, and forbid "sharing, pooling, or reselling individual entitlements across multiple users". | **Login sandbox**: `agy acp --login` with file storage forced, user pastes the code, we capture `acp_token.json`. At activation we put it back into the CLI's own `GEMINI_HOME`. No token broker and no firewall injection, since both would use the token outside the official runtime. **One active sandbox per login.** | Gemini API key. It needs `"modelProvider": "gemini"` in the CLI settings plus `GEMINI_API_KEY`; the variable alone does nothing. |

So in practice:

- **Claude Code: API key.** Anthropic does not allow Claude account login in a
  product like ours (unless it approves).
- **Codex: ChatGPT account or API key.**
- **Pi: account where the model provider allows it, API key otherwise.**
- **Antigravity: Google account or Gemini API key.**

Two extra rules come out of the terms:

1. **An account login is personal.** It runs only turns that its owner sends.
   It is never shared with other members of a session, because Antigravity's
   terms (and the intent of Anthropic's) forbid pooling one entitlement across
   users. This narrows [O5](./decisions.md) for account logins. API keys can
   still be shared if the owner allows it.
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

| Kind | Flow |
| --- | --- |
| **API key** | User pastes it → we run one **passive** check (for example, list models; never a full agent session) → encrypt → `active`. |
| **Account login, server-side (Codex)** | User clicks "Sign in with ChatGPT" → our API starts a PKCE OAuth flow → the user approves on OpenAI's site and pastes back the redirect URL if it does not return on its own → our API stores the refresh token, encrypted → `active`. No sandbox is needed. |
| **Account login, login sandbox (Pi, Antigravity)** | User clicks "Sign in with …" → we start a short **login sandbox** from the golden snapshot → the runner runs the CLI's own login (a pseudo-terminal for Pi, `agy acp --login` for Antigravity) → we show the link and the code box → the user approves on the provider's site → the runner returns the auth file → we encrypt it → the login sandbox is destroyed. |

**Spike S7** confirms each of these flows before we build them
([roadmap](./12-roadmap.md)).

### One login, many sandboxes

Account logins carry refresh tokens, and refresh tokens rotate. If two
sandboxes refresh the same login at once, one can invalidate the other.

- **Codex (token broker):** only our API refreshes, under a lock per account.
  Any number of sandboxes can share the login. Each holds a short-lived
  access token, never the refresh token.
- **Pi and Antigravity (materialized file):** a lease column on
  `provider_accounts` (`active_activation_id`) allows **one active sandbox
  per login**. A second session that wants the same login waits, or the user
  picks another account. When an activation stops, the runner reads the auth
  file back. If it changed, we re-encrypt it and store it (`rotated_at`).
  This write-back is separate from session bundles, which never hold auth
  files.

## When a key stops working

```mermaid
stateDiagram-v2
  [*] --> active: connected and checked
  active --> needs_login: provider says 401/403,<br/>refresh failed, or expired
  needs_login --> active: user signs in again / pastes a new key
  active --> revoked: user removes it
  needs_login --> revoked: user removes it
  revoked --> [*]
```

How we notice:

1. **During a turn.** The adapter classifies harness errors. An auth failure
   (HTTP 401/403 from the provider, "invalid API key", "refresh token
   revoked") ends the turn with error class `auth_invalid`, not a generic
   failure. (T3 Code does the same for quota errors with `usage_limit`.)
2. **At activation start.** Before creating the sandbox, the step checks the
   account's status. A `needs_login` account stops the activation early, with
   no sandbox cost.
3. **On refresh.** For token-broker logins (Codex auth command, see
   [security](./10-security.md#how-it-reaches-the-sandbox)), our API refreshes
   the token; a failed refresh marks the account `needs_login` at once.
4. **Daily passive check** for accounts used in the last 30 days, so users
   hear about an expired key before they need it.

What the user sees:

- The account turns `needs_login` in Settings → Providers, with the reason.
- Every session using it shows a banner: "Your *Work Anthropic* account needs
  you to sign in again." with **Sign in again** and **Use another account**.
- The interrupted turn is kept as `failed (auth_invalid)` with a **Retry**
  button that works once the account is fixed or switched.
- An in-app notification (email later) to the account owner. In a shared
  session, other members see "Waiting for Toan to reconnect their account".

Quota is not auth: `quota_exhausted` / `usage_limit` keeps the account
`active`, shows the reset time if the provider gives one, and offers "Use
another account".

## Platform secrets (ours, not users')

Our own secrets (database URL, KMS role ARN, GitHub App private key, Blob
token, webhook signing secrets) live in **Vercel sensitive environment
variables**: write-only after saving, readable only by the deployment.
Vercel disclosed unauthorized access to internal systems on 2026-04-19;
reports say values marked sensitive were not read. So: mark every platform
secret sensitive, keep the list short, and keep a rotation runbook.
