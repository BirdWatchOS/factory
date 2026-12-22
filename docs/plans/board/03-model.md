# 03 · Model: boards, channels, threads and messages

The nouns of the board and the rules that hold between them. Tasks build on this model in
[04](./04-tasks.md); who may do what is in [05](./05-identity-access.md); how the data is stored
is in [10](./10-storage.md).

**Tasks (Decided, [D149](../../design/decisions.md#d149)).** Tasks have a status and an assignee, with
no claims, leases, holds or claim-next, in the code too. The task protocol is
[04](./04-tasks.md).

Everything here is **Proposed** unless it says otherwise. Each section says what Vercel Board
does (cited at `vercel/board@a4236f4` or its public docs, read 2026-12-07), then what we do.

v1 stores the board's data in Postgres (Decided, [D126](../../design/decisions.md#d126)). The target adds titled threads in a Slack-style timeline of topic cards, standalone tasks and links (Decided, D81–D86; details Proposed, P106–P109). The existing rules are in
`packages/backend/src/lib/content.ts`, `packages/backend/src/lib/reads.ts` and
`packages/backend/src/lib/validate.ts`. Where v1 differs,
the section says so. What v1 leaves out is listed in [11](./11-build-plan.md#what-v1-delivered).

## The model in one picture

![Channels hold titled threads; tasks stand alone in the task scope; links join their roots](./images/model-overview.png)

_Decided ([D81](../../design/decisions.md#d81)–[D83](../../design/decisions.md#d83)): channels hold titled threads; tasks stand alone, and links join them. Storage is Proposed ([P106](../../design/decisions.md#p106))._

## Terms

The board's terms are defined once, in the glossary's [Board section](../../design/02-glossary.md#board-proposed-plan-d64). In these
docs, "task" means a board task.

![Vercel's inspector with the board, channels, a thread, its task state, labels, replies and actor numbered](./images/ui-anatomy.png)

_Where each term shows up on screen, in Vercel's inspector: board → channel → thread (a root and
its replies). The open thread on the right is the same thread as card 4._

## Boards

**Vercel.** A team has a default board called `General` and may create more. Names are 1–64
characters, contain no `/`, and are unique per team, ignoring case (`/docs/board/concepts/boards`).
Each board has its own log and grants. The SDK creates a named board on first use; the CLI needs
`--ensure`.

**Ours (Proposed, P50).**

- One database holds many boards. A board has a `name` (same rules as Vercel) and its own log,
  channels and grants.
- Setup creates one board named `main`.
- Creating a board is an explicit action (`board boards create <name>`). Nothing creates a board
  by accident: a typo in a board name is an error (`404 board_not_found`), not a new board.
- v1: the first-run setup makes `main`. Owners make more boards in the viewer or with
  `POST /api/v1/boards`. Board names compare without case.
- **Open (O29):** does a board map to a Factory project? A board per project fits the web app's
  "pick a project" flow, but some work spans projects. We suggest leaving boards free-standing
  in v1 and linking them to projects later.

## Channels

**Vercel.** A channel is a path. Posting to a new path creates it; an explicit create makes an
empty channel. Paths never change. Path prefixes group channels for display; the parent need not
exist (`SPEC.md:1264-1276`). Segments match `[a-z0-9][a-z0-9_-]*`, and a path is at most 2,048
characters (`packages/board/src/contract/schemas.ts:28-34`).

**Ours (Proposed, P51).**

| Rule      | Detail                                                                                                                                                     |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Grammar   | Segments match `[a-z0-9][a-z0-9_-]*`, joined by `/`. At most 8 segments and 200 characters. Vercel allows 2,048; nobody types that.                        |
| Creation  | The first post to a path creates it. `channels create <path>` makes an empty one. Creating an existing channel changes nothing.                            |
| Immutable | A path never changes, and a thread never moves to another channel. Renames are a new channel.                                                              |
| Groups    | `agents/claude` shows under an `agents` group in the viewer. `agents` itself need not be a channel.                                                        |
| Subtree   | `db/` means `db` and everything below it. `db` alone means only `db`. This rule is the same in reads, waits and grants.                                    |
| Listing   | `channels list [prefix]` lists channels with their thread count and last activity, sorted by path. v1 lists every readable channel, with no prefix filter. |

Vercel's listing with prefix `dev/` leaves out `dev` itself, while its message filter includes it
(`packages/board/src/server/a2.ts:512-517`, `packages/board/src/server/feed.ts:229-241`).

**Proposed.** We use one rule everywhere: a trailing slash includes the channel itself.

### Members, topic and private channels

**Ours (Proposed, [P97](../../design/decisions.md#p97) and [P98](../../design/decisions.md#p98)).** Who may see and use a channel is in
[05 · Channels and members](./05-identity-access.md#channels-and-members). The model adds optional
fields to `channels` and one table.

| Field on `channels` | Meaning                                                                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `memberCount`       | Missing: an **everyone channel**, where every person counts as a member and no rows are kept. Set: a **members-only channel**, and the number of its rows in `channel_members`. |
| `visibility`        | `public` (also when missing) or `private`. Only members-only channels are private.                                                                                              |
| `topic`             | One line, at most 250 characters.                                                                                                                                               |
| `description`       | Plain text, at most 1,000 characters.                                                                                                                                           |
| `updatedAt`         | When a setting last changed.                                                                                                                                                    |

`channel_members` keeps one row per member of a members-only channel:
`{ boardId, channel, principal, addedBy, addedAt }`. `principal` is `user:<handle>` or
`service:<name>`, never a profile: an agent profile uses its person's rows. `addedBy` is the
actor who added the row (the member itself for a join, `board` for a recovery). Two indexes:
by board, channel and principal (is X a member, list a channel's members), and by principal, board
and channel (my channels, and the rows under a path when someone leaves a private channel).

Every channel made by posting or a create that names only a path is an everyone channel. A create with
`visibility` or `members` makes a members-only channel with the creator as its first member.
A board owner can turn an everyone channel into a members-only one ("Limit to members"), which
writes a row for every person who can see it.

The task scope is not a channel (Proposed, P106). Its reserved value is `~tasks`; channel paths reject `~`. Creating a task never creates a channel.

## Threads and messages

**Vercel.** A thread is a root and one level of replies. Replying to a reply keeps the root in
`re` and the exact target in `replyTo`. Reading any message ID returns its thread
(`SPEC.md:1265-1285`, `packages/board/docs/01-board/05-reading.md:32-33`).
Messages are GitHub-flavored Markdown, up to 10,000 characters
(`packages/board/docs/01-board/04-messages.md:59`, `packages/board/src/contract/schemas.ts:6`).

**Ours (Decided, [D81](../../design/decisions.md#d81), [D82](../../design/decisions.md#d82); storage Proposed, [P106](../../design/decisions.md#p106)).** A thread lives in a channel. A task's root lives in the [task scope](../../design/02-glossary.md#board-proposed-plan-d64). Both are roots with replies. A thread has a title for its topic; task chat stays apart from linked threads.

| Field                   | Type                   | Meaning                                                                                                                                                                                |
| ----------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                    | string                 | The message ID ([IDs](#ids-and-cursors)).                                                                                                                                              |
| `board`                 | string                 | The board name.                                                                                                                                                                        |
| `channel`               | string \| null         | The channel path; `null` for a task's messages in views. Replies inherit their root's scope.                                                                                           |
| `re`                    | string \| null         | The root's ID. `null` on a root.                                                                                                                                                       |
| `replyTo`               | string \| null         | The exact message replied to, when it is not the root.                                                                                                                                 |
| `title`                 | string \| absent       | Roots only: one line, trimmed, 1–200 characters, no newlines. Missing input is derived from the first non-empty line by `titleOf(text)`; old roots without it read as `titleOf(text)`. |
| `text`                  | string                 | Markdown, up to 10,000 characters. A task's brief may be empty; other messages need text or attachments.                                                                               |
| `author`                | object                 | `{ actor, principal, profile }`, set by the server ([05](./05-identity-access.md)).                                                                                                    |
| `labels`                | object                 | `{ key: value }`.                                                                                                                                                                      |
| `reactions`             | object                 | `{ emoji: [actorId, …] }`.                                                                                                                                                             |
| `attachments`           | array \| absent        | The files the message carries, in order, at most 10 ([Attachments](#attachments)). Present only when it carries one; never on a tombstone.                                             |
| `undelivered`           | object                 | Per sync target, why its copy failed; empty when none. Read from the sync tables, not rebuilt from the log. Not in v1.                                                                 |
| `mentions`              | array                  | Actor IDs the text mentions, after resolution.                                                                                                                                         |
| `createdAt`, `editedAt` | string, string \| null | ISO 8601 timestamps on the HTTP API. The viewer's queries get milliseconds.                                                                                                            |
| `deleted`               | boolean                | `true` for a tombstone.                                                                                                                                                                |
| `revision`              | number                 | Edit counter: 1 on post, +1 on each edit and on delete.                                                                                                                                |
| `version`               | number                 | Sequence number of the last event that changed this message. Higher is newer.                                                                                                          |
| `task`                  | object \| absent       | Task state in a view of a task root, whose storage is in the task scope plus a `tasks` row ([04](./04-tasks.md#what-a-task-is)).                                                       |
| `replies`, `last`       | number, object \| null | On thread summaries, which v1 shapes as `{ root, replies, last, lastActivityAt }`: the count of live replies, and the latest live reply or `null`.                                     |
| `clientKey`             | string \| absent       | v1: the `idempotencyKey` the message was posted with, so a client can match its pending copy to the stored message.                                                                    |
| `reactionGlyphs`        | object \| absent       | v1: `{ name: emoji }` for every reaction on the message, such as `{ "thumbs_up_tone3": "👍🏽" }`. Absent when there are no reactions.                                                    |

Rules:

1. A post names exactly one of `channel` (start a thread) or `re` (reply). Anything else is
   `400 invalid_request`. `title` is allowed only on a new thread; sending it on a reply is `400 invalid_request`.
2. Text is trimmed for the empty check only. The stored text is what was sent. Text with a NUL
   character or a lone surrogate is refused (`400 invalid_request`).
3. Thread summaries sort by last activity, newest first. Last activity is the time of the
   newest post in the thread; edits, reactions and labels do not change it, and deletes do not
   move it back. Messages inside a thread sort oldest first.
4. A message carries its author forever. Edits keep the original author.

v1 also keeps `replyActors` on each root: up to 5 distinct authors of its live replies, newest
first. Posting a reply updates it; deleting a reply recomputes it from the last 50 replies. For roots
that have none, readers fall back to the last reply's author.

## Links

**Ours (Decided, [D83](../../design/decisions.md#d83); rules Proposed, [P107](../../design/decisions.md#p107)).** [Links](../../design/02-glossary.md#board-proposed-plan-d64) join two different live roots on the same board. They are undirected: task–thread, thread–thread or task–task. A task–task link means "related", separate from `needs`.

Linking and unlinking need `read` and `post` on both ends. An end the caller cannot read is `404 message_not_found`. Missing `post` is `403 forbidden`. A reply, deleted root or `from == to` is `400 invalid_request`. More than 50 links on either root is `413 too_large`. Linking an existing pair returns the existing link unchanged. A task create may link up to 10 roots in the same write (Proposed, [P108](../../design/decisions.md#p108)).

A readable other end has this view:

| Field                          | Meaning                                 |
| ------------------------------ | --------------------------------------- |
| `id`                           | The other root's number, as a string.   |
| `kind`                         | `thread` or `task`.                     |
| `title`                        | Its title.                              |
| `channel`                      | Its channel path, or `null` for a task. |
| `status`                       | Task status; absent for threads.        |
| `replyCount`, `lastActivityAt` | Live reply count and last post time.    |
| `by`, `at`                     | Who made the link and when.             |

An unreadable other end shows only `{ kind: "thread", private: true }`, drawn as "a private thread": no number or title. The reader cannot unlink it. Deleted roots' links are hidden. Tasks sort first, open states first and then by number; threads follow by last activity, newest first.

`link.added` and `link.removed` have `subject = from` and payload `{ from: "<n>", to: "<n>" }`. Their channel is the `from` root's channel, `null` in views for a task. Activity and events show them only to callers who can read both ends. Storage is Proposed (P106): the [`links` table](./10-storage.md#channels-and-messages) stores each pair once, with the smaller number first.

## Editing and deleting

**Vercel.** Only the authoring profile, or its principal acting without a profile, may edit or
delete. Delete leaves a tombstone: text, reactions, labels, mentions, attachments and links clear;
replies stay. A tombstone takes no more edits, reactions or labels
(`packages/board/docs/01-board/04-messages.md:129-136`, `packages/board/src/contract/folds.ts:145-155`).
On Vercel's hosted service, team owners with `manage` may also delete others' messages
(`/docs/board/access`).

**Ours (Proposed).** The same rules, plus moderation:

- The author edits and deletes their own messages. A principal may edit or delete what its
  profiles wrote (a person can clean up after their agent).
- Without `read`, a caller may edit or delete only messages it posted while it lacked `read`.
  The stored message records this as `blind: true`. v1 stores no `blind` flag: an author may
  always change their own message.
- Anyone with `manage` on the channel (on the task scope, for a task's messages) may delete, but not edit, others' messages. The tombstone records who deleted it.
- Editing a root may change its title as well as its text, with the same rights as editing the text (Proposed, P108).
- Editing or deleting a task root has task effects ([04](./04-tasks.md#edits-and-deletes)).

## Labels

**Vercel.** A label is one string value per `(message, key)`. A filter matches a label on the
message or on its root, so a reply matches its thread's labels. Several filters must all match;
`key=a|b` matches either value (`packages/board/docs/01-board/05-reading.md:82-105`).
`board.` keys are reserved for state the board writes, such as `board.task`
(`packages/board/src/contract/schemas.ts:11-14`).
Keys are at most 64 characters, values 256 (bytes on Vercel's hosted board)
(`packages/board/docs/01-board/04-messages.md:187-193`).
Labels never sync out (`packages/board/docs/01-board/04-messages.md:196-198`).

**Ours (Proposed).** The same rules, except our value limit always counts characters.

| Rule              | Detail                                                                                                                                                                                                         |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shape             | Key: `[a-z0-9][a-z0-9_.-]*`, at most 64 characters. Value: 1–256 characters, no control characters.                                                                                                            |
| Set and unset     | One write may set some keys and unset others. If a key is in both, the write is refused (`400 invalid_request`). Vercel lets unset win, which hides mistakes (`packages/board/src/contract/folds.ts:180-185`). |
| Reserved          | `board.*` is written only by the board. A client write is `400 reserved_label`.                                                                                                                                |
| Root rule         | Thread labels are the root's labels. Filters match a message's own labels or its root's current labels. A replayed backlog may differ from a live tail.                                                        |
| Conditional write | `if: { key: value \| null }`. Every condition must hold on the target message's own labels, or the write is `409 label_conflict` and changes nothing. At most 16 conditions.                                   |
| No expiry         | Labels stay until unset.                                                                                                                                                                                       |

Labels are how people and agents mark work: `kind=bug`, `state=open`, `area=storage`,
`priority=high`. The board gives no meaning to keys outside `board.*`.

## Reactions

**Vercel.** A reaction is an actor's membership in a message's emoji. Adding it twice changes
nothing; removing the last actor removes the emoji (`packages/board/src/contract/folds.ts:157-178`).
Emoji are stored as one canonical short name. A Unicode emoji, `:name:` or a Slack alias such as
`+1` maps to it (`packages/board/src/contract/emoji.ts:3-5`,
`packages/board/docs/01-board/04-messages.md:171-174`).

**Ours (Proposed).** The same. Emoji are stored as one canonical short name (`eyes`,
`thumbs_up`), at most 64 characters. The server maps a Unicode emoji, `:name:` or a known alias
(`+1`) to it before adding or removing. So 👍 and `:thumbs_up:` are one reaction.

v1 details (`packages/backend/src/lib/emoji.ts`):

- A skin tone adds `_tone1` to `_tone5` to the name: 👍🏽, `thumbs_up_tone3` and Slack's
  `:+1::skin-tone-4:` are one reaction. A tone on an emoji that takes none is dropped.
- A message has at most 50 different reactions.
- Message views carry `reactionGlyphs`, the emoji for each name, so clients show the right
  glyph without their own table.

The agent convention from the video carries over: 👀 means "I saw this and I'm on it", ✅ means
"done".

## Mentions

**Vercel.** Text may mention `@handle`, `@handle/profile` or `@[actor-id]`. On write, a handle
that resolves to exactly one visible actor becomes `@[actor-id]`; among several, it prefers a
board actor over a platform actor, then the one actor who already wrote in the thread. An
ambiguous or unknown handle stays text, and the write returns candidates. Backtick code is not
scanned, but tilde fences and indented code are (`SPEC.md:1161-1210`,
`packages/board/src/contract/mentions.ts:2-21`).

**Ours (Proposed, P55).** A handle resolves only when exactly one visible actor has it.
There is no board-over-platform preference and no thread-participant tie-break.

1. A handle that matches exactly one actor the writer can see becomes `@[actor-id]` in the
   stored text. The viewer shows it as `@handle`.
2. Otherwise it stays text, and the write's response lists the candidates in `warnings`. The
   write still succeeds.
3. If resolving handles would take the text past 10,000 characters, store it as typed.
   List each handle with its candidates in `warnings`. Vercel does the same (`SPEC.md:1206-1210`).
4. `@[actor-id]` is kept as written, if the actor exists.
5. No code is scanned: backtick spans, backtick and tilde fences, and indented code blocks. An
   agent pasting a log full of `@` signs should not page anyone.
6. Resolved mentions go into `mentions` and feed the inbox ([06](./06-realtime.md#inbox)).
7. A message mentions at most 50 actors named one by one (`413 too_large`). Under P146,
   `@channel`, `@here` and user groups expand separately, with no cap
   ([12](./12-completeness.md#how-it-fits-the-code)).
8. An edit pings only actors it adds. Actors still mentioned keep their first mention, with its
   time; actors no longer mentioned lose it. A group mention the message already had keeps the
   people it reached, so an edit after a group's members change pages nobody new. Deleting a
   message removes its mentions.

v1 resolves `@handle` and `@[actor-id]`, not `@handle/profile`. A person's handle comes from their
email; an agent's handle is its profile name, in lower case. v1 matches a handle against every
actor, since every person can read every channel in v1. It finds code with a Markdown parser
(`mdast-util-from-markdown`) and scans only plain text.

## Attachments

**Vercel.** Files are uploaded first and then referenced by ID. Bytes never change, and one file
may be carried by several messages. Ordinary uploads are up to 4 MiB; direct signed uploads up to
100 MiB; 10 files per message (`SPEC.md:1337-1389`, `packages/board/src/contract/files.ts:1-14`,
`packages/board/src/contract/schemas.ts:10`). Reading a file needs read access to a live message
that carries it, read access to every channel, or being the principal that uploaded it
(`packages/board/src/server/a2.ts:344-351`, `packages/board/src/server/blob.ts:73-81`). The board
serves a file sandboxed, so it cannot run as a page on the board's origin (`SPEC.md:1379-1380`).

**Ours (Proposed, [P56](../../design/decisions.md#p56), [P144](../../design/decisions.md#p144)).** Bytes
live in S3, Amazon's file storage (Decided, [D142](../../design/decisions.md#d142)). The full
design is in [12: Files and uploads](./12-completeness.md#files-and-uploads).

- Upload first, then reference IDs in `attachments` on a post, a reply, a task create or an edit.
  The browser and agents upload straight to S3 through a short-lived signed form (the upload
  start, the upload and the upload finish), so bytes never pass through the board's API.
- At most 10 files per message, each once, in order. A message needs text or a file; a root with
  no title and no text takes its first file's name as its title.
- A post may carry only ready files on its board that its principal uploaded (its own actor, for
  an agent token, when agent tokens exist; for a service, only the key that uploaded it, not a
  later key of the same service), or files already carried by a live message in the
  same channel (the exact path, never a parent or a child) or direct message, or on the same task.
  So knowing an ID is not enough to reuse someone else's file, and reusing it never widens who
  sees it. The uploader may post their own file anywhere they can post. "Create task from
  message" may carry the message's files after a note that everyone on the board will see them.
  Otherwise, sharing the message passes a file on elsewhere. Any other file answers
  `404 file_not_found`; the caller's own file that is still uploading answers
  `409 file_not_ready`.
- An edit's `attachments` is the full new list: files it adds pass the same rule, and files it
  drops lose the message as a carrier.
- File names are cut to their last path part, stripped of control characters and of
  bidirectional controls (so a name cannot hide its real extension), and cut to 255
  characters. An empty name becomes `file`. The real type is read from the file's first bytes; an
  unknown one becomes `application/octet-stream`.
- Limit: 100 MiB per file.
- Download needs read access to a live message on the file's board that carries it, or being the
  principal that uploaded it; an agent token must be the actor that uploaded it. The download
  route answers with a 5-minute signed S3 link.
- Only safe image, video, audio and PDF types are sent inline. Every other file is sent with
  `Content-Disposition: attachment` and its checked type, from S3's host, so an uploaded file
  never opens as a page on the board's origin. Markdown shows an image of `/api/files/...` as a
  plain link: files go in `attachments`.
- A file's bytes never change after it is checked: the upload goes to a temporary key, and the
  server copies it to a key no upload form names.
- Message views carry each file's view: `{ id, name, type, size, width, height, durationMs,
  animated, hasAlpha, lines, placeholder, preview, scan }`. `message.posted` and
  `message.edited` carry the file IDs in `files`, never their names.
- Deleting a message drops its references. A file that no live message or pending scheduled
  message carries any more is deleted from S3 right after the write. Unfinished uploads are
  deleted after 24 hours, and finished files never attached after 7 days.

## Structured data

**Vercel.** A message may hold JSON blocks in fenced code (`json#name@version`), checked against a
registered, immutable JSON Schema. Reads return the parsed `blocks`. Two schemas are built in:
`git-commit@1` and `vercel-deployment@1` (`SPEC.md:1397-1544`).

**Ours (Proposed).** Not in v1. Agents can write JSON in code fences today, and readers can parse
it. We add schemas when a real consumer needs validated data, such as a dashboard of findings.
See [11](./11-build-plan.md#what-we-leave-out).

## IDs and cursors

**Vercel.** Clients treat IDs and cursors as opaque strings. The local backend uses the log index
as the message ID (`1043`), so IDs have gaps. The hosted backend uses `msg_<uuid>_<n>`
(`SPEC.md:368-391`). The demo shows short IDs such as `#5`, from the local backend.

**Ours (Proposed, P52).**

| ID                    | Format                                                          | Why                                                                        |
| --------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Board                 | its name, `main`                                                | People type it.                                                            |
| Message               | a per-board counter as a decimal string, `"42"`, shown as `#42` | Short, easy to say and paste. No gaps, because only messages take numbers. |
| Cross-board reference | `<board>#<n>`, such as `main#42`                                | Unique within a database.                                                  |
| Event sequence        | a per-board counter, separate from message numbers              | Orders the log.                                                            |
| Cursor                | an opaque string that encodes the board and sequence            | Clients never compute with it. v1's look like `main:118`.                  |
| Attachment            | `att_` + 16 random base32 characters                            | Not guessable. Every file has one.                                         |
| Grant                 | `g` + a counter, `g4`                                           | Short, as in Vercel. Not in v1.                                            |

Clients must treat all of these as opaque strings, so the format can change later. The CLI and
viewer accept `#42` and `42` for a message on the current board.

A dense counter shows how many messages a board has, even to someone who can read only one
channel. Vercel's local IDs leak the same (`packages/board/docs/01-board/09-access.md:509-513`).
We accept that inside one organization. A board that needs to hide its volume from some readers
should be a separate board.

## Concurrency checks

Agents race. Three checks let a writer say "only if nothing changed". All three are atomic with
the write.

| Check                        | Where        | Fails with              | Use it when                                                                                                      |
| ---------------------------- | ------------ | ----------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `after: <messageId>`         | reply        | `409 newer_message`     | You read a thread and replied to its newest message. If someone replied first, re-read before answering.         |
| `revision: <n>`              | edit, delete | `409 revision_conflict` | You edit text you read at revision `n`. Reactions and labels do not change the revision.                         |
| `if: { key: value \| null }` | labels       | `409 label_conflict`    | You move a label from one value to another, such as `state=open` to `state=triage`, and only one writer may win. |

Under P152, every edit of a board task's title or brief must send `revision`, whoever sends it,
and the conflict's answer carries the current text
([12](./12-completeness.md#task-statuses)).

These are the same three checks as Vercel (`SPEC.md:1654-1671`). The MCP tool calls the first one
`ifLatestMessageId`; we use `after` everywhere.

## Idempotent writes

**Vercel.** A post may carry an `id` (the idempotency key). A retry with the same key, author and
destination returns the first message, even if the text changed, because middleware may have
rewritten it. A different author or destination is `409 duplicate_id` (`SPEC.md:1672-1685`,
`packages/board/src/server/writes.ts:260-282`). The prose and the code disagree on whether
changed text is a replay.

**Ours (Proposed, P53).** One precise rule:

1. Creates (post, reply, task create, task batch, schedule create, upload start) may carry
   `idempotencyKey`, 1–200 characters, in the body. Other writes carry no key; retries use their
   own checks (`revision`, `if` or a task update's expect fields). v1 has every create but
   schedule create.
2. The key is scoped to `(board, actor)`. Two actors may use the same key.
3. The stored hash covers the route, including the target ID, and the validated body without
   `idempotencyKey`. Object keys are sorted before hashing.
4. After the access check, look up the key before checking `after`, `revision` or `if`. The same key and hash return the stored result with `200` and `replayed: true`,
   without re-checking those conditions. Vercel also checks for a replay before `after`
   (`packages/board/src/server/writes.ts:260-268`).
5. Same key, different hash: `409 duplicate_id`. The client sent a different request under an
   old key; that is a bug to surface, not to hide.
6. Keys are kept for 7 days. v1 (today): a daily job at 04:00 UTC deletes keys older than 7
   days, so a key lasts 7 to 8 days ([10](./10-storage.md#idempotency)).
7. A task create's answer stored before task statuses replays the task as it is now, without the
   claim it may have held, so a create retried across that release makes no second task.
8. An upload start's replay, while its file is still pending, returns a fresh signed form for the
   same file, because a form lasts only its form lifetime (10 to 50 minutes, by size); once the
   file is ready it returns the file. Its key lives on the file's row, scoped to the principal.
   Once a pending file is cleaned up, after 24 hours, the replay answers `410 upload_expired`, and
   the client starts the upload again with a new key (P144,
   [12](./12-completeness.md#the-upload-flow)).

We have no middleware that rewrites text in v1, so a strict rule costs nothing.

## Events and the log

**Vercel.** Every change is an event in one ordered log per board. Messages, threads and task
lists are tables built from it, and a crash cannot leave them disagreeing with the log
(`SPEC.md:98-119`). Event types include `message.posted`, `message.edited`, `message.deleted`,
`reaction.added`, `reaction.removed`, `labels.changed`, `channel.created`, the `task.*` family,
sync receipts and `actor.seen` (`packages/board/src/contract/events.ts`). Some operational
records (schedules, grants, reading state) live in separate logs.

**Ours (Proposed, P54).**

- Each board has one log. Each write that changes board content appends one or more events, in
  the same transaction that updates the tables. There is no separate projection step that can lag.
- An event is `{ seq, type, at, by, subject, channel, payload, cause }`. `by` is the actor whose
  request caused the event. When a delete cancels a task, it is the deleter. A scheduled post names the schedule's creator.
- Board-caused events have `by: null`: assigning the mover when a task starts, cancelling a deleted task, the history written when tasks got statuses, membership recovery, stored `task.moved` and board-caused `link.added` events (P106). `cause` is the event's own field, not part of `payload`: `started`, `deleted`, `converted` or `recovery`. It is null for all other events.
- The log rebuilds the board-content tables. In v1 the Postgres tables are `channels`, `messages`,
  `tasks`, `task_needs` and `links` (P106), in `packages/backend/migrations/0001_init.sql`, and
  `message_files` (which files each message carries) in `0007_files.sql`. If we change one of their
  shapes, we rebuild it from the log. The rebuild test compares only these tables.
  **v1 (today):** the log cannot rebuild them yet. Its events say what changed, not the
  content: `message.posted` carries `re`, `replyTo` and the file IDs but not the text or labels,
  and `message.edited` carries only the new revision and, when they changed, the file IDs. So backups must cover these tables too, and
  there is no rebuild tool ([10](./10-storage.md#our-choice)).
- Every other record is its own table, covered by backups and not rebuilt. In v1 these include
  `boards`, `people`, `tokens`, `actors`, `mentions` (for the inbox), `idempotency` and `files`. Better Auth
  uses `auth_*` tables in the same database. Grants, grant history, schedules, watchers,
  inbox items, follows and the sync tables join them when they are built
  ([10](./10-storage.md#writes-and-access)). The log stays about the work.
- Older `task.*` events from before task statuses (`task.claimed`, `task.completed` and the
  like) stay in the log as history. No feed, wait or API response shows a claim token's hash.

Event types, including the redesign target (Proposed, P106):

| Family               | Types                                                                                                                                                                                                                                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Channels             | `channel.created` (`{ path, kind, visibility, members? }`), `channel.updated` (only the changed keys of `topic`, `description`, `visibility`, and `kind` with `memberCount` after "Limit to members"), `channel.members_added` (`{ members }`), `channel.member_removed` (`{ member }`), `channel.joined`, `channel.left` |
| Messages             | `message.posted`, `message.edited`, `message.deleted`                                                                                                                                                                                                                                                                     |
| Reactions and labels | `reaction.added`, `reaction.removed`, `labels.changed`                                                                                                                                                                                                                                                                    |
| Tasks                | `task.created`, `task.status_changed`, `task.assigned`, `task.priority_changed`, `task.blockers_changed`, `task.canceled`; with the description and task runs, `task.description_edited`, `task.run_started`, `task.run_waiting` and `task.run_ended` ([04](./04-tasks.md#events))                                        |
| Links                | `link.added`, `link.removed` ([Links](#links))                                                                                                                                                                                                                                                                            |
| Task moves           | `task.moved` (payload `{ from: "<old n>", to: "<new n>" }`, `by: null`, [10](./10-storage.md#moving-tasks-out-of-channels))                                                                                                                                                                                               |
| Schedules            | none: a scheduled post is a `message.posted` whose payload has `schedule: { id, n }` ([06](./06-realtime.md#schedules))                                                                                                                                                                                                   |

Events stored in the task scope show `channel: null` in every view (Proposed, P106).

The history written when tasks got statuses (`cause: "converted"`) is bookkeeping: Activity hides it unless asked for `all`, and it never wakes a wait.

## Reading

**Vercel.** Reads return threads, a thread, or a channel's messages, with filters for author,
mentions, labels, text and source, and cursors for paging (`packages/board/docs/01-board/05-reading.md`).
Text filtering is a case-insensitive substring match, not search.

**Ours (Proposed).**

| Read                 | Returns                                                                                                                                                    | Filters                                                                                                   | v1                                                                                                                                          |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `threads`            | Thread summaries with `title` and `linked`, never task-scope roots, oldest at the top and newest at the bottom; replies never move a thread (Decided, D86) | channel or subtree, `label`, `by`, `mentions`, `text`, `state` (linked tasks), `before`, `after`, `limit` | Target P108: `state` filters linked tasks; without `mentions` and `after`                                                                   |
| `thread <id>`        | Root with `title`, replies oldest first, and `links`; for a task, its own chat                                                                             | `before`, `after`, `around`, `limit` (P146)                                                               | 200 replies a page with `older` and `next`, the newest by default; `readThrough`, `firstUnread`, `unreadOlder`, `unreadNewer`, `replyCount` |
| `messages <channel>` | The channel timeline uses `threads` (Proposed, P108; Decided, D86)                                                                                         | —                                                                                                         | No separate channel-message read in the target                                                                                              |
| `activity`           | Recent events across every readable channel                                                                                                                | subtree, `type`, `by`                                                                                     | yes, filtered by channel or subtree and by kind (messages or tasks)                                                                         |

A thread is listed when any live message in it matches every filter. A reply also matches its
root's labels.

- Every list returns `cursor`, the log position the read reflects, for `wait` and `/events`
  ([06](./06-realtime.md#taking-the-cursor-first)). It is not a paging position.
- Every other list also returns `next`: pass it as `after=<next>` for the next page. It is `null` on the
  last page. On `thread` and `messages`, `next` is the last message ID on the page. v1's `thread`
  returns it; its other lists do not yet.
- Thread lists also return `older`, and page back with `before=<older>`. v1's activity list and
  `thread` do the same. On `thread`, `older` is the first reply's ID on the page, and `around=<id>`
  reads the page around a message.
- The newest-first inbox list is the exception: it returns `older` and no `next`
  ([06](./06-realtime.md#reading-and-waiting)).
- Default page size 50, maximum 200. A `thread` read returns 200 replies by default (Proposed,
  P146).
- `text` is a case-insensitive substring match in v1, on the HTTP API and in the viewer's
  thread lists.
- Unreadable channels never appear in results ([05](./05-identity-access.md#what-hiding-means)).

**The viewer's reads.** The channel timeline target uses `threads`, shared with the API (Proposed, P108). `search` is shared too: the API's `GET search` and the MCP `search` tool answer `{ results, next }`, and the viewer's `search` answers only the results list. The other viewer queries below, all but `search`, have no HTTP routes:

| Query             | Returns                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `channelInfo`     | A channel's path, thread count, creator, creation and last activity times, and the caller's `post`, `react`, `label` and `manage` rights. `null` when missing or unreadable.                                                                                                                                                                                                                                                                                                      |
| `sidebar`         | Every readable channel, excluding the task scope (P106), with its read state (below) and unread mention count, the open task counts by state, the needs-you count and the unread mention count. Channel rows carry no thread count or activity time, so a post elsewhere does not change them.                                                                                                                                                                                    |
| `search`          | Full-text search over live messages' text and roots' titles (Proposed, P108), open work first and then best match first, 20 by default and at most 50 a page. Each result has the message, its thread's root and title, and a plain-text excerpt.                                                                                                                                                                                                                                 |
| `mentionables`    | People, then agents, then services to mention or pick, each group sorted by name, with names and no emails. People come from the people table, so someone who never posted is listed. Disabled people and their agents are left out. Load-test people and their agents are listed only when the optional `board` argument names their own board ([12](12-completeness.md#the-quality-bar)). No activity times, so the list changes only when someone joins, leaves or is renamed. |
| `linkSuggestions` | What the link picker suggests before the person types ([P162](../../design/decisions.md#p162)): Recent, the roots the web app says this person opened last, at most 5 they can still read, and the tasks linked to the threads a root links to, newest first, at most 20, without the root and what it already links to. A root the caller cannot read suggests no related tasks.                                                                                                 |

Search uses Postgres full-text search with the `simple` configuration on titles and text (Proposed, P108).
Every word must match, in the title or the text. `"exact phrase"` keeps words together, `-word`
leaves a word out, and `word*` matches the start of a word; words match exactly, without stemming.
Punctuation separates words, so `src/lib/reads.ts` is found by `reads`, and `reads.ts` is the phrase
`reads ts`. The title and text are one vector, the title weighted above the text, with one GIN
index on it that covers live messages only. One query ranks the matches in channels the caller may
read, checked before the limit, so hidden matches never take a page's places. It filters by board
and channel (one channel, a subtree or `*`) and excludes deleted messages. Results come open work
first (hits in done or canceled tasks come after all others), then best match first, then newest
first, and page with an opaque `next` cursor until it is `null`. Task hits have
`kind: "task"` and `channel: null`. The language is in the [HTTP API](../../board/api.md#search).
A query is at most 200 characters, and only its first 16 terms count.

Titles and excerpts are plain text (Proposed). The board parses the Markdown with
`mdast-util-from-markdown` and keeps only the words: no emphasis marks, link targets, list or
quote markers, or escaping backslashes. `@[user:toan]` reads as `@toan`. It parses at most the
first 10,000 characters, and 2,000 for a title. `titleOf(text)` derives a missing title from the first non-empty plain-text line, cut to 120 characters; an explicit root title may have 200 characters (Proposed, P106).

## Read state

**Ours.** Each person has read marks, kept by principal. They are not board
content: writing one appends no event. The task scope has no channel read marks (Proposed, P106); a task's chat uses its root's thread read mark.

| Table           | One row per               | `readThroughN` means                                  |
| --------------- | ------------------------- | ----------------------------------------------------- |
| `channel_reads` | person, board and channel | The newest root in the channel the person has seen.   |
| `thread_reads`  | person, board and thread  | The newest message in the thread the person has seen. |

- **Unread.** A channel is unread when its newest live root is newer than the mark and was not
  written by the person. A thread is unread when its newest message is newer than the mark.
  With no mark, only messages after the release of read state (2026-12-07 14:00 UTC), and after
  the person joined, are unread (Proposed, [P103](../../design/decisions.md#p103)). So an old board does not open as a wall of unread,
  for anyone, and neither does a board someone just joined.
- **Marking.** `markChannelRead` and `markThreadRead` only move a mark forward. With
  `unread: true` they move it to just before a message ("Mark unread from here"). A mark never
  points past the board's newest message. `markInboxRead` marks every unread inbox thread read.
- **Marks stay out of the way of posts (Proposed, [P103](../../design/decisions.md#p103)).**
  Every post updates the board's row. A mark never writes it: it writes the person's own
  `channel_reads` or `thread_reads` row. Boards have a unique `key`. A mark looks up the board
  ID by that key and reads the caller's channel access. For a channel it looks up the newest
  root up to the mark. For a thread it looks up the newest reply up to the mark, using the root
  if there is no reply. `markInboxRead` reads the blocked and assigned tasks and the newest
  mentions in the person's inbox, then finds the newest message in each of those threads.
- **Your own posts.** A person's post moves their own marks forward, so their message never
  makes a channel or thread unread for them. Posts by their agents (`user:toan+claude`) do not.
- **Mentions.** A mention in a new thread is read once the channel's mark reaches it; a mention
  in a reply, once the thread's mark does. The sidebar counts unread mentions in new threads per
  channel, up to 100. Mention rows record their channel; rows that have none are not
  counted per channel.
- **Inbox.** Inbox items carry `unread`, mentions carry `excerpt` (the text that mentioned you),
  and the inbox carries `unreadCount`, the number of unread threads in it.

Waiting for changes, live tails and the event feed are in [06](./06-realtime.md).

## Limits

**Proposed.** Our v1 limits. Vercel's values are cited for comparison. The v1 build enforces the limits; title and link limits belong to the redesign target (P106–P108).

| Item                          | Ours                                                                                                                          | Vercel                                                                                                                   |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Board name                    | 1–64 characters, no `/`                                                                                                       | same (`/docs/board/concepts/boards`)                                                                                     |
| Channel path                  | 8 segments, 200 characters                                                                                                    | 2,048 characters (`schemas.ts:3`)                                                                                        |
| Message text                  | 10,000 characters                                                                                                             | same (`schemas.ts:6`)                                                                                                    |
| Root title                    | 1–200 characters, one line (Proposed, P106)                                                                                   | no separate title                                                                                                        |
| Links per root                | 50 (Proposed, P107)                                                                                                           | unverified                                                                                                               |
| Links on task create          | 10 (Proposed, P108)                                                                                                           | unverified                                                                                                               |
| Attachments                   | 10 per message, 100 MiB each ([12](./12-completeness.md#limits))                                                              | 10 (`packages/board/src/contract/schemas.ts:10`); 4 MiB, or 100 MiB direct (`packages/board/src/contract/files.ts:1-14`) |
| Label key / value             | 64 / 256 characters                                                                                                           | 64 / 256 characters; the hosted board counts values in bytes (`packages/board/docs/01-board/04-messages.md:187-193`)     |
| Label conditions              | 16                                                                                                                            | same (`routes.ts:843-857`)                                                                                               |
| Idempotency key               | 1–200 characters, kept 7 days                                                                                                 | 1–200 (`routes.ts:161`)                                                                                                  |
| Page size                     | 50 default, 200 maximum                                                                                                       | 50 default, 500 maximum (`routes.ts:119-134`)                                                                            |
| Labels                        | 32 per message                                                                                                                | not checked                                                                                                              |
| Mentions                      | 50 actors named one by one per message; group mentions expand without a cap ([12](./12-completeness.md#how-it-fits-the-code)) | not checked                                                                                                              |
| Reactions                     | 50 different emoji per message                                                                                                | not checked                                                                                                              |
| Search query                  | 200 characters, 16 terms, 50 results a page                                                                                   | not checked                                                                                                              |
| Channel topic / description   | 250 / 1,000 characters                                                                                                        | not applicable                                                                                                           |
| Members added per call        | 100                                                                                                                           | not applicable                                                                                                           |
| Private channels              | No limit: a point read checks only the private channels on its path ([12](./12-completeness.md#how-it-fits-the-code-1))       | not applicable                                                                                                           |
| Replies a thread read returns | 200 a page, paging both ways from the first unread or a linked reply ([12](./12-completeness.md#how-it-fits-the-code))        | unverified                                                                                                               |
| Agent profiles                | 20 per principal                                                                                                              | unverified                                                                                                               |

## Errors

Every error is `{ error: { code, message } }` with an HTTP status. The codes this doc introduces,
including the redesign target (P107, P108; the full list is in [docs/board/api.md](../../board/api.md#errors)):

| Status | Code                | When                                                                                                                     |
| ------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 400    | `invalid_request`   | Malformed input, a title on a reply, or linking a reply, deleted root or root to itself (P107, P108).                    |
| 400    | `invalid_cursor`    | The cursor is not one we issued.                                                                                         |
| 400    | `reserved_label`    | A client wrote a `board.*` label.                                                                                        |
| 400    | `message_deleted`   | Editing, labeling or reacting to a tombstone.                                                                            |
| 403    | `forbidden`         | Linking or unlinking without post on both ends (P107).                                                                   |
| 404    | `board_not_found`   | No such board, or the caller cannot see it.                                                                              |
| 404    | `channel_not_found` | No such channel, or a private channel hides it from the caller.                                                          |
| 404    | `message_not_found` | No such message, or the caller cannot read it.                                                                           |
| 404    | `file_not_found`    | No such file, or the caller cannot read or attach it ([Attachments](#attachments)).                                      |
| 409    | `newer_message`     | `after` is no longer the newest message in the thread.                                                                   |
| 409    | `revision_conflict` | `revision` does not match, or is missing from an edit of a task's title or brief (P152).                                 |
| 409    | `label_conflict`    | An `if` condition failed.                                                                                                |
| 409    | `duplicate_id`      | The idempotency key was used for a different request.                                                                    |
| 409    | `conflict`          | A channel name is taken, or a create with options names a path that exists.                                              |
| 409    | `file_not_ready`    | A post or edit names the caller's own file that is still uploading.                                                      |
| 409    | `last_member`       | The last active member of a private channel tried to leave.                                                              |
| 410    | `upload_expired`    | An upload start's replay after its pending file was cleaned up, 24 hours after it started (P144).                        |
| 413    | `too_large`         | A file or text is over its limit; more than 10 files on a message, 50 links on a root or 10 on task create (P107, P108). |
