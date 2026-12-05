# 10 · Security and secrets

## What we protect, and from whom

| Asset | Threat |
| --- | --- |
| Users' provider accounts and API keys | Leak from our database; read by an agent and sent out (prompt injection); used by the wrong person. |
| Source code and session transcripts | Read by someone outside the session; left in storage after deletion. |
| Repo write access (GitHub) | An agent pushing where it should not. |
| Our control plane | A sandbox forging events for another session; anyone resuming a workflow hook. |

**Our stance on the agent:** the harness runs code from the internet and reads
untrusted text (issues, web pages, dependencies). Treat everything inside the
sandbox as able to read any file there and make any network call it is
allowed to make. The sandbox (a Firecracker microVM, one per session) is the
wall. What matters is what we put inside it.

## User sign-in and access

- **Sign-in:** **Better Auth** in `apps/server` (Decided, D19), with GitHub as
  the sign-in provider (Proposed, P20). The web app uses Better Auth's client;
  see [web app](./09-webapp.md#how-we-use-start-proposed).
- **Access check on every request:** a user can read a session only if they
  are a `session_members` row or a workspace member with default access.
  Writing (send, approve, interrupt) needs `editor` or `owner`.
- **Collaboration:** every message, approval and answer records who did it
  (`author_id`, `answered_by`). **(Decided: users can collaborate. Proposed:
  the roles.)**

## Provider credentials, per user

**Decided by the user:** people use their own provider account or API key.
The key is stored by us and brought into the session's sandbox so the harness
can run on that account. **Where the provider supports account login, users
sign in with the account; otherwise they add an API key** ([D15](./decisions.md)).
Which providers allow which is in
[provider accounts](./13-provider-accounts.md#which-harnesses-support-account-login-checked-2026-12-05).

### What a credential can be

| Kind | Examples | How the harness uses it |
| --- | --- | --- |
| **API key** | Anthropic, OpenAI, Google (Gemini), keys for Pi's model providers | A header on each model request. |
| **OAuth token** | Codex ChatGPT login held by our token broker (refresh token stays with us) | The sandbox gets a short-lived access token through Codex's `auth.command`. |
| **Auth file** | Antigravity (`acp_token.json`), Pi provider logins (`auth.json`) | The CLI reads the file and refreshes tokens itself. |

Claude account logins (`CLAUDE_CODE_OAUTH_TOKEN`, `.credentials.json`) are
**not** stored: Anthropic's terms do not allow it in a product like ours
without its approval.

### How a user connects one

1. **Paste an API key** in Settings → Providers. We test it with one cheap,
   passive call (never a full agent session; T3 Code's rule: health checks
   stay passive), then encrypt and store it.
2. **Sign in with the provider** (account login, where allowed). Codex: our
   API runs the ChatGPT OAuth flow itself and keeps the refresh token. Pi and
   Antigravity: we start a short **login sandbox** from the golden snapshot,
   run the CLI's own login, show the user the link and a box for the code,
   then capture the auth file, encrypt it, and destroy the login sandbox.
   **(Proposed; spike S7 checks each flow.)**

T3 Code has the same flows for local use (`apps/server/src/provider/ProviderAuthService.ts`,
`CodexChatGptAuth.ts`, `antigravityCallback.ts`); read them for the edge cases.

### How it is stored

Full design in [provider accounts](./13-provider-accounts.md). In short:

- **AWS KMS envelope encryption, ciphertext in Postgres** (`provider_accounts`),
  reached from Vercel through OIDC federation, so no AWS secret is stored.
  Vercel has no per-end-user secret store, and AWS Secrets Manager costs
  $0.40 per secret per month and rate-limits writes, which OAuth refresh needs.
- **Write-only from the browser.** After saving, the UI shows the label,
  a hint (last 4 characters or account email) and the status, never the value.
- **Never in the Workflow log.** Steps receive an `account_id`, decrypt
  inside the step, use the value at once, and return nothing secret.
- **Never in session bundles or events.** Auth files are on every adapter's
  deny-list, and we never write a credential value into an event. A
  transcript can still contain a secret the agent read (see
  [data handling](#data-handling)).
- **Audited.** `account_usage_events` records each activation that used an
  account.
- **Several accounts per user; invalid ones prompt a fresh sign-in.** See
  [when a key stops working](./13-provider-accounts.md#when-a-key-stops-working).

### How it reaches the sandbox

Two ways, best first.

**A. Brokered (API keys). The key never enters the sandbox.**

The Vercel Sandbox firewall can add headers to outgoing requests for chosen
domains ("credentials brokering"). The secret stays in the network policy,
outside the VM. The harness gets a placeholder:

```ts
// inside the provisionSandbox step — sketch
const key = await decryptAccountSecret(session.accountId);
await Sandbox.create({
  source: { type: "snapshot", snapshotId: golden.snapshotId },
  env: { ANTHROPIC_API_KEY: "hatchery-brokered" },     // placeholder only
  networkPolicy: {
    allow: {
      "api.anthropic.com": [{ transform: [{ headers: { "x-api-key": key } }] }],
      "*": [],                                          // everything else: allowed, unchanged
    },
  },
  // …
});
```

| Provider API | Header the firewall sets |
| --- | --- |
| `api.anthropic.com` | `x-api-key` |
| `api.openai.com` | `Authorization: Bearer …` |
| `generativelanguage.googleapis.com` | `x-goog-api-key` |
| Vercel AI Gateway | `Authorization: Bearer …` |

The agent can still **use** the key (it is the agent), but cannot **read** it,
so it cannot leak it. **Verify in spike:** each CLI starts with a placeholder
key and does not reject it locally.

**B. Materialized (auth files: Pi and Antigravity account logins). The secret is inside the sandbox.**

For these logins the CLI itself refreshes tokens, so it needs the real file.
Antigravity's terms also require that its token is used only by the official
CLI, so it cannot be brokered.

1. At activation start, the runner receives the token or file over its
   authenticated channel and writes it into the harness home with mode `0600`.
2. The agent **can read it**. A prompt-injected agent could send it out. This
   is the main residual risk of account logins. Tell the user in the UI.
3. Refresh tokens rotate. Before the sandbox stops, the runner reads the auth
   file back; if it changed, we re-encrypt and store the new one
   (`rotated_at`). If two sandboxes use the same login at once, one refresh can
   invalidate the other: allow **one active activation per login** (lease
   `provider_accounts.active_activation_id`), or use C where the CLI allows it.

**C. Token broker (better than B, where the CLI allows it).**

T3 Code does this for managed Codex accounts: it configures Codex with an
**auth command** that fetches a fresh access token from the T3 server
(`model_provider="openai_token_sharing"`, `CodexManagedTokenBroker.ts`,
`CodexManagedRuntime.ts`). For Hatchery: the auth command calls our API
(authenticated by a brokered header), our API refreshes the token centrally,
and the sandbox only ever holds a short-lived access token, never the refresh
token. Many sandboxes can share one login, because only our API refreshes it,
under a lock per account. **Proposed for Codex.** Pi and Antigravity have no
equivalent auth command, so they use B.

### Whose credential runs a shared session?

A session runs on **one** credential, chosen when it is created (normally its
creator's), shown in the session header: "Runs on Toan's Anthropic key".
Other members' messages run on that same credential only if its owner allowed
it ("let members of this session use my key"). The owner can switch the
session to another credential of theirs. **(Proposed. Open: run each turn on
its author's own credential instead.)** One part is already fixed by the
providers' terms: an **account login** (ChatGPT, Google, …) only runs turns its
owner sends. It is never shared with other members. Only API keys can be shared
with permission. Switching accounts mid-session needs
care: Codex writes the model provider id into its rollout files, so a switch
must keep the same provider kind.

### Terms of service

Checked on 2026-12-05; details and quotes in
[provider accounts](./13-provider-accounts.md#which-harnesses-support-account-login-checked-2026-12-05).

- **Anthropic:** no Claude account login in third-party products without
  approval, and no storing Claude.ai tokens. Claude Code runs on API keys.
- **OpenAI:** ChatGPT token sharing is documented for third-party apps. API
  keys stay the recommended default for automation.
- **Google Antigravity:** the official CLI may run headless and behind another
  UI. Its tokens may not be used outside that CLI, and one person's
  subscription may not be pooled across users.

Recheck these before shipping account login and whenever a provider updates
its terms.

## Network policy

- Default: allow all outgoing traffic (agents need npm, PyPI, GitHub, docs),
  with brokering transforms on credential domains.
- Per project, optional: `deny-all` plus an allow-list.
- Hardening (from the Vercel firewall docs): allow-listing matches SNI only;
  pin `Host` in transform rules for credential domains to avoid domain
  fronting.
- Postgres connections ignore transform rules: the sandbox never gets a
  database URL.

## Repo access (GitHub)

- A **GitHub App** installed on the org's repos. **(Proposed)**
- At activation, a step mints an **installation token** limited to the
  session's repo (1-hour lifetime) and adds it as a brokered header for
  `github.com` and `api.github.com`. Inside the sandbox, git uses a credential
  helper that returns a placeholder.
- Before the token expires, a step updates the network policy with a fresh
  one (`sandbox.update({ networkPolicy })`).
- Agents push only to `hatchery/*` branches. Branch protection on the default
  branch stays on.

## The runner's channel to our API

- At activation, the API issues a **runner token** scoped to one session and
  one generation. It is added by the firewall as a header on requests to our
  API's domain, so it is not stored in the sandbox.
- The API rejects runner calls whose generation is older than the session's
  current lease (fencing).
- Accepted risk: a hijacked agent in that sandbox can also call these runner
  endpoints, so it could write junk into **its own** session's timeline. It
  cannot touch other sessions.

## Workflow hooks

- Hook tokens (`ses:<id>:wake:<generation>`, `turn:<id>:end`) are never sent to browsers or
  sandboxes. Only our API calls `resumeHook`, after its own checks.

## Data handling

- Bundles hold code and transcripts. Transcripts can contain anything the
  agent read, including secrets in files. Store bundles in **private** Blob;
  access only through short-lived signed URLs issued to the runner.
- Deleting a session deletes its bundles, attachments, outputs and events.
- Logs never contain credential values, runner tokens, or bundle URLs.
- Redis holds no content and no secrets: a doorbell carries a session id and
  at most a `seq`. Only `apps/server` holds the Upstash credentials;
  sandboxes and browsers never reach Redis.

## Checklist before inviting anyone outside the team

- [ ] KMS-backed key encryption, with a rotation test.
- [ ] Per-user spend limits or alerts on brokered keys.
- [ ] Provider terms rechecked for each account-login kind we enable ([13](./13-provider-accounts.md)).
- [ ] Session sharing roles enforced in every route (tests).
- [ ] Network policy hardening (`Host` pinning) on credential domains.
- [ ] Data deletion tested end to end.
