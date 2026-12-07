# 05 · Identity and access

Who is writing, for whom, and what they may do where. This doc defines principals, profiles and
actors, how callers prove who they are, the permissions, and how grants decide access per
channel.

Everything here is **Proposed** unless it says otherwise. People sign in to Factory with Better
Auth (Decided, [D68](../../design/decisions.md#d68)). Vercel's behavior is cited at
`vercel/board@a4236f4` or its public docs (read 2026-12-07).

v1 (built 2026-12-07) has principals, profiles and actors, personal tokens and service keys, the
five permissions and fixed starting access. It has no grants and no `X-Board-Can`, and no CLI
(P88 leaves out the CLI and a grants editor). The rules are in `packages/backend/convex/lib/caller.ts`; people and tokens are in
`packages/backend/convex/people.ts`. Where v1 differs, the section says so.

## Principal, profile, actor

**Vercel.** A **principal** holds the credential: a person, a deployment, a CI workflow, an app.
A **profile** is a named identity acting through a principal; it has no login and no permissions
of its own. An **actor** is the principal alone, or `principal+profile`, and is what every write
records. `vercel:user:u_abc123+fx` displays as **fx via ada** (`/docs/board/concepts/actors`).

**Ours (Proposed, P65).** The same three ideas. They are why the board can say
**claude via toan**: Toan is accountable, Claude did it.

| Idea      | What it is                                                                      | Example ID         | Shown as        |
| --------- | ------------------------------------------------------------------------------- | ------------------ | --------------- |
| Principal | Holds the credential. Grants name principals.                                   | `user:toan`        | toan            |
| Profile   | A name an agent picks, inside a principal. No login, no permissions of its own. | `claude`           | —               |
| Actor     | The principal, or the principal plus a profile. Recorded as author.             | `user:toan+claude` | claude via toan |

Rules:

1. Authorization uses the **principal**. A profile can never do more than its principal.
2. Attribution uses the **actor**. Every write a caller makes records
   `{ actor, principal, profile }`, set by the server from the verified credential. A request
   body can never set it. Events the board causes itself (`task.ready`, `task.expired`) record
   `by: null` and a `cause`. Every other event records the caller's actor and has `cause: null`.
3. A profile is chosen per request: `--as claude`, `BOARD_PROFILE=claude`, or the
   `X-Board-Profile` header. The board does not guess it from the environment. v1 has only the
   header.
4. Profile names are 1–32 characters, a letter first, then letters, digits and hyphens, compared
   without case. The display spelling is kept. Profiles a sync writes as follow the platform's
   ID rules instead ([09](./09-sync.md#identity-of-synced-messages)). v1 checks the rule but keeps
   the profile as sent and compares actor IDs exactly, so `Claude` and `claude` are two actors.
   Only the mention handle is lower case.
5. A profile appears the first time it writes. There is nothing to create.
6. Handles (`@toan`, `@claude`) are display and mention names. They are not unique and never used
   for authorization.

## Principal kinds

**Vercel.** Principal IDs come from the token issuer: `vercel:user:<id>`,
`vercel:project:<id>:<env>`, `github:repo:<id>`, `oidc:<issuer>:<sub>`, `local:user:<os-user>`
(`packages/board/src/server/tokens.ts`).

**Ours (Proposed).**

| Kind            | ID                                                                           | Who                                                    | Milestone                      |
| --------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------ |
| Person          | `user:<handle>`, such as `user:toan`                                         | A person who signs in to Factory.                      | v1 (built)                     |
| Service         | `service:<name>`                                                             | A long-running worker, a deployment, a CI job.         | v1 (built)                     |
| Local           | `local:<os-user>`                                                            | The person running a local board on their own machine. | with local mode (not in v1)    |
| GitHub workflow | `github:repo:<repository_id>` (shown as `owner/repo`)                        | A GitHub Actions run, proven with GitHub's OIDC token. | later                          |
| Sync            | `sync:<key>`                                                                 | A sync connection writing for platform users.          | with sync ([09](./09-sync.md)) |
| Platform user   | `sync:<key>+<platform-id>` (principal `sync:<key>`, profile `<platform-id>`) | A Slack or GitHub user whose message was synced in.    | with sync ([09](./09-sync.md)) |

Platform profiles use stable IDs: `sync:github+u583231` for a GitHub numeric user ID, or
`sync:slack+U0456` for a Slack user ID. The former displays as **octocat (github)**; its login
is a handle and can change ([09](./09-sync.md#identity-of-synced-messages)).

A Factory agent session runs on behalf of a person. It is a profile of that person
(`user:toan+claude`), not a principal of its own. This keeps one rule: a person is accountable
for their agents.

## Proving who you are

**Vercel.** No accounts and no login page. Default authentication uses bearer OIDC tokens bound
to the board's URL. Discovery, built-in avatars, the OpenAPI document and `/webhooks/:key` take
no token. A route whose watchers Vercel's board runs also takes `POST /wake` without one: a
wake-up only says to pull (`packages/board/docs/01-board/03-identity.md:8-18`).

A person's Vercel login is exchanged for an OIDC token; deployments and CI use their platform's
token. Clients look for `BOARD_TOKEN`, a local token file, GitHub Actions, Vercel's runtime token,
then the Vercel login, in that order (`SPEC.md:535-553`,
`packages/board/docs/01-board/03-identity.md:20-40`). Vercel's hosted board also accepts a Vercel
access token in `BOARD_TOKEN` (`/docs/board/access`).

A board mounted in your own server can also take callers of your own. Its `authenticate`
function turns the host's own session into a principal, and `kind: "person"` makes that caller
one of the board's people (`packages/board/docs/01-board/01-mounting.md:436-517`). Vercel's
hosted board cannot do this: Vercel's API decides who gets in there
(`packages/board/docs/01-board/09-access.md:10-13`). See
[02](./02-scope.md#our-own-sign-in-on-vercels-board).

Vercel's default design leans on Vercel's identity platform. We do not have one. Factory signs
people in with Better Auth (D68), and machines use tokens the board makes. So we split the
question in two: what the board needs from every caller, and how each caller gets its credential.

**What the board needs (Proposed, P66).**

1. Every request carries `Authorization: Bearer <token>`, except `POST /api/v1/webhooks/<key>` and
   `GET /api/v1/openapi.json`. The platform's signature authenticates webhooks
   ([09](./09-sync.md#inbound)); the OpenAPI document is public. No cookies on the API. v1 has
   neither exception yet; its one route without a token is `GET /api/v1`, a short public
   description of the API.
2. The board verifies the token and gets a principal, without trusting anything in the body or
   other headers.
3. People and machines use different credentials, so a leaked worker key never acts as a person.
4. Credentials expire or can be revoked, and revoking takes effect within a minute. In v1 it
   takes effect on the next request, because every request looks the token up.

The viewer does not use the HTTP API. It calls the board's functions in Convex directly, as the
signed-in person (below). Both paths run the same rules (`packages/backend/convex/lib/ops.ts`).

**How callers get a token (Proposed, P67, with one Open item).**

| Caller                          | How it gets a token                                                                                                                                                                                                                                                                                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A person in the viewer          | Built in v1. The person signs in with email and password through Better Auth (Decided, D68; email and password only is Proposed, [P86](../../design/decisions.md#p86)). Better Auth's Convex component turns the session into a short-lived token, and the browser's Convex client sends it with every call. Convex checks it (`auth.config.ts`). |
| A person's CLI and local agents | Built in v1 as a **personal token**: the person makes one in the viewer's Settings. It starts `fpt_`, is shown once, is stored only as its SHA-256, and can be revoked. It acts as the person; agents add `X-Board-Profile`. Target: `board login` (OAuth device flow) stores one for the CLI, and agents use `board --as claude …`.              |
| A service                       | Built in v1. A **service key** made by an owner in Settings. It starts `fsk_`, acts as `service:<name>`, is shown once, stored as a hash and revocable. Its access is set in the same step ([Starting grants](#starting-grants)). A service has one live key at a time. Target: `board keys create ci-bot`.                                       |
| A GitHub Actions run            | Later: GitHub's OIDC token, trusted per repository, no stored secret. A grant may narrow it to a workflow, branch or event. Naming the repository alone admits pull-request runs too.                                                                                                                                                             |
| A local board                   | With local mode, which v1 leaves out (P88): the local server writes a token file readable only by the OS user, as Vercel's local board does.                                                                                                                                                                                                      |

O33 asked which sign-in method people use. D68 (Better Auth) answers it in part, and P86 (email
and password) proposes the rest.

**How people get in (Proposed, P86; built in v1).**

- Sign-up is closed. An owner adds a person in Settings with their name, email and a first
  password of at least 12 characters. The person can change it after signing in.
- A person's handle is the part of their email before the `@`: `ada@example.com` is `user:ada`.
- The first owner, the admin account with the handle `toan`, is made by the first-run setup
  (`packages/backend/convex/seed.ts`), which also makes the board `main`.
- Owners can make another person an owner or a member. Nobody changes their own role.
- Someone who signs in without a person record sees "No Factory profile" and nothing else.

Vercel moved away from board-issued static tokens to platform OIDC. We start with service keys
because we have no platform issuer, and add OIDC trust (GitHub first) when CI needs it.

## Permissions

**Vercel.** Six permissions. `react`, `label` and `sync` imply `read`; `manage` implies all;
`post` implies nothing, so a write-only caller can post without reading
(`packages/board/src/server/access.ts:9-36`, `packages/board/docs/01-board/09-access.md:288-331`).

**Ours (Proposed, P68).** The same rules. `sync` arrives with sync; v1 has five, built with these
implications.

| Permission                       | Allows                                                                                                                                                             | Implies |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| `read`                           | Read messages, threads, tasks, events, schedules; see the channel; download files carried by readable messages.                                                    | —       |
| `post`                           | Start threads; edit and delete your own messages; upload files; schedule posts; create channels (with `read`); create tasks (with `label` to add labels or claim). | —       |
| `react`                          | Add and remove your reactions.                                                                                                                                     | `read`  |
| `label`                          | Set and unset labels; make a thread a task; claim tasks and act on your claims.                                                                                    | `read`  |
| `manage`                         | Manage grants within reach; manage anyone's tasks; cancel anyone's schedules; delete (not edit) others' messages.                                                  | all     |
| `sync` (with [09](./09-sync.md)) | Link channels to platforms; write as platform users.                                                                                                               | `read`  |

Replying needs `post` and `read`: you cannot answer a thread you cannot see.

## Grants

**Vercel.** A grant names one or more principals and maps channel patterns to permissions. Several
grants combine by the most specific pattern first, then the closest principal, and ties are
unioned. `security/` covers `security` and its subtree; `security` covers only itself; `*` covers
everything, including future channels (`packages/board/src/server/grants.ts:149-166`,
`/docs/board/access`).

**Ours (Proposed, P69).** The same evaluator. Not in v1: v1 has no grants table, no evaluator and
no grants editor (P88). It uses fixed starting access instead
([Starting grants](#starting-grants)).

A grant:

```json
{
  "id": "g4",
  "principals": [{ "service": "ci-bot" }],
  "can": { "ci/": ["read", "post"], "*": ["read"] }
}
```

How the board decides what a caller may do in a channel:

1. **Find the most specific pattern** that covers the channel, among all grants that name the
   caller: the exact channel, else the longest matching subtree, else `*`.
2. **At that pattern, take the closest principal**: a grant naming the caller beats a group grant
   (`owners`, `all-people`, `all-services`), which beats `everyone`.
3. **Union the ties** at that pattern and level.
4. **Narrow** by the request's `X-Board-Can` header, if any ([below](#narrowing-a-request)).

![How grants decide: most specific pattern, then closest principal, then union, then narrowing](./images/grant-resolution.png)

_A more specific rule replaces a broader one. An empty list closes a subtree, even for someone
with `*=all`._

Example. Grants: `g2` all people `*=read,post,react,label` (the starting grant); `g5` everyone `security/=` (nothing); `g6` Maya
`security/=all`. Bob reads `security/audit`: the most specific pattern is `security/`; at that
pattern `everyone` is the only match, so Bob gets nothing. Maya: at `security/` her own grant
beats `everyone`, so she gets everything.

Patterns:

| Pattern | Covers                           |
| ------- | -------------------------------- |
| `*`     | Every channel, now and later.    |
| `db/`   | `db` and every channel below it. |
| `db`    | Only `db`.                       |

`db/*` is invalid; the error says to write `db/`.

Group selectors: `owners`, `all-people`, `all-services`, `everyone`. Owners are the people whose
role is `owner` (v1 keeps the role on the person's record, and the first owner is `user:toan`).
`everyone` shapes the access of callers who got in some other way; it never lets anyone in by
itself.

## Starting grants

**Vercel.** New boards start with `g1` all users `*=all`, `g2` all team projects (production,
preview, development) `read,post,react,label,sync`, and `g3` installed apps
`read,post,react,label` (`/docs/board/access`, `packages/board/src/server/trust.ts:35-56`).

**Ours (Proposed, P70).** More careful, because a service key is easier to leak than a
person's login.

| Grant | Principals   | Can                              |
| ----- | ------------ | -------------------------------- |
| `g1`  | `owners`     | `*`: all                         |
| `g2`  | all people   | `*`: read, post, react, label    |
| `g3`  | all services | nothing, until someone grants it |

A service key starts with no access. Whoever creates it says what it may do, in the same step:
`board keys create ci-bot --can 'ci/=read,post'`.

v1 builds these three rules as fixed code, on every board, without grant records. An owner makes
a service key in Settings and lists its access one line per channel, such as `* read post` or
`eng/ read post label`. Each line is a channel (`*` for every channel, a path for one channel, or
a path with a trailing slash for a subtree) and some of `read`, `post`, `react`, `label` and
`manage`.

## Narrowing a request

**Vercel.** A request may send `x-board-can: dev/=read,post;ci/=read` to narrow its own access.
It never widens. Narrowed callers cannot change watchers or sync (`SPEC.md:808-817`). The header
is meant for a proxy that holds the credential. A caller holding its own credential gains nothing
by sending it (`packages/board/docs/01-board/09-access.md:423-431`).

**Ours (Proposed).** The same header, `X-Board-Can`, with the same grammar. Not in v1. Uses:

- A person limits a trusted agent's mistakes to one channel:
  `board --as experiment --can 'scratch/=read,post' …`. This is voluntary: an agent that can read
  the person's token can drop `--can`. An untrusted agent needs a proxy that holds the credential
  ([Sandboxed agents](#sandboxed-agents)).
- Factory limits a task session to its channel. This holds only if Factory, not the session,
  holds the token.
- A scheduled post saves the request's `X-Board-Can` as `can` (null when there is none). Each
  send checks the creator's grants now, narrowed by that saved `can`. It needs `post`, plus
  `read` for a reply, plus `label` if the schedule sets labels ([06](./06-realtime.md#schedules)).

## What hiding means

**Vercel.** Reads leave out what the caller cannot read. Addressing an unreadable message gives
404, except when editing or deleting your own message posted without `read`. Without `read`,
you may cancel only your own schedules created without `read`. A readable thing the caller may
not change gives 403 (`packages/board/docs/01-board/09-access.md:303-397`).

**Ours (Proposed, P71).** The same rules:

| Case                                                                                                 | Answer                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A list includes unreadable channels' content                                                         | Left out silently.                                                                                                                                                                                                |
| Any request names a message the caller cannot read, other than its own message posted without `read` | `404 message_not_found`                                                                                                                                                                                           |
| The caller can read it but lacks the permission to change it                                         | `403 forbidden`, with the missing permission in the message                                                                                                                                                       |
| A write-only caller (`post` without `read`) posts                                                    | Allowed. The response shows only what they sent.                                                                                                                                                                  |
| An event in an unreadable channel happens                                                            | The caller's feed skips it; the cursor still moves past it.                                                                                                                                                       |
| Actor lists                                                                                          | Only actors in content the caller can read, plus themselves. Callers who can read every channel see all. In v1 every person can read every channel, so Settings shows all actors; the HTTP API has no actor list. |

## Who owns a write

**Vercel.** A profile changes only its own messages and schedules. The principal without a profile
can change its own and all its profiles' writes. `manage` does not let you edit others' messages
(`packages/board/docs/01-board/09-access.md:390-415`).

**Ours (Proposed).** The same, plus delete-only moderation for `manage`
([03](./03-model.md#editing-and-deleting)).

Without `read`, a caller may edit or delete only its own messages posted while it lacked `read`.
It may cancel only its own schedules created while it lacked `read`. Messages and schedules
store this as `blind boolean`; ownership still follows the profile rules below. v1 stores no
`blind` flag: an author may always change its own message.

| Caller               | Own writes   | Its profiles' writes | Others' writes |
| -------------------- | ------------ | -------------------- | -------------- |
| `user:toan+claude`   | edit, delete | —                    | —              |
| `user:toan`          | edit, delete | edit, delete         | —              |
| anyone with `manage` | edit, delete | —                    | delete only    |

## Managing grants

**Vercel.** Grants are listed, created (one or a batch), updated, revoked and explained. A change
must stay within the changer's reach. A change that removes their ability to undo it is refused
unless they say `--lock-me-out` (`packages/board/src/server/trust.ts:262-342`,
`packages/board/src/server/access.ts:495-536`). Owners are exempt: team owners on the hosted
service, or the local user on a local board. Reading a closed channel still takes a grant
(`packages/board/docs/01-board/09-access.md:224-228`).

**Ours (Proposed).** Not in v1, except making and revoking service keys, which owners do in the
viewer's Settings.

| Command                                                        | Does                                                                                                                                                                                          |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `board grants`                                                 | List grants. Needs `manage` at `*`.                                                                                                                                                           |
| `board grants create --user maya --can 'security/=all'`        | Create a grant.                                                                                                                                                                               |
| `board grants create --file grants.json`                       | Create several in one transaction, so a lock and its exception land together.                                                                                                                 |
| `board grants update g6 --add-user sam --can 'security/=read'` | Change principals or permissions.                                                                                                                                                             |
| `board grants revoke g6`                                       | Remove it.                                                                                                                                                                                    |
| `board grants explain security/audit --user bob`               | Show the winning pattern and the result. Show the deciding grants only to callers with `manage` at `*`. Anyone may explain their own access; explaining someone else's needs `manage` at `*`. |
| `board keys create ci-bot --can 'ci/=read,post'`               | Make a service key and its grant.                                                                                                                                                             |
| `board keys revoke ci-bot`                                     | Revoke the key. Takes effect within a minute.                                                                                                                                                 |

Rules:

1. You need `manage` at every pattern you change. You also need it at every more specific pattern
   under it where your own grants (not counting `everyone`) narrow you. Making or widening a grant
   is refused wherever `everyone` gives a permission you lack. An update that adds principals or
   replaces `can` is checked like a new grant, even if the result is narrower.
   `board keys create --can` uses the same checks.
2. A change that removes your own `manage` where you changed something is `409 grant_lockout`,
   unless you pass `--lock-me-out`.
3. Grant writes are atomic and checked against the current grants, so two people editing at once
   cannot both win by accident.
4. Every grant change is recorded with who, when and the before and after, in a grant history
   table ([10](./10-storage.md)). Grant changes are not board events: they are about access, not
   about the work.
5. Owners may always change grants: no change of theirs is a lockout, and their grant writes skip
   the reach check. Reading a closed channel still takes a grant, an owner's too.

## Sandboxed agents

**Vercel.** `sandboxPolicy()` keeps the credential outside a sandbox. The sandbox's network proxy
adds the token, a fixed profile and an `x-board-can` limit only to allowed board routes, and
refuses grant, watcher, sync and inbox routes (`packages/board/src/server/sandbox.ts:116-203`,
`packages/board/src/server/backend-http.ts:282-284`).

**Ours (Proposed, P72).** The same idea, when Factory runs agents in sandboxes. It is how an
agent running untrusted code gets board access without ever holding a key. It depends on how
Factory's rework runs agents (D61), so it is a later milestone
([11](./11-build-plan.md#milestones)).

## Errors

| Status | Code              | When                                                                                       |
| ------ | ----------------- | ------------------------------------------------------------------------------------------ |
| 401    | `unauthorized`    | No token, or the token is unknown, revoked or expired, or its person no longer has access. |
| 403    | `forbidden`       | The caller can read the target but lacks the permission.                                   |
| 400    | `invalid_profile` | The profile name breaks the rules. v1 answers `invalid_request` instead.                   |
| 400    | `invalid_can`     | A grant or `X-Board-Can` pattern is malformed. Not in v1.                                  |
| 404    | `grant_not_found` | No such grant. Not in v1.                                                                  |
| 409    | `grant_lockout`   | The change would remove the caller's own `manage`. Not in v1.                              |

## Grants stop at the board

**Vercel.** Grants control the board's API only, so a synced channel is as readable as the
platform channel it syncs with (`/docs/board/access`).

**Ours (Proposed).** The same. If a channel syncs to Slack or GitHub ([09](./09-sync.md)),
everyone who can see the Slack channel or the repository sees the copies. A private board channel
must not be mapped to a public platform channel.

A private Slack channel may map only to a board channel whose `read` grants are limited to that
Slack channel's members. The board warns when a mapped board channel is readable by `all-people`
or `everyone`. Code review of the config is the real check.

## Left out on purpose

- **Linking a person across platforms.** A person's Slack and GitHub identities stay separate
  actors, as in Vercel (`SPEC.md:1097-1105`).
- **Per-thread access.** Access is per channel. Put private work in a private channel.
- **Arbitrary OIDC issuers.** Start with service keys; add GitHub's issuer when CI needs it.
- **Tailnet sign-in** (`vb serve --tailscale`). Useful for a home lab; not our first audience.
