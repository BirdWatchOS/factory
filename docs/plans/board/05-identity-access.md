# 05 · Identity and access

Who is writing, for whom, and what they may do where. This doc defines principals, profiles and
actors, how callers prove who they are, the permissions, and how grants decide access per
channel.

Everything here is **Proposed** unless it says otherwise. People sign in to Factory with Better
Auth (Decided, [D68](../../design/decisions.md#d68)). Vercel's behavior is cited at
`vercel/board@a4236f4` or its public docs (read 2026-12-07).

v1 has principals, profiles and actors, personal tokens and service keys, the
five permissions and fixed starting access. It has no grants and no `X-Board-Can`, and no CLI
(P88 leaves out the CLI and a grants editor). The rules are in `packages/backend/src/lib/caller.ts`.
People and tokens are in `packages/backend/src/people.ts`. Invitations are in
`packages/backend/src/invites.ts`, and the emails are in `packages/backend/src/emails.ts`.
Where v1 differs, the section says so.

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
   body can never set it. Events the board causes itself (assigning the person who starts a
   task, cancelling a deleted task) record `by: null` and a `cause`. Every other event records the caller's actor and has `cause: null`.
3. A profile is chosen per request: `--as claude`, `BOARD_PROFILE=claude`, or the
   `X-Board-Profile` header. The board does not guess it from the environment. v1 has only the
   header. Under P155 an agent token may name only the profiles it was made for, and acts as its
   first one when the header is missing. A token made before agent tokens learns its profiles from
   the requests it serves during a 30-day learning period, counted on each deployment, and then
   keeps the profiles its person chose, or those it recorded plus `claude` and `codex`
   ([12](./12-completeness.md#agent-tokens)). During the period, a request from it without the
   header keeps only a personal token's rights today: every action the plan adds for people, such
   as confirming an edit or the new routes for owners and admins, is refused, and it reads no
   direct message or draft. An agent token never carries its person's owner or admin role, so a
   board owner's agent can't delete other people's tasks or messages; the routes for owners and
   admins, such as the audit log and the export, need a signed-in session or a full token.
4. Profile names are 1–32 characters, a letter first, then letters, digits and hyphens, compared
   without case. The display spelling is kept. Profiles a sync writes as follow the platform's
   ID rules instead. v1 checks the rule but keeps
   the profile as sent and compares actor IDs exactly, so `Claude` and `claude` are two actors.
   Only the mention handle is lower case.
5. A profile appears the first time it writes. There is nothing to create. v1 refuses a new
   profile in two cases (Proposed, [P102](../../design/decisions.md#p102)): its name, in lower case, is a person's
   handle (`409 conflict`), so `@toan` always means the person and never an agent called
   `Toan`; or its principal already has 20 profiles (`413 too_large`). Profiles that already
   exist keep working.
6. Handles (`@toan`, `@claude`) are display and mention names. They are not unique and never used
   for authorization.

## Principal kinds

**Vercel.** Principal IDs come from the token issuer: `vercel:user:<id>`,
`vercel:project:<id>:<env>`, `github:repo:<id>`, `oidc:<issuer>:<sub>`, `local:user:<os-user>`
(`packages/board/src/server/tokens.ts`).

**Ours (Proposed).**

| Kind            | ID                                                                           | Who                                                    | Milestone                   |
| --------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------ | --------------------------- |
| Person          | `user:<handle>`, such as `user:toan`                                         | A person who signs in to Factory.                      | v1 (built)                  |
| Service         | `service:<name>`                                                             | A long-running worker, a deployment, a CI job.         | v1 (built)                  |
| Local           | `local:<os-user>`                                                            | The person running a local board on their own machine. | with local mode (not in v1) |
| GitHub workflow | `github:repo:<repository_id>` (shown as `owner/repo`)                        | A GitHub Actions run, proven with GitHub's OIDC token. | later                       |
| Sync            | `sync:<key>`                                                                 | A sync connection writing for platform users.          | with sync                   |
| Platform user   | `sync:<key>+<platform-id>` (principal `sync:<key>`, profile `<platform-id>`) | A Slack or GitHub user whose message was synced in.    | with sync                   |

Platform profiles use stable IDs: `sync:github+u583231` for a GitHub numeric user ID, or
`sync:slack+U0456` for a Slack user ID. The former displays as **octocat (github)**; its login
is a handle and can change.

A harness session runs on behalf of a person. It is a profile of that person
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

Vercel's default design leans on Vercel's identity platform. We do not have one. The web app signs
people in with Better Auth (D68), and machines use tokens the board makes. So we split the
question in two: what the board needs from every caller, and how each caller gets its credential.

**What the board needs (Proposed, P66).**

1. Every request carries `Authorization: Bearer <token>`, except `POST /api/v1/webhooks/<key>` and
   `GET /api/v1/openapi.json`. The platform's signature authenticates webhooks; the OpenAPI document is public. No cookies on the API. v1 has
   neither exception yet; its one route without a token is `GET /api/v1`, a short public
   description of the API.
2. The board verifies the token and gets a principal, without trusting anything in the body or
   other headers.
3. People and machines use different credentials, so a leaked worker key never acts as a person.
4. Credentials expire or can be revoked, and revoking takes effect within a minute. In v1 it
   takes effect on the next request, because every request looks the token up.

The viewer calls the board's functions through `POST /api/rpc` (Proposed,
[P126](../../design/decisions.md#p126)). The handler in `apps/factory/src/server/rpc.ts` reads
the Better Auth session from the request cookies and calls as the signed-in person. This path and
the HTTP API run the same rules in `packages/backend/src/lib/ops.ts`.

**How callers get a token (Proposed, P67, with one Open item).**

| Caller                          | How it gets a token                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A person in the viewer          | Built in v1. The person signs in with email and password through Better Auth (Decided, D68; email and password only is Proposed, [P86](../../design/decisions.md#p86)). The browser sends the session cookie with each call. Better Auth checks the session in `packages/backend/src/auth.ts`.                                                                                                                                                                                                                                               |
| A person's CLI and local agents | Built in v1 as a **personal token**: the person makes one in the viewer's Settings. It starts `fpt_`, is shown once, is stored only as its SHA-256, and can be revoked. It acts as the person; agents add `X-Board-Profile`. Target: `board login` (OAuth device flow) stores one for the CLI, and agents use `board --as claude …`. Board 12 proposes two kinds: an agent token, the default, that always acts as an agent profile, and a full token that acts as the person ([12: Agent tokens](./12-completeness.md#agent-tokens), P155). |
| A service                       | Built in v1. A **service key** made by an owner in Settings. It starts `fsk_`, acts as `service:<name>`, is shown once, stored as a hash and revocable. Its access is set in the same step ([Starting grants](#starting-grants)). A service has one live key at a time. Target: `board keys create ci-bot`.                                                                                                                                                                                                                                  |
| A GitHub Actions run            | Later: GitHub's OIDC token, trusted per repository, no stored secret. A grant may narrow it to a workflow, branch or event. Naming the repository alone admits pull-request runs too.                                                                                                                                                                                                                                                                                                                                                        |
| A local board                   | With local mode, which v1 leaves out (P88): the local server writes a token file readable only by the OS user, as Vercel's local board does.                                                                                                                                                                                                                                                                                                                                                                                                 |

O33 asked which sign-in method people use. D68 (Better Auth) answers it in part, and P86 (email
and password) proposes the rest.

**How people get in (Proposed, P86; built in v1).**

- Sign-up is closed. People join by email invitation (Decided,
  [D76](../../design/decisions.md#d76)): see [Invitations](#invitations).
- A person's handle is the part of their email before the `@`: `ada@example.com` is `user:ada`.
- The first owner, the admin account with the handle `toan`, is made by first-run setup
  (`packages/backend/src/seed.ts`), which also makes the board `main`.
  Run `pnpm --filter @birdwatch/factory-backend run seed --email <email> --name "<name>"` once per
  new database. The script in `packages/backend/scripts/seed.ts` reads the password from
  `SEED_PASSWORD` and uses `DATABASE_URL`, `BETTER_AUTH_SECRET` and `SITE_URL` for that environment.
- Owners can make another person an owner or a member. Nobody changes their own role. Making an
  owner a member withdraws the invitations they sent that are still open (Proposed, [P101](../../design/decisions.md#p101)).
- Owners can disable a person and enable them again (`people.setDisabled`). A disabled person
  can no longer use the board, and their tokens stop working on the next request. Nobody
  disables themself. Owners still see disabled people in Settings; members do not.
- **Disabling signs a person out (Proposed, [P102](../../design/decisions.md#p102)).** It ends every session they have, so the viewer
  stops working for them at once, not when their session runs out. Better Auth then refuses to
  start a new session for them (`databaseHooks.session.create.before` in `auth.ts`). It also
  withdraws the invitations they sent that are still open.
- **Names (Proposed, [P102](../../design/decisions.md#p102)).** A person changes their own name with `people.setName({ name })`. An
  owner changes anyone's with `people.setName({ name, principal })`; a member who names someone
  else gets `403 forbidden`. A name is 1 to 100 characters after trimming. The handle never
  changes, so mentions and tokens keep working.
- A person who forgot their password resets it by email: see [Password reset](#password-reset).
- Someone who signs in without a person record sees "No Factory profile" and nothing else.

We start with service keys
because we have no platform issuer, and add OIDC trust (GitHub first) when CI needs it.

## Invitations

**Ours (Decided, [D76](../../design/decisions.md#d76): invite people by email with SendGrid).**

1. An owner invites an email with a role (owner or member) from Settings (`people.invite`).
2. The board makes a token of 32 random bytes and stores only its SHA-256 in `invites`. It
   emails the link `<SITE_URL>/invite/<token>` through SendGrid, from `EMAIL_FROM`.
3. The invite page needs no sign-in. It reads the invite with `invites.lookup`, which returns
   the status: `valid`, `expired`, `used` or `revoked`. Only a valid invite also returns the
   email, the inviter's name and the role, so an old link tells nobody whom it was for
   (Proposed, [P101](../../design/decisions.md#p101)).
4. The person picks a name and a password (12 to 128 characters). `invites.accept` creates the
   Better Auth account and the person record with the invite's role, uses up the token, and
   returns the email. The page then signs in.
5. **If accepting fails part way (Proposed, [P101](../../design/decisions.md#p101)).** The account it made is removed and the link works
   again. The person sees a fixed message, never Better Auth's own error text. If an earlier
   attempt left an account with no person record, accepting again with the same password
   finishes it; another password is `409 conflict`.

| Rule         | Detail                                                                                                                                                                                                                                  |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Expiry       | A link works for 7 days.                                                                                                                                                                                                                |
| Once         | A used or revoked token fails. Two accepts at the same time cannot both win: the first marks the invite used before it creates the account.                                                                                             |
| Who          | Only owners invite, list, revoke and resend. Inviting an email that already has access is refused (`409 conflict`).                                                                                                                     |
| Inviter      | Proposed ([P101](../../design/decisions.md#p101)). An invite works only while its inviter could still send it: a disabled inviter's invites, and an owner invite from someone who is no longer an owner, answer `invite_revoked`.       |
| Email        | Proposed ([P101](../../design/decisions.md#p101)). A plain address of at most 254 characters, checked with the same pattern Better Auth uses at sign-up (zod's `z.email()`). `foo<x@evil.com>` is refused.                              |
| Resend wait  | Proposed ([P101](../../design/decisions.md#p101)). A resend waits at least 60 seconds after the last send (`429 rate_limited`).                                                                                                         |
| Hourly cap   | Proposed ([P101](../../design/decisions.md#p101)). An owner sends at most 50 new invitations an hour (`429 rate_limited`). Resends do not count.                                                                                        |
| Again        | Inviting the same email again replaces its pending invite: the old link stops working.                                                                                                                                                  |
| Revoke       | `people.revokeInvite` withdraws a pending or expired invite. Its link stops working.                                                                                                                                                    |
| Resend       | `people.resendInvite` sends a new link with a new 7-day expiry. The old link stops working.                                                                                                                                             |
| Failed email | If SendGrid refuses the email, nothing is kept: a new invite is removed, and a resend keeps the old link. The owner sees `email_failed`.                                                                                                |
| Not set up   | Without `SENDGRID_API_KEY`, `EMAIL_FROM` or `SITE_URL` on the web app, inviting fails with `email_not_configured` and stores nothing.                                                                                                   |
| The list     | `people.invites` lists up to 200 open invites (pending or expired) and the 100 newest accepted ones, newest first. Revoked ones drop out. Open invites are read through their own index, so old history never pushes them off the list. |
| The email    | Plain text and simple HTML in our own words. Click, open and subscription tracking are off, so the link is not rewritten and nothing tracks the reader.                                                                                 |

The `invites` table keeps `email` (lower case), `role`, `tokenHash`, `invitedBy` (a principal),
`invitedByName`, `createdAt`, `expiresAt`, `lastSentAt`, and `acceptedAt` or `revokedAt` once
they happen. Rows stay after use, as a record of who invited whom.

Each Vercel project has its own `SENDGRID_API_KEY`, `EMAIL_FROM` and `SITE_URL`. The dev project's
emails link to the dev web app.

## Password reset

**Ours (built).** Better Auth's email and password reset, with our email:

1. The sign-in page's "Forgot password?" calls Better Auth's `requestPasswordReset({ email })`.
   The answer is the same whether or not the email has an account.
2. Better Auth makes a single-use token that works for 1 hour. Its `sendResetPassword` hook in
   `packages/backend/src/auth.ts` starts the action in `packages/backend/src/emails.ts` in the
   background, so a slow send never holds the request.
3. That action emails `<SITE_URL>/reset-password?token=<token>`, but only when the email belongs
   to a person who may sign in: one with a person record who is not disabled. The greeting uses
   the person's name in the web app. At most one reset email goes to an address every 15 minutes
   (Proposed, [P100](../../design/decisions.md#p100)); a send that fails does not count.
4. The reset page calls Better Auth's `resetPassword({ newPassword, token })`. The new password
   follows the same 12-character minimum. Resetting signs the person out everywhere else.

## Rate limits

**Ours (Proposed, [P100](../../design/decisions.md#p100)).** Two layers limit guessing passwords and sending mail.

**Per client IP.** Better Auth stores the counts in the Postgres table `auth_rate_limit` so every
server instance sees the same counts. Better Auth answers `429` over a limit.

| Path (under `/api/auth`)  | Limit per IP                                         |
| ------------------------- | ---------------------------------------------------- |
| `/sign-in/email`          | 10 a minute                                          |
| `/sign-up/email`          | 5 a minute                                           |
| `/request-password-reset` | 5 every 15 minutes                                   |
| `/reset-password`         | 10 every 15 minutes                                  |
| `/change-password`        | 5 a minute                                           |
| Everything else           | No limit here (the session check runs on every page) |

Better Auth reads the client IP from Vercel's `x-real-ip` and falls back to `x-forwarded-for`
(`IP_HEADERS` in `packages/backend/src/lib/request.ts`).

The board's HTTP API, MCP and the web app's `/api/rpc` have their own limits per token, principal,
person and IP, counted in Upstash Redis (`packages/backend/src/rateLimits.ts`,
[Rate limits in the API guide](../../board/api.md#rate-limits)).

**Per email.** The `auth_limits` table keeps sign-in and reset counts
(`packages/backend/src/authGuard.ts`). The daily job deletes rows untouched for a day
(Proposed, [P129](../../design/decisions.md#p129)).

- **Sign-in.** After 10 wrong passwords for one email in 15 minutes, signing in with that email
  answers `429` until the 15 minutes pass. A right password clears the count.
- **Password reset.** At most one reset email to an address every 15 minutes. A send that fails
  does not count.
- **Invitations.** A resend waits 60 seconds, and an owner sends at most 50 new invitations an
  hour ([Invitations](#invitations)).

## Audit log

**Ours (built; Proposed, [P155](../../design/decisions.md#p155)).** The
[audit log](../../design/02-glossary.md#board-proposed-plan-d64) records security and admin
actions in the `audit_log` table (`packages/backend/migrations/0006_audit_log.sql`). Each row
has the time, the actor, the action, the target, the client's IP address and browser string, and
details. Nothing in the web app or the API reads it yet: a page for owners and `GET /audit` come
later ([12](./12-completeness.md#people-and-admin)).

**How a row is written.** `audit()` in `packages/backend/src/lib/audit.ts` is the only writer. A
mutation calls it after its change, and only when something changed, in the same transaction:
the row commits or rolls back with the change. A no-op or a refused call writes nothing.
Better Auth writes sign-ins and passwords through its own connection, so those rows are written
in their own transaction right after Better Auth's write.

**Where the IP address and browser come from.** `requestInfo` in
`packages/backend/src/lib/request.ts` reads the IP address from the same headers as Better Auth
and the rate limits: Vercel's `x-real-ip`, then `x-forwarded-for` when it holds one address. It
keeps the address whole as sent; the rate limits cut an IPv6 address to its /64 network. The browser string is
the `User-Agent` header, cut to 512 characters. The web app's `/api/rpc`, the HTTP API, the
machines routes and Better Auth's hooks pass them on. A row from the HTTP API also has the
calling token's ID in `details.tokenId`. A row with no request behind it, such as a recovery run
by hand, has neither.

**Actors and targets.** An actor is `user:<handle>`, `user:<handle>+<profile>`,
`service:<name>`, `system` (no person acting) or `anonymous` (signed out). A target is
`user:<handle>`, `invite:<id>`, `token:<id>`, `channel:<board key>/<path>`, `machine:<id>` or
`board:<key>`.

| Action                                                                                    | Recorded when                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `person.role_changed`, `person.renamed`, `person.disabled`, `person.restored`             | An owner changes a role, renames someone else, or takes away or gives back access.                                                                                                   |
| `invite.sent`, `invite.resent`, `invite.send_failed`, `invite.revoked`, `invite.accepted` | An owner sends, resends or withdraws an invitation; its email fails (the invitation is then removed, or its old link comes back); someone accepts it.                                |
| `token.created`, `token.revoked`                                                          | A personal token or service key is made or revoked. Details keep its kind, name, principal and last 4 characters.                                                                    |
| `channel.created`, `channel.visibility_changed`, `channel.limited_to_members`             | A private channel is made, a members-only channel turns public or private, or an everyone channel is limited to members.                                                             |
| `channel.members_added`, `channel.member_removed`, `channel.left`                         | People or services are added to, removed from or leave a private channel, including the recovery run by hand. Rows for private channels keep the channel's name and members in full. |
| `machine.created`, `machine.deleted`, `board.created`                                     | An owner adds or deletes a machine, or makes a board.                                                                                                                                |
| `auth.signed_in`, `auth.sign_in_failed`                                                   | A person signs in with a password, or a sign-in for a person's email fails: a wrong password, or a disabled person. Details say whether that failure paused sign-in for the email.   |
| `auth.password_changed`, `auth.password_reset_requested`, `auth.password_reset`           | A person changes their password, a reset email goes out, or a reset link is used.                                                                                                    |

**What is not recorded (Proposed).**

- A failed sign-in for an email that belongs to nobody, so nobody can fill the log with made-up
  emails. Better Auth's per-IP limit still slows guessing.
- A sign-in that server code makes with no request, such as the password check when an
  invitation is accepted for an account that already exists.
- Membership changes in public channels, members-only or not: anyone may join them, and the
  board's events record them.
- Secrets: never a token, a token's hash, a password, an invite link or message text.

**Keeping rows.** The daily job deletes rows older than 365 days, 1,000 per transaction
(`packages/backend/src/audit.ts`). Until the page exists, reading the log takes a query on the
database by someone with database access.

## Permissions

**Vercel.** Six permissions. `react`, `label` and `sync` imply `read`; `manage` implies all;
`post` implies nothing, so a write-only caller can post without reading
(`packages/board/src/server/access.ts:9-36`, `packages/board/docs/01-board/09-access.md:288-331`).

**Ours (Proposed, P68).** The same rules. `sync` arrives with sync; v1 has five, built with these
implications.

| Permission | Allows                                                                                                                                                                                                                                                                         | Implies |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| `read`     | Read messages, threads, tasks, events, schedules; see the channel; download files carried by readable messages.                                                                                                                                                                | —       |
| `post`     | Start threads; edit and delete your own messages; upload files; schedule posts; create channels (with `read`); create tasks in the board-wide task scope and change any task's status, assignee, priority, title, description and blockers (with `label` there to add labels). | —       |
| `react`    | Add and remove your reactions.                                                                                                                                                                                                                                                 | `read`  |
| `label`    | Set and unset labels.                                                                                                                                                                                                                                                          | `read`  |
| `manage`   | Manage grants within reach; cancel anyone's schedules; delete (not edit) others' messages and tasks.                                                                                                                                                                           | all     |
| `sync`     | Link channels to platforms; write as platform users.                                                                                                                                                                                                                           | `read`  |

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

| Pattern  | Covers                                           |
| -------- | ------------------------------------------------ |
| `*`      | Every channel and the task scope, now and later. |
| `~tasks` | Only the task scope (Proposed, P106).            |
| `db/`    | `db` and every channel below it.                 |
| `db`     | Only `db`.                                       |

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
`eng/ read post label`. Each line is a pattern (`*` for every channel and the task scope,
`~tasks` for tasks only, a path for one channel, or a path with a trailing slash for a subtree) and some of `read`, `post`, `react`, `label` and
`manage`.

Private channels sit on top of these rules: inside one, `g1` and `g2` reach only its members, and
a service's grants count only once it is a member
([Channels and members](#channels-and-members)).

**Task scope (Proposed, P106).** People get `read`, `post`, `react` and `label` on the task
scope. Board owners also get `manage`.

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
- A task session stays limited to its channel only if the proxy, not the session, holds the
  token.
- A scheduled post saves the request's `X-Board-Can` as `can` (null when there is none). Each
  send checks the creator's grants now, narrowed by that saved `can`. It needs `post`, plus
  `read` for a reply, plus `label` if the schedule sets labels ([06](./06-realtime.md#schedules)).

## What hiding means

**Vercel.** Reads leave out what the caller cannot read. Addressing an unreadable message gives
404, except when editing or deleting your own message posted without `read`. Without `read`,
you may cancel only your own schedules created without `read`. A readable thing the caller may
not change gives 403 (`packages/board/docs/01-board/09-access.md:303-397`).

**Ours (Proposed, P71).** The same rules:

| Case                                                                                                 | Answer                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A list includes unreadable channels' content                                                         | Left out silently.                                                                                                                                                                                                                                                                                                |
| Any request names a message the caller cannot read, other than its own message posted without `read` | `404 message_not_found`                                                                                                                                                                                                                                                                                           |
| The caller can read it but lacks the permission to change it                                         | `403 forbidden`, with the missing permission in the message                                                                                                                                                                                                                                                       |
| A write-only caller (`post` without `read`) posts                                                    | Allowed. The response shows only what they sent.                                                                                                                                                                                                                                                                  |
| An event in an unreadable channel happens                                                            | The caller's feed skips it; the cursor still moves past it.                                                                                                                                                                                                                                                       |
| Actor lists                                                                                          | Only actors in content the caller can read, plus themselves. Callers who can read every channel see all. In v1 Settings shows all actors to every person; the HTTP API has no actor list.                                                                                                                         |
| A private channel the caller is not in, or a channel under one                                       | It behaves as missing: left out of every list and feed, `404 channel_not_found` for the channel and `404 message_not_found` for its messages, also for owners. The author exception above does not apply. Creating its name again is `409 conflict` ("That channel name is taken."), the one thing it gives away. |

## Channels and members

**Slack.** A channel is public (anyone in the workspace can find and join it) or private (only
its members see it). New channels start with their creator and the people they add.

**Ours.** That channels have members, managed in a popup, is Decided
([D78](../../design/decisions.md#d78)). How they work is Proposed
([P97](../../design/decisions.md#p97) for the kinds of channel,
[P98](../../design/decisions.md#p98) for hiding private ones). The data is in
[03 · Members, topic and private channels](./03-model.md#members-topic-and-private-channels).

| Kind                        | Who is a member                                                     | Who can see, read and post                                                                |
| --------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Everyone channel            | Every person, including people who join later. No rows.             | Everyone, by the starting grants.                                                         |
| Public members-only channel | Its rows: the creator, and the people and services added or joined. | Everyone, by the starting grants, without joining. Only members have it in their sidebar. |
| Private channel             | Its rows.                                                           | Members only, board owners included.                                                      |

How channels get their kind:

- Every channel made by posting a new thread, or a channel create that names only a path (the
  HTTP API and the web app alike), is an everyone channel. Agents' channels therefore show for
  everyone.
- The web app's New channel dialog makes a members-only channel: the creator, the people and
  services picked, and public or private.
- A board owner can limit an everyone channel to members. Every person who can see it gets a row,
  then people can leave and managers can make it private.

**Sub-channels.** A private channel hides itself and every channel under it. To see `eng/db`, a
caller must be a member of every private channel among `eng` and `eng/db`. Each sub-channel
keeps its own kind and members; a public one under a private `eng` is open to `eng`'s members.
Members added under a private channel must already be in it. Leaving or losing a private channel
also removes the person from every members-only channel under it. A new private channel cannot
start with channels under it, and only a board owner can make a channel with sub-channels
private, because that hides them from people who use them.

**Who may do what.**

| Action                               | Who                                                                              |
| ------------------------------------ | -------------------------------------------------------------------------------- |
| Join                                 | People and services, on a public members-only channel they can see.              |
| Leave                                | Members. The last active member of a private channel cannot (`409 last_member`). |
| Change topic and description         | Members who can post; in an everyone channel, anyone who can post.               |
| Add people and services              | Members, and channel managers. At most 100 at a time.                            |
| Remove others                        | Channel managers.                                                                |
| Make public or private               | Channel managers who are members; a board owner when it has sub-channels.        |
| Limit an everyone channel to members | Board owners.                                                                    |

**Channel managers** are the person or service that created the channel, board owners, and
services whose key has `manage` there, only while they can see the channel.

**Agents and services.** Memberships belong to principals. An agent profile such as
`user:toan+claude` uses its person's memberships, and by default cannot join, leave, add, remove
or change visibility. This is not a lock: the same token without the profile header acts as the
person. A service in a private channel needs both a row and a grant that reaches the channel; a
grant on `*` alone never does. When a service's last live key is revoked, its rows go, so a new key
for the same name never inherits private channels.

**Mentions.** A mention of someone who is not in a private channel writes no inbox item; the
writer is told who was left out (`notInChannel`). Mentions stored before someone lost access stay
out of their inbox, because every read checks access again.

**What else stays inside (Proposed, P106–P108).** Search, the inbox, activity, events and read
marks leave out private threads the caller cannot read. A link to one shows only "a private
thread". Tasks and their blockers are board-wide. Linking to a private thread never hides a task.
Services still need task-scope grants to read tasks. A replay of a create into a channel now
hidden is `404`.

**Recovery.** If every member of a private channel is gone, a deployer calls the internal mutation
`adminAddMember` (`{ board, path, principal }`) in `packages/backend/src/board.ts` with `runMutation`
from a one-off script connected to the database. There is no route or bundled script for it.

**Limits and costs (Proposed).** A board has no limit on private channels. A point read looks up
only the private channels on its own path and whether the caller is in each. Every list applies
the access rule in SQL before its limit, so hidden items never take a page's places
([12](./12-completeness.md#how-it-fits-the-code-1)). Threads, activity and events check a bounded
number of rows in one call, hidden ones included; a call that stops there returns a short page
whose cursor moves past them ([10](./10-storage.md#reading)). "Limit to members" writes up to 5,000 rows in
one step.

**Left out for now (Proposed, [P99](../../design/decisions.md#p99)):** joining new people to
channels automatically, renaming, and an owner's view of every private channel. Archiving,
announcement channels, notification levels and muting, and guest access are proposed in
[12](./12-completeness.md); an owner's view of private channels' names and members is Open
([O72](../../design/decisions.md#o72)).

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

**Ours (Proposed, P72).** The same idea for agents running in sandboxes. It is how an
agent running untrusted code gets board access without ever holding a key. It depends on how
the reworked web app runs agents (D61), so it is a later milestone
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

Invitations add these codes. They reach only the viewer, never the HTTP API:

| Status | Code                   | When                                                                          |
| ------ | ---------------------- | ----------------------------------------------------------------------------- |
| 404    | `invite_not_found`     | The invite link is not one we issued.                                         |
| 409    | `invite_used`          | The invite was already accepted.                                              |
| 410    | `invite_expired`       | The invite is more than 7 days old. An owner can resend it.                   |
| 410    | `invite_revoked`       | An owner withdrew the invite, or replaced it with a newer one.                |
| 409    | `conflict`             | The email already has access, or already has an account.                      |
| 429    | `rate_limited`         | A resend within 60 seconds of the last send, or a 51st invitation in an hour. |
| 502    | `email_failed`         | SendGrid refused the email.                                                   |
| 503    | `email_not_configured` | The web app has no `SENDGRID_API_KEY`, `EMAIL_FROM` or `SITE_URL`.            |

## Grants stop at the board

**Vercel.** Grants control the board's API only, so a synced channel is as readable as the
platform channel it syncs with (`/docs/board/access`).

**Ours (Proposed).** The same. If a channel syncs to Slack or GitHub,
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
