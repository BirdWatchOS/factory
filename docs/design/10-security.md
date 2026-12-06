# 10 · Security and secrets

Design details are **Proposed** unless marked **Decided** or **Open**.

## What we protect, and from whom

| Asset                               | Threat                                                                                              |
| ----------------------------------- | --------------------------------------------------------------------------------------------------- |
| Users' provider credentials         | Leak from our database; read by an agent and sent out (prompt injection); used by the wrong person. |
| Source code and session transcripts | Read by someone outside the session; left in storage after deletion.                                |
| Repo write access (GitHub)          | An agent pushing where it should not.                                                               |
| Our control plane                   | A sandbox forging events for another session; anyone resuming a workflow hook.                      |

**Our stance on the agent:** the harness runs code from the internet and reads
untrusted text (issues, web pages, dependencies). Treat everything inside the
sandbox as able to read any file there and make any network call it is
allowed to make. The sandbox (a Firecracker microVM, one per session) is the
wall. What matters is what we put inside it.

**Decided (D32):** offer only permission modes enforced before each tool call
by the harness's own policy (`native`), or a fixed per-mode policy at its
own per-call gate (`harness-policy`). The latter is an extension hook
inside the harness or the adapter's answer to a harness permission request.
The gate fails closed: no answer means no tool call. The UI shows which kind
("<harness>'s own mode" or "Hatchery's harness policy", D48) and reports the effective mode or rejects the choice. Never offer a mode
without a per-call gate, or auto-answer outside its declared policy. Neither
kind is an OS boundary; the sandbox is.

**Proposed (P50, enforcing D32):** cloned repo settings must not widen the
selected permission mode. Claude Code runs with restrictive `managedSettings`
(`allowManagedPermissionRulesOnly`, `allowManagedHooksOnly`) and
`settingSources: []`. Omitting `settingSources` loads every settings file
(Agent SDK `sdk.d.ts` 0.3.337, read 2026-12-06), so a repo's allow rules or an
allowing hook could bypass `canUseTool`. `[]` also drops the repo's CLAUDE.md,
which loads only with `'project'`. **Open (O26):** whether to load it with
`['project']` once a risk test proves the managed locks hold.

**Proposed, to enforce D32:** Antigravity's harness home starts with no allow rules,
because existing rules can skip permission prompts (from the 2026-12-06
harness review; re-check in R7). Equivalent controls for Codex project config, Pi project-local
extensions and Antigravity workspace settings are **unverified**; check them
in the harness risk tests before offering permission modes.

## User sign-in and access

**Decided (D27):** use the [people and access terms](./02-glossary.md#people-and-access)
and always qualify “owner”: session owner, organization owner or credential
owner.

- **Sign-in:** **Better Auth** (Decided, D19), running in `apps/server`
  (Proposed), with GitHub as the sign-in provider (Proposed, P20). The web
  app uses Better Auth's client; see [web app](./09-webapp.md#how-we-use-start-proposed).
- **Organizations:** one organization in phase 1 (Decided, D26). Proposed:
  Better Auth's organization plugin, created by us
  (`allowUserToCreateOrganization: false`, teams off). Its organization and
  member models map to `organizations` and `organization_members` through
  `schema.modelName`, with roles `owner`, `admin` and `member`, and its
  `invitations` table. Auth tables map to `users`, `auth_sessions` and
  `auth_accounts`.
- **Access check on every request (Decided, D27):** reading a session needs
  any session role (`owner`, `editor` or `viewer`, in `session_members`).
  Organization membership alone gives
  no access, and organization roles never override session roles. Sending,
  answering, interrupting, retrying and continuing without saving need
  `editor` or `owner`. Default sharing writes `session_members` rows too,
  so the check stays one join. Removing someone from the organization
  deletes their session roles; past messages keep their author. Project
  lists check `organization_members` (Proposed).
- **Browser boundary (Decided, D21):** the browser uses the API under the
  [web app boundary](./09-webapp.md#decided).
- **Collaboration:** every message, approval and answer records who did it
  (`author_id`, `answered_by`). **(Decided, D11, D27.)**

## Provider credentials, per user

**Decided (D12):** people use their own provider account logins or API keys. We
store them securely, and the harness in the session's sandbox runs on them.

**Decided (D15):** where the provider supports account login, users sign in
with the account; otherwise they add an API key.
Which providers allow which is in
[provider credentials](./13-provider-credentials.md#which-harnesses-support-account-login-checked-2026-12-05).

### What a credential can be

| Kind            | Examples                                                                   | How the harness uses it                                                     |
| --------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **API key**     | Anthropic, OpenAI, Google (Gemini), keys for Pi's model providers          | A header on each model request.                                             |
| **OAuth token** | Codex ChatGPT login held by our token broker (refresh token stays with us) | The sandbox gets a short-lived access token through Codex's `auth.command`. |
| **Auth file**   | Antigravity (`acp_token.json`), Pi provider logins (`auth.json`)           | The harness reads the file and refreshes tokens itself.                     |

Claude account logins (`CLAUDE_CODE_OAUTH_TOKEN`, `.credentials.json`) are
**not** stored: Anthropic's terms do not allow it in a product like ours
without its approval.

### How a member connects a provider credential

1. **Paste an API key** in Settings → Providers. We test it with one cheap,
   passive call (never a full harness run; T3 Code's rule: health checks
   stay passive), then encrypt and store it.
2. **Sign in with the provider** (account login, where allowed). Codex: our
   API runs the ChatGPT OAuth flow itself and keeps the refresh token. Pi and
   Antigravity: we start a short-lived **login sandbox** from the harness
   snapshot, where the runner runs the harness's own login command. We show the
   user the link and a box for the code, then capture the auth file, encrypt
   it, and destroy the login sandbox.
   **(Proposed; risk test R7 checks each flow.)**

T3 Code has the same flows for local use (`apps/server/src/provider/ProviderAuthService.ts`,
`CodexChatGptAuth.ts`, `antigravityCallback.ts`); read them for the edge cases.

### How credentials are stored

Full design in [provider credentials](./13-provider-credentials.md). In short:

- **Proposed (P13): envelope encryption, ciphertext in Postgres**
  (`provider_credentials`). The cloud KMS is reached from Vercel through
  OIDC federation, so no cloud key is stored. **Open (O6):** which key store;
  the lean is AWS KMS, which the sketches use.
  Vercel has no per-end-user secret store, and AWS Secrets Manager costs
  $0.40 per secret per month and rate-limits writes, which OAuth refresh needs.
- **Credentials are write-only from the browser.** After saving, the UI
  shows the label, a hint (last 4 characters or account email) and the
  status, never the value.
- **Never in the Workflow log.** Steps receive a `credentialId`, decrypt
  inside the step, use the value at once, and return nothing secret.
- **Never in session bundles or events.** Auth files
  are on every harness adapter's deny-list, and we never write a credential value
  into an event. A transcript can still contain a secret the agent read (see
  [data handling](#data-handling)).
- **Proposed (P28):** command receipts exclude secrets under the
  [receipt rules](./08-api-and-streaming.md#commands).
- **Audited.** `credential_usage_events` records each activation that used a
  credential.
- **Several provider credentials per user (Decided, D13); invalid ones prompt
  a fresh sign-in or a new API key.** See
  [when a credential stops working](./13-provider-credentials.md#when-a-credential-stops-working).

### How the harness uses a provider credential

Three ways, by credential kind. API keys become **injected keys** (A,
Proposed, P12). Account logins use a copied login file (B) or the Codex
token broker (C) (Proposed; D15 decides which harnesses allow account
login).

**Decided (D29):** activations keep their starting credential under the
[switching rules](./13-provider-credentials.md#choosing-a-credential-for-a-session).

**Decided (D24):** the harness and copied login files live for the activation
under the [harness lifetime rules](./05-harness-adapters.md#the-runner).

**A. Injected (API keys). The key never enters the sandbox.**

The Vercel Sandbox firewall can add headers to outgoing requests for chosen
domains. These are injected keys (Vercel's "credentials brokering" feature).
The secret stays in the network policy, outside the VM. The harness gets a
placeholder:

```ts
// inside the provisionSandbox step — sketch
const key = await decryptCredentialSecret(activation.credentialId);
await Sandbox.create({
  source: { type: "snapshot", snapshotId: harnessSnapshot.vercelSnapshotId },
  env: { ANTHROPIC_API_KEY: "hatchery-injected" }, // placeholder only
  networkPolicy: {
    allow: {
      "api.anthropic.com": [{ transform: [{ headers: { "x-api-key": key } }] }],
      "*": [], // everything else: allowed, unchanged
    },
  },
  // …
});
```

| Provider API                        | Header the firewall sets  |
| ----------------------------------- | ------------------------- |
| `api.anthropic.com`                 | `x-api-key`               |
| `api.openai.com`                    | `Authorization: Bearer …` |
| `generativelanguage.googleapis.com` | `x-goog-api-key`          |
| Vercel AI Gateway                   | `Authorization: Bearer …` |

The agent can still **use** the key (it is the agent), but cannot **read** it,
so it cannot leak it. **Verify in risk test:** each CLI starts with a placeholder
key and does not reject it locally.

**B. Copied login files (Pi and Antigravity account logins). The secret is inside the sandbox.**

For these logins the harness itself refreshes tokens, so it needs the real file.
Antigravity's terms also require that its token is used only by the official
CLI, so it cannot use injection or a token broker.

1. At activation start, the runner receives the auth file over its
   authenticated channel and copies it into the harness home with mode
   `0600`, following the [harness lifetime rules](./05-harness-adapters.md#the-runner)
   (Decided, D24).
2. The agent **can read it**. A prompt-injected agent could send it out. This
   is the main residual risk of account logins. Tell the user in the UI.
3. Refresh tokens rotate. Before the sandbox stops, the runner reads the auth
   file back; if it changed, we re-encrypt and store the new one
   (`rotated_at`). If two sandboxes use the same login at once, one refresh can
   invalidate the other: allow **one active activation per login** (login lease
   `provider_credentials.active_activation_id`), or use C where the harness allows it.

**C. Token broker (better than B, where the harness allows it).**

T3 Code does this for managed Codex accounts: it configures Codex with an
**auth command** that fetches a fresh access token from the T3 server
(`model_provider="openai_token_sharing"`, `CodexManagedTokenBroker.ts`,
`CodexManagedRuntime.ts`). For Hatchery: the auth command calls our API
(authenticated by an injected header), our API refreshes the token centrally,
and the sandbox only ever holds a short-lived access token, never the refresh
token. Many sandboxes can share one login, because only our API refreshes it,
under a lock per provider credential. **Proposed for Codex.** Pi and
Antigravity have no equivalent auth command, so they use B.

### Whose credential runs a shared session?

**Proposed (P14):** a session runs on **one** provider credential, chosen
when it is created (its creator's by default), shown in the session header:
"Runs on Toan's Anthropic key". Other members' messages use the same API key
only if the credential owner allowed it ("let members of this session use my
key").

**Open (O5):** use the session owner's API key with permission, or each
author's own key.

**Decided (D29):** a session owner can switch credentials under the
[switching rules](./13-provider-credentials.md#choosing-a-credential-for-a-session).

**Fixed by the providers' terms:** an account login (ChatGPT, Google, …)
only runs turns its credential owner sends. It is never shared with other
members. Only API keys can be shared with permission; copied login files
follow the [harness lifetime rules](./05-harness-adapters.md#the-runner) (Decided, D24).

### Terms of service

Checked on 2026-12-05; details and quotes in
[provider credentials](./13-provider-credentials.md#which-harnesses-support-account-login-checked-2026-12-05).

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
  with injection transforms on credential domains.
- Per project, optional: `deny-all` plus an allow-list.
- Hardening (from the Vercel firewall docs): allow-listing matches SNI only;
  pin `Host` in transform rules for credential domains to avoid domain
  fronting.
- Postgres connections ignore transform rules: the sandbox never gets a
  database URL.

## Repo access (GitHub)

- A **GitHub App** installed on our GitHub organization's repos.
  **(Proposed, P15)**
- At activation, a step mints an **installation token** limited to the
  session's repo (1-hour lifetime) and adds it as an injected header for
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

**Alternative considered, not taken (Proposed):** Vercel sandbox OIDC
forwarding (`forwardURL` with `defineSandboxProxy`) would put every runner
call through a TLS-terminating forward: 25 s long-polls, event batches and
bundle tokens. Its long-poll behavior is **unverified**. Keep the
firewall-injected runner token (reviewed 2026-12-06).

## Workflow hooks

- Hook tokens (`ses:<id>:activation`, the **Proposed (P52)** start-hook token,
  `turn:<id>:end`, `turn:<id>:saved`) are never sent to browsers or sandboxes.
  Only our API calls `resumeHook`, after its own checks.

## Data handling

- Harness markdown is untrusted. **Decided (D58):** render it with hardened
  Streamdown. Its defaults are open: in 2.8.1 the `harden` step allows every
  image URL, link, protocol and `data:` image (read 2026-12-06).
  **Proposed settings:** replace that step so images load only from our API
  and Blob origins and `data:` images are blocked; keep the `raw` and
  `sanitize` steps and link safety. A test fixture tries to leak data through
  an image URL. Config: [docs/webapp/libraries.md](../webapp/libraries.md#streamdown-markdown).

- Bundles hold code and transcripts. Transcripts can contain anything the
  agent read, including secrets in files. Store bundles in **private** Blob;
  access only through short-lived signed URLs issued to the runner.
- Deleting a session deletes its bundles, attachments, outputs and events.
- Logs never contain credential values, runner tokens, or bundle URLs.
- Redis holds no content and no secrets: a change signal carries a session
  id and at most a `lastSeq`. Only `apps/server` holds the Upstash credentials;
  sandboxes and browsers never reach Redis.

## Checklist before inviting anyone outside our organization

- [ ] KMS-backed key encryption, with a rotation test.
- [ ] Per-user spend limits or alerts on injected keys.
- [ ] Provider terms rechecked for each account-login kind we enable ([13](./13-provider-credentials.md)).
- [ ] Session roles enforced in every route, and removed with organization
      membership (tests).
- [ ] Network policy hardening (`Host` pinning) on credential domains.
- [ ] Data deletion tested end to end.
