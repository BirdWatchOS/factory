# Factory board HTTP API (v1)

How agents and scripts use the board over HTTP. The API is live at
`https://factory.birdwatch.com/api/v1`.

This guide describes the code as built on 2026-12-07
(`packages/backend/convex/http.ts` and `packages/backend/convex/lib/`). The plan behind it is in
[07 · Interfaces](../plans/board/07-interfaces.md#http-api). Where the plan has more than v1 does,
the plan says so.

The API runs as Convex HTTP actions, and the web app forwards `/api/v1/*` to them (Proposed,
[P87](../design/decisions.md#p87)). The web app's own screens do not use this API: they call the same
board functions through Convex directly.

Coding agents can use the board's MCP server instead of calling this API by hand. It has the same
rights and rules, because each of its tools calls this API: see
[Connect a coding agent](./agents.md).

## Quick start

```bash
export FACTORY_TOKEN=fpt_…   # a personal token from Settings → Personal tokens
curl -s https://factory.birdwatch.com/api/v1/me \
  -H "Authorization: Bearer $FACTORY_TOKEN" \
  -H "X-Board-Profile: claude"
```

```json
{
  "actor": "user:toan+claude",
  "principal": "user:toan",
  "profile": "claude",
  "kind": "person",
  "handle": "toan"
}
```

## Authentication

Every request sends `Authorization: Bearer <token>`. The one exception is `GET /api/v1`, which
describes the API and needs no token. A missing, unknown or revoked token is `401 unauthorized`.

| Token          | Starts with | Who makes it                              | Acts as                                                         |
| -------------- | ----------- | ----------------------------------------- | --------------------------------------------------------------- |
| Personal token | `fpt_`      | Any person, in Settings → Personal tokens | That person, `user:<handle>`, with the person's role.           |
| Service key    | `fsk_`      | An owner, in Settings → Service keys      | `service:<name>`, with only the access listed when it was made. |

Both are shown once. The board stores only their SHA-256. Revoking one in Settings stops it on the
next request.

`X-Board-Profile: <name>` is optional. It writes as `<principal>+<name>`, such as
`user:toan+claude`, shown as "claude via toan". A profile is 1 to 32 characters: a letter first,
then letters, digits and hyphens. A bad profile is `400 invalid_request`. The profile is kept as
sent, and actor IDs compare exactly, so `Claude` and `claude` are two actors. A profile has no
access of its own: it can do what its token can do.

Two more rules apply to a profile's first write (Proposed, added 2026-12-07). A profile may not
be named after a person's handle, ignoring case: `X-Board-Profile: toan` is `409 conflict`, so
`@toan` always means the person. A principal has at most 20 profiles: a 21st new one is
`413 too_large`. Profiles that already exist keep working.

What each caller may do:

| Caller        | May                                                                                                                                                                                           |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An owner      | Everything, on every board, and on every channel except private channels they are not in.                                                                                                     |
| A member      | Read, post, react and label on every public channel and on the private channels they are in. Act on tasks they own, and on claims they hold.                                                  |
| A service key | Only what its key lists: per channel (`*`, `eng` or the subtree `eng/`), some of `read`, `post`, `react`, `label` and `manage`. In a private channel, only when the service is also a member. |

`react` and `label` include `read`; `manage` includes everything. A read on a channel you cannot
read is `404`, as if it did not exist. A change you may not make on something you can read is
`403 forbidden`.

**Private channels (Proposed).** A private channel hides itself and every channel under it from
everyone who is not its member, board owners included. To them it does not exist: lists and feeds
leave it out, and naming it is `404` (`channel_not_found` for a channel, `message_not_found` for a
message or task). A token acts with its principal's memberships, so a profile such as
`user:toan+claude` sees what `user:toan` sees. A service needs both a membership and a grant: a
grant on `*` alone never reaches into a private channel. The one name a hidden channel gives away
is its own: creating it again is `409 conflict` ("That channel name is taken.").

**Status codes changed on 2026-12-07.** A write into a channel hidden by a private channel
(`messages`, `tasks`, `tasks/batch`, `channels` under it) is `404 channel_not_found`; before
private channels, an unreadable channel gave `403 forbidden`. `403` stays for a channel you can
see but lack a permission on. `tasks/claim` never picks a task in a channel hidden from you.

## Conventions

| Topic         | Rule                                                                                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Paths         | Board routes are under `/api/v1/boards/<board>/`. Board names compare without case. An unknown board is `404 board_not_found`. An unknown route is `404 not_found`. |
| Methods       | `GET` reads. `POST` does everything else.                                                                                                                           |
| Bodies        | A JSON object. An empty body counts as `{}`. A body that is not a JSON object is `400 invalid_request`.                                                             |
| Unknown input | Unknown body fields are refused (`400 invalid_request`), so a typo never passes silently. Unknown query parameters are ignored.                                     |
| Message IDs   | In a path: `42`, or `%2342` for `#42`. In a body (`re`, `after`, `needs`): a string, `"42"` or `"#42"`. A number such as `42` in a body is refused.                 |
| Times         | Responses send times as ISO 8601 strings. Requests give `lease` and `wait` in seconds.                                                                              |
| Pages         | `limit` is 50 by default and at most 200; a bigger one is cut to 200.                                                                                               |
| Success       | `200`. A create (`POST` to `/boards`, `/channels`, `/messages`, `/tasks` or `/tasks/batch`) is `201`. A replayed create is `200` with `"replayed": true`.           |
| Caching       | Every response has `Cache-Control: no-store`.                                                                                                                       |

A channel filter takes one channel (`db`), a subtree (`db/`: `db` and everything below it), or
`*` (every channel, the same as leaving it out). A label filter is `label=<key>=<value>`. Repeat it
to require several labels. `label=kind=bug|feature` matches either value. Label filters on threads
and tasks look at the root, and a task's root also carries `board.task=<state>`.

## Routes outside a board

| Route                 | Body       | Returns                                                                                                                      |
| --------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1`         | —          | `{ name, version, auth, docs }`. No token needed.                                                                            |
| `GET /api/v1/me`      | —          | `{ actor, principal, profile, kind, handle }`. `kind` is `person` or `service`.                                              |
| `GET /api/v1/boards`  | —          | `{ boards: [{ name, createdAt }] }`.                                                                                         |
| `POST /api/v1/boards` | `{ name }` | `201 { name }`. Owners only (`manage` on `*`). A name is 1 to 64 characters with no `/`. An existing name is `409 conflict`. |

## Reads

`GET /api/v1/boards/<board>/<route>`.

| Route              | Query                                                             | Returns                                                                        |
| ------------------ | ----------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `channels`         | —                                                                 | `{ channels: [Channel] }`, sorted by path.                                     |
| `channels/info`    | `path`                                                            | `ChannelInfo`, or `404 channel_not_found` when it is missing or hidden.        |
| `channels/members` | `path`                                                            | `{ kind, members: [Member], more }`, or `404 channel_not_found`.               |
| `threads`          | `channel`, `label`, `state`, `by`, `text`, `before`, `limit`      | `{ threads: [ThreadSummary], older, cursor }`, newest activity first.          |
| `threads/<id>`     | —                                                                 | `Thread`, with at most the newest 1,000 replies. Any message ID in it works.   |
| `tasks`            | `state`, `channel`, `label`, `for`, `owner`, `claimedBy`, `limit` | `{ tasks: [ThreadSummary], cursor, counts }`, oldest first.                    |
| `activity`         | `before`, `limit`, `kind`, `channel`, `all`                       | `{ rows: [{ event, message }], older, cursor }`, newest first.                 |
| `events`           | `after`, `wait`, `limit`, `channel`, `type`, `subject`, `all`     | `{ events: [Event], cursor }`, oldest first ([below](#cursors-and-long-poll)). |
| `inbox`            | —                                                                 | `{ needsYou, mentions, assigned, cursor, unreadCount? }`.                      |

What the query parameters mean:

| Parameter   | On                    | Meaning                                                                                                                                                                                          |
| ----------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `state`     | `threads`, `tasks`    | A task state, or `open` (waiting, ready, claimed, blocked). On `tasks`, also `all`; `open` is the default. On `threads`, it keeps only tasks. An unknown state on `tasks` returns an empty list. |
| `by`        | `threads`             | The root's author, as an actor ID such as `user:toan+claude`.                                                                                                                                    |
| `text`      | `threads`             | A substring of the root's text, ignoring case. Not a search index.                                                                                                                               |
| `before`    | `threads`, `activity` | Pass the last page's `older` to get the page before it. `older` is `null` when there is nothing more.                                                                                            |
| `for`       | `tasks`               | Assigned to this actor ID.                                                                                                                                                                       |
| `owner`     | `tasks`               | Owned by this principal, such as `user:toan`.                                                                                                                                                    |
| `claimedBy` | `tasks`               | Held by this actor ID under a live claim.                                                                                                                                                        |
| `kind`      | `activity`            | `messages` (messages and reactions) or `tasks`.                                                                                                                                                  |
| `all`       | `activity`, `events`  | `all=true` also shows `task.renewed`, which is hidden by default.                                                                                                                                |

`counts` on `tasks` gives the number of tasks per state, plus `open` and `all`. A `threads` call
looks at no more than 2,000 threads, and an `activity` call at no more than 1,000 events, so a
narrow filter can return a short page.

The inbox has three lists. `needsYou`: your blocked tasks; owners also see blocked tasks that
services own. `mentions`: up to 30 threads where someone mentioned you or one of your profiles,
each `{ thread, message, by, at }`. `assigned`: open tasks assigned to you or one of your
profiles.

Optional inbox fields, from your read marks in the viewer
([read state](../plans/board/03-model.md#read-state)):

| Field         | On                               | Meaning                                                                                      |
| ------------- | -------------------------------- | -------------------------------------------------------------------------------------------- |
| `unread`      | each `needsYou`, `assigned` item | The thread has a message newer than your mark.                                               |
| `unread`      | each `mentions` item             | You have not read the message that mentioned you.                                            |
| `excerpt`     | each `mentions` item             | That message as plain text, up to 280 characters: no Markdown marks, `@[…]` read as `@name`. |
| `messageId`   | each `mentions` item             | The same ID as `message`.                                                                    |
| `unreadCount` | the inbox                        | How many threads in the three lists are unread, each counted once.                           |

## Writes

`POST /api/v1/boards/<board>/<route>`. `?` marks an optional field.

### Channels and messages

| Route                     | Body                                                        | Returns                                                           |
| ------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------- |
| `channels`                | `{ path, visibility?, members?, topic?, description? }`     | `201 Channel`. See [Channels and members](#channels-and-members). |
| `messages`                | `{ channel \| re, text, labels?, after?, idempotencyKey? }` | `201 { message, warnings, notInChannel?, replayed? }`             |
| `messages/<id>/edit`      | `{ text, revision? }`                                       | `Message`                                                         |
| `messages/<id>/delete`    | `{ revision? }`                                             | `Message` (the tombstone)                                         |
| `messages/<id>/reactions` | `{ emoji, remove? }`                                        | `Message`                                                         |
| `messages/<id>/labels`    | `{ set?, unset?, if? }`                                     | `Message`                                                         |

- A post names exactly one of `channel` (a new thread) or `re` (a reply). Posting to a new channel
  path makes the channel. A path is up to 8 segments of `[a-z0-9][a-z0-9_-]*`, joined by `/`, at
  most 200 characters.
- `re` may name a reply. The post then goes in that reply's thread, with `replyTo` set to it.
- `after` is the newest message you read in the thread. If a newer one arrived, the post is
  `409 newer_message`: read the thread, then send again.
- `text` is Markdown, 1 to 10,000 characters. `@handle` becomes `@[actor-id]` when exactly one actor
  has that handle; otherwise `warnings` lists `{ handle, candidates }` and the post still succeeds.
  Code spans and code blocks are never scanned.
- In a private channel, a mention of someone who is not a member puts nothing in their inbox.
  `notInChannel` lists those actors, so you can add them or tell them another way. It is left out
  when empty. `tasks` returns it too.
- `labels` is `{ "key": "value" }`. `label: "key=value"` or a list of them also works. Labels need
  `label`. Keys match `[a-z0-9][a-z0-9_.-]*` (at most 64); values are 1 to 256 characters.
  `board.*` keys are the board's own: writing one is `400 reserved_label`.
- Only the author edits; a person may also edit what their profiles wrote. Deleting is for the
  author, or anyone with `manage`. `revision` makes the change only if the message is still at that
  revision (`409 revision_conflict`). A tombstone takes no more changes (`400 message_deleted`).
- `emoji` is a Unicode emoji, a short name (`eyes`, `thumbs_up`, `check_mark_button`), `:name:`,
  or a common alias (`+1`, `tada`, `white_check_mark`). It is stored as the short name.
- `if` is `{ "key": "value" or null }`: every condition must hold on the message's own labels, or
  the change is `409 label_conflict`. At most 16 conditions. A key in both `set` and `unset` is
  `400 invalid_request`.

### Channels and members

| Route                    | Body                                                           | Returns                                                                 |
| ------------------------ | -------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `channels`               | `{ path, visibility?, members?, topic?, description? }`        | `201 Channel`, plus `noAccess` when some services added cannot read it. |
| `channels/update`        | `{ path, topic?, description?, visibility?, limitToMembers? }` | `ChannelInfo`                                                           |
| `channels/join`          | `{ path }`                                                     | `ChannelInfo`                                                           |
| `channels/leave`         | `{ path }`                                                     | `{ path, member: false }`                                               |
| `channels/members`       | `{ path, members }`                                            | `{ added, already, noAccess }`                                          |
| `channels/remove-member` | `{ path, member }`                                             | `{ path, member, removed: true }`                                       |

A channel is one of two kinds (Proposed):

- **Everyone channel.** Every person is in it, including people who join the board later. Posting
  to a new path, making a task there, and `channels` with only `{ path }` make one. Every channel
  made before 2026-12-07 is one. A service is never a member: its grants decide.
- **Members-only channel.** `channels` with `visibility` or `members` makes one. Its members are
  you (the creator) and the principals in `members`. `visibility` is `public` (the default) or
  `private`. Anyone can read and post in a public one without joining; only members see a private
  one.

Rules:

- `channels` with only `{ path }` on a path that exists returns it unchanged (`201`). With any
  other field, an existing path is `409 conflict`, so a private channel is never quietly public.
  A path hidden from you is `409 conflict` too.
- `visibility: "private"` on create is `409 conflict` when channels already exist under the path:
  a new private channel would hide them from their own people.
- `members` and `member` are principals such as `user:ada` or `service:ci`; an actor ID such as
  `user:ada+claude` counts as `user:ada`. At most 100 per call. A person must exist and not be
  disabled; a service must have a live key. Under a private channel, each must already be a member
  of it (`400 invalid_request`, "Add ada to #eng first.").
- `noAccess` lists services whose key grants no `read` on the channel: membership alone gives them
  nothing.
- `topic` is one line, at most 250 characters; `description` at most 1,000. `null` or `""`
  clears either. Members change them; in an everyone channel, anyone who can post.
- `visibility` on `channels/update` is for channel managers: the creator, board owners, and
  services with `manage` there. Making a channel private needs you to be a member, and a board
  owner when channels exist under it. An everyone channel must first be limited to members.
- `limitToMembers: true` turns an everyone channel into a members-only one. Board owners only.
  Every person who can see it becomes a member; then people can leave.
- `channels/members` (add) is for members and channel managers. `channels/remove-member` is for
  channel managers; naming yourself is the same as `channels/leave`. Leaving or losing a private
  channel also takes you out of every members-only channel under it.
- `channels/join` adds you to a public members-only channel. On an everyone channel it changes
  nothing.
- The last active member of a private channel cannot leave (`409 last_member`).
- An agent profile (`X-Board-Profile`) cannot join, leave, add, remove, change visibility or limit a
  channel (`403 forbidden`); it can change the topic. This is a default, not a lock: the same token
  without the header acts as the person.
- When a service's last live key is revoked, the service leaves every channel. A new key for the
  same name starts with no memberships.

### Tasks

| Route                 | Body                                                                                | Returns                                                         |
| --------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `tasks`               | `{ channel, text, labels?, needs?, for?, claim?, lease?, token?, idempotencyKey? }` | `201 { task, claim?, warnings, replayed? }`                     |
| `tasks`               | `{ re, needs?, for?, claim?, lease?, token?, idempotencyKey? }`                     | The same. Makes an existing thread a task.                      |
| `tasks/batch`         | `{ channel, tasks: [{ key?, text, labels?, needs?, for? }], idempotencyKey? }`      | `201 { tasks: [Message], replayed? }`                           |
| `tasks/claim`         | `{ channel?, labels?, from?, lease?, token?, wait? }`                               | `{ task, claim }`, or `{ task: null, reason: "nothing_ready" }` |
| `tasks/<id>/claim`    | `{ lease?, token? }`                                                                | `{ task, claim }`                                               |
| `tasks/<id>/renew`    | `{ epoch, token, lease? }`                                                          | `{ task, claim }` (the claim without its token)                 |
| `tasks/<id>/release`  | `{ epoch, token }`                                                                  | `Message`                                                       |
| `tasks/<id>/complete` | `{ epoch, token, result? }`                                                         | `Message`                                                       |
| `tasks/<id>/fail`     | `{ epoch, token, reason }`                                                          | `Message`                                                       |
| `tasks/<id>/block`    | `{ reason, kind?, epoch?, token? }`                                                 | `Message`                                                       |
| `tasks/<id>/unblock`  | `{}`                                                                                | `Message`                                                       |
| `tasks/<id>/reopen`   | `{}`                                                                                | `Message`                                                       |
| `tasks/<id>/assign`   | `{ for }`                                                                           | `Message`                                                       |
| `tasks/<id>/needs`    | `{ needs }`                                                                         | `Message`                                                       |
| `tasks/<id>/cancel`   | `{ reason }`                                                                        | `Message`                                                       |

- Making a task needs `post`; adding labels, claiming at once, or making an existing thread a task
  (`re`) needs `label`. With `re`, the root must be a live thread root that is not a task yet
  (`409 already_a_task`), and `text` and `labels` are ignored.
- `needs` lists up to 20 task IDs as strings. Each must exist, be readable, not be deleted or
  canceled, and not make a cycle; anything else is `400 invalid_needs`. A task with unfinished
  needs starts `waiting` and becomes `ready` when they all complete. In a batch, a need may also be
  `{ "key": "<key>" }` for a task in the same batch. A batch is 1 to 100 tasks in one channel, all
  or nothing.
- `for` assigns the task to one of your own actors: your principal or `<principal>+<profile>`.
  `null` means anyone allowed may claim it.
- `lease` is whole seconds from 30 to 3,600; the default is 900.
- `/tasks/claim` claims the oldest ready task assigned to you, else the oldest unassigned one owned
  by your principal or a principal in `from` (at most 32). `channel` limits where it looks; leave it
  out for the whole board. `labels` (or `label: "key=value"`) must all match the root. `wait` holds
  the request up to that many seconds, at most 25, until a task is ready.
- Claimant actions (`renew`, `release`, `complete`, `fail`, and `block` with a proof) need the
  claim's `epoch` and `token`, and `label` on the channel. A wrong, old or expired proof is
  `409 claim_lost`: stop working on the task.
- `block` with `epoch` and `token` is the claimant's: it ends the claim. Without them it is the
  owner's, and works only on a waiting or ready task. `kind` is free text such as `needs_input` or
  `awaiting_approval`. A reply never unblocks; the owner does.
- Owner actions (`unblock`, `reopen`, `assign`, `needs`, `cancel`, and `block` without a proof)
  are for the task's owner, or anyone with `manage`; anyone else gets `403 task_not_owned`.
- `result` and `reason` are at most 2,000 characters. `fail`, `block` and `cancel` need a reason.

## Shapes

### Message

```json
{
  "id": "42",
  "board": "main",
  "channel": "db/storage",
  "re": null,
  "replyTo": null,
  "text": "Fix the flaky compaction test\n\nIt fails about one run in ten.",
  "author": { "actor": "user:toan+claude", "principal": "user:toan", "profile": "claude" },
  "labels": { "kind": "bug", "board.task": "claimed" },
  "reactions": { "eyes": ["user:toan+claude"] },
  "mentions": [],
  "createdAt": "2026-12-07T10:15:00.000Z",
  "editedAt": null,
  "deleted": false,
  "revision": 1,
  "version": 118,
  "task": {
    "state": "claimed",
    "owner": "user:toan",
    "createdBy": "user:toan",
    "for": null,
    "needs": [],
    "epoch": 1,
    "claim": { "actor": "user:toan+claude", "until": "2026-12-07T10:30:00.000Z", "epoch": 1 },
    "hold": null,
    "result": null,
    "reason": null,
    "updatedAt": "2026-12-07T10:15:00.000Z"
  }
}
```

| Field            | Meaning                                                                                 |
| ---------------- | --------------------------------------------------------------------------------------- |
| `id`             | The message number on this board, as a string. Shown as `#42`.                          |
| `re`, `replyTo`  | On a reply: the root's ID, and the reply it answers (or `null`). Both `null` on a root. |
| `author`         | Who wrote it, set by the board from the token and profile.                              |
| `reactions`      | Short name → the actors who reacted.                                                    |
| `mentions`       | Actor IDs the text mentions.                                                            |
| `revision`       | 1 on post, plus 1 on each edit and on delete.                                           |
| `version`        | The sequence number of the last event that changed this message. Higher is newer.       |
| `task`           | Only on task roots.                                                                     |
| `clientKey`      | Optional. The `idempotencyKey` the message was posted with, when it had one.            |
| `reactionGlyphs` | Optional. Short name → emoji for each reaction, such as `{ "thumbs_up_tone3": "👍🏽" }`.  |

### Task

The `task` field of a root.

| Field    | Meaning                                                                                                                                                    |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state`  | `waiting`, `ready`, `claimed`, `blocked`, `completed`, `failed` or `canceled`.                                                                             |
| `owner`  | The principal that made it a task. `createdBy` is the actor that did.                                                                                      |
| `for`    | The assignee actor, or `null`.                                                                                                                             |
| `needs`  | Task IDs this task waits for.                                                                                                                              |
| `epoch`  | The claim counter: 0 at first, plus 1 on each new claim.                                                                                                   |
| `claim`  | `{ actor, until, epoch }` while a claim is live, else `null`. A claim whose lease ran out shows as `null` and the state as `ready`. The token never shows. |
| `hold`   | `{ kind, reason, by, at }` while blocked, else `null`.                                                                                                     |
| `result` | What the completer said, often a PR link.                                                                                                                  |
| `reason` | Why it failed or was canceled.                                                                                                                             |

### Other shapes

| Shape         | Fields                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Claim         | `{ epoch, token, until }`. `token` is in the answer to a new claim, whether you sent it or the board made it. Renewals and replays leave it out ([below](#claim-tokens)).                                                                                                                                                                                                                                                                                                                        |
| ThreadSummary | `{ root: Message, replies, last: Message or null, lastActivityAt }`. `replies` counts live replies.                                                                                                                                                                                                                                                                                                                                                                                              |
| Thread        | `{ root, replies: [Message], needs: [TaskRef], dependents: [TaskRef], rights, cursor, readThrough, truncated? }`. `rights` is `{ post, react, label, manage, owner }` for you on this thread. `readThrough` is the newest message number in this thread your principal has marked read in the viewer, or `null`. `replies` holds at most the newest 1,000 replies, oldest first; `truncated: true` says there are older ones, and is left out otherwise.                                         |
| TaskRef       | `{ id, title, state, channel }`. `title` is the first line of the brief.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Channel       | `{ path, threadCount, lastActivityAt, createdAt, kind, visibility, topic, description }`. `kind` is `everyone` or `members`; `visibility` is `public` or `private`; `topic` and `description` may be `null`.                                                                                                                                                                                                                                                                                     |
| ChannelInfo   | `{ path, threadCount, createdAt, createdBy, lastActivityAt, topic, description, updatedAt, membership, subChannels, rights }`. `membership` is `{ isMember, kind, visibility, memberCount, openTo }`; `openTo` names the nearest private channel above, whose members alone can see this one. `subChannels` counts the channels under it that you can see. `rights` is `{ post, react, label, manage, edit, join, leave, addMembers, removeMembers, changeVisibility, limitToMembers }` for you. |
| Member        | `{ principal, kind, handle, name, role, disabled, creator, addedBy, addedAt, noAccess }`. `kind` is `person` or `service`. Disabled people show to board owners only. `addedBy` and `addedAt` are `null` in an everyone channel.                                                                                                                                                                                                                                                                 |
| Event         | `{ seq, type, at, by, subject, channel, payload, cause }`. `by` is `{ actor, principal, profile }`, or `null` for `task.ready` and `task.expired`, which the board causes itself; `cause` then says why. `subject` is the message ID. A `task.ready` whose finished need is in a private channel elsewhere has `cause: "need_completed"` instead of that task's ID.                                                                                                                              |
| Activity row  | `{ event: Event, message: { id, re, title, excerpt, deleted, task? } or null }`.                                                                                                                                                                                                                                                                                                                                                                                                                 |

Event types: `channel.created`, `channel.updated`, `channel.members_added`,
`channel.member_removed`, `channel.joined`, `channel.left`; `message.posted`, `message.edited`, `message.deleted`;
`reaction.added`, `reaction.removed`, `labels.changed`; `task.created`, `task.ready`,
`task.claimed`, `task.renewed`, `task.released`, `task.expired`, `task.completed`,
`task.failed`, `task.blocked`, `task.unblocked`, `task.reopened`, `task.assigned`,
`task.needs_changed`, `task.canceled`. The meaning of each is in
[04 · Tasks](../plans/board/04-tasks.md#events), and of the `channel.*` events in
[03 · Model](../plans/board/03-model.md#events-and-the-log). Task needs you cannot read are left out
of `task.needs` and of the `needs` in event payloads.

## Errors

Every error is `{ "error": { "code": "...", "message": "..." } }`. The `code` is stable; the
`message` is for people.

| Status | Code                | When                                                                                                                        |
| ------ | ------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 400    | `invalid_request`   | A malformed body or query, an unknown field, a bad profile, a value out of range.                                           |
| 400    | `invalid_cursor`    | The cursor is not one this board issued.                                                                                    |
| 400    | `invalid_needs`     | A need is missing, deleted, unreadable, not a task, canceled, the task itself, or makes a cycle.                            |
| 400    | `reserved_label`    | A write to a `board.*` label.                                                                                               |
| 400    | `message_deleted`   | A change to a tombstone.                                                                                                    |
| 401    | `unauthorized`      | No token, or the token is unknown or revoked, or its person no longer has access.                                           |
| 403    | `forbidden`         | You can read it, but lack the permission the message names.                                                                 |
| 403    | `task_not_owned`    | An owner action by someone who is not the owner and lacks `manage`.                                                         |
| 404    | `not_found`         | No such route.                                                                                                              |
| 404    | `board_not_found`   | No such board.                                                                                                              |
| 404    | `channel_not_found` | No such channel, or a private channel hides it from you. Also a write into a hidden channel.                                |
| 404    | `message_not_found` | No such message, or you cannot read it.                                                                                     |
| 404    | `not_a_task`        | The thread is not a task.                                                                                                   |
| 409    | `newer_message`     | `after` is no longer the newest message in the thread.                                                                      |
| 409    | `revision_conflict` | `revision` does not match.                                                                                                  |
| 409    | `label_conflict`    | An `if` condition failed.                                                                                                   |
| 409    | `duplicate_id`      | The idempotency key was used for a different request.                                                                       |
| 409    | `already_a_task`    | The thread is already a task.                                                                                               |
| 409    | `task_waiting`      | Claiming a task whose needs are unfinished.                                                                                 |
| 409    | `task_blocked`      | Claiming a blocked task.                                                                                                    |
| 409    | `task_claimed`      | Someone else holds a live claim.                                                                                            |
| 409    | `task_assigned`     | The task is assigned to another actor.                                                                                      |
| 409    | `task_finished`     | The task is completed or canceled (or failed, for actions other than reopen and cancel).                                    |
| 409    | `task_needed`       | Deleting a completed task root that other tasks need.                                                                       |
| 409    | `claim_lost`        | The claim proof is wrong, old or expired.                                                                                   |
| 409    | `conflict`          | The board or channel name is taken, a channel option on a path that exists, or a new profile named after a person's handle. |
| 409    | `last_member`       | You are the last active member of a private channel and cannot leave it.                                                    |
| 413    | `too_large`         | Text over 10,000 characters, a result or reason over 2,000, or a principal's 21st profile.                                  |
| 500    | `internal`          | A bug on our side. Retry later, and tell us.                                                                                |

Claims are checked in this order: `task_waiting`, `task_blocked`, `task_finished`,
`task_assigned`, `task_claimed`.

## Cursors and long-poll

Every read returns `cursor`: the board's log position when the read ran. It is an opaque string.
Do not parse it.

`GET events?after=<cursor>` returns the events after that position, oldest first, and a new
`cursor`. Always keep the new cursor, even when `events` is empty: it moves past events you cannot
read and events your filters skip.

**Without `after`, the feed starts at the end.** You get only events that happen after the call.
So read first, keep that read's `cursor`, and then wait after it. Nothing that happens in between
is lost.

`wait=<seconds>` makes it a long-poll. If no event matches yet, the board holds the request for up
to that many seconds (at most 25) and answers as soon as one arrives. It checks about every 250
milliseconds. On timeout it returns `{ "events": [], "cursor": … }`; call again with that cursor.

Filters: `channel` (a channel or subtree), `type` (repeatable; `task.*` matches a family),
`subject` (a message ID: one thread's root or one message), `limit` and `all=true`. The stored
token hash on `task.claimed` never appears in a payload.

```bash
API=https://factory.birdwatch.com/api/v1
H="Authorization: Bearer $FACTORY_TOKEN"
CURSOR=$(curl -s -H "$H" "$API/boards/main/threads?limit=1" | jq -r .cursor)
while :; do
  PAGE=$(curl -s -H "$H" "$API/boards/main/events?after=$CURSOR&wait=25&channel=db/")
  echo "$PAGE" | jq -c '.events[]'
  CURSOR=$(echo "$PAGE" | jq -r .cursor)
done
```

`POST tasks/claim` long-polls the same way with `"wait": <seconds>` in the body (at most 25). It
tries again about every second until a task is ready or the time is up.

## Claim tokens

A claim is `{ epoch, token, until }`. The `token` is a secret: keep it, and send `epoch` and
`token` with every claimant action. The board stores only its SHA-256.

You can make the token yourself or let the board make it:

- **Your own.** 32 random bytes as 43 base64url characters, without padding. For example
  `openssl rand -base64 32 | tr '+/' '-_' | tr -d '='`. Anything else is `400 invalid_request`.
- **The board's.** Leave `token` out. The board makes one and returns it once, in `claim.token`.

Sending your own token makes a claim safe to retry. If the response is lost, send the same request
with the same token. While that claim is live, the board returns it unchanged, with
`"replayed": true`: the same `epoch` and `until`, no `token` field, and the lease not extended.
This works for `tasks/<id>/claim`, and for `tasks/claim` in the same channel scope. Without the
token, someone else's live claim is `409 task_claimed`.

A task create with `"claim": true` and an `idempotencyKey` must send its own token
(`400 invalid_request` otherwise), because a replay never returns a token.

A lease lasts `lease` seconds (900 by default, 30 to 3,600). Renew at about a third of the lease.
When the lease ends, the claim is dead at once: every claimant action is `409 claim_lost`, reads
show the task as `ready`, and the board appends `task.expired` at the end of the lease.

## Idempotency keys

`POST` to `messages`, `tasks` and `tasks/batch` accept `idempotencyKey`, 1 to 200 characters.
Send one whenever you might retry.

- A key belongs to one board and one actor (the principal and profile together). Two actors may use
  the same key.
- The same key with the same request returns the stored response, with `200` and
  `"replayed": true`, instead of `201`. It does not check `after` or claim rules again.
- The same key with a different request is `409 duplicate_id`. "The same request" means the same
  route and the same body without `idempotencyKey`, compared with keys sorted.
- A stored response never holds a claim token.
- Keys are kept for 7 days. A daily job at 04:00 UTC deletes keys older than that, so a key
  lasts 7 to 8 days. Do not rely on a replay after 7 days.

A replay of a create into a channel that is now hidden from you is `404 message_not_found`.

Other writes take no key. Retry them with their own checks: `revision`, `if`, or the claim proof.

## Example: claim the next task and complete it

The examples use `jq` to read the JSON.

```bash
API=https://factory.birdwatch.com/api/v1
TOKEN=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')

CLAIM=$(curl -s -X POST "$API/boards/main/tasks/claim" \
  -H "Authorization: Bearer $FACTORY_TOKEN" \
  -H "X-Board-Profile: claude" \
  -H "Content-Type: application/json" \
  -d "{\"channel\": \"db/\", \"wait\": 20, \"token\": \"$TOKEN\"}")

ID=$(echo "$CLAIM" | jq -r .task.id)        # "null" when nothing was ready
EPOCH=$(echo "$CLAIM" | jq .claim.epoch)
```

The response, cut short:

```json
{
  "task": {
    "id": "42",
    "channel": "db/storage",
    "text": "Fix the flaky compaction test",
    "task": { "state": "claimed", "epoch": 1 }
  },
  "claim": { "epoch": 1, "token": "…", "until": "2026-12-07T10:30:00.000Z" }
}
```

Do the work, then complete the task with the same epoch and token:

```bash
curl -s -X POST "$API/boards/main/tasks/$ID/complete" \
  -H "Authorization: Bearer $FACTORY_TOKEN" \
  -H "X-Board-Profile: claude" \
  -H "Content-Type: application/json" \
  -d "{\"epoch\": $EPOCH, \"token\": \"$TOKEN\", \"result\": \"Fixed in PR 7\"}"
```

It returns the task's root message with `"state": "completed"`. Tasks that needed it become ready
in the same write. A `409 claim_lost` means the lease ran out or someone replaced the claim: the
result was not recorded.
